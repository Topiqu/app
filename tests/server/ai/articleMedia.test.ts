import { load } from 'cheerio'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'
import { parseXPostUrl, xPostHtml } from '../../../shared/utils/articleEmbeds'
import { applyContentSlots, dropAuthoredImages } from '../../../shared/utils/contentSlots'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/aiUsage'), 'recordAiUsage')
  await stubNitroImports(import('../../../server/utils/ai/articleUsage'), 'withArticleUsageStage')
  await stubNitroImports(import('../../../server/utils/images/verify'), 'imageDepicts')
  await stubNitroImports(import('../../../server/utils/ai/formats'), 'applyFormat', 'formatRules', 'selectedModulesFor')
  await stubNitroImports(import('../../../server/utils/sanitize'), 'escapeHtml')
  await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
  await stubNitroImports(import('../../../server/utils/ai/articleLinks'), 'linkArticle')
  await stubNitroImports(import('../../../server/utils/images/stores'), 'storeMediaSource')
  await stubNitroImports(import('../../../server/utils/databaseJson'), 'toDatabaseJson')
  await stubNitroImports(import('../../../server/utils/articleGenerationAudit'), 'auditArticleStep')
  await stubNitroImports(import('../../../server/utils/images/caption'), 'buildImageHtml')
  await stubNitroImports(import('../../../server/utils/images/selection'), 'createImageSelection', 'photoSubjectQuery')
  await stubNitroImports(import('../../../server/utils/storage'), 'putToCdn')
  await stubNitroImports(import('../../../server/utils/images/publicFetch'), 'fetchPublicUrl', 'readLimitedBody')
  await stubNitroImports(
    import('../../../server/utils/images/optimize'),
    'optimizeGeneratedImage',
    'IMMUTABLE_IMAGE_CACHE_CONTROL',
  )
  await stubNitroImports(
    import('../../../server/utils/images/press'),
    'findPressImage',
    'findOwnImage',
    'loadPressImages',
    'youtubeThumbnailImage',
  )
  await stubNitroImports(import('../../../server/utils/ai/articleMedia'), 'finalizeArticle')
  await stubNitroImports(
    import('../../../server/utils/ai/researchEvidence'),
    'filterResearchSources',
    'researchTopic',
    'extractResearchUrls',
    'researchEvidence',
    'retrievedResearchSources',
  )
  await stubNitroImports(
    import('../../../server/utils/ai/editorialPolicy'),
    'editorialPolicy',
    'AUTHORIAL_REASONING',
    'ILLUSTRATIVE_STORY',
  )
  await stubNitroImports(import('../../../server/utils/ai/insight'), 'insightSchema')
  await stubNitroImports(import('../../../server/utils/planFeatures'), 'activeFeatureFilter')
  await stubNitroImports(import('../../../server/utils/community'), 'readCommunityInsight')
  await stubNitroImports(
    import('../../../server/utils/ai/articleQuality'),
    'buildRevisionPrompt',
    'reviewArticle',
    'revisionEvidence',
    'AUTHOR_ACCOUNT_RULE',
    'SOURCE_CONFLICT_RULE',
    'OBLIGATION_SCOPE_RULE',
  )
  await stubNitroImports(import('../../../server/utils/knowledge/retrieve'), 'retrieveKnowledge')
  await stubNitroImports(import('../../../server/utils/ai/articleConfig'), 'buildArticleConfig')
  await stubNitroImports(import('../../../server/utils/images/chain'), 'findStockImage')
  await stubNitroImports(import('../../../server/utils/images/steam'), 'createSteamImageSearch')
  await stubNitroImports(import('../../../server/utils/images/appStore'), 'createAppStoreImageSearch')
}

await stubImports()

const { streamArticle } = await import('../../../server/utils/ai/article')
const { findStockImage } = await import('../../../server/utils/images/chain')
const { finalizeArticle, imageSlotAnchors, stockOrigin } = await import('../../../server/utils/ai/articleMedia')
const { createArticleGenerationAudit } = await import('../../../server/utils/articleGenerationAudit')

// The config reads the publisher's own writing from the database; these tests have none.
vi.mock('../../../server/utils/ai/voiceProfile', () => ({ voiceProfileFor: async () => null }))
vi.mock('../../../server/utils/images/chain', () => ({
  findStockImage: vi.fn(),
}))
const { steamSearch } = vi.hoisted(() => ({
  steamSearch: vi.fn<(query: string, accept: (image: any) => boolean) => Promise<any>>(async () => null),
}))
vi.mock('../../../server/utils/images/steam', () => ({ createSteamImageSearch: () => steamSearch }))
const { imageDepicts } = vi.hoisted(() => ({ imageDepicts: vi.fn(async () => ({ depicts: true })) }))
vi.mock('../../../server/utils/images/verify', () => ({ imageDepicts }))
vi.mock('../../../server/utils/images/appStore', () => ({ createAppStoreImageSearch: () => async () => null }))
vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: vi.fn(),
  streamText: vi.fn(() => ({})),
}))

const draft = () => ({
  title: 'The Witcher 4',
  perex: 'Ciri leads the new game.',
  content: '<h2>Ciri</h2>[[IMAGE1]][[IMAGE2]][[IMAGE2]][[IMAGE3]]',
  answer: '',
  keyTakeaways: [],
  faq: [],
  coverImage: { type: 'photo' as const, query: 'Witcher 4 Ciri', broaderQuery: '' },
  images: [1, 2, 3].map(() => ({
    type: 'photo' as const,
    query: 'Witcher 4 Ciri',
    caption: 'An invented scene the writer has not seen.',
  })),
  polls: [],
  videos: [],
  tags: [],
  sources: [],
})
const aiCover = (query = 'abstract game design') => ({ type: 'generate' as const, query, broaderQuery: '' })
const hit = (id: string) => ({
  kind: 'photo' as const,
  image: {
    url: `https://images.test/${id}`,
    alt: 'Verified catalogue description',
    credit: { source: 'archive', sourceUrl: `https://archive.test/${id}` },
  },
})

beforeEach(() => {
  vi.mocked(findStockImage).mockReset()
  imageDepicts.mockReset().mockResolvedValue({ depicts: true })
  steamSearch.mockReset()
  vi.stubGlobal('getServerTranslator', async () => (key: string) => key)
  vi.stubGlobal('dropBlankLines', (content: string) => content)
  vi.stubGlobal('applyContentSlots', applyContentSlots)
  vi.stubGlobal('dropAuthoredImages', dropAuthoredImages)
  vi.stubGlobal('generateImage', vi.fn())
  vi.stubGlobal('usedLibraryImageUrls', async () => [])
})
afterEach(() => vi.unstubAllGlobals())

