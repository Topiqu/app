// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../helpers/routeHarness'

mockNuxtImport('useRuntimeConfig', () => () => ({ anthropic: { apiKey: 'fixture-only' } }))

describe.skipIf(!databaseEnabled)('editorial product workflow on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let site: string
  let other: string
  let writer: string
  let reviewer: string
  let outsider: string
  let sourceOwner: string
  let article: string
  const getReview = async (id: string, user: string, tenant = site) =>
    callRoute('articles/[id]/approval/index.get.ts', { user: await fixtures.signIn(user, tenant), params: { id } })
  const review = async (user: string, body: Record<string, unknown>, tenant = site) =>
    callRoute('articles/[id]/approval/index.post.ts', {
      user: await fixtures.signIn(user, tenant),
      params: { id: article },
      body,
    })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/articleApproval',
      'server/utils/sanitize',
      'server/utils/articleBlocks',
      'server/utils/searchConsole/autopilot',
      'server/utils/knowledge/sources',
      'server/utils/keywords/externalPublications',
      'server/utils/keywords/externalPublicationImport',
      'server/utils/keywords/scope',
      'server/utils/keywords/plan',
      'shared/utils/keywordOpportunity',
      'shared/utils/knowledge',
      'shared/utils/valueMetrics',
      'shared/utils/language',
      'shared/utils/articleFactCheck',
      'shared/utils/externalPublications',
      'server/utils/articleFactCheckHistory',
      'shared/utils/articleBlocks',
    )
    vi.stubGlobal('kickExternalImport', () => undefined)
    vi.stubGlobal('reportCaughtError', async (_message: string, error: unknown) => {
      throw error
    })
    vi.stubGlobal('consumeRateLimit', async () => true)
    // Network and AI stay outside this database boundary test.
    vi.stubGlobal('requireAiPlan', async () => undefined)
    vi.stubGlobal('limitKnowledgeRequests', async () => undefined)
    vi.stubGlobal('assertCitableUrl', async (url: string) => url)
    vi.stubGlobal('extractKnowledgeUrl', async () => ({
      title: 'Article on the client website',
      content: 'An existing article',
      mimeType: 'text/html',
    }))
    site = await fixtures.tenant({ plan: 'CUSTOM' })
    other = await fixtures.tenant({ plan: 'CUSTOM' })
    writer = await fixtures.user()
    reviewer = await fixtures.user()
    outsider = await fixtures.user()
    sourceOwner = await fixtures.user()
    await fixtures.member(site, writer, 'MEMBER', ['ARTICLE_WRITE'])
    await fixtures.member(site, reviewer, 'MEMBER', ['ARTICLE_REVIEW'])
    await fixtures.member(site, sourceOwner, 'OWNER')
    await fixtures.member(other, outsider, 'OWNER')
    article = randomUUID()
    await db.article.create({
      data: {
        id: article,
        clientSiteId: site,
        userId: writer,
        language: 'en',
        slug: article,
        title: 'Draft for approval',
        content: '<p>Saved revision.</p>',
      },
    })
  })

  afterAll(async () => {
    await fixtures.cleanup()
    vi.unstubAllGlobals()
    await db.$disconnect()
  })

  it('allows a reviewer-only client to decide a requested revision, not publish it or view a later unrequested version', async () => {
    await expect(getReview(article, reviewer)).rejects.toMatchObject({ statusCode: 404 })
    await expect(
      callRoute('clients/[id]/article-wallet.get.ts', {
        user: await fixtures.signIn(reviewer, site),
        params: { id: site },
      }),
    ).rejects.toMatchObject({ statusCode: 403 })
    await review(writer, { action: 'request', editVersion: 0 })
    await expect(getReview(article, outsider, other)).rejects.toMatchObject({ statusCode: 404 })
    await expect(review(writer, { action: 'approve', editVersion: 0 })).rejects.toMatchObject({ statusCode: 403 })
    expect(await getReview(article, reviewer)).toMatchObject({
      state: 'PENDING',
      canDecide: true,
      canRequest: false,
      article: { title: 'Draft for approval' },
    })
    await review(reviewer, { action: 'approve', editVersion: 0 })
    expect(await db.article.findUnique({ where: { id: article }, select: { status: true } })).toEqual({
      status: 'draft',
    })
    await db.article.update({ where: { id: article }, data: { title: 'Changed after approval' } })
    expect(await getReview(article, reviewer)).toMatchObject({ state: 'STALE', article: null, canDecide: false })
    await expect(review(reviewer, { action: 'approve', editVersion: 0 })).rejects.toMatchObject({ statusCode: 409 })
    await review(writer, { action: 'request', editVersion: 1 })
    await review(reviewer, { action: 'return', editVersion: 1, note: 'Please check the price.' })
    expect(await getReview(article, writer)).toMatchObject({
      state: 'RETURNED',
      request: { note: 'Please check the price.' },
    })
  })

  it('stores external publications separately, deduplicates URL and language, and scopes the inventory to the owner', async () => {
    const owner = await fixtures.signIn(sourceOwner, site)
    const otherOwner = await fixtures.signIn(outsider, other)
    const add = (url: string, language: string) =>
      callRoute('external-publications/index.post.ts', { user: owner, body: { url, language } })
    const first = await add('https://example.test/blog/coffee#section', 'en')
    expect((await add('https://example.test/blog/coffee', 'en')).id).toBe(first.id)
    expect((await add('https://example.test/blog/coffee', 'cs')).id).not.toBe(first.id)
    const list = await callRoute('external-publications/index.get.ts', { user: owner })
    expect(list).toHaveLength(2)
    expect(await callRoute('external-publications/index.get.ts', { user: otherOwner })).toEqual([])
    await expect(
      callRoute('external-publications/[id].delete.ts', {
        user: otherOwner,
        method: 'DELETE',
        params: { id: first.id },
      }),
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(await db.article.count({ where: { clientSiteId: site } })).toBe(1)
  })

  it('stores and removes semantic coverage against the exact imported snapshot', async () => {
    const { externalCoverageDecisions, saveExternalCoverage } =
      await import('../../server/utils/keywords/externalPublications')
    const { coveredByExternalPublication } = await import('../../shared/utils/externalPublications')
    const owner = await fixtures.signIn(sourceOwner, site)
    await db.clientSite.update({ where: { id: site }, data: { language: 'en' } })
    const profile = planProfile(await db.clientSite.findUniqueOrThrow({ where: { id: site } }))
    const row = await db.externalPublication.findFirstOrThrow({ where: { clientSiteId: site, language: 'en' } })
    const now = new Date()
    const decisions = externalCoverageDecisions(
      [row],
      1,
      ['coffee preparation'],
      {
        covered: [{ index: 0, article: 1 }],
        expansions: [
          { index: 0, article: 1, angle: 'Add water temperature', reason: 'Readers need a practical range' },
        ],
      },
      profile,
      now,
    )
    await saveExternalCoverage(site, [row], ['coffee preparation'], decisions, profile)
    const inventory = await callRoute('external-publications/index.get.ts', { user: owner })
    const publication = inventory.find((entry: { id: string }) => entry.id === row.id)
    expect(publication.coverage).toMatchObject([{ keyword: 'coffee preparation', angle: 'Add water temperature' }])
    expect(coveredByExternalPublication('coffee preparation', [publication], profile)).toBe(publication)
    expect(coveredByExternalPublication('coffee preparation', [publication], 'different-profile')).toBeUndefined()
    vi.stubGlobal('extractKnowledgeUrl', async () => ({
      title: 'Article updated',
      content: 'Changed context',
      mimeType: 'text/html',
    }))
    await callRoute('external-publications/index.post.ts', {
      user: owner,
      body: { url: row.url, language: row.language },
    })
    await saveExternalCoverage(site, [row], ['coffee preparation'], decisions, profile)
    expect((await db.externalPublication.findUniqueOrThrow({ where: { id: row.id } })).coverage).toBeNull()
  })

  it('resumes bulk imports on the original tenant, keeps partial failures, and rejects mismatched tenant requests', async () => {
    const owner = await fixtures.signIn(sourceOwner, site)
    const otherOwner = await fixtures.signIn(outsider, other)
    const urls = ['https://example.test/bulk/a', 'https://example.test/bulk/fail', 'https://example.test/bulk/b']
    const enqueue = (user: typeof owner, clientSiteId: string, pages = urls) =>
      callRoute('external-publications/import/index.post.ts', {
        user,
        body: { clientSiteId, language: 'en', urls: pages },
      })
    await expect(enqueue(otherOwner, site)).rejects.toMatchObject({ statusCode: 409 })
    const job = await enqueue(owner, site)
    expect(job).toMatchObject({ status: 'PENDING', cursor: 0, clientSiteId: site })
    await expect(enqueue(owner, site)).rejects.toMatchObject({ statusCode: 409 })
    vi.stubGlobal('extractKnowledgeUrl', async (url: string) => {
      if (url.endsWith('/fail')) throw Error('fixture read failed')
      return { title: url, content: 'Existing content' }
    })
    await Promise.all([processExternalImport(job.id), processExternalImport(job.id)])
    const state = await callRoute('external-publications/import/index.get.ts', {
      user: owner,
      query: { clientSiteId: site },
    })
    expect(state).toMatchObject({ status: 'DONE', cursor: 3, imported: 2, failedUrls: [urls[1]] })
    expect(await db.externalPublication.count({ where: { clientSiteId: other } })).toBe(0)
    expect(await db.externalPublication.count({ where: { clientSiteId: site, url: { in: urls } } })).toBe(2)
    const retry = await enqueue(owner, site, [urls[1]!])
    expect(retry.id).not.toBe(job.id)
    const stopped = await callRoute('external-publications/import/stop.post.ts', {
      user: owner,
      body: { clientSiteId: site, id: retry.id },
    })
    expect(stopped).toMatchObject({ status: 'STOPPED', cursor: 0 })
    expect(await processExternalImport(retry.id)).toBe(false)
    const restart = await enqueue(owner, site, [urls[1]!])
    expect(restart.id).not.toBe(retry.id)
    vi.stubGlobal('extractKnowledgeUrl', async () => ({ title: 'Recovered page', content: 'Existing content' }))
    await processExternalImport(restart.id)
    expect(await externalImportView(site)).toMatchObject({ status: 'DONE', imported: 1, failedUrls: [] })
  })

  it('does not store a page when the tenant stops its import during extraction', async () => {
    const url = 'https://example.test/bulk/late'
    const job = await enqueueExternalImport(site, 'en', [url])
    let release!: (page: { title: string; content: string }) => void
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    vi.stubGlobal(
      'extractKnowledgeUrl',
      () =>
        new Promise((resolve) => {
          release = resolve
          entered()
        }),
    )
    const worker = processExternalImport(job.id)
    await started
    await stopExternalImport(site, job.id)
    release({ title: 'Late result', content: 'Page content' })
    await worker
    expect(await externalImportView(site)).toMatchObject({ status: 'STOPPED', cursor: 0 })
    expect(await db.externalPublication.count({ where: { clientSiteId: site, url } })).toBe(0)
  })

  it('explicitly assesses current plan topics against external excerpts with the existing metered classifier', async () => {
    const owner = await fixtures.signIn(sourceOwner, site)
    const otherOwner = await fixtures.signIn(outsider, other)
    const profile = planProfile(await db.clientSite.findUniqueOrThrow({ where: { id: site } }))
    await db.keywordCluster.create({
      data: {
        clientSiteId: site,
        keyword: 'Coffee extraction',
        keywords: [],
        intent: 'informational',
        questions: [],
        opportunity: {
          profile,
          reason: 'Reader need',
          angle: 'Compare brewing methods',
          articleFit: 'strong',
          specificity: 'focused',
          evidence: 'metrics',
          organic: [],
          checkedAt: new Date().toISOString(),
        },
      },
    })
    const assess = vi.fn(async () => ({
      covered: [{ index: 0, article: 0 }],
      expansions: [{ index: 0, article: 0, angle: 'Add a comparison table', reason: 'Possible extension' }],
      accepted: [],
      rejected: [],
    }))
    vi.stubGlobal('assessOpportunities', assess)
    vi.stubGlobal('withAiSpend', (_site: string, run: () => unknown) => run())
    vi.stubGlobal('ensureMinAccountAge', async () => undefined)
    await expect(
      callRoute('external-publications/assess.post.ts', { user: otherOwner, body: { clientSiteId: site } }),
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(assess).not.toHaveBeenCalled()
    expect(
      await callRoute('external-publications/assess.post.ts', { user: owner, body: { clientSiteId: site } }),
    ).toEqual({ assessed: 1 })
    expect(assess).toHaveBeenCalledOnce()
    const rows = await callRoute('external-publications/index.get.ts', { user: owner })
    expect(rows.flatMap((row: { coverage: unknown[] }) => row.coverage)).toContainEqual(
      expect.objectContaining({ keyword: 'Coffee extraction', angle: 'Add a comparison table' }),
    )
  })

  it('retains exact fact-check revisions, hides company reports from other editors, and does not save unsaved input', async () => {
    await db.tenantMembership.updateMany({
      where: { clientSiteId: site, userId: writer },
      data: { scopes: ['ARTICLE_WRITE', 'AI_USE'] },
    })
    const id = randomUUID()
    const body = {
      title: 'Catalog price',
      excerpt: null,
      content: '<p>Our coffee grinder costs 1490 CZK.</p>',
      sources: [],
      language: 'en' as const,
    }
    await db.article.create({ data: { id, slug: id, clientSiteId: site, userId: writer, ...body } })
    const owner = await fixtures.signIn(sourceOwner, site)
    const editor = await fixtures.signIn(writer, site)
    const foreign = await fixtures.signIn(outsider, other)
    const company = {
      index: 0,
      url: '',
      title: 'Private catalog',
      status: 'ready' as const,
      knowledge: { sourceId: randomUUID(), version: 1, asOf: null, product: null },
    }
    const baseReport = {
      analyzedAt: new Date().toISOString(),
      claims: [],
      sources: [],
      counts: {
        total: 0,
        supported: 0,
        partial: 0,
        contradicted: 0,
        unsupported: 0,
        unverifiable: 0,
        problematic: 0,
      },
    }
    vi.stubGlobal('ensureMinAccountAge', async () => undefined)
    vi.stubGlobal('inspectFactCheckSources', async () => [])
    vi.stubGlobal('limitFactCheckSources', (sources: unknown[]) => sources)
    vi.stubGlobal('withAiSpend', (_tenant: string, run: () => unknown) => run())
    vi.stubGlobal('retrieveKnowledge', async () => ({ evidence: [company], tokens: 10 }))
    vi.stubGlobal('recordAiUsage', async () => undefined)
    vi.stubGlobal('runArticleFactCheck', async (_input: unknown, sources: unknown[]) => ({
      result: { ...baseReport, sources },
      usage: { totalTokens: 10 },
    }))
    const run = (user: typeof owner, payload = body, editVersion = 0) =>
      callRoute('articles/fact-check.post.ts', {
        user,
        body: { ...payload, revision: { articleId: id, editVersion } },
      })
    const history = (user: typeof owner, reportId?: string) =>
      callRoute('articles/[id]/fact-check-history.get.ts', {
        user,
        params: { id },
        ...(reportId ? { query: { reportId } } : {}),
      })
    const checked = await run(owner)
    expect(checked.saved).toMatchObject({ editVersion: 0 })
    expect((await history(editor)).entries).toEqual([])
    await expect(history(editor, checked.saved.id)).rejects.toMatchObject({ statusCode: 404 })
    await expect(history(foreign)).rejects.toMatchObject({ statusCode: 403 })
    const publicCheck = await run(editor)
    expect(publicCheck.saved?.id).toBeTruthy()
    expect((await history(editor)).report.saved.id).toBe(publicCheck.saved.id)
    const unsaved = await run(owner, { ...body, title: 'Not the saved title' })
    expect(unsaved.saved).toBeNull()
    expect(await db.articleFactCheck.count({ where: { articleId: id } })).toBe(2)
    // An edit during a completed provider request keeps the evidence on the revision it reviewed.
    vi.stubGlobal('runArticleFactCheck', async () => {
      await db.article.update({ where: { id }, data: { title: 'New revision' } })
      return {
        result: { ...baseReport, analyzedAt: new Date().toISOString(), sources: [company] },
        usage: { totalTokens: 10 },
      }
    })
    const raced = await run(owner)
    expect(raced.saved.editVersion).toBe(0)
    expect((await db.article.findUniqueOrThrow({ where: { id } })).editVersion).toBe(1)
    expect((await history(owner, checked.saved.id)).report.saved.editVersion).toBe(0)
    expect((await history(owner)).entries).toHaveLength(3)
  })

  it('reports two completed periods, with missing tracking distinguished from zero', async () => {
    const now = new Date()
    now.setUTCHours(0, 0, 0, 0)
    const within = new Date(now.getTime() - 3 * 86_400_000)
    await db.article.create({
      data: {
        clientSiteId: site,
        userId: writer,
        language: 'en',
        slug: randomUUID(),
        title: 'Published during report',
        content: '<p>Body</p>',
        createdAt: within,
        publishedAt: within,
        status: 'published',
      },
    })
    await db.article.create({
      data: {
        clientSiteId: site,
        userId: writer,
        language: 'en',
        slug: randomUUID(),
        title: 'Archived after publication',
        content: '<p>Body</p>',
        createdAt: within,
        publishedAt: within,
        status: 'archived',
      },
    })
    await db.articleGenerationSession.create({
      data: {
        clientSiteId: site,
        userId: writer,
        attemptId: randomUUID(),
        articleOperationId: randomUUID(),
        prompt: 'Fixture',
        options: {},
        checkpoints: {},
        status: 'RESTORED',
        charged: true,
        completedAt: within,
        generatedWordCount: 500,
      },
    })
    const result = await callRoute('stats/monthly-report.get.ts', { user: await fixtures.signIn(sourceOwner, site) })
    expect(result.current).toMatchObject({
      published: 2,
      created: 2,
      views: null,
      search: null,
      generations: 1,
      articlesSpent: 0,
      estimatedMinutes: expect.any(Number),
    })
    expect(result.previous).toMatchObject({ published: 0, views: null, search: null })
    expect(result.previous.to).toBe(result.current.from)
    await expect(
      callRoute('stats/monthly-report.get.ts', { user: await fixtures.signIn(writer, site) }),
    ).rejects.toMatchObject({ statusCode: 403 })
    const foreign = await callRoute('stats/monthly-report.get.ts', { user: await fixtures.signIn(outsider, other) })
    expect(foreign.current.published).toBe(0)
    const publishedArticle = await db.article.findFirstOrThrow({
      where: { clientSiteId: site, status: 'published' },
      select: { slug: true },
    })
    await db.searchConsoleConnection.create({
      data: {
        clientSiteId: site,
        googleSubjectId: 'fixture',
        propertyUrl: 'sc-domain:example.test',
        encryptedRefreshToken: 'fixture-only',
        grantedScopes: [],
        status: 'CONNECTED',
      },
    })
    await db.searchConsoleMetric.createMany({
      data: [
        {
          clientSiteId: site,
          propertyUrl: 'sc-domain:example.test',
          date: within,
          page: `https://example.test/en/articles/${publishedArticle.slug}`,
          query: 'coffee',
          clicks: 4,
          impressions: 20,
        },
        {
          clientSiteId: site,
          propertyUrl: 'sc-domain:example.test',
          date: within,
          page: 'https://example.test/shop',
          query: 'shop',
          clicks: 50,
          impressions: 100,
        },
      ],
    })
    const search = await callRoute('stats/monthly-report.get.ts', { user: await fixtures.signIn(sourceOwner, site) })
    expect(search.current.search).toMatchObject({ clicks: 4, impressions: 20 })
  })

  it('detects source and catalog changes without another provider call', async () => {
    const id = randomUUID()
    const productId = randomUUID()
    const asOf = new Date('2026-12-01T12:00:00Z')
    await db.knowledgeSource.create({
      data: {
        id,
        clientSiteId: site,
        kind: 'FEED',
        status: 'INDEXED',
        title: 'Catalog',
        content: '',
        contentHash: 'a'.repeat(64),
        validAsOf: asOf,
        language: 'en',
      },
    })
    await db.knowledgeProduct.create({
      data: {
        id: productId,
        sourceId: id,
        clientSiteId: site,
        externalId: 'coffee',
        name: 'Grinder',
        url: 'https://example.test/grinder',
        price: 1490,
        currency: 'CZK',
        availability: 'IN_STOCK',
      },
    })
    const snapshots = {
      sources: [
        {
          sourceId: id,
          version: 1,
          asOf: asOf.toISOString(),
          product: { id: productId, price: '1490.00', currency: 'CZK', availability: 'IN_STOCK' },
        },
      ],
    }
    const check = async (user: string, tenant: string) =>
      callRoute('articles/fact-check-freshness.post.ts', {
        user: await fixtures.signIn(user, tenant),
        body: snapshots,
      })
    expect(await check(sourceOwner, site)).toMatchObject([{ changed: false, currentProduct: { currency: 'CZK' } }])
    await db.knowledgeProduct.update({ where: { id: productId }, data: { price: 1590 } })
    expect(await check(sourceOwner, site)).toMatchObject([{ changed: true, currentProduct: { id: productId } }])
    expect(await check(outsider, other)).toEqual([{ changed: true, currentProduct: null }])
    await expect(check(writer, site)).rejects.toMatchObject({ statusCode: 403 })
  })
})
