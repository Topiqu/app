import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../helpers/nitroImports'

await stubNitroImports(import('../../server/utils/articleViewerAccess'), 'publicArticleWhere')
await stubNitroImports(import('../../server/utils/externalApi'), 'externalArticleSelect')

const v1 = await import('../../server/utils/externalApiV1')
const generations = await import('../../server/utils/apiGenerations')

const key = (scopes: string[]) => ({ id: 'key-1', clientSiteId: 'site-1', scopes, createdById: 'user-1', plan: 'PRO' })

const stubRoute = (input: unknown, scopes: string[]) => {
  const calls = {
    createArticle: vi.fn().mockResolvedValue({ id: 'article-1', status: 'draft' }),
    updateArticle: vi.fn().mockResolvedValue({ success: true, editVersion: 4 }),
    actAsApiKeyMember: vi.fn().mockResolvedValue({ id: 'user-1' }),
    logApiAction: vi.fn().mockResolvedValue(undefined),
    setResponseStatus: vi.fn(),
    setResponseHeader: vi.fn(),
    requireTenantScope: vi.fn().mockResolvedValue({}),
  }
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireApiKey', async () => ({ key: key(scopes) }))
  vi.stubGlobal('readValidatedBody', async (_event: unknown, parse: (value: unknown) => unknown) => parse(input))
  vi.stubGlobal('getRouterParam', () => 'article-1')
  vi.stubGlobal('withIdempotency', (_e: unknown, _k: unknown, _b: unknown, run: () => unknown) => run())
  vi.stubGlobal('loadOwnedArticleV1', async (_site: string, id: string) => ({ id }))
  vi.stubGlobal('resolveTagSlugs', async (_site: string, slugs?: string[]) => slugs?.map((slug) => `id-${slug}`))
  for (const name of ['apiArticleCreateSchema', 'apiArticleUpdateSchema', 'apiGenerationSchema'] as const)
    vi.stubGlobal(name, v1[name])
  vi.stubGlobal('requiresPublishScope', v1.requiresPublishScope)
  vi.stubGlobal('requirePublishScope', v1.requirePublishScope)
  vi.stubGlobal('coverFromMedia', v1.coverFromMedia)
  vi.stubGlobal('conditionalArticleResponse', v1.conditionalArticleResponse)
  vi.stubGlobal('getHeader', () => undefined)
  for (const [name, fn] of Object.entries(calls)) vi.stubGlobal(name, fn)
  return calls
}

afterEach(() => vi.unstubAllGlobals())

