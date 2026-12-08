// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { embed, embedMany, generateText } from 'ai'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDatabaseClient } from '../../../server/utils/database'
import { aiEmbeddingModelId } from '../../../server/utils/ai/modelRegistry'
import { indexKnowledgeSource, toPgVector } from '../../../server/utils/knowledge/indexing'
import { knowledgeSearchTerms, retrieveKnowledge, searchKnowledge } from '../../../server/utils/knowledge/retrieve'

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  embed: vi.fn(),
  embedMany: vi.fn(),
  generateText: vi.fn(),
}))

const url = process.env.TEST_DATABASE_URL
const enabled = !!url && /test/i.test(new URL(url).pathname) && url !== process.env.DATABASE_URL
const db = enabled ? createDatabaseClient(url) : null
const sites: string[] = []
const reportCaughtError = vi.fn()

const axis = (index: number) => Array.from({ length: 1536 }, (_, position) => (position === index ? 1 : 0))

const tenant = async () => {
  const id = randomUUID()
  sites.push(id)
  const feature = await db!.feature.upsert({
    where: { code: 'AI' },
    create: { code: 'AI', name: 'AI', priceMonthly: 0 },
    update: {},
  })
  await db!.clientSite.create({
    data: {
      id,
      name: `knowledge-${id}`,
      domain: `${id}.test`,
      plan: 'PRO',
      features: { create: { featureId: feature.id, isActive: true, billingLockedUntil: new Date() } },
    },
  })
  return id
}

const indexedSource = async (clientSiteId: string, content: string, vector: number[], extra: object = {}) => {
  const source = await db!.knowledgeSource.create({
    data: {
      clientSiteId,
      kind: 'NOTE',
      title: 'Note',
      content,
      contentHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
      ...extra,
    },
  })
  vi.mocked(embedMany).mockResolvedValueOnce({ embeddings: [vector], usage: { tokens: 5 } } as never)
  await indexKnowledgeSource(source.id)
  return source.id
}

/** An indexed source with one chunk per entry, written directly so a corpus of hundreds stays fast. */
const chunkedSource = async (
  clientSiteId: string,
  chunks: string[],
  embeddingModel = aiEmbeddingModelId('knowledge'),
) => {
  const source = await db!.knowledgeSource.create({
    data: {
      clientSiteId,
      kind: 'NOTE',
      title: 'Corpus',
      content: chunks.join('\n'),
      contentHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
      status: 'INDEXED',
      embeddingModel,
    },
  })
  await db!.$executeRaw`
    INSERT INTO "KnowledgeChunk" ("id", "sourceId", "clientSiteId", "version", "ordinal", "content", "embedding")
    SELECT gen_random_uuid()::text, ${source.id}, ${clientSiteId}, 1, t.ordinal, t.content, ${toPgVector(axis(1))}::vector
    FROM unnest(${chunks.map((_, index) => index)}::int[], ${chunks}::text[]) AS t(ordinal, content)`
  return source.id
}

const lexicalHits = async (clientSiteId: string, query: string) =>
  (await searchKnowledge(clientSiteId, axis(0), knowledgeSearchTerms(query)))
    .filter((candidate) => candidate.lexicalRank !== null)
    .map((candidate) => candidate.content)

