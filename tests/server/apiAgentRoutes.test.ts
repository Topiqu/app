// @vitest-environment node
import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const voiceProfileFor = vi.fn()
vi.mock('../../server/utils/ai/voiceProfile', () => ({ voiceProfileFor }))

const key = (scopes: string[], plan = 'PRO') => ({
  id: 'key-1',
  clientSiteId: 'site-1',
  scopes,
  createdById: 'user-1',
  plan,
})
const db = {
  clientSite: { findFirst: vi.fn() },
  $queryRaw: vi.fn(),
  aiVisibilityPrompt: { findMany: vi.fn() },
  aiVisibilityRun: { findMany: vi.fn() },
}
const requireApiKey = vi.fn()
const requireTenantScope = vi.fn()
const retrieveKnowledge = vi.fn()
const consumeRateLimit = vi.fn()
const apiKeyCreatorHolds = vi.fn()
let query: Record<string, unknown> = {}

const route = async (file: string) =>
  ((await import(`../../server/api/v1/${file}`)) as { default: (event: unknown) => Promise<{ data: any }> }).default

beforeEach(() => {
  vi.clearAllMocks()
  query = {}
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('setResponseHeader', vi.fn())
  vi.stubGlobal('requireApiKey', requireApiKey)
  vi.stubGlobal('actAsApiKeyMember', async () => ({ id: 'user-1' }))
  vi.stubGlobal('requireTenantScope', requireTenantScope)
  vi.stubGlobal('getEnhancedPrisma', async () => db)
  vi.stubGlobal('getValidatedQuery', async (_event: unknown, parse: (value: unknown) => unknown) => parse(query))
  vi.stubGlobal('retrieveKnowledge', retrieveKnowledge)
  vi.stubGlobal('consumeRateLimit', consumeRateLimit)
  vi.stubGlobal('apiKeyCreatorHolds', apiKeyCreatorHolds)
  apiKeyCreatorHolds.mockResolvedValue(true)
  consumeRateLimit.mockResolvedValue(true)
  vi.stubGlobal('LANGUAGE_OPTIONS', ['en', 'cs', 'de'])
  requireApiKey.mockImplementation(async (_event: unknown, scope: string) => ({
    key: key(['READ', scope]),
    site: { id: 'site-1', language: 'cs' },
  }))
})
afterEach(() => vi.unstubAllGlobals())

const tenantScopes = () => requireTenantScope.mock.calls.map((call) => [call[1], call[2]])