describe('GET /api/v1/articles/:id with draft access', () => {
  it('revalidates the creator and uses their policy-enhanced database', async () => {
    const calls = stubRoute({}, ['READ', 'WRITE'])
    const db = { article: {} }
    const load = vi.fn().mockResolvedValue({ id: 'article-1', revision: 'r1', status: 'draft', editVersion: 2 })
    vi.stubGlobal('loadOwnedArticleV1', load)
    vi.stubGlobal('getEnhancedPrisma', vi.fn().mockResolvedValue(db))
    const site = { id: 'site-1', domain: 'blog.test', discloseAiContent: true }
    vi.stubGlobal('requireApiKey', async () => ({ key: key(['READ', 'WRITE']), site }))
    vi.stubGlobal('getQuery', () => ({ format: 'html' }))
    vi.stubGlobal('parseExternalFormat', (await import('../../server/utils/externalApi')).parseExternalFormat)
    const route = (await import('../../server/api/v1/articles/[id].get')).default
    await expect(route({} as never)).resolves.toMatchObject({ data: { status: 'draft' } })
    expect(calls.actAsApiKeyMember).toHaveBeenCalledOnce()
    expect(calls.requireTenantScope).toHaveBeenCalledWith({}, 'ARTICLE_WRITE', 'site-1')
    expect(load).toHaveBeenCalledWith('site-1', 'article-1', { site, format: 'html' }, db)
    expect(calls.setResponseHeader).toHaveBeenCalledWith({}, 'ETag', expect.stringMatching(/^"r1-[\w-]{16}"$/))
  })

  it('answers 304 when the client already holds this revision', async () => {
    const calls = stubRoute({}, ['READ'])
    vi.stubGlobal('requireApiKey', async () => ({ key: key(['READ']), site: { id: 'site-1' } }))
    vi.stubGlobal('getQuery', () => ({}))
    vi.stubGlobal('parseExternalFormat', () => undefined)
    vi.stubGlobal('loadPublishedArticleV1', async () => ({
      id: 'article-1',
      revision: 'r7',
      url: 'https://blog.test/a',
    }))
    const route = (await import('../../server/api/v1/articles/[id].get')).default
    await expect(route({} as never)).resolves.toMatchObject({ data: { id: 'article-1' } })
    const etag = calls.setResponseHeader.mock.calls.find(([, name]) => name === 'ETag')![2] as string
    vi.stubGlobal('getHeader', () => `W/${etag}`)
    await expect(route({} as never)).resolves.toBeNull()
  })

  it('changes the ETag when a followed translation fails, although its text did not', () => {
    const tag = (translationStatus: string) => {
      const setResponseHeader = vi.fn()
      vi.stubGlobal('setResponseHeader', setResponseHeader)
      vi.stubGlobal('getHeader', () => undefined)
      v1.conditionalArticleResponse({} as never, { revision: 'r1', status: 'draft', editVersion: 1, translationStatus })
      return setResponseHeader.mock.calls[0]![2]
    }
    expect(tag('TRANSLATING')).not.toBe(tag('FAILED'))
  })

  it('refuses a language the API does not serve', async () => {
    stubRoute({}, ['READ'])
    vi.stubGlobal('requireApiKey', async () => ({ key: key(['READ']), site: { id: 'site-1' } }))
    vi.stubGlobal('getQuery', () => ({ language: 'xx' }))
    vi.stubGlobal('parseExternalFormat', () => undefined)
    const route = (await import('../../server/api/v1/articles/[id].get')).default
    await expect(route({} as never)).rejects.toMatchObject({ statusCode: 400 })
  })
})

