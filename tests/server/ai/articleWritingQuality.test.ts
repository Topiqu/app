// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'
import { ARTICLE_QUALITY_EFFORT, ARTICLE_QUALITY_LEVELS } from '../../../shared/utils/articleQuality'

// The config reads the publisher's own writing from the database; these tests have none.
vi.mock('../../../server/utils/ai/voiceProfile', () => ({ voiceProfileFor: async () => null }))

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
  await stubNitroImports(import('../../../server/utils/ai/insight'), 'insightSchema')
  await stubNitroImports(import('../../../server/utils/community'), 'readCommunityInsight')
  await stubNitroImports(import('../../../server/utils/ai/researchEvidence'), 'researchTopic')
  await stubNitroImports(import('../../../server/utils/ai/editorialPolicy'), 'editorialPolicy')
  await stubNitroImports(
    import('../../../server/utils/ai/articleQuality'),
    'AUTHOR_ACCOUNT_RULE',
    'SOURCE_CONFLICT_RULE',
    'OBLIGATION_SCOPE_RULE',
  )
  await stubNitroImports(import('../../../server/utils/knowledge/retrieve'), 'retrieveKnowledge')
  await stubNitroImports(import('../../../server/utils/databaseJson'), 'toDatabaseJson')
  await stubNitroImports(import('../../../server/utils/aiUsage'), 'recordAiUsage')
  await stubNitroImports(import('../../../server/utils/ai/articleUsage'), 'withArticleUsageStage')
  await stubNitroImports(import('../../../server/utils/articleGenerationAudit'), 'auditArticleStep')
  await stubNitroImports(import('../../../server/utils/ai/formats'), 'formatRules', 'selectedModulesFor')
  await stubNitroImports(import('../../../server/utils/ai/modelRegistry'), 'articleWriterId')
}

await stubImports()

const { buildArticleConfig, publisherPages } = await import('../../../server/utils/ai/articleConfig')

afterEach(() => vi.unstubAllGlobals())

const setup = (storedQuality: string | undefined) => {
  const model = vi.fn(() => 'selected-writer')
  vi.stubGlobal('aiModel', model)
  vi.stubGlobal('prisma', {
    clientSite: {
      findFirstOrThrow: async () => ({
        language: 'en',
        plan: 'PREMIUM',
        features: [{ isActive: true }],
        articleQuality: storedQuality,
      }),
    },
    knowledgeSource: { findMany: async () => [] },
    externalPublication: { findMany: async () => [] },
  })
  return model
}

const effortOf = (config: { providerOptions: { openai: { reasoningEffort: string } } }) =>
  config.providerOptions.openai.reasoningEffort

describe('article quality configuration', () => {
  const WRITERS = { STANDARD: 'claude-sonnet-5-5', HIGH: 'claude-sonnet-5-5', ULTRA: 'claude-sonnet-5-5' } as const

  it.each(ARTICLE_QUALITY_LEVELS)('writes %s with its own model', async (quality) => {
    const model = setup(quality)
    const { config } = await buildArticleConfig('site-1', 'A useful article', { research: false })
    expect(model).toHaveBeenCalledWith('articleWriter', WRITERS[quality])
    expect(config.model).toBe('selected-writer')
    expect(effortOf(config)).toBe(ARTICLE_QUALITY_EFFORT[quality])
  })

  it('keeps the quality captured at the start of a run when settings change during research', async () => {
    const model = setup('STANDARD')
    await buildArticleConfig('site-1', 'A useful article', { research: false, articleQuality: 'ULTRA' })
    expect(model).toHaveBeenCalledWith('articleWriter', 'claude-sonnet-5-5')
  })

  it('defaults older settings to Standard', async () => {
    const model = setup(undefined)
    const { config } = await buildArticleConfig('site-1', 'A useful article', { research: false })
    expect(model).toHaveBeenCalledWith('articleWriter', 'claude-sonnet-5-5')
    expect(effortOf(config)).toBe('high')
  })
})

describe('knowledge-only writing', () => {
  it('reads the knowledge instead of researching, and keeps the article as full and direct as any other', async () => {
    setup('STANDARD')
    vi.stubGlobal('prisma', {
      clientSite: {
        findFirstOrThrow: async () => ({
          language: 'cs',
          plan: 'PRO',
          features: [{ isActive: true }],
          articleQuality: 'STANDARD',
          knowledgeOnly: true,
        }),
      },
      knowledgeSource: { findMany: async () => [] },
      externalPublication: { findMany: async () => [] },
    })
    const researchTopic = vi.fn()
    const retrieveKnowledge = vi.fn(async () => ({
      brief: '[K1] Povrch podlahy nesmí překročit 27 °C.',
      publicUrls: [],
      linkTargets: [],
      pages: [],
      used: [],
      names: [],
      tokens: 0,
    }))
    vi.stubGlobal('researchTopic', researchTopic)
    vi.stubGlobal('retrieveKnowledge', retrieveKnowledge)

    // An editor run asks for research and no knowledge; the blog's setting wins on both.
    const result = await buildArticleConfig('site-1', 'Spáry v podlaze po zapnutí topení', { knowledgeQuery: null })
    expect(researchTopic).not.toHaveBeenCalled()
    expect(retrieveKnowledge).toHaveBeenCalledWith('site-1', 'Spáry v podlaze po zapnutí topení', expect.anything())
    expect(result.knowledgeOnly).toBe(true)
    expect(result.config.instructions).toContain("The publisher's own materials are the authority")
    // The materials rule what they state; a professional's figures fill the rest instead of being left out.
    expect(result.config.instructions).toContain(
      'write as an experienced professional of the field from your own knowledge',
    )
    expect(result.config.instructions).not.toContain('Every specific fact')
    expect(result.config.instructions).toContain('never hedge')
    expect(result.config.instructions).toContain('as complete, direct and confident as any other')
  })
})