describe('article media finalization', () => {
  it('audits a failed AI cover and still returns the usable article', async () => {
    const log = vi.fn()
    vi.stubGlobal('logAction', log)
    vi.stubGlobal('reportCaughtError', vi.fn())
    vi.mocked(generateImage).mockRejectedValue(new Error('Image provider unavailable'))
    vi.mocked(findStockImage).mockResolvedValue(null)
    const audit = createArticleGenerationAudit({ attemptId: 'attempt-1', mode: 'manual', clientSiteId: 'site' })
    const result = await finalizeArticle({ ...draft(), coverImage: aiCover(), images: [] }, 'en', {
      allowGeneratedImages: true,
      audit,
    })
    expect(result.title).toBe('The Witcher 4')
    expect(result.articleImageUrl).toBe('')
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ARTICLE_GENERATION_STEP_FAILED',
        metadata: expect.objectContaining({
          stage: 'image_generation',
          slot: 'cover',
          attemptId: 'attempt-1',
          error: 'Image provider unavailable',
        }),
      }),
    )
  })
  it.each([
    { plan: 'BASIC', isActive: true, requested: true },
    { plan: 'PRO', isActive: false, requested: true },
    { plan: 'PRO', isActive: true, requested: false },
  ])('enforces site and request permissions before synthesis: %j', async ({ plan, isActive, requested }) => {
    vi.stubGlobal('prisma', {
      clientSite: {
        findFirstOrThrow: vi.fn().mockResolvedValue({ language: 'en', plan, features: [{ isActive }] }),
      },
      knowledgeSource: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
      externalPublication: { findMany: vi.fn().mockResolvedValue([]) },
    })
    vi.stubGlobal('aiModel', () => 'test-model')
    vi.mocked(findStockImage).mockResolvedValue(null)
    const generation = await streamArticle('site', 'Game design', { research: false, allowGeneratedImages: requested })
    const object = { ...draft(), coverImage: aiCover('game design'), images: [] }
    await generation.finalize(object, { allowGeneratedImages: true })
    expect(generateImage).not.toHaveBeenCalled()
  })
  it('emits each asset once and never repeats the cover in the body', async () => {
    vi.mocked(findStockImage)
      .mockResolvedValueOnce(hit('cover'))
      .mockResolvedValueOnce(hit('cover'))
      .mockResolvedValueOnce(hit('body'))
      .mockResolvedValueOnce(hit('body'))
    const onImage = vi.fn()
    const result = await finalizeArticle(draft(), 'en', { onImage })
    expect(result.articleImageUrl).toBe('https://images.test/cover')
    expect(result.content.match(/<img /g)).toHaveLength(1)
    expect(result.content).not.toContain('images.test/cover')
    expect(result.content).not.toContain('invented scene')
    expect(result.content).not.toContain('[[IMAGE')
    expect(onImage).toHaveBeenCalledTimes(1)
  })

  it('leaves documentary misses empty instead of synthesizing or duplicating a body image', async () => {
    vi.mocked(findStockImage).mockResolvedValueOnce(null).mockResolvedValueOnce(hit('body')).mockResolvedValue(null)
    const result = await finalizeArticle(draft())
    expect(result.articleImageUrl).toBe('')
    expect(result.content.match(/<img /g)).toHaveLength(1)
    expect(generateImage).not.toHaveBeenCalled()
  })

  it('fills a slot the writer wrapped in its own markup and drops the images it guessed', async () => {
    vi.mocked(findStockImage).mockResolvedValueOnce(null).mockResolvedValueOnce(hit('body')).mockResolvedValue(null)
    const result = await finalizeArticle({
      ...draft(),
      content:
        '<figure><img src="[[IMAGE1]]" alt="Plot" /><figcaption>Plot</figcaption></figure><p>a</p>' +
        '<figure><img src="[[IMAGE2]]" alt="Hills" /><figcaption>Hills</figcaption></figure>' +
        '<img src="https://listing.test/photo.jpg" alt="Listing">',
      images: draft().images.slice(0, 2),
    })
    expect(result.content.match(/<img /g)).toHaveLength(1)
    expect(result.content).toContain('images.test/body')
    expect(result.content).not.toMatch(/alt="(Plot|Hills|Listing)"|listing\.test|Hills<\/figcaption>/)
  })

  it('escapes a poll question and its options into their attributes', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    const result = await finalizeArticle({
      ...draft(),
      content: '<p>a</p>[[POLL1]]',
      images: [],
      polls: [{ question: 'Who wins the "1v1"?', options: ['Jotaro', 'Tom & <b>Jerry</b>'] }],
    })
    const poll = load(result.content)('div[data-type="poll"]')
    expect(poll.attr('data-question')).toBe('Who wins the "1v1"?')
    expect(JSON.parse(poll.attr('data-options')!)).toEqual([{ label: 'Jotaro' }, { label: 'Tom & <b>Jerry</b>' }])
  })

  it('embeds a video only through its slot and drops a link the writer wrote in its place', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    const finalized = await finalizeArticle(
      {
        ...draft(),
        content: `<p>a</p><p><a href="${video}">Video na YouTube</a></p><p>b</p>[[VIDEO1]]`,
        images: [],
        videos: [{ url: video, caption: 'Odmrazování' }],
      },
      'cs',
    )

    expect(finalized.content).not.toContain('Video na YouTube')
    expect(finalized.content).toMatch(
      /^<p>a<\/p><p>b<\/p><figure class="article-video"><div data-youtube-video><iframe class="youtube-video" src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ"/,
    )
  })

  it('fills a quiz slot with its questions, dropping a question whose answer index misses', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    const question = (correct: number) => ({
      question: 'Kolik?',
      options: ['Jedna', 'Dvě "2"'],
      correct,
      explanation: ' Protože. ',
    })
    const object = (...corrects: number[]) => ({
      ...draft(),
      content: '<p>a</p>[[QUIZ1]]<p>b</p>',
      images: [],
      quizzes: [{ title: ' Čísla ', questions: corrects.map(question) }],
    })

    const quiz = load((await finalizeArticle(object(1, 2, 0))).content)('div[data-type="quiz"]')
    expect(quiz.attr('data-title')).toBe('Čísla')
    expect(quiz.attr('data-quiz-id')).toBeUndefined()
    expect(JSON.parse(quiz.attr('data-questions')!)).toEqual([
      {
        question: 'Kolik?',
        options: [{ label: 'Jedna' }, { label: 'Dvě "2"', correct: true }],
        explanation: 'Protože.',
      },
      {
        question: 'Kolik?',
        options: [{ label: 'Jedna', correct: true }, { label: 'Dvě "2"' }],
        explanation: 'Protože.',
      },
    ])
  })

  it('drops a quiz left without questions, and its slot', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    const finalized = await finalizeArticle({
      ...draft(),
      content: '<p>a</p>[[QUIZ1]]<p>b</p>',
      images: [],
      quizzes: [
        { title: '', questions: [{ question: 'Kolik?', options: ['Jedna', 'Dvě'], correct: 2, explanation: '' }] },
      ],
    })
    expect(finalized.content).toBe('<p>a</p><p>b</p>')
  })

  it('embeds only an X post the research brief listed, and drops a slot it cannot fill', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    const fetchXPost = vi.fn(async (url: string) => ({
      url,
      author: 'Jan',
      handle: 'jan',
      text: 'Citovaný příspěvek',
      date: null,
      media: false,
    }))
    vi.stubGlobal('fetchXPost', fetchXPost)
    vi.stubGlobal('parseXPostUrl', parseXPostUrl)
    vi.stubGlobal('xPostHtml', xPostHtml)
    // Finalization fills slots in place, so each call gets its own draft.
    const object = () => ({
      ...draft(),
      content: '<p>a</p>[[XPOST1]]<p>b</p>',
      images: [],
      xPosts: [{ url: 'https://twitter.com/jan/status/1?s=20' }],
    })

    const listed = await finalizeArticle(object(), 'cs', { xPostUrls: ['https://x.com/jan/status/1'] })
    expect(listed.content).toMatch(
      /^<p>a<\/p><blockquote data-type="x-post" data-url="https:\/\/x\.com\/jan\/status\/1"/,
    )
    expect(fetchXPost).toHaveBeenCalledWith('https://x.com/jan/status/1', 'cs')

    fetchXPost.mockClear()
    expect((await finalizeArticle(object(), 'cs', { xPostUrls: [] })).content).toBe('<p>a</p><p>b</p>')
    expect(fetchXPost).not.toHaveBeenCalled()

    fetchXPost.mockRejectedValue(new Error('gone'))
    expect((await finalizeArticle(object(), 'cs', { xPostUrls: ['https://x.com/jan/status/1'] })).content).toBe(
      '<p>a</p><p>b</p>',
    )
  })

  it('never generates a cover or body image when AI fallback is disabled', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    const object = {
      ...draft(),
      coverImage: aiCover(),
      images: [{ type: 'generate' as const, query: 'abstract game design', caption: '' }],
    }
    const result = await finalizeArticle(object, 'en', { allowGeneratedImages: false })
    expect(generateImage).not.toHaveBeenCalled()
    expect(result.articleImageUrl).toBe('')
    expect(result.content).not.toContain('<img')
    expect(findStockImage).toHaveBeenCalledTimes(2)
  })

  it('uses AI only after existing image searches miss and permission is enabled', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    vi.mocked(generateImage).mockResolvedValue({
      url: 'https://images.test/generated',
      width: 1200,
      height: 800,
    } as never)
    const object = { ...draft(), coverImage: aiCover(), images: [] }
    const result = await finalizeArticle(object, 'en', { allowGeneratedImages: true })
    expect(vi.mocked(findStockImage).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(generateImage).mock.invocationCallOrder[0]!,
    )
    expect(generateImage).toHaveBeenCalledTimes(1)
    expect(result.articleImageCredit?.kind).toBe('ai')
  })

  it('preserves tenant ownership and generated file metadata when registering cover and inline media', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    let sequence = 0
    vi.mocked(generateImage).mockImplementation(async (_prompt, opts) => {
      const id = ++sequence
      const storageKey = `article-images/${opts?.clientSiteId}/generated-${id}.webp`
      return {
        url: `https://cdn.example.invalid/${storageKey}`,
        storageKey,
        mimeType: 'image/webp',
        contentHash: `hash-${id}`,
        sizeBytes: 100 + id,
        width: 1200,
        height: 800,
      } as never
    })
    const register = vi.fn(async (input: Parameters<typeof registerMediaAsset>[0]) => ({ ...input, id: input.url }))
    vi.stubGlobal('registerMediaAsset', register)
    const object = {
      ...draft(),
      coverImage: aiCover(),
      content: '<p>Article</p>[[IMAGE1]]',
      images: [{ type: 'generate' as const, query: 'editorial landscape', caption: 'Landscape' }],
    }

    const results = await Promise.all(
      ['tenant-a', 'tenant-b'].map((clientSiteId) =>
        finalizeArticle(object, 'en', { clientSiteId, allowGeneratedImages: true }),
      ),
    )

    expect(register).toHaveBeenCalledTimes(4)
    for (const [input] of register.mock.calls) {
      expect(input.storageKey).toMatch(new RegExp(`^article-images/${input.clientSiteId}/generated-`))
      expect(input).toMatchObject({
        origin: 'TOPIQU_AI',
        mimeType: 'image/webp',
        contentHash: expect.stringMatching(/^hash-/),
        sizeBytes: expect.any(Number),
        width: 1200,
        height: 800,
      })
      expect(input.url).toBe(`https://cdn.example.invalid/${input.storageKey}`)
    }
    for (const [index, clientSiteId] of ['tenant-a', 'tenant-b'].entries()) {
      expect(results[index]?.articleImageUrl).toContain(`/article-images/${clientSiteId}/`)
      expect(results[index]?.content).toContain(`/article-images/${clientSiteId}/`)
    }
  })

  it('describes a generated body image with its instruction, never a searched one', async () => {
    vi.mocked(findStockImage)
      .mockResolvedValueOnce(hit('cover'))
      .mockResolvedValueOnce(hit('body'))
      .mockResolvedValue(null)
    vi.mocked(generateImage).mockResolvedValue({ url: 'https://images.test/ai', width: 1200, height: 800 } as never)
    const object = {
      ...draft(),
      content: '<p>a</p>[[IMAGE1]][[IMAGE2]]',
      images: [
        { type: 'photo' as const, query: 'Witcher 4 Ciri', caption: 'An invented scene the writer has not seen.' },
        { type: 'generate' as const, query: 'construction site inspection', caption: 'Inspector checking rebar' },
      ],
    }
    const result = await finalizeArticle(object, 'en', { allowGeneratedImages: true })
    expect(result.content).toContain('alt="Inspector checking rebar"')
    expect(result.content).toContain('<figcaption><span data-ai-disclosure>articles.image.ai</span></figcaption>')
    expect(result.content).not.toContain('invented scene')
  })

  it('does not generate when an existing cover was found, even with permission', async () => {
    vi.mocked(findStockImage).mockResolvedValue(hit('existing'))
    const object = { ...draft(), coverImage: aiCover(), images: [] }
    expect((await finalizeArticle(object, 'en', { allowGeneratedImages: true })).articleImageUrl).toBe(
      'https://images.test/existing',
    )
    expect(generateImage).not.toHaveBeenCalled()
  })

  it('falls back from the exact cover subject to its broader subject, labelled as illustrative', async () => {
    vi.mocked(findStockImage).mockResolvedValueOnce(null).mockResolvedValueOnce(hit('mountains'))
    const object = {
      ...draft(),
      coverImage: { type: 'photo' as const, query: 'wooden bungalow Jeseniky', broaderQuery: 'Jeseniky mountains' },
      images: [],
    }
    const result = await finalizeArticle(object, 'en', { allowGeneratedImages: true })
    expect(findStockImage).toHaveBeenLastCalledWith('photo', 'Jeseniky mountains', undefined, expect.any(Function))
    expect(result.articleImageUrl).toBe('https://images.test/mountains')
    expect(result.articleImageCredit?.kind).toBe('illustration')
    expect(generateImage).not.toHaveBeenCalled()
  })

  it('falls back from an exact body subject to a photo of the object alone, labelled as illustrative', async () => {
    vi.mocked(findStockImage).mockImplementation(async (_type, query) =>
      query === 'air source heat pump' ? hit('heat-pump') : null,
    )
    vi.mocked(generateImage).mockResolvedValue({ url: 'https://images.test/ai', width: 1200, height: 800 } as never)
    const object = {
      ...draft(),
      coverImage: aiCover(),
      content: '<h2>Hluk</h2>[[IMAGE1]]',
      images: [
        {
          type: 'stock' as const,
          query: 'Czech family house outdoor air source heat pump',
          broaderQuery: 'air source heat pump',
          caption: 'Venkovní jednotka u rodinného domu.',
        },
      ],
    }
    const result = await finalizeArticle(object, 'cs', { allowGeneratedImages: true })
    expect(result.content).toContain('https://images.test/heat-pump')
    expect(generateImage).toHaveBeenCalledTimes(1) // the abstract cover only
  })

  it('judges a broader picture by the picture wanted in its slot and the text around it', async () => {
    vi.mocked(findStockImage).mockImplementation(async (_type, query, _chains, accept) =>
      query === 'sound level meter' && (await accept!(hit('meter').image)) ? hit('meter') : null,
    )
    imageDepicts.mockResolvedValue({ depicts: false })
    const object = {
      ...draft(),
      coverImage: aiCover(),
      content: '<p>Úvod článku.</p><h2>Hluk</h2><p>Hluk měříme zvukoměrem u plotu.</p>[[IMAGE1]]',
      images: [
        {
          type: 'stock' as const,
          query: 'sound level meter at garden fence',
          broaderQuery: 'sound level meter',
          caption: 'Měření hluku zvukoměrem u plotu.',
        },
      ],
    }
    await finalizeArticle(object, 'cs')
    expect(imageDepicts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        query: 'sound level meter',
        type: 'stock',
        wanted: 'Měření hluku zvukoměrem u plotu.',
        context: expect.stringContaining('Hluk měříme zvukoměrem u plotu.'),
      }),
      undefined,
    )
  })

  it('never takes a store screenshot for a broader subject that happens to be an app title', async () => {
    steamSearch.mockImplementation(async (query, accept) => {
      const screenshot = { url: 'https://shared.steamstatic.com/ss_heatpump.jpg', alt: 'Heat Pump' }
      return query === 'heat pump outdoor unit' && accept(screenshot) ? screenshot : null
    })
    vi.mocked(findStockImage).mockImplementation(async (_type, query) =>
      query === 'heat pump outdoor unit' ? hit('heat-pump') : null,
    )
    const object = {
      ...draft(),
      coverImage: {
        type: 'stock' as const,
        query: 'air source heat pump outdoor unit beside house wall',
        broaderQuery: 'heat pump outdoor unit',
      },
      images: [],
    }
    const result = await finalizeArticle(object, 'cs', { allowGeneratedImages: true })
    expect(steamSearch).not.toHaveBeenCalledWith('heat pump outdoor unit', expect.any(Function))
    expect(result.articleImageUrl).toBe('https://images.test/heat-pump')
  })

  it('looks at a store screenshot before taking it, since a generic app title prefixes many queries', async () => {
    steamSearch.mockImplementation(async (_query, accept) => {
      const screenshot = { url: 'https://shared.steamstatic.com/ss_heatpump.jpg', alt: 'Heat Pump' }
      return accept(screenshot) ? screenshot : null
    })
    imageDepicts.mockImplementation(async (image: { url: string }) => ({ depicts: !image.url.includes('steamstatic') }))
    vi.mocked(findStockImage).mockImplementation(async (_type, _query, _chains, accept) =>
      (await accept!(hit('unit').image)) ? hit('unit') : null,
    )
    const object = {
      ...draft(),
      coverImage: { type: 'stock' as const, query: 'heat pump outdoor unit old house', broaderQuery: '' },
      images: [],
    }
    expect((await finalizeArticle(object, 'cs')).articleImageUrl).toBe('https://images.test/unit')
  })

  it('never reuses a library photo another article of the blog already shows', async () => {
    vi.stubGlobal('usedLibraryImageUrls', async () => ['https://images.test/coffee'])
    vi.stubGlobal('registerMediaAsset', async (input: { url: string }) => ({ ...input, id: input.url }))
    vi.mocked(findStockImage).mockResolvedValue(hit('coffee'))
    vi.mocked(generateImage).mockResolvedValue({ url: 'https://images.test/ai', width: 1200, height: 800 } as never)
    const object = {
      ...draft(),
      coverImage: { type: 'stock' as const, query: 'coffee beans', broaderQuery: '' },
      images: [],
    }
    const result = await finalizeArticle(object, 'cs', { clientSiteId: 'site', allowGeneratedImages: true })
    expect(result.articleImageUrl).toBe('https://images.test/ai')
  })

  it('draws an AI picture from its caption, and a cover from the title only as context', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    vi.mocked(generateImage).mockImplementation(
      async (prompt) => ({ url: `https://images.test/${prompt.length}`, width: 1200, height: 800 }) as never,
    )
    const object = {
      ...draft(),
      coverImage: aiCover(),
      content: '<h2>Hluk</h2>[[IMAGE1]][[IMAGE2]]',
      images: ['Měření hluku zvukoměrem u plotu.', 'Vnitřní hydraulický modul v technické místnosti.'].map(
        (caption) => ({ type: 'stock' as const, query: 'heat pump', broaderQuery: '', caption }),
      ),
    }
    await finalizeArticle(object, 'cs', { allowGeneratedImages: true })
    const prompts = vi.mocked(generateImage).mock.calls.map((call) => call[0])
    expect(prompts).toContain('heat pump. Měření hluku zvukoměrem u plotu.')
    expect(prompts).toContain('heat pump. Vnitřní hydraulický modul v technické místnosti.')
    expect(prompts).toContain('abstract game design. Context only, not the subject: an article titled "The Witcher 4".')
  })

  it('lets a planned cover subject lead the AI cover and the check of found covers', async () => {
    const candidate = hit('unit')
    vi.mocked(findStockImage).mockImplementation(async (_type, _query, _chains, accept) => {
      await accept!(candidate.image)
      return null
    })
    imageDepicts.mockResolvedValue({ depicts: false })
    vi.mocked(generateImage).mockResolvedValue({ url: 'https://images.test/ai', width: 1024, height: 1024 } as never)
    const subject = 'Venkovní jednotka tepelného čerpadla u zdi domu.'
    await finalizeArticle({ ...draft(), coverImage: aiCover('heat pump unit'), images: [] }, 'cs', {
      allowGeneratedImages: true,
      coverSubject: subject,
    })
    expect(vi.mocked(generateImage).mock.calls[0]![0]).toBe(`heat pump unit. ${subject}`)
    expect(imageDepicts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ wanted: subject, language: 'cs' }),
      undefined,
    )
  })

  it('describes a found picture in the language of the article, not the archive', async () => {
    const found = hit('meter')
    vi.mocked(findStockImage).mockImplementation(async (_type, query, _chains, accept) =>
      query === 'sound level meter' && (await accept!(found.image)) ? found : null,
    )
    imageDepicts.mockResolvedValue({ depicts: true, alt: 'Zvukoměr měří hluk u plotu.' })
    const object = {
      ...draft(),
      coverImage: aiCover(),
      content: '<h2>Hluk</h2>[[IMAGE1]]',
      images: [{ type: 'stock' as const, query: 'sound level meter', broaderQuery: '', caption: 'Měření hluku.' }],
    }
    const result = await finalizeArticle(object, 'cs')
    expect(result.content).toContain('alt="Zvukoměr měří hluk u plotu."')
    expect(result.content).not.toContain('Verified catalogue description')
  })

  it('illustrates a photo cover nobody photographed without depicting people or the event', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    vi.mocked(generateImage).mockResolvedValue({ url: 'https://images.test/ai', width: 1200, height: 800 } as never)
    const object = {
      ...draft(),
      coverImage: { type: 'photo' as const, query: 'wooden bungalow Jeseniky', broaderQuery: 'Jeseniky mountains' },
      images: [],
    }
    const result = await finalizeArticle(object, 'en', { allowGeneratedImages: true })
    expect(vi.mocked(generateImage).mock.calls[0]![0]).toMatch(/Jeseniky mountains.*No people/)
    expect(result.articleImageUrl).toBe('https://images.test/ai')
    expect(result.articleImageCredit?.kind).toBe('ai')
  })

  it('illustrates an invented story scene nobody photographed, but leaves a real article slot empty', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    vi.mocked(generateImage).mockResolvedValue({ url: 'https://images.test/ai', width: 1200, height: 800 } as never)
    const object = () => ({
      ...draft(),
      coverImage: aiCover(),
      content: '<h2>Nádraží</h2>[[IMAGE1]]',
      images: [{ type: 'photo' as const, query: 'Vsetin railway station', caption: 'Nádraží ve Vsetíně.' }],
    })

    const plain = await finalizeArticle(object(), 'en', { allowGeneratedImages: true })
    expect(plain.content).not.toContain('<img')

    vi.mocked(generateImage).mockClear()
    vi.mocked(generateImage).mockResolvedValueOnce({
      url: 'https://images.test/cover',
      width: 1200,
      height: 800,
    } as never)
    vi.mocked(generateImage).mockResolvedValueOnce({
      url: 'https://images.test/scene',
      width: 1200,
      height: 800,
    } as never)
    const illustrated = await finalizeArticle(object(), 'en', { allowGeneratedImages: true, illustrative: true })
    expect(vi.mocked(generateImage).mock.calls.map((call) => call[0])).toContainEqual(
      expect.stringMatching(/Vsetin railway station.*No people/),
    )
    // The caption was written for the photo that was not found: a drawing without people must not carry it.
    expect(illustrated.content).toContain('https://images.test/scene')
    expect(illustrated.content).not.toContain('Nádraží ve Vsetíně.')
  })

  it('uses a labelled subject portrait when a specific event query has no licensed match', async () => {
    vi.mocked(findStockImage).mockResolvedValueOnce(null).mockResolvedValueOnce(hit('babis-portrait'))
    const object = {
      ...draft(),
      coverImage: { type: 'photo' as const, query: 'Andrej Babis Petr Pavel 2026 meeting', broaderQuery: '' },
      images: [],
    }
    const result = await finalizeArticle(object, 'en', { allowGeneratedImages: true })
    expect(findStockImage).toHaveBeenNthCalledWith(
      1,
      'photo',
      'Andrej Babis Petr Pavel 2026 meeting',
      undefined,
      expect.any(Function),
    )
    expect(findStockImage).toHaveBeenNthCalledWith(2, 'photo', 'Andrej Babis', undefined, expect.any(Function))
    expect(result.articleImageCredit?.kind).toBe('illustration')
    expect(generateImage).not.toHaveBeenCalled()
  })

  describe('vision check of library images', () => {
    const insulation = {
      ...draft(),
      title: 'Dotace na zateplení 2026',
      coverImage: { type: 'stock' as const, query: 'house facade insulation', broaderQuery: '' },
      images: [],
    }
    /** Offers the candidates in order, each through the caller's `accept`, like a provider. */
    const offering = (ids: string[]) =>
      vi.mocked(findStockImage).mockImplementation(async (_intent, _query, _chains, accept) => {
        for (const id of ids) if (!accept || (await accept(hit(id).image))) return hit(id)
        return null
      })

    it('looks at each library candidate and moves past one that shows something else', async () => {
      offering(['grand-canyon-ceremony', 'facade'])
      imageDepicts.mockResolvedValueOnce({ depicts: false }).mockResolvedValueOnce({ depicts: true })

      const result = await finalizeArticle(insulation, 'en')

      expect(result.articleImageUrl).toBe('https://images.test/facade')
      expect(imageDepicts).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'https://images.test/grand-canyon-ceremony' }),
        expect.objectContaining({
          title: 'Dotace na zateplení 2026',
          query: 'house facade insulation',
          type: 'stock',
          context: expect.stringContaining('Ciri leads the new game.'),
        }),
        undefined,
      )
    })

    it('looks at no more than three candidates per search and leaves the slot to the fallback', async () => {
      offering(['a', 'b', 'c', 'd', 'e'])
      imageDepicts.mockResolvedValue({ depicts: false })

      const result = await finalizeArticle(insulation, 'en')

      expect(imageDepicts).toHaveBeenCalledTimes(3)
      expect(result.articleImageUrl).toBe('')
    })

    it('records each look in the generation audit', async () => {
      const log = vi.fn()
      vi.stubGlobal('logAction', log)
      offering(['facade'])
      imageDepicts.mockResolvedValue({ depicts: true })
      const audit = createArticleGenerationAudit({ attemptId: 'attempt-1', mode: 'manual', clientSiteId: 'site' })

      await finalizeArticle(insulation, 'en', { audit })

      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: expect.objectContaining({ stage: 'image_check', depicts: true }),
        }),
      )
    })
  })

  it('never synthesizes the people or event of an unavailable documentary cover', async () => {
    vi.mocked(findStockImage).mockResolvedValue(null)
    vi.mocked(generateImage).mockResolvedValue({ url: 'https://images.test/ai', width: 1200, height: 800 } as never)
    const object = {
      ...draft(),
      coverImage: { type: 'photo' as const, query: 'Andrej Babis 2026 meeting', broaderQuery: '' },
      images: [],
    }
    const result = await finalizeArticle(object, 'en', { allowGeneratedImages: true })
    expect(vi.mocked(generateImage).mock.calls[0]![0]).toMatch(
      /No people, faces, logos, text or depiction of a specific real event/,
    )
    expect(result.articleImageCredit?.kind).toBe('ai')
  })
})