describe('POST /api/v1/articles', () => {
  const route = async () => (await import('../../server/api/v1/articles.post')).default as (e: unknown) => unknown

  it('creates a draft through the editor path as the key member, with tags by slug', async () => {
    const calls = stubRoute({ title: 'Hello', content: '<p>Hi</p>', tags: ['seo'] }, ['READ', 'WRITE'])
    await expect((await route())({})).resolves.toEqual({ data: { id: 'article-1' } })
    expect(calls.actAsApiKeyMember).toHaveBeenCalledOnce()
    expect(calls.createArticle).toHaveBeenCalledWith(
      {},
      { title: 'Hello', content: '<p>Hi</p>', status: 'draft', tags: ['id-seo'] },
    )
    expect(calls.logApiAction).toHaveBeenCalledWith({}, expect.anything(), 'API_ARTICLE_CREATED', {
      articleId: 'article-1',
      status: 'draft',
    })
  })

  it('takes the cover from the site media library', async () => {
    const calls = stubRoute({ title: 'Hello', coverMediaId: 'media-1' }, ['READ', 'WRITE'])
    const assertTenantMedia = vi.fn().mockResolvedValue({ deliveryUrl: 'https://cdn.test/m.webp', url: 'raw' })
    vi.stubGlobal('assertTenantMedia', assertTenantMedia)
    await (
      await route()
    )({})
    expect(assertTenantMedia).toHaveBeenCalledWith('site-1', 'media-1')
    expect(calls.createArticle).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ coverMediaId: 'media-1', imageUrl: 'https://cdn.test/m.webp' }),
    )
  })

  it.each([{ status: 'published' }, { releaseAt: '2026-12-01T10:00:00Z' }])(
    'needs the PUBLISH scope to publish or schedule (%o)',
    async (extra) => {
      const calls = stubRoute({ title: 'Hello', content: '<p>Hi</p>', ...extra }, ['READ', 'WRITE'])
      await expect((await route())({})).rejects.toMatchObject({ statusCode: 403 })
      expect(calls.createArticle).not.toHaveBeenCalled()
    },
  )

  it('creates an article with its answer, key takeaways, FAQ and sources', async () => {
    const parts = {
      answer: 'Ano, ještě se dá zachránit.',
      keyTakeaways: ['Vyfoukejte potrubí hned.', 'Na jaře zkontrolujte ventily.'],
      faq: [{ question: 'Je pozdě?', answer: 'Většinou ne.' }],
      sources: ['https://www.example.cz/zazimovani'],
    }
    const calls = stubRoute({ title: 'Hello', ...parts }, ['READ', 'WRITE'])
    await (
      await route()
    )({})
    expect(calls.createArticle).toHaveBeenCalledWith({}, expect.objectContaining(parts))
  })

  it('leaves out a null FAQ on a new article, whose Json column takes no plain null', async () => {
    const calls = stubRoute({ title: 'Hello', faq: null }, ['READ', 'WRITE'])
    await (
      await route()
    )({})
    expect(calls.createArticle.mock.calls[0]![1]).not.toHaveProperty('faq')
  })

  it.each([
    ['a source that is not a web page', { sources: ['javascript:alert(1)'] }],
    ['an ftp source', { sources: ['ftp://example.cz/file'] }],
    ['more than 20 key takeaways', { keyTakeaways: Array.from({ length: 21 }, (_, i) => `Bod ${i}`) }],
    ['a question without an answer', { faq: [{ question: 'Je pozdě?', answer: ' ' }] }],
    ['an answer over 600 characters', { answer: 'x'.repeat(601) }],
  ])('rejects %s', async (_label, part) => {
    const calls = stubRoute({ title: 'Hello', ...part }, ['READ', 'WRITE'])
    await expect((await route())({})).rejects.toBeTruthy()
    expect(calls.createArticle).not.toHaveBeenCalled()
  })

  it('rejects fields the editor owns', async () => {
    const calls = stubRoute({ title: 'Hello', aiInvolvement: 'NONE', userId: 'someone' }, ['READ', 'WRITE'])
    await expect((await route())({})).rejects.toBeTruthy()
    expect(calls.createArticle).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/generations/:id', () => {
  it('checks current creator permissions before reading private generation state', async () => {
    const calls = stubRoute({}, ['READ', 'GENERATE'])
    const findFirst = vi.fn().mockResolvedValue({ id: 'gen-1' })
    vi.stubGlobal('getEnhancedPrisma', async () => ({ apiGeneration: { findFirst } }))
    vi.stubGlobal('getRouterParam', () => 'gen-1')
    vi.stubGlobal('API_GENERATION_VIEW', generations.API_GENERATION_VIEW)
    vi.stubGlobal('serializeApiGeneration', (value: unknown) => value)
    vi.stubGlobal('apiGenerationHold', generations.apiGenerationHold)
    const route = (await import('../../server/api/v1/generations/[id].get')).default
    await expect(route({} as never)).resolves.toEqual({ data: { id: 'gen-1' } })
    expect(calls.requireTenantScope).toHaveBeenCalledWith({}, 'AI_USE', 'site-1')
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'gen-1', clientSiteId: 'site-1' } }))
  })

  it('says why the check held the draft of a succeeded request', async () => {
    stubRoute({}, ['READ', 'GENERATE'])
    const findFirst = vi.fn().mockResolvedValue({ id: 'gen-1', articleId: 'article-1' })
    const article = vi.fn().mockResolvedValue({
      releaseHold: {
        reasons: ['review'],
        issues: [{ code: 'invented_detail', note: 'Remove "7 million".', key: 'k' }],
      },
    })
    vi.stubGlobal('getEnhancedPrisma', async () => ({ apiGeneration: { findFirst }, article: { findFirst: article } }))
    vi.stubGlobal('getRouterParam', () => 'gen-1')
    vi.stubGlobal('API_GENERATION_VIEW', generations.API_GENERATION_VIEW)
    vi.stubGlobal('serializeApiGeneration', (value: object, hold: unknown) => ({ ...value, hold }))
    vi.stubGlobal('apiGenerationHold', generations.apiGenerationHold)
    const route = (await import('../../server/api/v1/generations/[id].get')).default

    await expect(route({} as never)).resolves.toEqual({
      data: {
        id: 'gen-1',
        articleId: 'article-1',
        hold: { reasons: ['review'], issues: [{ code: 'invented_detail', note: 'Remove "7 million".' }] },
      },
    })
    // The article is read inside the key's own tenant, never by the ID alone.
    expect(article).toHaveBeenCalledWith({
      where: { id: 'article-1', clientSiteId: 'site-1' },
      select: { releaseHold: true },
    })
  })
})

