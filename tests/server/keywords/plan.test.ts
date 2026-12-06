import { generateText } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/planFeatures'), 'activeFeatureFilter')
  await stubNitroImports(
    import('../../../server/utils/keywords/rank'),
    'rankHistoryFor',
    'blogPosition',
    'isArticleUrl',
  )
  await stubNitroImports(import('../../../server/utils/keywords/serp'), 'serpSignals')
  await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
  await stubNitroImports(import('../../../server/utils/ai/researchEvidence'), 'researchTopic')
  await stubNitroImports(import('../../../server/utils/keywords/refresh'), 'suggestExpansions')
  await stubNitroImports(import('../../../server/utils/keywords/scope'), 'inScope', 'siteKeywords', 'siteProfile')
  await stubNitroImports(import('../../../server/utils/keywords/opportunity'), 'assessOpportunities')
  await stubNitroImports(import('../../../server/utils/keywords/dataforseo'), 'dataForSeo', 'hasDataForSeo')
}

const dataForSeo = vi.fn()
vi.mock('../../../server/utils/keywords/dataforseo', () => ({ dataForSeo, hasDataForSeo: () => true }))
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: vi.fn(),
}))

/** The seed call answers with fixed phrases; the scope call keeps the numbers listed in `keep`. */
const mockModels = (keep: (items: string[]) => number[] = (items) => items.map((_, index) => index + 1)) => {
  vi.stubGlobal('aiModel', (task: string) => task)
  vi.stubGlobal('recordAiUsage', vi.fn())
  vi.mocked(generateText).mockImplementation((async ({ model, prompt }: { model: string; prompt: string }) => {
    if (model === 'keywordSeeds') return { output: { seeds: ['domácí espresso', 'pražírna', 'mlýnek'] }, usage: {} }
    if (model === 'keywordOpportunity') {
      const candidates = JSON.parse(String(prompt).split('## CANDIDATES\n')[1]!) as unknown[]
      return {
        output: {
          decisions: candidates.map((_, index) => ({
            item: index + 1,
            write: true,
            coveredBy: 0,
            duplicateOf: 0,
            articleFit: 'strong',
            specificity: 'focused',
            intent: 'informational',
            angle: 'Jak připravit espresso doma?',
            reason: 'Otázka pro domácí baristy.',
          })),
        },
        usage: {},
      }
    }
    const items = String(prompt).split('## ITEMS\n')[1]!.split('\n')
    return { output: { keep: keep(items) }, usage: {} }
  }) as never)
}

await stubImports()

const {
  clusterIdeas,
  clusterScore,
  difficultyCeiling,
  groupBySerp,
  ideaFromLabs,
  isKeywordCovered,
  isPlanStale,
  peakMonthOf,
  pickCandidates,
  keywordPlanFor,
  planProfile,
  planSignal,
  planTopicsFor,
  hasPlanProfile,
  keywordPlanStock,
  refillKeywordPlan,
  refreshKeywordPlan,
} = await import('../../../server/utils/keywords/plan')
const { serpSignals } = await import('../../../server/utils/keywords/serp')

const idea = (
  keyword: string,
  volume: number | null,
  core: string | null,
  intent = 'informational',
  difficulty = 20,
) => ({ keyword, volume, core, intent, difficulty })

describe('external publication coverage', () => {
  it('normalizes pasted URL lists and preserves their query strings', async () => {
    const { parseExternalPublicationUrls } = await import('../../../shared/utils/externalPublications')
    expect(
      parseExternalPublicationUrls(
        ' https://EXAMPLE.test:443/blog?q=coffee#section \nhttps://example.test/blog?q=coffee\nhttp://example.test/insecure\nnot a URL',
      ),
    ).toEqual({
      urls: ['https://example.test/blog?q=coffee'],
      invalid: ['http://example.test/insecure', 'not a URL'],
    })
  })
  it('keeps the external article index separate from internal articles and future planned topics', async () => {
    const { externalCoverageDecisions, mergeExternalCoverage } =
      await import('../../../server/utils/keywords/externalPublications')
    const { coveredByExternalPublication } = await import('../../../shared/utils/externalPublications')
    const publications = [{ id: 'external', title: 'Coffee at home' }]
    const now = new Date('2026-12-05T00:00:00Z')
    const result = externalCoverageDecisions(
      publications,
      1,
      ['internal topic', 'espresso basics', 'planned topic'],
      {
        covered: [
          { index: 0, article: 0 },
          { index: 1, article: 1 },
          { index: 2, article: 2 },
        ],
        expansions: [{ index: 1, article: 1, angle: 'Add the brewing ratio', reason: 'Missing detail' }],
      },
      'profile',
      now,
    )
    const coverage = result.get('external')!
    expect(coverage).toHaveLength(1)
    expect(coverage[0]).toMatchObject({ keyword: 'espresso basics', angle: 'Add the brewing ratio' })
    expect(
      coveredByExternalPublication('Espresso basics?', [{ ...publications[0]!, coverage }], 'profile'),
    ).toBeTruthy()
    expect(mergeExternalCoverage(coverage, ['espresso basics'], [], 'profile')).toEqual([])
  })
})

describe('clusterIdeas', () => {
  it('groups synonyms by core keyword and leads with the most searched one', () => {
    const [cluster] = clusterIdeas([
      idea('káva doma', 90, 'káva domácí'),
      idea('domácí káva', 400, 'káva domácí'),
      idea('jak připravit kávu doma', null, 'káva domácí'),
    ])
    expect(cluster).toMatchObject({ keyword: 'domácí káva', volume: 400, intent: 'informational' })
    expect(cluster!.keywords.map((entry) => entry.keyword)).toEqual([
      'domácí káva',
      'káva doma',
      'jak připravit kávu doma',
    ])
  })

  it('drops navigational searches and only discounts transactional ones', () => {
    const clusters = clusterIdeas([
      idea('výběrová káva praha', 9000, null, 'navigational'),
      idea('výběrová káva', 300, null, 'transactional'),
      idea('jak vybrat mlýnek', 300, null, 'informational'),
    ])
    expect(clusters.map((cluster) => cluster.keyword)).toEqual(['jak vybrat mlýnek', 'výběrová káva'])
  })

  it('merges word-order and accent variants, which Labs rarely clusters for Czech', () => {
    const clusters = clusterIdeas([idea('výběrová káva', 720, null), idea('káva výběrová', 10, 'výběrová káva')])
    expect(clusters).toHaveLength(1)
    expect(clusters[0]).toMatchObject({ keyword: 'výběrová káva', volume: 720 })
  })

  it('ranks easier and bigger topics first', () => {
    const clusters = clusterIdeas([
      idea('hard', 1000, null, 'informational', 90),
      idea('easy', 1000, null, 'informational', 10),
    ])
    expect(clusters.map((cluster) => cluster.keyword)).toEqual(['easy', 'hard'])
  })
})