it('leaves an unavailable documentary photo empty instead of inventing one', async () => {
  vi.mocked(findStockImage).mockResolvedValue(null)
  const object = { ...draft(), coverImage: null, images: [draft().images[0]!] }
  const result = await finalizeArticle(object, 'en', { allowGeneratedImages: true })
  expect(result.content).not.toContain('<img')
  expect(generateImage).not.toHaveBeenCalled()
})

it('prefers a real photo of a named subject over AI and reports where every image came from', async () => {
  vi.mocked(findStockImage).mockResolvedValueOnce(null).mockResolvedValueOnce(hit('babis')).mockResolvedValue(null)
  vi.mocked(generateImage).mockResolvedValue({
    url: 'https://images.test/generated',
    width: 1200,
    height: 800,
  } as never)
  const onMedia = vi.fn()
  const object = {
    ...draft(),
    content: '<h2>Ciri</h2>[[IMAGE1]][[IMAGE2]]',
    coverImage: { type: 'stock' as const, query: 'Andrej Babis press conference crowd', broaderQuery: '' },
    images: [
      { type: 'generate' as const, query: 'abstract data flow', caption: '' },
      { type: 'photo' as const, query: 'Witcher 4 Ciri', caption: '' },
    ],
  }
  const result = await finalizeArticle(object, 'en', { allowGeneratedImages: true, onMedia })
  expect(findStockImage).toHaveBeenNthCalledWith(2, 'photo', 'Andrej Babis', undefined, expect.any(Function))
  expect(result.articleImageUrl).toBe('https://images.test/babis')
  expect(generateImage).toHaveBeenCalledTimes(1)
  expect(onMedia).toHaveBeenLastCalledWith(
    expect.objectContaining({ stage: 'complete', found: 2, total: 3, cover: 'library', slots: ['ai', null] }),
  )
})