describe.skipIf(!enabled)('knowledge retrieval on PostgreSQL', () => {
  beforeAll(() => {
    vi.stubGlobal('prisma', db)
    vi.stubGlobal('aiModel', () => 'test-model')
    vi.stubGlobal('aiEmbeddingModel', () => 'test-embedding')
    vi.stubGlobal('logAction', vi.fn())
    vi.stubGlobal('reportCaughtError', reportCaughtError)
    vi.stubGlobal('recordAiUsage', vi.fn())
  })
  afterAll(async () => {
    await db?.clientSite.deleteMany({ where: { id: { in: sites } } })
    await db?.$disconnect()
    vi.unstubAllGlobals()
  })
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(embed).mockResolvedValue({ embedding: axis(0), usage: { tokens: 3 } } as never)
    vi.mocked(generateText).mockImplementation((async ({ prompt }: { prompt: string }) => ({
      output: { relevant: JSON.parse(prompt).excerpts.map((excerpt: { id: string }) => excerpt.id) },
      usage: { totalTokens: 7 },
    })) as never)
  })

  it('never returns another tenant’s chunks, even with an identical embedding', async () => {
    const [mine, theirs] = [await tenant(), await tenant()]
    await indexedSource(mine, 'Our customers leave manual WordPress approval, which takes two hours a week.', axis(0))
    await indexedSource(theirs, 'Competitor secret: their churn doubled last quarter, confidential.', axis(0))

    const result = await retrieveKnowledge(mine, 'content operations approval')

    expect(result.brief).toContain('WordPress approval')
    expect(result.brief).not.toContain('Competitor secret')
    expect(result.used).toHaveLength(1)
    expect(result.tokens).toBe(10)
  })

  it('ignores sources switched off, mid-reindex or unrelated to the topic', async () => {
    const site = await tenant()
    await indexedSource(site, 'Pricing starts at 29 USD per month for the Pro plan.', axis(0))
    const disabled = await indexedSource(site, 'Disabled source that must stay out of articles.', axis(0))
    await db!.knowledgeSource.update({ where: { id: disabled }, data: { useInArticles: false } })
    const edited = await indexedSource(site, 'Old wording of an edited note, awaiting reindex.', axis(0))
    await db!.knowledgeSource.update({ where: { id: edited }, data: { version: 2, status: 'PENDING' } })
    await indexedSource(site, 'Office dog policy and parking rules for the Prague office.', axis(1))

    const candidates = await searchKnowledge(site, axis(0), ['pricing'])
    expect(candidates.map((candidate) => candidate.content)).toEqual([
      expect.stringContaining('Pricing starts at 29 USD'),
      expect.stringContaining('Office dog policy'),
    ])

    const result = await retrieveKnowledge(site, 'pricing')
    expect(result.brief).toContain('Pricing starts at 29 USD')
    expect(result.brief).not.toMatch(/Disabled source|Old wording|Office dog/)
  })

  it('keeps an exact full-text match whose embedding is unrelated', async () => {
    const site = await tenant()
    await indexedSource(site, 'The Growthplus plan includes forty articles a month.', axis(1))
    await indexedSource(site, 'Office dog policy and parking rules for the Prague office.', axis(2))

    const result = await retrieveKnowledge(site, 'Growthplus')
    expect(result.brief).toContain('Growthplus plan')
    expect(result.brief).not.toContain('Office dog')
  })

  it('folds query terms exactly like the index, whichever side carries the accent', async () => {
    const site = await tenant()
    await chunkedSource(site, [
      'Cena planu Pro to 199 złotych miesięcznie.',
      'Lieferung in jede Strasse innerhalb von 48 Stunden.',
    ])

    expect(await lexicalHits(site, 'zlotych')).toEqual([expect.stringContaining('złotych')])
    expect(await lexicalHits(site, 'złotych')).toEqual([expect.stringContaining('złotych')])
    expect(await lexicalHits(site, 'Straße')).toEqual([expect.stringContaining('Strasse')])
  })

  it('drops terms most of the corpus shares, keeping the rare one', async () => {
    const site = await tenant()
    await chunkedSource(site, [
      ...Array.from({ length: 60 }, (_, index) => `Topiqu blog note number ${index} about publishing.`),
      'Topiqu retired the legacy plan GRWPLS on its blog in March.',
    ])

    const hits = await lexicalHits(site, 'Topiqu GRWPLS')
    expect(hits).toEqual([expect.stringContaining('GRWPLS')])
  })

  it('keeps the rarest term when every term is common', async () => {
    const site = await tenant()
    await chunkedSource(site, [
      ...Array.from({ length: 40 }, (_, index) => `Topiqu blog note ${index}.`),
      ...Array.from({ length: 30 }, (_, index) => `Topiqu changelog entry ${index}.`),
    ])

    const hits = await lexicalHits(site, 'Topiqu changelog')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((content) => content.includes('changelog'))).toBe(true)
  })

  it('filters nothing in a small corpus, where shares are too coarse', async () => {
    const site = await tenant()
    await chunkedSource(
      site,
      Array.from({ length: 10 }, (_, index) => `Topiqu note ${index}.`),
    )

    expect(await lexicalHits(site, 'Topiqu')).toHaveLength(10)
  })

  it('never compares vectors from a different embedding model', async () => {
    const site = await tenant()
    await chunkedSource(site, ['Pricing written by a retired embedding model.'], 'retired-embedding-model')

    expect(await searchKnowledge(site, axis(1), ['pricing'])).toEqual([])
  })

  it('counts real usage but not playground queries', async () => {
    const site = await tenant()
    const id = await indexedSource(site, 'Approval workflows take two hours a week for most customers.', axis(0))

    await retrieveKnowledge(site, 'approvals', { track: false })
    expect(await db!.knowledgeSource.findUnique({ where: { id }, select: { usageCount: true } })).toEqual({
      usageCount: 0,
    })

    await retrieveKnowledge(site, 'approvals')
    const tracked = await db!.knowledgeSource.findUnique({
      where: { id },
      select: { usageCount: true, lastUsedAt: true },
    })
    expect(tracked?.usageCount).toBe(1)
    expect(tracked?.lastUsedAt).toBeInstanceOf(Date)
  })

  it('caps the relevance gate’s answer instead of rejecting a longer one', async () => {
    const site = await tenant()
    for (let index = 0; index < 14; index++) await indexedSource(site, `Heat pump fact number ${index}.`, axis(0))

    const result = await retrieveKnowledge(site, 'heat pump')
    expect(result.used).toHaveLength(12)
  })

  it('keeps the closest excerpts when the relevance gate fails', async () => {
    const site = await tenant()
    for (let index = 0; index < 6; index++) await indexedSource(site, `Radiator finding number ${index}.`, axis(0))
    vi.mocked(generateText).mockRejectedValueOnce(new Error('No object generated: response did not match schema.'))

    const result = await retrieveKnowledge(site, 'radiator')
    expect(result.used).toHaveLength(4)
    expect(result.brief).toContain('Radiator finding number')
    expect(reportCaughtError).toHaveBeenCalledWith(
      'Knowledge relevance gate failed, using the closest excerpts',
      expect.any(Error),
      { clientSiteId: site },
    )
  })

  it('finds a product the assignment names in the catalogue, though no excerpt of it was shortlisted', async () => {
    const site = await tenant()
    const feed = await db!.knowledgeSource.create({
      data: {
        clientSiteId: site,
        kind: 'FEED',
        title: 'shop.test',
        content: '',
        contentHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
        sourceUrl: 'https://shop.test/feed.xml',
        language: 'cs',
        status: 'INDEXED',
        embeddingModel: aiEmbeddingModelId('knowledge'),
      },
    })
    const products = await Promise.all(
      [
        ['bow', 'Dřevěný motýlek Dolor, pánský', 'IN_STOCK'],
        ['braces', 'Kožené šle Dolor Suspenders', 'IN_STOCK'],
        ['sold', 'Dřevěný motýlek Corra, pánský', 'OUT_OF_STOCK'],
      ].map(([externalId, name, availability]) =>
        db!.knowledgeProduct.create({
          data: {
            sourceId: feed.id,
            clientSiteId: site,
            externalId: externalId!,
            name: name!,
            brand: 'BeWooden',
            url: `https://shop.test/${externalId}`,
            price: 1299,
            currency: 'CZK',
            availability: availability as 'IN_STOCK',
          },
        }),
      ),
    )
    // Orthogonal to the query and without the name in the text: neither search branch can find them.
    for (const product of products)
      await db!.$executeRaw`
        INSERT INTO "KnowledgeChunk" ("id", "sourceId", "clientSiteId", "version", "ordinal", "content", "embedding", "productId")
        VALUES (gen_random_uuid()::text, ${feed.id}, ${site}, 1, 0, 'Elegantní doplněk.', ${toPgVector(axis(1))}::vector, ${product.id})`

    const result = await retrieveKnowledge(site, 'Napiš, ke kterému obleku se hodí motýlek Dolor a motýlek Corra.', {
      language: 'cs',
    })
    expect(result.linkTargets).toEqual([
      {
        url: 'https://shop.test/bow',
        title: 'Dřevěný motýlek Dolor, pánský',
        productId: products[0]!.id,
        named: 'Dolor',
      },
    ])
    expect(result.brief).toContain('NAMED IN THE BRIEF')
    expect(result.brief).toContain('Elegantní doplněk.')
    expect(generateText).not.toHaveBeenCalled()
    // Another language's article never gets this feed's products.
    expect(
      (await retrieveKnowledge(site, 'Write about the motýlek Dolor bow tie.', { language: 'en' })).brief,
    ).toBeNull()
  })

  it('searches an assignment once more per thing it asks and offers every page found as a link', async () => {
    const site = await tenant()
    const page = (name: string) => ({
      kind: 'URL' as const,
      title: name,
      publicUrl: `https://shop.test/${name}`,
      sourceUrl: `https://shop.test/${name}`,
    })
    // Each page on its own axis: the assignment as a whole reaches the first, its two questions the others.
    await indexedSource(site, 'Boards shrink in dry winters and open up.', axis(0), page('gaps'))
    await indexedSource(site, 'Raise the water temperature by two degrees a day.', axis(1), page('heating'))
    await indexedSource(site, 'Hold the room at forty to sixty percent humidity.', axis(2), page('humidity'))
    const gate = (dropped: string) =>
      (async ({ prompt }: { prompt: string }) => {
        const input = JSON.parse(prompt)
        return 'assignment' in input
          ? { output: { queries: ['slow start', 'winter air'] }, usage: { totalTokens: 5 } }
          : {
              output: {
                relevant: input.excerpts
                  .filter((excerpt: { source: string }) => excerpt.source !== dropped)
                  .map((excerpt: { id: string }) => excerpt.id),
              },
              usage: { totalTokens: 7 },
            }
      }) as never
    vi.mocked(generateText).mockImplementation(gate('humidity'))

    const whole = await retrieveKnowledge(site, 'cracks')
    expect(whole.linkTargets.map((target) => target.url)).toEqual(['https://shop.test/gaps'])
    expect(embedMany).toHaveBeenCalledTimes(3)

    vi.mocked(embedMany).mockResolvedValueOnce({ embeddings: [axis(1), axis(2)], usage: { tokens: 4 } } as never)
    const asked = await retrieveKnowledge(site, 'cracks', { assignment: true })
    expect(vi.mocked(embedMany).mock.lastCall?.[0]).toMatchObject({ values: ['slow start', 'winter air'] })
    expect(asked.brief).toContain('Boards shrink')
    expect(asked.brief).toContain('two degrees a day')
    expect(asked.brief).not.toContain('sixty percent')
    // The page the gate left out is still one the article may link.
    expect(asked.linkTargets.map((target) => target.url)).toEqual([
      'https://shop.test/gaps',
      'https://shop.test/heating',
      'https://shop.test/humidity',
    ])
    expect(asked.tokens).toBe(3 + 5 + 4 + 7)
  })

  it('searches the assignment as a whole when its questions cannot be listed', async () => {
    const site = await tenant()
    await indexedSource(site, 'Boards shrink in dry winters and open up.', axis(0))
    vi.mocked(generateText).mockImplementation((async ({ prompt }: { prompt: string }) => {
      const input = JSON.parse(prompt)
      if ('assignment' in input) throw new Error('No object generated')
      return {
        output: { relevant: input.excerpts.map((excerpt: { id: string }) => excerpt.id) },
        usage: { totalTokens: 7 },
      }
    }) as never)

    const result = await retrieveKnowledge(site, 'cracks', { assignment: true })

    expect(result.brief).toContain('Boards shrink')
    expect(reportCaughtError).toHaveBeenCalledWith(
      'Assignment queries failed, searching the assignment as a whole',
      expect.any(Error),
      { clientSiteId: site },
    )
  })

  it('skips the model call entirely when the tenant has nothing indexed', async () => {
    const result = await retrieveKnowledge(await tenant(), 'anything')
    expect(result).toEqual({ brief: null, publicUrls: [], linkTargets: [], pages: [], used: [], names: [], tokens: 0 })
    expect(embed).not.toHaveBeenCalled()
  })

  it('replaces a source’s chunks atomically when it is reindexed', async () => {
    const site = await tenant()
    const id = await indexedSource(site, 'First version of the positioning statement for Topiqu.', axis(0))
    await db!.knowledgeSource.update({
      where: { id },
      data: { content: 'Second version of the positioning statement for Topiqu.', version: 2, status: 'PENDING' },
    })
    vi.mocked(embedMany).mockResolvedValueOnce({ embeddings: [axis(0)], usage: { tokens: 5 } } as never)
    await indexKnowledgeSource(id)

    const candidates = await searchKnowledge(site, axis(0), [])
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({ version: 2, content: expect.stringContaining('Second version') })
  })
})