describe('clusterScore', () => {
  it('treats an unknown volume as some demand, not none', () => {
    expect(clusterScore({ volume: 0, difficulty: 20, intent: 'informational' })).toBeGreaterThan(0)
  })

  it('discounts a topic above the blog difficulty ceiling instead of dropping it', () => {
    const topic = { volume: 500, difficulty: 45, intent: 'informational' }
    expect(clusterScore(topic, { ceiling: 20 })).toBeGreaterThan(0)
    expect(clusterScore(topic, { ceiling: 20 })).toBeLessThan(clusterScore(topic, { ceiling: 60 }) / 2)
  })

  it('treats buying comparisons as good articles and prefers them for a shop', () => {
    const base = { volume: 500, difficulty: 30 }
    const informational = clusterScore({ ...base, intent: 'informational' })
    expect(clusterScore({ ...base, intent: 'commercial' })).toBe(informational)
    expect(clusterScore({ ...base, intent: 'commercial' }, { sells: true })).toBeGreaterThan(informational)
    expect(clusterScore({ ...base, intent: 'transactional' }, { sells: true })).toBeLessThan(informational)
  })

  it('moves a seasonal topic ahead of its peak and holds it back out of season', () => {
    const tyres = { volume: 500, difficulty: 30, intent: 'informational', peakMonth: 11 }
    const steady = clusterScore({ ...tyres, peakMonth: null }, { month: 9 })
    expect(clusterScore(tyres, { month: 9 })).toBeGreaterThan(steady)
    expect(clusterScore(tyres, { month: 5 })).toBeLessThan(steady)
  })

  it('nudges rising demand up and falling demand down', () => {
    const topic = { volume: 500, difficulty: 30, intent: 'informational' }
    const flat = clusterScore({ ...topic, trend: 10 })
    expect(clusterScore({ ...topic, trend: 230 })).toBeGreaterThan(flat)
    expect(clusterScore({ ...topic, trend: -60 })).toBeLessThan(flat)
  })
})

describe('peakMonthOf', () => {
  const year = (volumes: number[]) => volumes.map((search_volume, index) => ({ month: 12 - index, search_volume }))

  it('finds a clear seasonal peak', () => {
    expect(peakMonthOf(year([900, 2400, 1200, 300, 200, 150, 100, 100, 150, 200, 250, 400]))).toBe(11)
  })

  it('treats steady demand and missing history as no peak', () => {
    expect(peakMonthOf(year([500, 520, 480, 510, 500, 490, 505, 515, 495, 500, 510, 500]))).toBeNull()
    expect(peakMonthOf(year([900, 2400]))).toBeNull()
  })
})

describe('groupBySerp', () => {
  const candidate = (keyword: string, urls: string[], questions: string[] = []) => ({
    keyword,
    keywords: [{ keyword, volume: 100 }],
    volume: 100,
    difficulty: 10,
    intent: 'informational',
    pillar: null,
    trend: null,
    peakMonth: null,
    score: 1,
    questions,
    urls,
  })

  it('merges queries Google answers with the same pages into the first one', () => {
    const shared = ['a.cz/espresso', 'b.cz/navod', 'c.cz/doma']
    const groups = groupBySerp([
      candidate('jak připravit espresso doma', [...shared, 'd.cz'], ['Jaký tlak?']),
      candidate('domácí espresso návod', [...shared, 'e.cz'], ['Kolik kávy?']),
      candidate('mlýnek na kávu', ['f.cz', 'g.cz', 'a.cz/espresso']),
    ])
    expect(groups.map((group) => group.keyword)).toEqual(['jak připravit espresso doma', 'mlýnek na kávu'])
    expect(groups[0]!.keywords.map((entry) => entry.keyword)).toEqual([
      'jak připravit espresso doma',
      'domácí espresso návod',
    ])
    expect(groups[0]!.questions).toEqual(['Jaký tlak?', 'Kolik kávy?'])
  })
})

describe('difficultyCeiling', () => {
  it('starts low for a blog without proven rankings', () => {
    expect(difficultyCeiling([])).toBe(20)
    expect(difficultyCeiling([{ difficulty: 50, position: 25 }])).toBe(20)
  })

  it('rises to the hardest top-10 topic plus a margin', () => {
    expect(
      difficultyCeiling([
        { difficulty: 34, position: 4 },
        { difficulty: 60, position: 18 },
        { difficulty: null, position: 1 },
      ]),
    ).toBe(44)
  })
})

describe('pickCandidates', () => {
  const topic = (keyword: string, theme: string | null, score: number, peakMonth: number | null = null) => ({
    keyword,
    theme,
    pillar: null,
    score,
    peakMonth,
  })
  const open = [
    topic('d1', 'dotace', 10),
    topic('d2', 'dotace', 9),
    topic('p1', 'povolení', 6),
    topic('k1', 'komín', 5),
  ]
  const keywords = (rows: { keyword: string }[]) => rows.map((row) => row.keyword)

  it('ranks by score alone without history', () => {
    expect(keywords(pickCandidates([], open, []))).toEqual(['d1', 'd2', 'p1'])
  })

  it('divides the score by each recent article of the same theme', () => {
    // 10 / 1.6 = 6.25 still beats 6; 9 / 1.6 = 5.6 falls behind the other themes.
    expect(keywords(pickCandidates([], open, ['dotace', 'komín']))).toEqual(['d1', 'p1', 'd2'])
  })

  it('rests a theme that already fills two of the last five articles', () => {
    expect(keywords(pickCandidates([], open, ['dotace', 'x', 'dotace', 'y', 'z']))).toEqual(['p1', 'k1'])
  })

  it('looks only at the last five articles', () => {
    expect(keywords(pickCandidates([], open, ['x', 'y', 'z', 'w', 'dotace', 'dotace']))).toEqual(['d1', 'p1', 'd2'])
  })

  it('lets a topic within three months of its seasonal peak through the cap', () => {
    const seasonal = [topic('d1', 'dotace', 10, 12), ...open.slice(1)]
    expect(keywords(pickCandidates([], seasonal, ['dotace', 'dotace'], 10))).toEqual(['d1', 'p1', 'k1'])
  })

  it('keeps pinned topics first, whatever their theme', () => {
    expect(keywords(pickCandidates([topic('pin', 'dotace', 1)], open, ['dotace', 'dotace']))).toEqual([
      'pin',
      'p1',
      'k1',
    ])
  })

  it('falls back to the pillar for topics planned before themes existed', () => {
    const legacy = [{ ...topic('a1', null, 10), pillar: 'Espresso' }, topic('b1', 'mlýnky', 5)]
    expect(keywords(pickCandidates([], legacy, ['espresso', 'espresso']))).toEqual(['b1'])
  })

  it('still offers topics when the blog has only one theme', () => {
    expect(keywords(pickCandidates([], open.slice(0, 2), ['dotace', 'dotace']))).toEqual(['d1', 'd2'])
  })
})

describe('ideaFromLabs', () => {
  it('reads the DataForSEO Labs item shape', () => {
    expect(
      ideaFromLabs({
        keyword: 'výběrová káva',
        keyword_info: { search_volume: 1300, search_volume_trend: { yearly: 233.4 } },
        keyword_properties: { keyword_difficulty: 24, core_keyword: 'káva výběrová' },
        search_intent_info: { main_intent: 'informational' },
      }),
    ).toEqual({
      keyword: 'výběrová káva',
      volume: 1300,
      difficulty: 24,
      intent: 'informational',
      core: 'káva výběrová',
      pillar: null,
      trend: 233,
      peakMonth: null,
    })
  })
})

describe('isKeywordCovered', () => {
  it('matches every keyword word against one title, ignoring case and diacritics', () => {
    expect(isKeywordCovered('výběrová káva', ['Co je VYBEROVA kava a proč je dražší'])).toBe(true)
    expect(isKeywordCovered('výběrová káva doma', ['Co je výběrová káva'])).toBe(false)
  })
})