describe('auto-published media rights', () => {
  let n = 0
  const register = vi.fn(async (input: Record<string, any>) => ({
    id: `asset-${input.url}`,
    url: input.url,
    deliveryUrl: input.deliveryUrl,
    origin: input.origin,
    sourceUrl: input.sourceUrl ?? null,
    author: input.author ?? null,
    license: input.license ?? null,
    attribution: input.attribution ?? null,
    attributionRequired: input.attributionRequired ?? false,
    rightsConfirmedAt: null,
    metadataSignals: null,
  }))
  const object = () => ({
    ...draft(),
    content: '<h2>Ciri</h2>[[IMAGE1]][[IMAGE2]]',
    images: [
      { type: 'photo' as const, query: 'Witcher 4 Ciri', caption: '' },
      { type: 'generate' as const, query: 'abstract quest map', caption: '' },
    ],
  })
  // Unlicensed stock registers as EXTERNAL, which needs a person to confirm permission.
  const unclear = () => hit(`stock-${++n}`)
  const free = () => {
    const found = hit(`free-${++n}`)
    return { ...found, image: { ...found.image, credit: { ...found.image.credit, license: 'CC0 1.0' } } }
  }
  /** Each search offers an unclear candidate first, then `fallback` when the caller filters. */
  const library = (fallback: (() => ReturnType<typeof hit>) | null) =>
    vi.mocked(findStockImage).mockImplementation(async (_intent, _query, _chains, accept) => {
      const first = unclear()
      if (!accept || (await accept(first.image))) return first
      const next = fallback?.()
      return next && (await accept(next.image)) ? next : null
    })
  const auto = { clientSiteId: 'site', allowGeneratedImages: true, requireClearRights: true }

  beforeEach(() => {
    n = 0
    register.mockClear()
    vi.stubGlobal('registerMediaAsset', register)
    vi.mocked(generateImage).mockImplementation(
      async () => ({ url: `https://images.test/ai-${++n}`, width: 1200, height: 800 }) as never,
    )
  })

  it('takes the next real image with clear rights before any AI', async () => {
    library(free)
    const result = await finalizeArticle(object(), 'en', auto)
    expect(result.articleImageUrl).toContain('images.test/free-')
    expect(result.content.match(/<img /g)).toHaveLength(2)
    expect(result.content).not.toContain('images.test/stock-')
    expect(generateImage).not.toHaveBeenCalled()
  })

  it('falls back to AI only when no real image is clear, and never for a photo slot', async () => {
    library(null)
    const result = await finalizeArticle(object(), 'en', auto)
    expect(result.articleImageCredit?.kind).toBe('ai')
    expect(result.content.match(/<img /g)).toHaveLength(1)
    expect(result.content).toContain('images.test/ai-')
  })

  it('reports where an unfilled photo slot stood so the editor can fill it in place', async () => {
    library(null)
    const onMedia = vi.fn()
    await finalizeArticle(object(), 'en', { ...auto, onMedia })
    expect(onMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({
        stage: 'complete',
        slots: [null, 'ai'],
        slotUrls: [null, expect.stringContaining('images.test/ai-')],
        coverUrl: expect.stringContaining('images.test/ai-'),
        gaps: [{ slot: 1, query: 'Witcher 4 Ciri', after: 'Ciri' }],
      }),
    )
  })

  it('keeps an unclear real cover for review when no illustration is available', async () => {
    library(null)
    const result = await finalizeArticle(object(), 'en', { clientSiteId: 'site', requireClearRights: true })
    expect(result.articleImageUrl).toContain('images.test/stock-')
    expect(result.content).not.toContain('<img')
  })

  it('keeps the first found images when a person reviews the article', async () => {
    library(free)
    const result = await finalizeArticle(object(), 'en', { clientSiteId: 'site', allowGeneratedImages: true })
    expect(result.articleImageUrl).toContain('images.test/stock-')
    expect(result.content.match(/images\.test\/free-/g)).toBeNull()
    expect(generateImage).not.toHaveBeenCalled()
  })

  it.each([
    ['public domain', { license: 'Public Domain Mark 1.0' }],
    ['CC0 without an author', { license: 'CC0 1.0' }],
    ['credited CC BY', { license: 'CC BY-SA 4.0', author: 'Jan Novák' }],
  ])('uses %s stock without confirmation', async (_, credit) => {
    vi.mocked(findStockImage).mockImplementation(async () => {
      const found = hit(`free-${++n}`)
      return { ...found, image: { ...found.image, credit: { ...found.image.credit, ...credit } } }
    })
    const result = await finalizeArticle(object(), 'en', auto)
    expect(result.content.match(/<img /g)).toHaveLength(2)
    expect(generateImage).not.toHaveBeenCalled()
  })

  const steam = () =>
    steamSearch.mockImplementation(async (_query, accept) => {
      const url = `https://shared.steamstatic.com/ss_${++n}.jpg`
      const image = {
        url,
        alt: 'The Witcher 4',
        credit: { source: 'The Witcher 4 — CD Projekt (Steam)', sourceUrl: url },
      }
      return accept(image) ? image : null
    })

  it('files a re-hosted store image as publisher media by its original address', async () => {
    library(null)
    steamSearch.mockImplementation(async (_query, accept) => {
      const url = `https://cdn.topiqu.test/article-images/official-${++n}.jpg`
      const image = {
        url,
        alt: 'The Witcher 4',
        credit: { source: 'Official media', sourceUrl: 'https://cdn1.epicgames.com/offer/witcher/key-art.jpg' },
      }
      return accept(image) ? image : null
    })
    const result = await finalizeArticle(object(), 'en', auto)
    expect(result.articleImageUrl).toContain('official-')
    expect(register.mock.calls[0]?.[0].origin).toBe('PUBLISHER')
  })

  it('files an image from the publisher’s own knowledge page as publisher media on autopilot', async () => {
    library(null)
    const page = 'https://www.atmos-shop.test/kotel-dc-25-s'
    const image = {
      url: 'https://cdn.topiqu.test/article-images/official-dc25s.jpg',
      alt: 'Atmos DC 25 S',
      credit: {
        author: 'Atmos shop',
        authorUrl: page,
        source: 'Official media',
        sourceUrl: 'https://www.atmos-shop.test/img/dc25s.jpg',
      },
    }
    const loaded = vi.fn(async (pages: string[]) => (pages.includes(page) ? [image] : []))
    vi.stubGlobal('loadPressImages', loaded)
    vi.stubGlobal(
      'findPressImage',
      async (images: (typeof image)[], _query: string, accept: (found: typeof image) => boolean) =>
        images.find(accept) ?? null,
    )
    const result = await finalizeArticle(object(), 'en', {
      ...auto,
      publisherMediaPages: [page],
      officialMediaPages: [page, 'https://press.test/kit'],
    })
    expect(result.articleImageUrl).toBe(image.url)
    expect(register.mock.calls[0]?.[0].origin).toBe('PUBLISHER')
    expect(loaded.mock.calls).toEqual([[[page], 6], [['https://press.test/kit']]])
  })

  it('uses credited Steam screenshots on autopilot and files them as publisher media', async () => {
    library(null)
    steam()
    const result = await finalizeArticle(object(), 'en', auto)
    expect(result.articleImageUrl).toContain('steamstatic.com')
    expect(result.content.match(/<img /g)).toHaveLength(2)
    expect(register.mock.calls.every(([input]) => input.origin === 'PUBLISHER')).toBe(true)
    expect(generateImage).not.toHaveBeenCalled()
  })

  it.each([
    ['Public Domain Mark 1.0', 'PUBLIC_DOMAIN'],
    ['PD-US', 'PUBLIC_DOMAIN'],
    ['CC0 1.0', 'PUBLIC_DOMAIN'],
    ['CC BY-SA 4.0', 'CREATIVE_COMMONS'],
    ['CC BY-NC 2.0', 'EXTERNAL'],
    ['CC BY-NC-SA 4.0', 'EXTERNAL'],
    ['GFDL', 'EXTERNAL'],
    [undefined, 'EXTERNAL'],
  ])('classifies %s as %s', (license, origin) => {
    expect(stockOrigin(license)).toBe(origin)
  })
})

