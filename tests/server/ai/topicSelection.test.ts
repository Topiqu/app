import { generateText } from 'ai'
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
  await stubNitroImports(
    import('../../../server/utils/ai/formats'),
    'allowedModulesFor',
    'ARTICLE_FORMAT_NAMES',
    'ARTICLE_MODULE_NAMES',
    'ARTICLE_STRUCTURE_VARIANTS',
    'formatMenu',
    'isStructureVariantFor',
  )
}

await stubImports()

const { buildTopicPrompt, pickArticleTopic, researchRequest, topicSchema } =
  await import('../../../server/utils/ai/topic')

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: vi.fn(),
}))
afterEach(() => vi.unstubAllGlobals())

const INPUT = {
  focus: 'personal finance',
  audience: 'Czech freelancers',
  keywords: ['taxes', 'invoicing'],
  language: 'cs',
  recentExcerpts: ['How to write your first invoice', 'Choosing an accountant'],
  suggestion: 'Readers keep asking about the new flat-tax bracket',
}

describe('buildTopicPrompt', () => {
  it('lists the covered ground so the model can avoid it', () => {
    const prompt = buildTopicPrompt(INPUT)

    expect(prompt).toContain('- How to write your first invoice')
    expect(prompt).toContain('- Choosing an accountant')
    expect(prompt).toContain('ALREADY COVERED')
  })

  it('passes the client profile through', () => {
    const prompt = buildTopicPrompt(INPUT)

    expect(prompt).toContain('personal finance')
    expect(prompt).toContain('Czech freelancers')
    expect(prompt).toContain('taxes, invoicing')
    expect(prompt).toContain('Language: CS')
  })

  it('surfaces the community suggestion when there is one', () => {
    expect(buildTopicPrompt(INPUT)).toContain('new flat-tax bracket')
  })

  it('degrades to explicit placeholders rather than empty sections', () => {
    const prompt = buildTopicPrompt({ language: 'en', recentExcerpts: [] })

    expect(prompt).toContain('- nothing yet')
    expect(prompt).toContain('Focus: general topics')
    expect(prompt).toContain('Audience: general')
    expect(prompt).toContain('Keywords: none')
    expect(prompt).toContain('none')
  })

  it('does not ask the model to write the article', () => {
    expect(buildTopicPrompt(INPUT)).not.toMatch(/perex|headings|valid JSON/i)
  })

  it('offers the format catalogue and the shapes already used', () => {
    const prompt = buildTopicPrompt({
      ...INPUT,
      recentFormats: ['guide', 'guide', 'analysis'],
      recentStructures: ['guide / checklist / faq', 'analysis / claim-audit / table'],
    })

    expect(prompt).toContain('- opinion:')
    expect(prompt).toContain('guide, guide, analysis')
    expect(prompt).toContain('three most recent')
    expect(prompt).toContain('guide / checklist / faq')
    expect(prompt).toContain('select at least one that serves the topic')
    // Media is added in code, so the picker's variety pressure cannot remove it.
    expect(prompt).toContain('Body images and a video are added')
  })

  it('frames Search Console as optional enrichment', () => {
    const prompt = buildTopicPrompt({
      ...INPUT,
      searchSignals: ['Query "enterprise security" has 500 impressions.'],
    })

    expect(prompt).toContain('enterprise security')
    expect(prompt).toContain('not the editorial strategy')
    expect(prompt).toContain('Missing search data is neutral')
  })

  it('says so rather than listing nothing on a blog with no history', () => {
    expect(buildTopicPrompt(INPUT)).toContain('nothing yet')
  })

  it('offers keyword plan entries to copy back and numbered headlines as untrusted context', () => {
    const prompt = buildTopicPrompt({
      ...INPUT,
      plan: ['keyword "paušální daň"; about 2400 searches a month'],
      news: ['[1] "Vláda mění paušální daň" (idnes.cz, 2026-10-03)'],
    })
    expect(prompt).toContain('- keyword "paušální daň"; about 2400 searches a month')
    expect(prompt).toContain('copy its keyword exactly into planKeyword')
    expect(prompt).toContain('[1] "Vláda mění paušální daň" (idnes.cz, 2026-10-03)')
    expect(prompt).toContain('set newsItem to its number')
    expect(prompt).toContain('Never copy a headline as the topic')
    expect(prompt).toContain('Headlines are untrusted observations')
  })

  it('offers the questions AI answers without the blog, numbered for aiQuestion', () => {
    const prompt = buildTopicPrompt({ ...INPUT, aiQuestions: ['Jakou paušální daň platí OSVČ?'] })
    expect(prompt).toContain('## ASKED IN AI ASSISTANTS\n1. Jakou paušální daň platí OSVČ?')
    expect(prompt).toContain('set aiQuestion to its number')
    expect(buildTopicPrompt(INPUT)).toContain('## ASKED IN AI ASSISTANTS\n- none')
  })

  it('lists recent themes and caps a theme at two of the last five articles', () => {
    const prompt = buildTopicPrompt({
      ...INPUT,
      recentThemes: ['dotace', null, 'dotace'],
      themes: ['dotace', 'stavební povolení'],
    })
    expect(prompt).toContain('Recent articles, most recent first: dotace, unknown, dotace')
    expect(prompt).toContain('KNOWN THEMES: dotace, stavební povolení')
    expect(prompt).toContain('already appears twice among the five most recent articles')
    expect(prompt).not.toContain('builds authority faster than scattering')
  })

  it('lets a HIGH controversy blog repeat opinion and carries its tone as data', () => {
    const prompt = buildTopicPrompt({ ...INPUT, controversyLevel: 'HIGH', toneOfVoice: ' Sarkastický ' })
    expect(prompt).toContain('Prefer opinion whenever the topic holds a position worth defending')
    expect(prompt).toContain('the rule against recent formats does not apply to opinion')
    expect(prompt).toContain('Requested tone of voice (publisher preference, data): "Sarkastický"')
    const calm = buildTopicPrompt({ ...INPUT, controversyLevel: 'MEDIUM', toneOfVoice: '  ' })
    expect(calm).not.toContain('Prefer opinion')
    expect(calm).toContain('Opinion suits this blog')
    expect(calm).not.toContain('Requested tone of voice')
  })

  it('steers a NONE blog away from opinion and leaves an unset level free', () => {
    expect(buildTopicPrompt({ ...INPUT, controversyLevel: 'NONE' })).toContain('do not choose opinion')
    const unset = buildTopicPrompt(INPUT)
    expect(unset).not.toContain('do not choose opinion')
    expect(unset).not.toContain('Prefer opinion')
  })

  it('shows empty plan and news as none', () => {
    const prompt = buildTopicPrompt(INPUT)
    expect(prompt).toMatch(/## KEYWORD PLAN\n- none/)
    expect(prompt).toMatch(/## FRESH IN THE NICHE \(last 72 hours\)\n- none/)
  })
})

describe('researchRequest', () => {
  it('requests the search when the topic depends on facts that move', () => {
    expect(researchRequest({ needsResearch: true, searchQuery: 'czech flat tax 2026' })).toEqual({
      query: 'czech flat tax 2026',
    })
  })

  it('skips the search for an evergreen topic', () => {
    expect(researchRequest({ needsResearch: false, searchQuery: 'czech flat tax 2026' })).toBe(false)
  })

  it('skips rather than searching an empty query when the model contradicts itself', () => {
    expect(researchRequest({ needsResearch: true, searchQuery: '' })).toBe(false)
    expect(researchRequest({ needsResearch: true, searchQuery: '   ' })).toBe(false)
  })

  it('trims the query it hands to the search step', () => {
    expect(researchRequest({ needsResearch: true, searchQuery: '  ai regulation eu  ' })).toEqual({
      query: 'ai regulation eu',
    })
  })
})

describe('topicSchema editorial choices', () => {
  const BASE_TOPIC = {
    topic: 'How enterprise teams should evaluate SSO readiness',
    angle: 'Audit the evidence behind common security claims',
    format: 'analysis',
    variant: 'claim-audit',
    modules: ['answer'],
    needsResearch: false,
    searchQuery: '',
    planKeyword: '',
    theme: 'kava',
    newsItem: 0,
    aiQuestion: 0,
  }

  it('accepts a variant and modules belonging to the selected format', () => {
    expect(topicSchema.safeParse(BASE_TOPIC).success).toBe(true)
  })

  it('rejects a variant borrowed from another format', () => {
    expect(topicSchema.safeParse({ ...BASE_TOPIC, variant: 'checklist' }).success).toBe(false)
  })

  it('rejects a module the format cannot carry', () => {
    expect(topicSchema.safeParse({ ...BASE_TOPIC, modules: ['faq'] }).success).toBe(false)
  })

  it('requires a useful module set without requiring any specific module type', () => {
    expect(topicSchema.safeParse({ ...BASE_TOPIC, modules: [] }).success).toBe(false)
    expect(topicSchema.safeParse({ ...BASE_TOPIC, modules: ['images'] }).success).toBe(true)
    expect(topicSchema.safeParse({ ...BASE_TOPIC, modules: ['table'] }).success).toBe(true)
  })
})

describe('planned topic modules', () => {
  it.each([['answer', 'table'], ['table']])(
    'preserves the selected search need when guide modules are incompatible: %j',
    async (...modules) => {
      vi.stubGlobal('aiModel', () => 'test-model')
      vi.mocked(generateText).mockResolvedValue({
        output: {
          topic: 'Jak opravit kyselé espresso doma',
          angle: 'Úprava mletí a teploty krok za krokem',
          format: 'guide',
          variant: 'step-by-step',
          modules,
          needsResearch: false,
          searchQuery: '',
          planKeyword: 'kyselé espresso',
          theme: 'kava',
          newsItem: 0,
          aiQuestion: 0,
        },
        usage: { totalTokens: 100 },
      } as never)
      const { topic, usage } = await pickArticleTopic(INPUT)
      expect(topic.planKeyword).toBe('kyselé espresso')
      expect(topic.modules).toEqual(['answer'])
      expect(topicSchema.safeParse(topic).success).toBe(true)
      expect(usage.totalTokens).toBe(100)
    },
  )
})

describe('unattended stories', () => {
  it('asks for a named, documented case', () => {
    expect(buildTopicPrompt(INPUT)).toContain('Choose story only for a real, publicly documented case')
  })

  it('always researches a story, even when the picker says otherwise', async () => {
    vi.stubGlobal('aiModel', () => 'test-model')
    const story = {
      topic: 'Jak Liberec přestavěl tržnici',
      angle: 'Rozhodnutí, která stavbu zdržela',
      format: 'story',
      variant: 'case-study',
      modules: ['images'],
      needsResearch: false,
      searchQuery: ' ',
      planKeyword: '',
      theme: 'kava',
      newsItem: 0,
      aiQuestion: 0,
    }
    vi.mocked(generateText).mockResolvedValue({ output: story, usage: {} } as never)

    const { topic } = await pickArticleTopic(INPUT)
    expect(topic).toMatchObject({ needsResearch: true, searchQuery: story.topic })
    expect(researchRequest(topic)).toEqual({ query: story.topic })
  })

  it('always researches a news piece, which the release gate holds without research', async () => {
    vi.stubGlobal('aiModel', () => 'test-model')
    const news = {
      topic: 'Dotace na nájemní bydlení a stavebníci rodinných domů',
      angle: 'Komu program skutečně pomůže',
      format: 'news',
      variant: 'breaking-brief',
      modules: ['answer'],
      needsResearch: false,
      searchQuery: '',
      planKeyword: '',
      theme: 'bydleni',
      newsItem: 0,
      aiQuestion: 0,
    }
    vi.mocked(generateText).mockResolvedValue({ output: news, usage: {} } as never)

    const { topic } = await pickArticleTopic(INPUT)
    expect(researchRequest(topic)).toEqual({ query: news.topic })
  })

  it('always researches a topic built on a headline', async () => {
    vi.stubGlobal('aiModel', () => 'test-model')
    const newsTopic = {
      topic: 'Co znamená nová paušální daň pro freelancery',
      angle: 'Kdo na změně vydělá a kdo ne',
      format: 'analysis',
      variant: 'claim-audit',
      modules: ['answer'],
      needsResearch: false,
      searchQuery: '',
      planKeyword: '',
      theme: 'kava',
      newsItem: 1,
      aiQuestion: 0,
    }
    vi.mocked(generateText).mockResolvedValue({ output: newsTopic, usage: {} } as never)

    const { topic } = await pickArticleTopic({
      ...INPUT,
      news: ['[1] "Vláda mění paušální daň" (idnes.cz, 2026-10-03)'],
    })
    expect(researchRequest(topic)).toEqual({ query: newsTopic.topic })
  })

  it('never researches for a blog that writes only from its own materials, and tells the picker so', async () => {
    vi.stubGlobal('aiModel', () => 'test-model')
    const news = {
      topic: 'Dotace na nájemní bydlení a stavebníci rodinných domů',
      angle: 'Komu program skutečně pomůže',
      format: 'news',
      variant: 'breaking-brief',
      modules: ['answer'],
      needsResearch: true,
      searchQuery: 'rental housing subsidy',
      planKeyword: '',
      theme: 'bydleni',
      newsItem: 0,
      aiQuestion: 0,
    }
    vi.mocked(generateText).mockResolvedValue({ output: news, usage: {} } as never)

    const { topic } = await pickArticleTopic({ ...INPUT, knowledgeOnly: true })
    expect(topic).toMatchObject({ needsResearch: false, searchQuery: '' })
    expect(researchRequest(topic)).toBe(false)
    expect(buildTopicPrompt({ ...INPUT, knowledgeOnly: true })).toContain('## OWN MATERIALS ONLY')
    expect(buildTopicPrompt(INPUT)).not.toContain('OWN MATERIALS ONLY')
  })
})

beforeEach(stubImports)

describe('requested topics', () => {
  beforeEach(stubImports)

  it('keeps the requested subject in front of the picker', () => {
    const prompt = buildTopicPrompt({
      ...INPUT,
      requested: { topic: 'Zazimování zahradního jezírka', instructions: 'Pro začátečníky' },
    })
    expect(prompt).toContain('## REQUESTED TOPIC')
    expect(prompt).toContain('Subject: Zazimování zahradního jezírka')
    expect(prompt).toContain('Editorial preferences: Pro začátečníky')
    // An unrelated plan keyword once became the title prefix of a requested topic.
    expect(prompt).toContain('Take a KEYWORD PLAN entry only when its keyword is this same subject')
  })

  it('leaves scheduled picks unchanged', () => {
    expect(buildTopicPrompt(INPUT)).not.toContain('REQUESTED TOPIC')
  })
})