describe('serpSignals', () => {
  it('collects reader questions, AI overview and ranking domains in rank order', () => {
    expect(
      serpSignals([
        { type: 'organic', rank_absolute: 3, domain: 'b.cz' },
        {
          type: 'people_also_ask',
          items: [{ title: 'Jak dlouho vydrží káva?' }, { title: 'Jak dlouho vydrží káva?' }],
        },
        { type: 'ai_overview' },
        { type: 'organic', rank_absolute: 1, domain: 'a.cz' },
      ]),
    ).toMatchObject({ questions: ['Jak dlouho vydrží káva?'], aiOverview: true, domains: ['a.cz', 'b.cz'] })
  })

  it('copes with a SERP without items', () => {
    expect(serpSignals(null)).toEqual({ questions: [], aiOverview: false, domains: [], organic: [], urls: [] })
  })
})

describe('planSignal', () => {
  it('gives the picker the exact keyword and what makes it worth writing', () => {
    const line = planSignal({
      id: 'c1',
      keyword: 'výběrová káva',
      keywords: [{ keyword: 'výběrová káva' }, { keyword: 'specialty coffee' }],
      volume: 1300,
      difficulty: 24,
      intent: 'informational',
      questions: ['Proč je dražší?'],
      aiOverview: true,
      status: 'PINNED',
      pillar: null,
      opportunity: {
        reason: 'Dosud nepokrytý dotaz.',
        angle: 'Jak připravit kávu?',
        evidence: 'metrics',
        articleFit: 'possible',
        organic: [],
        profile: '',
        checkedAt: '',
      },
    })
    expect(line).toContain('keyword "výběrová káva"')
    expect(line).toContain('about 1300 searches a month')
    expect(line).toContain('pinned by the editor')
    expect(line).toContain('related: specialty coffee')
    expect(line).toContain('readers ask: Proč je dražší?')
    expect(line).toContain('unanswered need: Jak připravit kávu?')
  })
})

describe('isPlanStale', () => {
  const site = { id: 's1', language: 'cs' as const, focus: 'RPG hry', keywords: ['rpg'] }
  const now = new Date('2026-10-04T12:00:00Z')
  const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000)

  it('rebuilds monthly', () => {
    expect(
      isPlanStale({ ...site, keywordPlanProfile: planProfile(site), keywordPlanRefreshedAt: hoursAgo(24 * 29) }, now),
    ).toBe(false)
    expect(
      isPlanStale({ ...site, keywordPlanProfile: planProfile(site), keywordPlanRefreshedAt: hoursAgo(24 * 31) }, now),
    ).toBe(true)
  })

  it('invalidates changed focus, language and market immediately', () => {
    const changed = { ...site, focus: 'Akční hry', keywordPlanProfile: planProfile(site) }
    expect(isPlanStale({ ...changed, keywordPlanRefreshedAt: hoursAgo(2) }, now)).toBe(true)
    expect(isPlanStale({ ...changed, keywordPlanRefreshedAt: hoursAgo(25) }, now)).toBe(true)
    expect(planProfile({ ...site, language: 'en' })).not.toBe(planProfile(site))
    expect(planProfile({ ...site, keywordMarket: 'GLOBAL' })).not.toBe(planProfile(site))
  })
})

describe('hasPlanProfile', () => {
  it('needs a focus or a keyword, not just whitespace', () => {
    expect(hasPlanProfile({ focus: 'Stavba domů' })).toBe(true)
    expect(hasPlanProfile({ keywords: ['stavba'] })).toBe(true)
    expect(hasPlanProfile({ focus: '   ', keywords: ['  ', 3] })).toBe(false)
    expect(hasPlanProfile({})).toBe(false)
  })
})

describe('keywordPlanStock', () => {
  it('holds two weeks of the autopilot, within sensible bounds', () => {
    expect(keywordPlanStock(0)).toBe(5)
    expect(keywordPlanStock(8)).toBe(5)
    expect(keywordPlanStock(30)).toBe(14)
    expect(keywordPlanStock(120)).toBe(30)
  })
})