describe('GET /api/v1/context', () => {
  const site = {
    id: 'site-1',
    name: 'My-Chilli',
    domain: 'blog.my-chilli.cz',
    websiteUrl: 'https://www.my-chilli.cz',
    language: 'cs',
    focus: 'Chilli omáčky',
    audience: null,
    keywords: ['chilli'],
    aiToneOfVoice: 'Hovorově',
    voiceProfile: { secret: 'raw row' },
    voiceProfileAt: null,
  }

  it('gives the writer’s view of the publisher to a key that may generate, as its member', async () => {
    db.clientSite.findFirst.mockResolvedValue(site)
    voiceProfileFor.mockResolvedValue({
      samples: [{ text: 'Jsme dva kámoši.', source: 'O nás' }],
      address: 'INFORMAL',
      register: 'COLLOQUIAL',
      speaker: 'WE',
      ownWords: ['omajda'],
      edited: true,
    })
    const { data } = await (await route('context.get'))({})

    expect(requireApiKey).toHaveBeenCalledWith({}, 'GENERATE')
    expect(tenantScopes()).toEqual([
      ['AI_USE', 'site-1'],
      ['ARTICLE_WRITE', 'site-1'],
    ])
    expect(db.clientSite.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'site-1' } }))
    expect(data).toEqual({
      name: 'My-Chilli',
      domain: 'blog.my-chilli.cz',
      websiteUrl: 'https://www.my-chilli.cz',
      language: 'cs',
      focus: 'Chilli omáčky',
      audience: null,
      keywords: ['chilli'],
      toneOfVoice: 'Hovorově',
      voice: {
        samples: [{ text: 'Jsme dva kámoši.', source: 'O nás' }],
        address: 'INFORMAL',
        register: 'COLLOQUIAL',
        speaker: 'WE',
        ownWords: ['omajda'],
      },
    })
  })

  it('has no voice for a site without one', async () => {
    db.clientSite.findFirst.mockResolvedValue(site)
    voiceProfileFor.mockResolvedValue(null)
    expect((await (await route('context.get'))({})).data.voice).toBeNull()
  })

  it('stops before reading anything when the member may not use the AI', async () => {
    requireTenantScope.mockRejectedValueOnce(createError({ statusCode: 403, message: 'Missing scope' }))
    await expect((await route('context.get'))({})).rejects.toMatchObject({ statusCode: 403 })
    expect(db.clientSite.findFirst).not.toHaveBeenCalled()
    expect(voiceProfileFor).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/knowledge', () => {
  beforeEach(() =>
    retrieveKnowledge.mockResolvedValue({
      brief: 'Smoked Peppers: 199 Kč',
      linkTargets: [
        { url: 'https://shop/smoked', title: 'Smoked Peppers', productId: 'p1' },
        { url: 'https://shop/o-nas', title: 'O nás', productId: null },
      ],
      names: ['Smoked Peppers', 'O nás'],
      used: [{ sourceId: 'internal', chunkIds: ['c1'] }],
      shortlist: [{ excerpt: 'internal' }],
    }),
  )

  it('searches the key’s own site in the site language without counting it as use', async () => {
    query = { query: '  uzená omáčka ' }
    const { data } = await (await route('knowledge.get'))({})

    expect(requireApiKey).toHaveBeenCalledWith({}, 'GENERATE')
    expect(retrieveKnowledge).toHaveBeenCalledWith('site-1', 'uzená omáčka', { track: false, language: 'cs' })
    expect(data).toEqual({
      brief: 'Smoked Peppers: 199 Kč',
      links: [
        { url: 'https://shop/smoked', title: 'Smoked Peppers', product: true },
        { url: 'https://shop/o-nas', title: 'O nás', product: false },
      ],
      sources: ['Smoked Peppers', 'O nás'],
    })
  })

  it('needs the creator’s right to the Knowledge page, since the brief quotes internal notes and files', async () => {
    query = { query: 'habanero' }
    apiKeyCreatorHolds.mockResolvedValueOnce(false)
    await expect((await route('knowledge.get'))({})).rejects.toMatchObject({ statusCode: 403 })
    // No key scope carries TENANT_SETTINGS, so asking the key for it would refuse every key.
    expect(tenantScopes()).toEqual([
      ['AI_USE', 'site-1'],
      ['ARTICLE_WRITE', 'site-1'],
    ])
    expect(apiKeyCreatorHolds).toHaveBeenCalledWith(expect.objectContaining({ id: 'key-1' }), 'TENANT_SETTINGS')
    expect(consumeRateLimit).not.toHaveBeenCalled()
    expect(retrieveKnowledge).not.toHaveBeenCalled()
  })

  it('limits searches per site, not per IP, since each one is embedded at our cost', async () => {
    query = { query: 'habanero' }
    consumeRateLimit.mockResolvedValueOnce(false)
    await expect((await route('knowledge.get'))({})).rejects.toMatchObject({ statusCode: 429 })
    expect(consumeRateLimit).toHaveBeenCalledWith('knowledge:api-search:site:site-1', 300, 3600)
    expect(retrieveKnowledge).not.toHaveBeenCalled()
  })

  it.each([{}, { query: 'ab' }, { query: 'habanero', language: 'xx' }])('rejects the query %j', async (input) => {
    query = input
    await expect((await route('knowledge.get'))({})).rejects.toThrow()
    expect(retrieveKnowledge).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/results', () => {
  beforeEach(() => {
    vi.stubGlobal('visibilityProviderStatuses', () => [
      { provider: 'OPENAI', configured: true },
      { provider: 'GOOGLE', configured: true },
      { provider: 'ANTHROPIC', configured: false },
    ])
    db.$queryRaw
      .mockResolvedValueOnce(
        Array.from({ length: 25 }, (_, index) => ({ id: `p${index}`, name: `Product ${index}`, clicks: 2 })),
      )
      .mockResolvedValueOnce([{ id: 'a1', title: 'Jakou omáčku', clicks: 50 }])
    db.aiVisibilityPrompt.findMany.mockResolvedValue([
      { id: 'q1', text: 'Nejlepší chilli omáčka', language: 'cs', source: 'PRODUCT', articleId: 'a1', lastRunAt: null },
      { id: 'q2', text: 'Dárek pro tátu', language: 'cs', source: 'MANUAL', articleId: null, lastRunAt: null },
    ])
    db.aiVisibilityRun.findMany.mockResolvedValue([
      {
        promptId: 'q1',
        provider: 'OPENAI',
        executedAt: new Date('2026-12-01'),
        brandMentioned: true,
        citations: [{ url: 'https://blog.my-chilli.cz/cs/omacka' }],
      },
      { promptId: 'q1', provider: 'GOOGLE', executedAt: new Date('2026-12-01'), brandMentioned: false, citations: [] },
    ])
  })

  it('needs the ANALYTICS scope and the member’s right to read analytics', async () => {
    await (
      await route('results.get')
    )({})
    expect(requireApiKey).toHaveBeenCalledWith({}, 'ANALYTICS')
    expect(tenantScopes()).toEqual([['ANALYTICS_READ', 'site-1']])
  })

  it('totals every clicked product and lists the first twenty', async () => {
    const { data } = await (await route('results.get'))({})
    expect(data.days).toBe(30)
    expect(data.productClicks.total).toBe(50)
    expect(data.productClicks.products).toHaveLength(20)
    expect(data.productClicks.articles).toEqual([{ id: 'a1', title: 'Jakou omáčku', clicks: 50 }])
  })

  it('says per question which assistant cites the site', async () => {
    const { data } = await (await route('results.get'))({})
    expect(data.aiVisibility.questions).toEqual([
      expect.objectContaining({
        id: 'q1',
        question: 'Nejlepší chilli omáčka',
        answers: [
          expect.objectContaining({
            assistant: 'OPENAI',
            cited: true,
            citedUrls: ['https://blog.my-chilli.cz/cs/omacka'],
            brandMentioned: true,
          }),
          expect.objectContaining({ assistant: 'GOOGLE', cited: false, citedUrls: [], brandMentioned: false }),
        ],
      }),
      expect.objectContaining({ id: 'q2', answers: [] }),
    ])
  })

  it('drops the last answer of an assistant whose key was removed, as the app does', async () => {
    db.aiVisibilityRun.findMany.mockResolvedValue([
      {
        promptId: 'q1',
        provider: 'ANTHROPIC',
        executedAt: new Date('2026-09-01'),
        brandMentioned: true,
        citations: [],
      },
    ])
    const { data } = await (await route('results.get'))({})
    expect(data.aiVisibility.questions[0].answers).toEqual([])
  })

  it('leaves deleted articles out of the clicks by article', async () => {
    await (
      await route('results.get')
    )({})
    expect(db.$queryRaw.mock.calls[1]![0].join('')).toContain('a."deletedAt" IS NULL')
  })

  it('reads no visibility on a plan without monitoring', async () => {
    requireApiKey.mockResolvedValue({ key: key(['READ', 'ANALYTICS'], 'STARTER'), site: { id: 'site-1' } })
    const { data } = await (await route('results.get'))({})
    expect(data.aiVisibility).toBeNull()
    expect(db.aiVisibilityPrompt.findMany).not.toHaveBeenCalled()
    expect(db.aiVisibilityRun.findMany).not.toHaveBeenCalled()
  })

  it.each([{ days: '0' }, { days: '366' }, { days: 'all' }])('rejects the period %j', async (input) => {
    query = input
    await expect((await route('results.get'))({})).rejects.toThrow()
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })
})