describe("the publisher's own product", () => {
  const page = 'https://www.bewooden.test/drevene-motylky/buteo'
  const own = {
    url: 'https://www.bewooden.test/picture/w960/buteo.jpg',
    alt: 'Dřevěný motýlek Buteo',
    credit: {
      author: 'BeWooden',
      authorUrl: page,
      source: 'Official media',
      sourceUrl: 'https://www.bewooden.test/b.jpg',
    },
  }
  const cover = {
    type: 'stock' as const,
    query: 'wooden bow tie groom',
    broaderQuery: 'groom and best man suits',
    ownProduct: true,
  }
  const object = (coverImage: typeof cover) => ({
    ...draft(),
    content: '<h2>Motýlky</h2>[[IMAGE1]]',
    coverImage,
    images: [
      { type: 'stock' as const, query: 'wooden bow tie', broaderQuery: '', ownProduct: true, caption: 'Motýlek.' },
    ],
  })
  const options = { allowGeneratedImages: true, publisherMediaPages: [page] }

  beforeEach(() => {
    vi.stubGlobal('loadPressImages', async (pages: string[]) => (pages.includes(page) ? [own] : []))
    vi.stubGlobal(
      'findOwnImage',
      async (images: (typeof own)[], _query: string, accept: (image: typeof own) => Promise<boolean>) => {
        for (const image of images) if (await accept(image)) return image
        return null
      },
    )
    vi.mocked(generateImage).mockResolvedValue({ url: 'https://images.test/ai', width: 1200, height: 800 } as never)
  })

  it('shows its own photo, judged by sight, and never asks an archive or draws one', async () => {
    const result = await finalizeArticle(object(cover), 'cs', options)
    expect(result.articleImageUrl).toBe(own.url)
    expect(imageDepicts).toHaveBeenCalledWith(own, expect.objectContaining({ own: true }), undefined)
    expect(findStockImage).not.toHaveBeenCalled()
    // The body slot finds the photo already on the cover and stays empty rather than drawn.
    expect(result.content).not.toContain('<img')
    expect(generateImage).not.toHaveBeenCalled()
  })

  it('takes the best of its photos for the cover, and the first that fits for a body slot', async () => {
    const photo = (name: string) => {
      const url = `https://www.bewooden.test/picture/w960/${name}.jpg`
      return { ...own, url, credit: { ...own.credit, sourceUrl: url } }
    }
    const fits: Record<string, number> = { casual: 4, groom: 5, field: 4 }
    vi.stubGlobal('loadPressImages', async (pages: string[]) =>
      pages.includes(page) ? Object.keys(fits).map(photo) : [],
    )
    imageDepicts.mockImplementation(async (image: { url: string }) => {
      const fit = fits[image.url.split('/').pop()!.replace('.jpg', '')]!
      return { depicts: fit >= 4, fit }
    })
    const result = await finalizeArticle(object(cover), 'cs', options)
    expect(result.articleImageUrl).toBe(photo('groom').url)
    // The body slot does not wait for a better one.
    expect(result.content).toContain(photo('casual').url)

    fits.groom = 4
    imageDepicts.mockClear()
    const tied = await finalizeArticle(object(cover), 'cs', options)
    expect(tied.articleImageUrl).toBe(photo('casual').url)
    expect(imageDepicts.mock.calls.filter(([, check]) => check.wanted !== 'Motýlek.')).toHaveLength(3)
  })

  it('falls back to a scene without the product, and the check rejects the product itself', async () => {
    imageDepicts.mockImplementation(async (_image: unknown, check: { own?: boolean }) => ({ depicts: !check.own }))
    vi.mocked(findStockImage).mockImplementation(async (_intent, _query, _chains, accept) => {
      const found = hit('scene')
      return (await accept!(found.image)) ? found : null
    })
    const result = await finalizeArticle(object(cover), 'cs', options)
    expect(findStockImage).toHaveBeenCalledWith('photo', 'groom and best man suits', undefined, expect.any(Function))
    expect(imageDepicts).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://images.test/scene' }),
      expect.objectContaining({ avoid: 'wooden bow tie groom' }),
      undefined,
    )
    expect(result.articleImageUrl).toBe('https://images.test/scene')
    expect(result.articleImageCredit?.kind).toBe('illustration')
  })

  it('tells every archive check what the publisher sells, even for a picture not marked as its product', async () => {
    vi.stubGlobal('loadPressImages', async (pages: string[]) =>
      pages.includes(page) ? [{ ...own, product: 'Dřevěný motýlek Buteo' }] : [],
    )
    vi.mocked(findStockImage).mockImplementation(async (_intent, _query, _chains, accept) => {
      const found = hit('stock')
      return (await accept!(found.image)) ? found : null
    })
    await finalizeArticle(
      object({ ...cover, query: 'groom and best man suits', broaderQuery: '', ownProduct: false }),
      'cs',
      options,
    )
    expect(imageDepicts).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://images.test/stock' }),
      expect.objectContaining({ avoid: 'Dřevěný motýlek Buteo' }),
      undefined,
    )
  })

  it('draws at most the scene, and nothing at all without one', async () => {
    imageDepicts.mockResolvedValue({ depicts: false })
    const scene = await finalizeArticle(object(cover), 'cs', options)
    expect(scene.articleImageUrl).toBe('https://images.test/ai')
    expect(vi.mocked(generateImage).mock.calls[0]![0]).toContain('groom and best man suits')
    expect(vi.mocked(generateImage).mock.calls[0]![0]).not.toContain('bow tie')

    vi.mocked(generateImage).mockClear()
    vi.mocked(findStockImage).mockClear()
    const none = await finalizeArticle(object({ ...cover, broaderQuery: '' }), 'cs', options)
    expect(none.articleImageUrl).toBe('')
    expect(findStockImage).not.toHaveBeenCalled()
    expect(generateImage).not.toHaveBeenCalled()
  })
})

beforeEach(stubImports)

describe('image slot anchors', () => {
  it('records the block each marker sits in or follows, without whitespace', () => {
    const anchors = imageSlotAnchors(
      '<p>Úvod článku.</p>[[IMAGE1]]<h2>Cena</h2><p>Text [[IMAGE2]]</p><ul>\n<li>a</li>\n<li>b</li></ul><figure><img src="[[IMAGE3]]"></figure>',
    )
    expect(anchors.get(1)).toBe('Úvodčlánku.')
    expect(anchors.get(2)).toBe('Text')
    expect(anchors.get(3)).toBe('ab')
  })

  it('anchors a marker before any text to the article start', () => {
    expect(imageSlotAnchors('[[IMAGE1]]<p>První</p>').get(1)).toBeNull()
  })
})