describe('free writing', () => {
  it('gives the writer the publisher, its materials and a few hard rules, and none of the format or style rules', async () => {
    setup('HIGH')
    vi.stubGlobal('prisma', {
      clientSite: {
        findFirstOrThrow: async () => ({
          name: 'Podlahy Dub',
          domain: 'podlahy-dub.example',
          audience: 'Majitelé bytů a domů',
          language: 'cs',
          plan: 'PRO',
          features: [{ isActive: true }],
          articleQuality: 'HIGH',
          knowledgeOnly: true,
          freeWriting: true,
        }),
      },
      knowledgeSource: { findMany: async () => [] },
      externalPublication: { findMany: async () => [] },
    })
    vi.stubGlobal('retrieveKnowledge', async () => ({
      brief: '[K1] Povrch podlahy nesmí překročit 27 °C.',
      publicUrls: [],
      linkTargets: [],
      pages: [],
      used: [],
      names: [],
      tokens: 0,
    }))

    const result = await buildArticleConfig('site-1', 'Spáry po zapnutí topení', { format: 'guide', modules: [] })
    const { instructions } = result.config
    expect(result.freeWriting).toBe(true)
    expect(instructions).toContain('The assignment is in the prompt')
    expect(instructions).toContain('Povrch podlahy nesmí překročit 27 °C.')
    expect(instructions).toContain('Write everything in Czech')
    expect(instructions).toContain('Never recommend another company')
    expect(instructions).toContain('a professional of the field gives a customer')
    expect(instructions).toContain('Never tell the reader what our materials lack')
    // The full prompt's rules, from the generic opening to the format contract, stay out.
    expect(instructions).not.toContain('Use appropriate headings')
    expect(instructions).not.toContain('resurrection')
    expect(instructions).not.toContain('Length budget')
    // Nothing was asked for beyond the text, so every other part stays empty.
    expect(instructions).toContain('"polls": []')
    expect(instructions).toContain('"quizzes": []')
    expect(instructions).toContain('"videos": []')
    expect(instructions).not.toContain('The author asked for these parts')

    // An author's poll, quiz and video came back empty while the contract said "[]" for every article.
    const asked = await buildArticleConfig('site-1', 'Spáry po zapnutí topení', {
      format: 'guide',
      modules: ['answer', 'faq', 'poll', 'quiz', 'youtube'],
    })
    const requested = asked.config.instructions
    expect(requested).toContain('The author asked for these parts as well, and each is owed')
    expect(requested).toContain('one [[POLL1]] marker')
    expect(requested).toContain('one [[QUIZ1]] marker')
    expect(requested).toContain('one [[VIDEO1]] marker')
    expect(requested).toContain('"polls": [{"question"')
    expect(requested).toContain('"quizzes": [{"title"')
    expect(requested).toContain('"videos": [{"url"')
    expect(requested).toContain('"keyTakeaways": []')
    // Images were not ticked: no slot and no instruction for the body.
    expect(requested).toContain('"images": []')
    expect(requested).toContain('with the slots [[POLL1]], [[QUIZ1]], [[VIDEO1]] as bare markers')

    // The type an author picks is owed too: a satire had explained in its body what was invented.
    expect(requested).toContain('The author chose this type of article: guide. Procedural.')
    expect(requested).not.toContain('illustrative narrative')
    const story = await buildArticleConfig('site-1', 'Satira o spárách', {
      format: 'story',
      modules: ['answer'],
      illustrative: true,
    })
    expect(story.config.instructions).toContain('The author chose this type of article: story.')
    expect(story.config.instructions).toContain('the body never contains a sentence explaining what is fictional')
    expect(story.config.instructions).toContain('This story is invented, so no photo of its scenes exists')
  })
})

describe('first-party product rules', () => {
  it('keeps a figure our entry lacks unknown instead of borrowing it from a variant or the web', async () => {
    setup('STANDARD')
    vi.stubGlobal('retrieveKnowledge', async () => ({
      brief: '[K1] "Ilaria 24 idro" · NAMED IN THE BRIEF',
      publicUrls: [],
      linkTargets: [],
      pages: [],
      used: [],
      names: ['Ilaria 24 idro'],
      tokens: 0,
    }))
    const { config } = await buildArticleConfig('site-1', 'Compare Ilaria 24 idro', {
      research: false,
      knowledgeQuery: 'Ilaria 24 idro',
    })
    expect(config.instructions).toContain("Never fill it from a sibling variant's entry or from a web source")
    expect(config.instructions).toContain('"some sellers state"')
  })
})

describe('publisher media pages', () => {
  it('keeps feed products and pages on the blog or website host, not third-party knowledge', () => {
    const links = [
      { url: 'https://www.atmos-shop.cz/kotle/dc-25-s', productId: null },
      { url: 'https://blog.atmos-shop.cz/servis', productId: null },
      { url: 'https://shop.example.test/p/42', productId: 'product-42' },
      { url: 'https://www.atmos.cz/katalog.pdf', productId: null },
      { url: 'not a url', productId: null },
    ]
    expect(publisherPages(links, { domain: 'blog.topiqu.com', websiteUrl: 'https://atmos-shop.cz' })).toEqual([
      'https://www.atmos-shop.cz/kotle/dc-25-s',
      'https://blog.atmos-shop.cz/servis',
      'https://shop.example.test/p/42',
    ])
  })
})

beforeEach(stubImports)