describe('PATCH /api/v1/articles/:id', () => {
  const route = async () => (await import('../../server/api/v1/articles/[id].patch')).default as (e: unknown) => unknown
  beforeEach(() => vi.stubGlobal('prisma', { article: { findFirst: vi.fn().mockResolvedValue({ editVersion: 3 }) } }))

  it('edits against the version it just read when none is given', async () => {
    const calls = stubRoute({ title: 'New', tags: [] }, ['READ', 'WRITE'])
    vi.stubGlobal('prisma', { article: { findFirst: vi.fn().mockResolvedValue({ editVersion: 3 }) } })
    await (
      await route()
    )({})
    expect(calls.updateArticle).toHaveBeenCalledWith({}, 'article-1', {
      title: 'New',
      tagIds: [],
      expectedVersion: 3,
    })
  })

  it('passes an explicit version through, so a stale write conflicts', async () => {
    const calls = stubRoute({ content: '<p>x</p>', expectedVersion: 1 }, ['READ', 'WRITE'])
    vi.stubGlobal('prisma', { article: { findFirst: vi.fn().mockResolvedValue({ editVersion: 3 }) } })
    await (
      await route()
    )({})
    expect(calls.updateArticle).toHaveBeenCalledWith({}, 'article-1', { content: '<p>x</p>', expectedVersion: 1 })
  })

  it.each([{ status: 'draft' }, { status: 'published' }, { releaseAt: null }])(
    'needs the PUBLISH scope to change publication (%o)',
    async (body) => {
      const calls = stubRoute(body, ['READ', 'WRITE'])
      await expect((await route())({})).rejects.toMatchObject({ statusCode: 403 })
      expect(calls.updateArticle).not.toHaveBeenCalled()
    },
  )

  it('needs the PUBLISH scope to edit an article readers already see', async () => {
    const live = { article: { findFirst: vi.fn().mockResolvedValue({ editVersion: 3, status: 'published' }) } }
    const writeOnly = stubRoute({ title: 'Rewritten live' }, ['READ', 'WRITE'])
    vi.stubGlobal('prisma', live)
    await expect((await route())({})).rejects.toMatchObject({ statusCode: 403 })
    expect(writeOnly.updateArticle).not.toHaveBeenCalled()

    const publisher = stubRoute({ title: 'Rewritten live' }, ['READ', 'WRITE', 'PUBLISH'])
    vi.stubGlobal('prisma', live)
    await (
      await route()
    )({})
    expect(publisher.updateArticle).toHaveBeenCalledOnce()
  })

  it('edits or removes the answer, key takeaways, FAQ and sources through the editor path', async () => {
    const changes = { answer: null, keyTakeaways: [], faq: null, sources: ['https://www.example.cz/a'] }
    const calls = stubRoute(changes, ['READ', 'WRITE'])
    vi.stubGlobal('prisma', { article: { findFirst: vi.fn().mockResolvedValue({ editVersion: 3 }) } })
    await (
      await route()
    )({})
    expect(calls.updateArticle).toHaveBeenCalledWith({}, 'article-1', { ...changes, expectedVersion: 3 })
  })

  it('refuses an empty update', async () => {
    stubRoute({ expectedVersion: 2 }, ['READ', 'WRITE'])
    await expect((await route())({})).rejects.toBeTruthy()
  })
})