describe('keywordPlanFor', () => {
  const db = {
    clientSite: { updateMany: vi.fn(), update: vi.fn() },
    keywordCluster: { findMany: vi.fn(), count: vi.fn(), update: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    keywordRejection: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    article: { findMany: vi.fn() },
    knowledgeProduct: { findFirst: vi.fn() },
    externalPublication: { findMany: vi.fn() },
  }
  const site = { id: 's1', language: 'cs' as const, keywords: ['káva', 'espresso', 'mlýnek'] }
  const DAY = 86_400_000

  beforeEach(() => {
    vi.stubGlobal('prisma', { ...db, $transaction: (run: (tx: typeof db) => unknown) => run(db) })
    vi.stubGlobal('logAction', vi.fn())
    mockModels()
    db.keywordCluster.findMany.mockResolvedValue([])
    db.clientSite.updateMany.mockResolvedValue({ count: 0 })
    db.article.findMany.mockResolvedValue([])
    db.externalPublication.findMany.mockResolvedValue([])
    db.keywordRejection.findMany.mockResolvedValue([])
    dataForSeo.mockResolvedValue({ result: { items: [] }, cost: 0.02 })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('does not pay for a plan that is still fresh', async () => {
    await keywordPlanFor({
      ...site,
      keywordPlanProfile: planProfile(site),
      keywordPlanRefreshedAt: new Date(),
      keywordPlanAttemptedAt: new Date(),
    })
    expect(db.clientSite.updateMany).not.toHaveBeenCalled()
    expect(dataForSeo).not.toHaveBeenCalled()
  })

  it('leaves the rebuild to the run that won the claim', async () => {
    db.clientSite.updateMany.mockResolvedValue({ count: 0 })
    await keywordPlanFor({ ...site, keywordPlanRefreshedAt: null })
    expect(db.clientSite.updateMany.mock.calls[0]![0].where).toEqual({ id: 's1', keywordPlanAttemptedAt: null })
    expect(dataForSeo).not.toHaveBeenCalled()
  })

  it('claims a one-day lease, so a failed or crashed rebuild retries tomorrow, not every slot', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.clientSite.updateMany.mockResolvedValue({ count: 1 })
    dataForSeo.mockRejectedValue(new Error('DataForSEO down'))
    const now = new Date('2026-10-04T00:00:00Z')
    await keywordPlanFor({ ...site, keywordPlanRefreshedAt: new Date('2026-08-01T00:00:00Z') }, now)

    const lease = db.clientSite.updateMany.mock.calls[0]![0].data
    expect(lease).toEqual({ keywordPlanAttemptedAt: now })
    const leased = { ...site, ...lease }
    const attempts = db.clientSite.updateMany.mock.calls.length
    await keywordPlanFor(leased, new Date(now.getTime() + 12 * 3_600_000))
    expect(db.clientSite.updateMany).toHaveBeenCalledTimes(attempts)
    await keywordPlanFor(leased, new Date(now.getTime() + 25 * 3_600_000))
    expect(db.clientSite.updateMany).toHaveBeenCalledTimes(attempts + 1)
    expect(db.clientSite.update).not.toHaveBeenCalled()
    expect(logAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'KEYWORD_PLAN_REFRESH_FAILED' }))
  })

  it('offers pinned topics before the best open ones, three at most', async () => {
    const opportunity = {
      reason: 'Dosud nepokryté.',
      angle: 'Čtenářská otázka',
      articleFit: 'possible',
      evidence: 'metrics',
      organic: [],
      profile: planProfile(site),
      checkedAt: '',
    }
    db.keywordCluster.findMany
      .mockResolvedValueOnce([{ keyword: 'p1', opportunity }])
      .mockResolvedValueOnce(
        [{ keyword: 'o1' }, { keyword: 'o2' }, { keyword: 'o3' }].map((row) => ({ ...row, opportunity })),
      )
    const plan = await keywordPlanFor({
      ...site,
      keywordPlanRefreshedAt: new Date(),
      keywordPlanAttemptedAt: new Date(),
    })
    expect(plan.map((cluster) => cluster.keyword)).toEqual(['p1', 'o1', 'o2'])
  })

  it('refills a plan the blog used up after the cooldown, even before the monthly refresh', async () => {
    db.clientSite.updateMany.mockResolvedValue({ count: 1 })
    db.keywordCluster.count.mockResolvedValue(3)
    await keywordPlanFor({
      ...site,
      keywordPlanProfile: planProfile(site),
      keywordPlanRefreshedAt: new Date(Date.now() - 3 * DAY),
      keywordPlanAttemptedAt: new Date(Date.now() - 2 * DAY),
    })
    expect(dataForSeo).toHaveBeenCalled()
    expect(db.clientSite.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ keywordPlanProfile: planProfile(site) }) }),
    )
  })

  it('does not pay daily for a niche whose last rebuild found too few topics', async () => {
    db.clientSite.updateMany.mockResolvedValue({ count: 1 })
    db.keywordCluster.count.mockResolvedValue(1)
    const narrow = {
      ...site,
      keywordPlanProfile: planProfile(site),
      keywordPlanRefreshedAt: new Date(Date.now() - 3 * DAY),
      keywordPlanAttemptedAt: new Date(Date.now() - 3 * DAY),
    }
    await keywordPlanFor(narrow)
    expect(db.clientSite.updateMany).not.toHaveBeenCalled()

    await keywordPlanFor(narrow, new Date(Date.now() + 5 * DAY))
    expect(db.clientSite.updateMany).toHaveBeenCalledTimes(1)
  })

  it('pays for nothing while the site has no profile to search from', async () => {
    db.clientSite.updateMany.mockResolvedValue({ count: 1 })
    await keywordPlanFor({ id: 's1', language: 'cs' as const, focus: ' ', keywords: [] })
    expect(db.clientSite.updateMany).not.toHaveBeenCalled()
    expect(dataForSeo).not.toHaveBeenCalled()
  })

  describe('refillKeywordPlan', () => {
    const opportunity = {
      reason: 'Dosud nepokryté.',
      angle: 'Čtenářská otázka',
      articleFit: 'strong',
      evidence: 'metrics',
      organic: [],
      profile: planProfile(site),
      checkedAt: '',
    }
    const refreshed = (days: number) => ({
      ...site,
      keywordPlanProfile: planProfile(site),
      keywordPlanRefreshedAt: new Date(Date.now() - days * DAY),
      keywordPlanAttemptedAt: new Date(Date.now() - days * DAY),
    })
    const ready = (count: number) =>
      db.keywordCluster.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(Array.from({ length: count }, (_, index) => ({ keyword: `o${index}`, opportunity })))

    beforeEach(() => {
      db.clientSite.updateMany.mockResolvedValue({ count: 1 })
    })

    it('rebuilds below the stock the caller needs, which the three-topic autopilot check would not', async () => {
      ready(5)
      db.keywordCluster.count.mockResolvedValue(9)
      const result = await refillKeywordPlan(refreshed(2), 14)
      expect(result.attempted).toBe(true)
      expect(dataForSeo).toHaveBeenCalled()
    })

    it('counts topics a batch reserved since the last rebuild as spent', async () => {
      ready(1)
      db.keywordCluster.count.mockResolvedValue(4)
      await refillKeywordPlan(refreshed(2), 5)
      const { where } = db.keywordCluster.count.mock.calls[0]![0]
      expect(where.OR).toEqual([
        { status: 'RESERVED', updatedAt: { gte: expect.any(Date) } },
        { status: 'USED', usedAt: { gte: expect.any(Date) } },
      ])
      expect(db.clientSite.updateMany).toHaveBeenCalled()
    })

    it('does not rebuild at every dip while the autopilot eats into a healthy stock', async () => {
      ready(13)
      db.keywordCluster.count.mockResolvedValue(0)
      await expect(refillKeywordPlan(refreshed(1.5), 14)).resolves.toMatchObject({ attempted: false })
      expect(db.keywordCluster.count.mock.calls[0]![0].where.OR).toEqual([
        { status: 'RESERVED', updatedAt: { gte: expect.any(Date) } },
      ])
    })

    it('waits out a niche whose last rebuild found fewer topics than the stock', async () => {
      ready(3)
      db.keywordCluster.count.mockResolvedValue(1)
      await expect(refillKeywordPlan(refreshed(2), 14)).resolves.toMatchObject({ attempted: false })
      expect(dataForSeo).not.toHaveBeenCalled()
      ready(3)
      await expect(refillKeywordPlan(refreshed(8), 14)).resolves.toMatchObject({ attempted: true })
    })

    it('leaves a full stock alone', async () => {
      ready(14)
      await expect(refillKeywordPlan(refreshed(2), 14)).resolves.toMatchObject({ attempted: false })
      expect(db.clientSite.updateMany).not.toHaveBeenCalled()
    })

    it('asks for no more than the plan can hold', async () => {
      ready(30)
      db.keywordCluster.count.mockResolvedValue(100)
      await expect(refillKeywordPlan(refreshed(2), 37)).resolves.toMatchObject({ attempted: false })
    })

    it('tries at most once a day', async () => {
      ready(0)
      const site = { ...refreshed(40), keywordPlanAttemptedAt: new Date(Date.now() - 3_600_000) }
      await expect(refillKeywordPlan(site, 14)).resolves.toMatchObject({ attempted: false })
      expect(db.clientSite.updateMany).not.toHaveBeenCalled()
    })

    it('reports no attempt when another run won the claim', async () => {
      ready(0)
      db.clientSite.updateMany.mockResolvedValue({ count: 0 })
      await expect(refillKeywordPlan(refreshed(40), 14)).resolves.toMatchObject({ attempted: false })
      expect(dataForSeo).not.toHaveBeenCalled()
    })
  })

  it('lists theme-capped topics last for a batch, which runs for weeks', async () => {
    const opportunity = {
      reason: 'Dosud nepokryté.',
      angle: 'Čtenářská otázka',
      articleFit: 'strong',
      evidence: 'metrics',
      organic: [],
      profile: planProfile(site),
      checkedAt: '',
    }
    const row = (keyword: string, theme: string, score: number) => ({
      keyword,
      theme,
      score,
      pillar: null,
      peakMonth: null,
      opportunity,
    })
    db.keywordCluster.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row('d1', 'dotace', 10), row('d2', 'dotace', 9), row('p1', 'povolení', 6)])
    db.article.findMany.mockResolvedValueOnce(['dotace', 'dotace'].map((theme) => ({ theme, keywordClusters: [] })))
    const topics = await planTopicsFor(site)
    expect(topics.map((topic) => topic.keyword)).toEqual(['p1', 'd1', 'd2'])
  })

  it('excludes an existing external article from an already queued plan without rebuilding it', async () => {
    const opportunity = {
      reason: 'Dosud nepokryté.',
      angle: 'Čtenářská otázka',
      articleFit: 'strong',
      evidence: 'metrics',
      organic: [],
      profile: planProfile(site),
      checkedAt: '',
    }
    db.keywordCluster.findMany
      .mockResolvedValueOnce([{ keyword: 'Jak vybrat mlýnek?', score: 9, pillar: null, peakMonth: null, opportunity }])
      .mockResolvedValueOnce([{ keyword: 'Příprava espressa', score: 5, pillar: null, peakMonth: null, opportunity }])
    db.externalPublication.findMany.mockResolvedValueOnce([
      { title: 'Jak vybrat mlýnek', url: 'https://example.test/blog/mlynek' },
    ])
    expect((await planTopicsFor(site)).map((topic) => topic.keyword)).toEqual(['Příprava espressa'])
    expect(dataForSeo).not.toHaveBeenCalled()
    expect(db.externalPublication.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clientSiteId: site.id, language: site.language },
      }),
    )
  })

  it('does not offer a pinned topic assessed for a different market', async () => {
    db.keywordCluster.findMany.mockResolvedValueOnce([
      {
        keyword: 'old',
        opportunity: {
          reason: 'Old',
          angle: 'Old',
          articleFit: 'possible',
          evidence: 'metrics',
          organic: [],
          profile: 'different',
          checkedAt: '',
        },
      },
    ])
    await expect(keywordPlanFor({ ...site, keywordPlanAttemptedAt: new Date() })).resolves.toEqual([])
  })

  describe('coverage recheck', () => {
    const checkedAt = '2026-10-01T00:00:00.000Z'
    const opportunity = {
      reason: 'Dosud nepokryté.',
      angle: 'Čtenářská otázka',
      articleFit: 'possible',
      evidence: 'metrics',
      organic: [],
      profile: planProfile(site),
      checkedAt,
    }
    const row = (id: string, score: number) => ({
      id,
      keyword: id,
      status: 'OPEN',
      score,
      theme: null,
      pillar: null,
      peakMonth: null,
      volume: 10,
      difficulty: null,
      intent: 'informational',
      questions: [],
      aiOverview: false,
      opportunity,
    })
    const fresh = { ...site, keywordPlanRefreshedAt: new Date(), keywordPlanAttemptedAt: new Date() }
    const now = new Date('2026-10-20T00:00:00Z')
    const written = {
      id: 'art-1',
      title: 'Dotace na střechu 2026',
      excerpt: 'Kolik dá NZÚ na střechu',
      status: 'published',
      createdAt: new Date('2026-10-10T00:00:00Z'),
    }

    beforeEach(() => {
      Object.assign(db.keywordCluster, { updateMany: vi.fn() })
      vi.stubGlobal('prisma', {
        ...db,
        contentAction: { count: vi.fn().mockResolvedValue(0), create: vi.fn() },
        $transaction: (run: (tx: typeof db) => unknown) => run(db),
      })
      db.keywordCluster.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([row('o1', 3), row('o2', 2), row('o3', 1)])
    })

    const assessment = (covered: Record<number, { article: number; extends?: boolean }>) =>
      vi.mocked(generateText).mockImplementation((async ({ prompt }: { prompt: string }) => {
        const candidates = JSON.parse(String(prompt).split('## CANDIDATES\n')[1]!) as unknown[]
        return {
          output: {
            decisions: candidates.map((_, index) => ({
              item: index + 1,
              write: !covered[index + 1],
              coveredBy: covered[index + 1]?.article ?? 0,
              duplicateOf: 0,
              extendsArticle: covered[index + 1]?.extends ?? false,
              articleFit: 'strong',
              specificity: 'focused',
              intent: 'informational',
              theme: 'dotace',
              angle: 'Co článek nepokrývá',
              reason: 'Nová otázka.',
            })),
          },
          usage: {},
        }
      }) as never)

    it('skips an open topic a newer article covers and offers the next one', async () => {
      db.article.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([written])
      assessment({ 1: { article: 1, extends: true } })

      const plan = await keywordPlanFor(fresh, now)

      expect(plan.map((cluster) => cluster.keyword)).toEqual(['o2', 'o3'])
      expect(db.keywordCluster.updateMany).toHaveBeenCalledWith({
        where: { id: 'o1', status: 'OPEN' },
        data: { status: 'SKIPPED', articleId: 'art-1' },
      })
      // The survivors were judged against the new article, so the next run does not ask again.
      expect(db.keywordCluster.update.mock.calls.map(([call]) => call.data.opportunity.checkedAt)).toEqual([
        now.toISOString(),
        now.toISOString(),
      ])
      expect(prisma.contentAction.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ articleId: 'art-1', type: 'EXPAND', keyword: 'o1' }),
        }),
      )
    })

    it('does not call the model when nothing was written since the last check', async () => {
      db.article.findMany.mockResolvedValue([])
      await expect(keywordPlanFor(fresh, now)).resolves.toHaveLength(3)
      expect(generateText).not.toHaveBeenCalled()
    })

    it('offers the topics unchanged when the check fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      db.article.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([written])
      vi.mocked(generateText).mockRejectedValue(new Error('model down'))
      const plan = await keywordPlanFor(fresh, now)
      expect(plan.map((cluster) => cluster.keyword)).toEqual(['o1', 'o2', 'o3'])
      expect(db.keywordCluster.updateMany).not.toHaveBeenCalled()
    })
  })
})