describe('POST /api/v1/articles/generate', () => {
  it('queues the request after the capacity check and points to its status', async () => {
    const calls = stubRoute({ topic: 'How to winter-proof a garden pond' }, ['READ', 'GENERATE'])
    const capacity = vi.fn().mockResolvedValue(undefined)
    const created = {
      id: 'gen-1',
      topic: 'How to winter-proof a garden pond',
      status: 'QUEUED',
      articleId: null,
      error: null,
      createdAt: new Date('2026-11-04T10:00:00Z'),
      startedAt: null,
      finishedAt: null,
    }
    const create = vi.fn().mockResolvedValue(created)
    let required: unknown
    vi.stubGlobal('withIdempotency', (_e: unknown, _k: unknown, _b: unknown, run: () => unknown, opts: unknown) => {
      required = opts
      return run()
    })
    vi.stubGlobal('assertApiGenerationCapacity', capacity)
    vi.stubGlobal('prisma', { apiGeneration: { create } })
    vi.stubGlobal('API_GENERATION_VIEW', generations.API_GENERATION_VIEW)
    vi.stubGlobal('serializeApiGeneration', generations.serializeApiGeneration)

    const route = (await import('../../server/api/v1/articles/generate.post')).default as (e: unknown) => unknown
    await expect(route({})).resolves.toEqual({
      data: expect.objectContaining({ id: 'gen-1', status: 'queued', createdAt: '2026-11-04T10:00:00.000Z' }),
    })
    expect(required).toEqual({ required: true })
    expect(calls.requireTenantScope).toHaveBeenCalledWith({}, 'AI_USE')
    expect(capacity).toHaveBeenCalledWith('site-1')
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ clientSiteId: 'site-1', apiKeyId: 'key-1' }) }),
    )
    expect(calls.setResponseHeader).toHaveBeenCalledWith({}, 'Location', '/api/v1/generations/gen-1')
  })
})

describe('generation capacity', () => {
  const stub = ({ plan = 'PRO', pending = 0, queued = 0, available = 10 } = {}) => {
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('hasAiPlan', (value: string) => value !== 'BASIC')
    vi.stubGlobal('articleQualityOf', () => 'STANDARD')
    vi.stubGlobal('articleCreditCost', () => 1)
    vi.stubGlobal('getArticleCreditWallet', async () => ({ available }))
    vi.stubGlobal('prisma', {
      clientSite: { findUniqueOrThrow: async () => ({ plan, articleQuality: 'STANDARD' }) },
      apiGeneration: {
        count: async ({ where }: { where: { status: unknown } }) =>
          typeof where.status === 'string' ? queued : pending,
      },
    })
  }

  it('accepts a request the wallet can pay for', async () => {
    stub()
    await expect(generations.assertApiGenerationCapacity('site-1')).resolves.toBeUndefined()
  })

  it('refuses without an AI plan', async () => {
    stub({ plan: 'BASIC' })
    await expect(generations.assertApiGenerationCapacity('site-1')).rejects.toMatchObject({ statusCode: 403 })
  })

  it('caps the queue per site', async () => {
    stub({ pending: generations.MAX_PENDING_API_GENERATIONS })
    await expect(generations.assertApiGenerationCapacity('site-1')).rejects.toMatchObject({ statusCode: 429 })
  })

  it('counts queued requests as already spent', async () => {
    stub({ pending: 2, queued: 2, available: 2 })
    await expect(generations.assertApiGenerationCapacity('site-1')).rejects.toMatchObject({
      statusCode: 402,
      data: { required: 3, available: 2 },
    })
  })
})

describe('publish scope rules', () => {
  it('lets a draft be created or edited with WRITE alone', () => {
    expect(v1.requiresPublishScope({ status: 'draft' }, false)).toBe(false)
    expect(v1.requiresPublishScope({}, true)).toBe(false)
  })

  it('treats publishing, unpublishing and scheduling as PUBLISH', () => {
    expect(v1.requiresPublishScope({ status: 'published' }, false)).toBe(true)
    expect(v1.requiresPublishScope({ releaseAt: '2026-12-01T10:00:00Z' }, false)).toBe(true)
    expect(v1.requiresPublishScope({ status: 'draft' }, true)).toBe(true)
    expect(v1.requiresPublishScope({ releaseAt: null }, true)).toBe(true)
  })
})