describe('refreshKeywordPlan', () => {
  const tx = {
    keywordCluster: { update: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    keywordRejection: { deleteMany: vi.fn(), createMany: vi.fn() },
    clientSite: { update: vi.fn() },
  }
  const findClusters = vi.fn()
  const findRejections = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('prisma', {
      article: { findMany: vi.fn().mockResolvedValue([{ title: 'Jak vybrat mlýnek na kávu' }]) },
      externalPublication: { findMany: vi.fn().mockResolvedValue([]) },
      knowledgeProduct: { findFirst: vi.fn().mockResolvedValue(null) },
      // Rows carry their status, so each status query sees only its own rows.
      keywordCluster: {
        findMany: async (args: { where?: { status?: unknown } }) => {
          const rows: { status?: string }[] = await findClusters(args)
          const status = args?.where?.status
          return typeof status === 'string' ? rows.filter((row) => row.status === status) : rows
        },
      },
      keywordRejection: { findMany: findRejections },
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    })
    vi.stubGlobal('logAction', vi.fn())
    mockModels()
    findRejections.mockResolvedValue([])
    findClusters.mockResolvedValue([
      { id: 'pinned', keyword: 'espresso doma', status: 'PINNED' },
      { id: 'gone', keyword: 'stará káva', status: 'OPEN' },
      { id: 'skipped', keyword: 'kávovar', status: 'SKIPPED' },
    ])
    dataForSeo.mockImplementation(async (path: string) =>
      path.includes('keyword_suggestions')
        ? {
            cost: 0.03,
            result: {
              items: [
                {
                  keyword: 'espresso doma',
                  keyword_info: { search_volume: 500 },
                  search_intent_info: { main_intent: 'informational' },
                },
                {
                  keyword: 'mlýnek na kávu',
                  keyword_info: { search_volume: 900 },
                  search_intent_info: { main_intent: 'informational' },
                },
              ],
            },
          }
        : { cost: 0.002, result: { items: [{ type: 'people_also_ask', items: [{ title: 'Jaký tlak?' }] }] } },
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('keeps editorial state, drops covered and outdated open topics', async () => {
    await expect(
      refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['espresso', 'káva', 'mlýnek'] }),
    ).resolves.toBe(1)

    const seedCalls = dataForSeo.mock.calls.filter(([path]) => String(path).includes('keyword_suggestions'))
    expect(seedCalls.map(([, task]) => task.keyword)).toEqual(['espresso', 'káva', 'mlýnek'])
    expect(seedCalls[0]![1]).toMatchObject({ location_code: 2203, language_code: 'cs', include_seed_keyword: true })
    // "mlýnek na kávu" is covered by an existing title; only the pinned topic is refreshed in place.
    expect(tx.keywordCluster.create).not.toHaveBeenCalled()
    expect(tx.keywordCluster.update.mock.calls[0]![0]).toMatchObject({
      where: { id: 'pinned' },
      data: { keyword: 'espresso doma', questions: ['Jaký tlak?'] },
    })
    expect(tx.keywordCluster.update.mock.calls[0]![0].data).not.toHaveProperty('status')
    expect(tx.keywordCluster.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['gone'] }, status: 'OPEN' } })
    expect(tx.clientSite.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { keywordPlanRefreshedAt: expect.any(Date), keywordPlanProfile: expect.any(String) },
    })
    // Three tenant keywords are seeds enough: no model call stands in for search data. The only
    // uncovered suggestion is pinned, which skips the scope pre-filter for the full assessment.
    expect(vi.mocked(generateText).mock.calls.map(([call]) => (call as { model: string }).model)).toEqual([
      'keywordOpportunity',
    ])
  })

  it('reassesses a pinned topic the suggestions no longer return, so the pin stays usable', async () => {
    findClusters.mockResolvedValue([
      {
        id: 'old-pin',
        keyword: 'espresso na cesty',
        status: 'PINNED',
        keywords: [{ keyword: 'espresso na cesty', volume: 40 }],
        volume: 40,
        difficulty: 12,
        intent: 'informational',
        pillar: 'espresso',
      },
    ])
    await refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['espresso', 'káva', 'mlýnek'] })

    const serpKeywords = dataForSeo.mock.calls
      .filter(([path]) => String(path).includes('/serp/'))
      .map(([, task]) => task.keyword)
    expect(serpKeywords).toContain('espresso na cesty')
    const pin = tx.keywordCluster.update.mock.calls.find(([call]) => call.where.id === 'old-pin')![0]
    expect(pin.data).toMatchObject({ keyword: 'espresso na cesty', opportunity: { profile: expect.any(String) } })
    expect(pin.data).not.toHaveProperty('status')
    // The pin skips the scope pre-filter; only the full assessment may drop it.
    const scopePrompts = vi
      .mocked(generateText)
      .mock.calls.filter(([call]) => (call as { model: string }).model === 'topicScope')
      .map(([call]) => String((call as { prompt: string }).prompt))
    expect(scopePrompts.join(' ')).not.toContain('espresso na cesty')
  })

  it('rewords the focus as seeds only when the tenant has fewer than three keywords', async () => {
    findClusters.mockResolvedValue([])
    await refreshKeywordPlan({ id: 's1', language: 'cs', focus: 'Káva doma', keywords: ['espresso'] })
    const seeds = dataForSeo.mock.calls
      .filter(([path]) => String(path).includes('keyword_suggestions'))
      .map(([, task]) => task.keyword)
    expect(seeds).toEqual(['espresso', 'domácí espresso', 'pražírna', 'mlýnek'])
  })

  it('tags each topic with the seed that suggested it as its pillar', async () => {
    findClusters.mockResolvedValue([])
    await refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['espresso', 'káva', 'mlýnek'] })
    expect(tx.keywordCluster.create.mock.calls[0]![0].data).toMatchObject({
      keyword: 'espresso doma',
      pillar: 'espresso',
    })
  })

  it('asks Labs worldwide for a GLOBAL market but keeps a country for the SERP', async () => {
    findClusters.mockResolvedValue([])
    await refreshKeywordPlan({ id: 's1', language: 'en', keywordMarket: 'GLOBAL', keywords: ['rpg', 'jrpg', 'crpg'] })
    const labs = dataForSeo.mock.calls.find(([path]) => String(path).includes('keyword_suggestions'))![1]
    const serp = dataForSeo.mock.calls.find(([path]) => String(path).includes('/serp/'))![1]
    expect(labs).not.toHaveProperty('location_code')
    expect(labs).toMatchObject({ language_code: 'en' })
    expect(serp).toMatchObject({ location_code: 2840, language_code: 'en' })
  })

  it('does not plan a new article for a query the blog already ranks top 10 for', async () => {
    findClusters.mockResolvedValue([])
    const original = dataForSeo.getMockImplementation()!
    dataForSeo.mockImplementation(async (path: string, task: unknown) =>
      path.includes('/serp/')
        ? {
            cost: 0.002,
            result: { items: [{ type: 'organic', rank_absolute: 4, url: 'https://www.kava.cz/espresso' }] },
          }
        : original(path, task),
    )
    await expect(
      refreshKeywordPlan({ id: 's1', language: 'cs', domain: 'kava.cz', keywords: ['espresso', 'káva', 'mlýnek'] }),
    ).resolves.toBe(0)
    expect(logAction).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ alreadyRanking: 1 }) }),
    )
  })

  it('drops topics the scope check rejects', async () => {
    findClusters.mockResolvedValue([])
    mockModels(() => [])
    await expect(
      refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['espresso', 'káva', 'mlýnek'] }),
    ).resolves.toBe(0)
    expect(tx.keywordCluster.create).not.toHaveBeenCalled()
    expect(dataForSeo.mock.calls.some(([path]) => String(path).includes('/serp/'))).toBe(false)
  })

  it('checks relevance before limiting the plan so broad popular queries do not crowd out a niche', async () => {
    findClusters.mockResolvedValue([])
    dataForSeo.mockImplementation(async (path: string) =>
      path.includes('keyword_suggestions')
        ? {
            cost: 0.01,
            result: {
              items: [
                ...Array.from({ length: 60 }, (_, index) => ({
                  keyword: `cizí téma ${index}`,
                  keyword_info: { search_volume: 10000 },
                })),
                { keyword: 'kyselé espresso', keyword_info: { search_volume: 90 } },
              ],
            },
          }
        : { cost: 0.002, result: { items: [] } },
    )
    mockModels((items) => items.flatMap((item, index) => (item.includes('kyselé espresso') ? [index + 1] : [])))
    await expect(
      refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['káva', 'espresso', 'mlýnek'] }),
    ).resolves.toBe(1)
    expect(tx.keywordCluster.create.mock.calls[0]![0].data.keyword).toBe('kyselé espresso')
  })

  it('keeps the previous plan when opportunity assessment fails', async () => {
    const original = vi.mocked(generateText).getMockImplementation()!
    vi.mocked(generateText).mockImplementation(((params: { model: string }) => {
      if (params.model === 'keywordOpportunity') throw new Error('assessment unavailable')
      return original(params as never)
    }) as never)
    await expect(
      refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['káva', 'espresso', 'mlýnek'] }),
    ).rejects.toThrow('assessment unavailable')
    expect(tx.keywordCluster.deleteMany).not.toHaveBeenCalled()
    expect(tx.clientSite.update).not.toHaveBeenCalled()
  })

  it('keeps the previous plan when every SERP call fails', async () => {
    const original = dataForSeo.getMockImplementation()!
    dataForSeo.mockImplementation(async (path: string, task: unknown) => {
      if (path.includes('/serp/')) throw new Error('402 Payment Required')
      return original(path, task)
    })
    await expect(
      refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['káva', 'espresso', 'mlýnek'] }),
    ).rejects.toThrow('No SERP evidence')
    expect(tx.keywordCluster.deleteMany).not.toHaveBeenCalled()
    expect(tx.clientSite.update).not.toHaveBeenCalled()
  })

  it('keeps the seeds that answered when another one fails', async () => {
    findClusters.mockResolvedValue([])
    const answer = dataForSeo.getMockImplementation()!
    dataForSeo.mockImplementation(async (path: string, task: { keyword: string }) => {
      if (task.keyword === 'káva') throw new Error('timeout')
      return answer(path, task)
    })
    await expect(
      refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['espresso', 'káva', 'mlýnek'] }),
    ).resolves.toBe(1)
    expect(logAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'KEYWORD_PLAN_REFRESHED',
        metadata: expect.objectContaining({ failedSeeds: 1 }),
      }),
    )
  })

  describe('candidate memory', () => {
    const memorySite = { id: 's1', language: 'cs' as const, keywords: ['espresso', 'káva', 'mlýnek'] }
    const now = new Date('2026-11-06T12:00:00.000Z')
    const opportunity = (changes = {}) => ({
      reason: 'Dosud nepokryté.',
      angle: 'Čtenářská otázka',
      articleFit: 'strong',
      specificity: 'focused',
      evidence: 'serp',
      organic: [],
      profile: planProfile(memorySite),
      checkedAt: new Date(now.getTime() - 5 * 86_400_000).toISOString(),
      ...changes,
    })
    const organic = (keyword: string) => ({
      type: 'organic',
      rank_absolute: 1,
      url: `https://example.com/${encodeURIComponent(keyword)}`,
      domain: 'example.com',
      title: keyword,
      description: keyword,
    })
    const suggest = (keywords: string[]) =>
      dataForSeo.mockImplementation(async (path: string, task: { keyword: string }) =>
        path.includes('keyword_suggestions')
          ? {
              cost: 0.03,
              result: {
                items: keywords.map((keyword) => ({
                  keyword,
                  keyword_info: { search_volume: 100 },
                  search_intent_info: { main_intent: 'informational' },
                })),
              },
            }
          : { cost: 0.002, result: { items: [organic(task.keyword)] } },
      )
    const serpKeywords = () =>
      dataForSeo.mock.calls.filter(([path]) => String(path).includes('/serp/')).map(([, task]) => task.keyword)
    const models = () => vi.mocked(generateText).mock.calls.map(([call]) => (call as { model: string }).model)
    const assessment = (decide: (keyword: string) => Record<string, unknown>) => {
      const original = vi.mocked(generateText).getMockImplementation()!
      vi.mocked(generateText).mockImplementation((async (params: { model: string; prompt: string }) => {
        if (params.model !== 'keywordOpportunity') return original(params as never)
        const candidates = JSON.parse(String(params.prompt).split('## CANDIDATES\n')[1]!) as { keyword: string }[]
        return {
          output: {
            decisions: candidates.map(({ keyword }, index) => ({
              item: index + 1,
              write: true,
              coveredBy: 0,
              duplicateOf: 0,
              articleFit: 'strong',
              specificity: 'focused',
              intent: 'informational',
              angle: 'Jak na to?',
              reason: 'Otázka čtenářů.',
              ...decide(keyword),
            })),
          },
          usage: {},
        }
      }) as never)
    }
    const stored = () =>
      Object.fromEntries(
        tx.keywordRejection.createMany.mock.calls[0]![0].data.map((row: { keyword: string; reason: string }) => [
          row.keyword,
          row.reason,
        ]),
      )

    beforeEach(() => {
      vi.mocked(generateText).mockClear()
    })

    it('spends the paid checks only on topics it has not decided yet', async () => {
      findClusters.mockResolvedValue([
        { id: 'u', keyword: 'tlak espressa', status: 'USED', keywords: [{ keyword: 'jaký tlak má espresso' }] },
        { id: 's', keyword: 'čištění kávovaru', status: 'SKIPPED', keywords: [] },
        { id: 'r', keyword: 'kyselé espresso', status: 'RESERVED', keywords: [] },
        { id: 'i', keyword: 'iphone 15', status: 'USED', keywords: [] },
      ])
      findRejections.mockResolvedValue([{ keyword: 'espresso recept' }])
      // Word order and accents must not matter, and short tokens must: a USED "iphone 15" says nothing about 16.
      suggest([
        'tlak espressa',
        'jaký tlak má espresso',
        'kávovaru čištění',
        'kyselé espresso',
        'recept espresso',
        'iphone 16',
      ])
      await refreshKeywordPlan(memorySite, now)
      expect(serpKeywords()).toEqual(['iphone 16'])
      expect(tx.keywordCluster.create).toHaveBeenCalledTimes(1)
    })

    it('reads only rejections of the current profile that have not expired', async () => {
      findClusters.mockResolvedValue([])
      suggest([])
      await refreshKeywordPlan(memorySite, now)
      expect(findRejections).toHaveBeenCalledWith({
        where: {
          clientSiteId: 's1',
          profile: planProfile(memorySite),
          rejectedAt: { gte: new Date(now.getTime() - 90 * 86_400_000) },
        },
        select: { keyword: true },
      })
      expect(tx.keywordRejection.deleteMany).toHaveBeenCalledWith({
        where: {
          clientSiteId: 's1',
          OR: [
            { profile: { not: planProfile(memorySite) } },
            { rejectedAt: { lt: new Date(now.getTime() - 90 * 86_400_000) } },
          ],
        },
      })
    })

    it('pays for no SERP or model call when nothing new came back', async () => {
      findClusters.mockResolvedValue([{ id: 'u', keyword: 'tlak espressa', status: 'USED', keywords: [] }])
      suggest(['tlak espressa'])
      await expect(refreshKeywordPlan(memorySite, now)).resolves.toBe(0)
      expect(serpKeywords()).toEqual([])
      expect(models()).toEqual([])
      expect(tx.clientSite.update).toHaveBeenCalled()
    })

    it('keeps a recently checked open topic without paying for it again', async () => {
      findClusters.mockResolvedValue([
        { id: 'kept', keyword: 'domácí pražení', status: 'OPEN', keywords: [], opportunity: opportunity() },
        {
          id: 'old',
          keyword: 'stará otázka',
          status: 'OPEN',
          keywords: [],
          opportunity: opportunity({ checkedAt: new Date(now.getTime() - 31 * 86_400_000).toISOString() }),
        },
        {
          id: 'other',
          keyword: 'jiný profil',
          status: 'OPEN',
          keywords: [],
          opportunity: opportunity({ profile: 'different' }),
        },
      ])
      suggest(['domácí pražení', 'stará otázka', 'nová otázka'])
      await refreshKeywordPlan(memorySite, now)
      expect(serpKeywords().sort()).toEqual(['nová otázka', 'stará otázka'])
      expect(tx.keywordCluster.update.mock.calls.map(([call]) => call.where.id)).toEqual(['old'])
      expect(tx.keywordCluster.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['other'] }, status: 'OPEN' } })
    })

    it('checks only as many new topics as the plan has room for', async () => {
      findClusters.mockResolvedValue(
        Array.from({ length: 28 }, (_, index) => ({
          id: `o${index}`,
          keyword: `otevřené téma ${index}`,
          status: 'OPEN',
          keywords: [],
          opportunity: opportunity(),
        })),
      )
      suggest(['první otázka', 'druhá otázka', 'třetí otázka', 'čtvrtá otázka'])
      await refreshKeywordPlan(memorySite, now)
      expect(serpKeywords()).toHaveLength(2)
    })

    it('does not delete a topic released during the rebuild', async () => {
      const released = { id: 'freed', keyword: 'uvolněné téma', keywords: [] }
      findClusters.mockImplementation(async (args: { select?: { opportunity?: boolean } }) => [
        { ...released, status: args.select?.opportunity ? 'RESERVED' : 'OPEN' },
      ])
      suggest([])
      await refreshKeywordPlan(memorySite, now)
      expect(tx.keywordCluster.deleteMany).not.toHaveBeenCalled()
    })

    it('does not remember what the scope check dropped, so one bad answer cannot lock the topics out', async () => {
      findClusters.mockResolvedValue([])
      suggest(['mimo blog'])
      mockModels(() => [])
      await refreshKeywordPlan(memorySite, now)
      expect(tx.keywordRejection.createMany).not.toHaveBeenCalled()
      expect(logAction).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: expect.objectContaining({ outOfScope: 1, rejected: {} }) }),
      )
    })

    it('tells the assessment what is already planned, and no expansion comes out of it', async () => {
      vi.mocked(prisma.article.findMany).mockResolvedValue([
        { id: 'a1', title: 'Jak vybrat mlýnek na kávu', status: 'published' },
      ] as never)
      findClusters.mockResolvedValue([
        {
          id: 'kept',
          keyword: 'domácí pražení',
          status: 'OPEN',
          keywords: [],
          opportunity: opportunity({ angle: 'Jak pražit doma?' }),
        },
        { id: 'r', keyword: 'zásobník vody', status: 'RESERVED', keywords: [], opportunity: opportunity() },
      ])
      suggest(['nová otázka', 'část článku'])
      const expansions = vi.fn().mockResolvedValue(0)
      vi.stubGlobal('suggestExpansions', expansions)
      assessment((keyword) =>
        keyword === 'nová otázka'
          ? { write: false, coveredBy: 2, extendsArticle: true }
          : { write: false, coveredBy: 1, extendsArticle: true },
      )
      await expect(refreshKeywordPlan(memorySite, now)).resolves.toBe(0)
      // Item 2 is a planned topic, not an article; only the real article can be extended.
      expect(expansions.mock.calls[0]![1]).toEqual([
        expect.objectContaining({ articleId: 'a1', keyword: 'část článku' }),
      ])
      const prompt = vi
        .mocked(generateText)
        .mock.calls.map(([call]) => call as { model: string; prompt: string })
        .find((call) => call.model === 'keywordOpportunity')!.prompt
      expect(prompt).toContain('2. domácí pražení — Jak pražit doma?')
      expect(prompt).toContain('3. zásobník vody')
      expect(stored()).toEqual({ 'nová otázka': 'covered', 'část článku': 'covered' })
    })

    it('remembers why each candidate fell out', async () => {
      findClusters.mockResolvedValue([])
      suggest(['mimo blog', 'pokrytá otázka', 'dvojník', 'slabá otázka', 'navigační', 'nechtěná', 'dobrá otázka'])
      mockModels((items) => items.flatMap((item, index) => (item.includes('mimo blog') ? [] : [index + 1])))
      const reasons: Record<string, Record<string, unknown>> = {
        'pokrytá otázka': { write: false, coveredBy: 1 },
        dvojník: { write: false, duplicateOf: 1 },
        'slabá otázka': { articleFit: 'poor' },
        navigační: { intent: 'navigational' },
        nechtěná: { write: false },
      }
      assessment((keyword) => reasons[keyword] ?? {})
      await expect(refreshKeywordPlan(memorySite, now)).resolves.toBe(1)
      expect(stored()).toEqual({
        'pokrytá otázka': 'covered',
        dvojník: 'duplicate',
        'slabá otázka': 'poor',
        navigační: 'navigational',
        nechtěná: 'other',
      })
      expect(tx.keywordRejection.createMany.mock.calls[0]![0]).toMatchObject({ skipDuplicates: true })
      expect(tx.keywordRejection.createMany.mock.calls[0]![0].data).toContainEqual({
        clientSiteId: 's1',
        keyword: 'dvojník',
        profile: planProfile(memorySite),
        reason: 'duplicate',
        rejectedAt: now,
      })
      expect(logAction).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'KEYWORD_PLAN_REFRESHED',
          metadata: expect.objectContaining({
            suggestions: 7,
            fresh: 7,
            known: 0,
            retained: 0,
            outOfScope: 1,
            rejected: { covered: 1, duplicate: 1, poor: 1, navigational: 1, other: 1 },
          }),
        }),
      )
    })

    it('remembers what already ranks and what Google merges into another topic', async () => {
      findClusters.mockResolvedValue([])
      suggest(['hlavní otázka', 'stejné výsledky', 'naše stránka'])
      const shared = ['a', 'b', 'c'].map((host) => ({
        type: 'organic',
        rank_absolute: 1,
        url: `https://${host}.example.com/same`,
        domain: `${host}.example.com`,
        title: 'Stejná stránka',
        description: 'Stejná stránka',
      }))
      const answer = dataForSeo.getMockImplementation()!
      dataForSeo.mockImplementation(async (path: string, task: { keyword: string }) => {
        if (!path.includes('/serp/')) return answer(path, task)
        if (task.keyword === 'naše stránka')
          return {
            cost: 0.002,
            result: { items: [{ ...shared[0], url: 'https://kava.cz/espresso', domain: 'kava.cz' }] },
          }
        return { cost: 0.002, result: { items: shared } }
      })
      await refreshKeywordPlan({ ...memorySite, domain: 'kava.cz' }, now)
      const reasons = stored()
      expect(reasons['naše stránka']).toBe('ranking')
      expect(Object.values(reasons)).toEqual(expect.arrayContaining(['merged', 'ranking']))
    })

    it('never remembers a pin, which only the current assessment may set aside', async () => {
      findClusters.mockResolvedValue([
        { id: 'pin', keyword: 'připnuté téma', status: 'PINNED', keywords: [{ keyword: 'připnuté téma' }] },
      ])
      suggest(['připnuté téma'])
      assessment(() => ({ write: false, articleFit: 'poor' }))
      await refreshKeywordPlan(memorySite, now)
      expect(tx.keywordRejection.createMany).not.toHaveBeenCalled()
    })

    it('asks again about a topic judged without SERP evidence', async () => {
      findClusters.mockResolvedValue([])
      suggest(['bez důkazů', 's důkazy'])
      const answer = dataForSeo.getMockImplementation()!
      dataForSeo.mockImplementation(async (path: string, task: { keyword: string }) => {
        if (path.includes('/serp/') && task.keyword === 'bez důkazů') throw new Error('timeout')
        return answer(path, task)
      })
      assessment(() => ({ write: false }))
      await refreshKeywordPlan(memorySite, now)
      expect(stored()).toEqual({ 's důkazy': 'other' })
    })
  })

  it('fails when every seed fails, so nothing half-empty replaces the plan', async () => {
    dataForSeo.mockRejectedValue(new Error('DataForSEO down'))
    await expect(
      refreshKeywordPlan({ id: 's1', language: 'cs', keywords: ['espresso', 'káva', 'mlýnek'] }),
    ).rejects.toThrow('DataForSEO down')
    expect(tx.keywordCluster.deleteMany).not.toHaveBeenCalled()
  })
})

beforeEach(stubImports)
