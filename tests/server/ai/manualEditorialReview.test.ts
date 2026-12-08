import { NoObjectGeneratedError, streamText } from 'ai'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/aiUsage'), 'recordAiUsage')
  await stubNitroImports(import('../../../server/utils/ai/articleUsage'), 'withArticleUsageStage')
  await stubNitroImports(import('../../../server/utils/images/verify'), 'imageDepicts')
  await stubNitroImports(import('../../../server/utils/ai/formats'), 'applyFormat', 'formatRules', 'selectedModulesFor')
  await stubNitroImports(import('../../../server/utils/sanitize'), 'escapeHtml')
  await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
  await stubNitroImports(import('../../../server/utils/ai/articleLinks'), 'linkArticle')
  await stubNitroImports(
    import('../../../server/utils/images/selection'),
    'createImageSelection',
    'photoSubjectQuery',
    'matchesImageQuery',
    'usableSize',
  )
  await stubNitroImports(import('../../../server/utils/images/http'), 'fetchJson', 'imageApiHeaders')
  await stubNitroImports(import('../../../server/utils/images/openverse'), 'openverse')
  await stubNitroImports(import('../../../server/utils/images/wikimedia'), 'wikimedia')
  await stubNitroImports(import('../../../server/utils/images/chain'), 'findStockImage')
  await stubNitroImports(
    import('../../../server/utils/images/stores'),
    'storeMediaSource',
    'matchesStoreTitle',
    'storeSearchTerm',
  )
  await stubNitroImports(import('../../../server/utils/images/steam'), 'createSteamImageSearch')
  await stubNitroImports(import('../../../server/utils/databaseJson'), 'toDatabaseJson')
  await stubNitroImports(import('../../../server/utils/articleGenerationAudit'), 'auditArticleStep')
  await stubNitroImports(import('../../../server/utils/images/appStore'), 'createAppStoreImageSearch')
  await stubNitroImports(import('../../../server/utils/images/caption'), 'buildImageHtml')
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
    'askAgainIfUnusable',
    'buildRevisionPrompt',
    'buildEditPrompt',
    'buildRemovalPrompt',
    'revisionEditsSchema',
    'applyRevisionEdits',
    'isRemovable',
    'reviewArticle',
    'recheckRevision',
    'recheckEdits',
    'repetitionEdits',
    'reviewWithStructure',
    'revisionEvidence',
    'AUTHOR_ACCOUNT_RULE',
    'SOURCE_CONFLICT_RULE',
    'OBLIGATION_SCOPE_RULE',
  )
  await stubNitroImports(import('../../../server/utils/knowledge/retrieve'), 'retrieveKnowledge')
  await stubNitroImports(import('../../../server/utils/ai/articleConfig'), 'buildArticleConfig')
}

await stubImports()

const { streamArticle } = await import('../../../server/utils/ai/article')

const { generateStructuredText, generatePlainText } = vi.hoisted(() => ({
  generateStructuredText: vi.fn<(typeof import('ai'))['generateText']>(),
  generatePlainText: vi.fn<(typeof import('ai'))['generateText']>(),
}))

// The config reads the publisher's own writing from the database; these tests have none.
vi.mock('../../../server/utils/ai/voiceProfile', () => ({ voiceProfileFor: async () => null }))
// Every article is proofread now; these tests count the review's own calls, and `proofread.test.ts` covers the pass.
vi.mock('../../../server/utils/ai/proofread', () => ({
  proofreadArticle: async <T>(draft: T) => ({ draft, applied: [], skipped: [], tokens: 0 }),
}))
vi.mock('ai', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('ai')>()
  return {
    ...sdk,
    generateText: (options: Parameters<typeof sdk.generateText>[0]) =>
      options.output ? generateStructuredText(options) : generatePlainText(options),
    streamText: vi.fn(() => ({})),
  }
})

const draft = {
  title: 'The Witcher 4: Ciri',
  perex: 'A supported introduction.',
  content: '<h2>Ciri</h2><p>A draft.</p>',
  answer: '',
  keyTakeaways: [],
  faq: [],
  coverImage: { type: 'photo' as const, query: 'Witcher 4 Ciri', broaderQuery: '' },
  images: [],
  polls: [],
  videos: [],
  tags: [],
  sources: [],
}
const rejected = {
  issues: [
    { code: 'unsupported_claim', note: 'Remove the unsupported claim about returning characters.', blocking: true },
  ],
}
const approved = { issues: [] }
const fixed = { findings: [{ id: 1, resolved: true }], introduced: [], units: [] }
const unfixed = { findings: [{ id: 1, resolved: false }], introduced: [], units: [] }
const response = (object: unknown, totalTokens: number) => ({ output: object, usage: { totalTokens } })
/** The checker's verdict that the first unit of edits must not be published. */
const undone = (reason: 'introduced' | 'lost' | 'continuity', note: string) => ({
  unit: 1,
  verdict: 'reject',
  reason,
  note,
})
/** The edit list the reviser returns for a revised draft; only a reversed stance gets a full rewrite. */
const asEdits = (revision: Partial<typeof draft>) => ({
  edits:
    revision.content && revision.content !== draft.content
      ? [{ find: draft.content, replace: revision.content, insertAfter: false, finding: 1 }]
      : [],
  title: revision.title && revision.title !== draft.title ? revision.title : null,
  perex: null,
  answer: null,
  keyTakeaways: null,
  faq: null,
  videos: null,
  sources: revision.sources ?? null,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(generateStructuredText).mockReset()
  vi.mocked(generatePlainText).mockReset()
  vi.stubGlobal('prisma', {
    clientSite: { findFirstOrThrow: vi.fn().mockResolvedValue({ language: 'en' }) },
    knowledgeSource: { findFirst: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
    externalPublication: { findMany: vi.fn().mockResolvedValue([]) },
  })
  vi.stubGlobal('aiModel', () => 'test-model')
  vi.stubGlobal('getServerTranslator', async () => () => 'Review failed')
})
afterEach(() => vi.unstubAllGlobals())

describe('manual editorial review', () => {
  it('undoes a stylistic revision that deleted a supported answer, and publishes the reviewed text', async () => {
    const note = 'The edit dropped the compatibility exception the assignment asks for.'
    const revision = { ...draft, content: '<h2>Compatibility</h2><p>Some games work.</p>' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(
        response(
          { issues: [{ code: 'repetition', note: 'Merge the duplicated compatibility answer.', blocking: false }] },
          10,
        ) as never,
      )
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(
        response({ findings: [{ id: 1, resolved: true }], units: [undone('lost', note)] }, 5) as never,
      )
    const generation = await streamArticle('site', 'Explain the compatibility exception.', { research: false })
    // The edit is gone, so its finding is open again with the severity the first review gave it: a tip.
    expect(await generation.review(draft)).toEqual(draft)
    expect(generation.editorialReview).toMatchObject({
      approved: true,
      checkedAfterRevision: true,
      issues: [{ code: 'repetition', blocking: false }],
      resolvedIssues: [],
    })
    expect(generateStructuredText).toHaveBeenCalledTimes(3)
  })

  it('checks the revision before approving it and accounts for every call', async () => {
    const revision = { ...draft, title: 'Ciri leads The Witcher 4' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(rejected, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(response(fixed, 5) as never)
    const generation = await streamArticle('site', 'Write a report', { research: false })
    const progress = vi.fn()
    expect(await generation.review(draft, progress)).toEqual(revision)
    expect(progress.mock.calls.map(([stage]) => stage)).toEqual(['checking', 'revising', 'rechecking'])
    expect(generation.editorialReview).toMatchObject({
      approved: true,
      revised: true,
      checkedAfterRevision: true,
      resolvedIssues: rejected.issues,
    })
    expect(generateStructuredText).toHaveBeenCalledTimes(3)
    expect(generation.editorialTokens).toBe(35)
    expect(vi.mocked(generateStructuredText).mock.calls[0]![0].prompt).toContain('"polls":[]')
    expect(vi.mocked(generateStructuredText).mock.calls[2]![0].prompt).toContain(revision.title)
  })

  it('keeps a finished draft and holds it when the first review fails', async () => {
    vi.mocked(generateStructuredText).mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
    vi.stubGlobal('reportCaughtError', vi.fn())
    const generation = await streamArticle('site', 'Write a report', { research: false })

    expect(await generation.review(draft)).toEqual(draft)
    expect(generation.editorialReview).toMatchObject({
      approved: false,
      revised: false,
      issues: [{ key: 'reviewUnavailable', blocking: true }],
    })
  })

  it('still stops on a cancelled run instead of holding the draft', async () => {
    const abort = new AbortController()
    abort.abort()
    vi.mocked(generateStructuredText).mockRejectedValueOnce(new DOMException('aborted', 'AbortError'))
    const generation = await streamArticle('site', 'Write a report', { research: false, abortSignal: abort.signal })

    await expect(generation.review(draft)).rejects.toThrow('aborted')
  })

  it('does not approve a rewrite that still repeats the absence of confirmation', async () => {
    const emptyAngle = {
      issues: [
        {
          code: 'missing_specifics',
          note: 'Three sections repeat that no connection is confirmed; compare the documented positions instead.',
          blocking: true,
        },
      ],
    }
    const revision = { ...draft, content: '<h2>No announcement</h2><p>No connection is confirmed.</p>' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(emptyAngle, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(response(unfixed, 5) as never)
    const generation = await streamArticle('site', 'Compare the two positions', {
      research: false,
      format: 'comparison',
      modules: [],
    })

    expect(await generation.review(draft)).toEqual(revision)
    expect(generation.editorialReview).toMatchObject({
      approved: false,
      revised: true,
      checkedAfterRevision: true,
      issues: emptyAngle.issues,
      resolvedIssues: [],
    })
    expect(generateStructuredText).toHaveBeenCalledTimes(3)
    expect(vi.mocked(generateStructuredText).mock.calls[1]![0].prompt).toContain(
      'rebuild the thesis and section progression',
    )
  })

  it('keeps a rewritten draft available without falsely approving it when rechecking fails', async () => {
    const revision = { ...draft, title: 'A concrete comparison' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(rejected, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockRejectedValueOnce(new Error('review unavailable'))
    vi.stubGlobal('reportCaughtError', vi.fn())
    const generation = await streamArticle('site', 'Compare the two positions', { research: false })

    expect(await generation.review(draft)).toEqual(revision)
    expect(generation.editorialReview).toMatchObject({ approved: false, revised: true, checkedAfterRevision: false })
    expect(generation.editorialReview?.issues[0]?.note).toContain('could not be checked')
    expect(generation.editorialTokens).toBe(30)
  })

  it('reuses verified premises for the final copy desk without repeating web verification', async () => {
    const source = 'https://example.test/positions'
    const correction = 'https://example.test/decision'
    vi.stubGlobal('aiWebSearchTool', () => ({}))
    vi.mocked(generatePlainText)
      .mockResolvedValueOnce({
        text: `The organizations describe different decision-making policies. ${source}`,
        sources: [{ sourceType: 'url', url: source }],
        usage: { totalTokens: 4 },
      } as never)
      .mockResolvedValueOnce({
        text: `SUPPORTED: The first organization centralizes decisions. ${correction}`,
        sources: [{ sourceType: 'url', url: correction }],
        usage: { totalTokens: 7 },
      } as never)
    const revision = { ...draft, title: 'Two conflicting ways to decide' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(
        response(
          {
            issues: [
              {
                code: 'missing_specifics',
                note: 'Replace the repeated caveats with a comparison of who decides.',
                blocking: true,
              },
            ],
          },
          10,
        ) as never,
      )
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(response(fixed, 5) as never)
    const generation = await streamArticle('site', 'Compare decision-making', { format: 'comparison', modules: [] })

    const progress = vi.fn()
    expect((await generation.review({ ...draft, sources: [source] }, progress)).title).toBe(revision.title)
    expect(progress.mock.calls.map(([stage]) => stage)).toEqual(['verifying', 'checking', 'revising', 'rechecking'])
    expect(generatePlainText).toHaveBeenCalledTimes(2)
    expect(vi.mocked(generateStructuredText).mock.calls[2]![0].prompt).toContain(correction)
    expect(generation.editorialTokens).toBe(42)
    expect(generation.editorialReview).toMatchObject({ approved: true, revised: true, checkedAfterRevision: true })
  })

  it('opens the writer as the publisher in its own voice, ahead of the level and the prose contract', async () => {
    const tone = 'Vřelý, osobní a hravý'
    vi.mocked(prisma.clientSite.findFirstOrThrow).mockResolvedValue({
      language: 'cs',
      name: 'Dubina',
      aiControversyLevel: 'LOW',
      aiToneOfVoice: tone,
    } as never)
    await streamArticle('site', 'Jak vybrat motýlek', { research: false, format: 'guide', modules: [] })
    const warm = vi.mocked(streamText).mock.calls.at(-1)![0].instructions as string
    expect(warm.trimStart().startsWith(`You write for Dubina in its own voice: "${tone}".`)).toBe(true)
    expect(warm).not.toContain('professional content writer')
    expect(warm).not.toContain('Use a measured voice')
    expect(warm).toContain('say which option suits whom')

    vi.mocked(prisma.clientSite.findFirstOrThrow).mockResolvedValue({ language: 'cs', name: 'Dubina' } as never)
    await streamArticle('site', 'Jak vybrat motýlek', { research: false, format: 'guide', modules: [] })
    const plain = vi.mocked(streamText).mock.calls.at(-1)![0].instructions as string
    expect(plain).toContain('You are a professional content writer')
    expect(plain).toContain('Use a measured voice')
  })
  it.each(['news', 'opinion'] as const)('gives the writer and reviewer the same HIGH policy for %s', async (format) => {
    vi.mocked(prisma.clientSite.findFirstOrThrow).mockResolvedValue({
      language: 'en',
      aiControversyLevel: 'HIGH',
    } as never)
    vi.mocked(generateStructuredText).mockResolvedValueOnce(response(approved, 10) as never)
    const generation = await streamArticle('site', 'Explain the contrast', { research: false, format, modules: [] })
    await generation.review(draft)
    const writer = vi.mocked(streamText).mock.calls.at(-1)![0].instructions as string
    const reviewer = vi.mocked(generateStructuredText).mock.calls[0]![0].instructions as string
    for (const instructions of [writer, reviewer]) {
      expect(instructions).toContain('Use a bold, opinionated voice')
      expect(instructions).toContain('Sources establish the factual premises')
      if (format === 'news')
        expect(instructions).toContain('even HIGH controversy does not turn news into an opinion column')
      else expect(instructions).toContain('Opinion: defend the position the author actually requested')
    }
    expect(generation.editorialReview?.approved).toBe(true)
  })

  it.each(['opinion', 'story'] as const)(
    'carries a confrontational %s through writing, review, revision and rechecking',
    async (format) => {
      const tone = 'direct, aggressive, vulgar'
      vi.mocked(prisma.clientSite.findFirstOrThrow).mockResolvedValue({
        language: 'cs',
        aiControversyLevel: 'HIGH',
        aiToneOfVoice: tone,
      } as never)
      const mismatch = {
        issues: [
          {
            code: 'assignment_mismatch',
            note: 'The title lectures the author about insults. Restore the requested political argument and tone.',
            blocking: true,
          },
        ],
      }
      const moralizing = { ...draft, title: 'Jsou komunisté tupci? Urážka argument nenahradí' }
      const revision = { ...draft, title: 'Komunistické sliby svobody jsou podvod' }
      vi.mocked(generateStructuredText)
        .mockResolvedValueOnce(response(mismatch, 10) as never)
        .mockResolvedValueOnce(response(revision, 20) as never)
        .mockResolvedValueOnce(response(fixed, 5) as never)
      const generation = await streamArticle('site', 'Jebat komouše', {
        research: false,
        format,
        modules: [],
      })

      expect(await generation.review(moralizing)).toEqual(revision)
      const writer = vi.mocked(streamText).mock.calls.at(-1)![0]
      for (const call of [writer, ...vi.mocked(generateStructuredText).mock.calls.map(([options]) => options)]) {
        expect(call.instructions).toContain(tone)
        expect(call.instructions).toContain('Deliberately confrontational writing is part of this assignment')
        expect(call.instructions).toContain('Correct only the defective factual premise')
      }
      expect(vi.mocked(generateStructuredText).mock.calls[1]![0].prompt).toContain('assignment_mismatch')
      expect(generation.editorialReview).toMatchObject({
        approved: true,
        revised: true,
        resolvedIssues: mismatch.issues,
      })
      expect(generatePlainText).not.toHaveBeenCalled()
      expect(generation.editorialTokens).toBe(35)
    },
  )

  it('keeps an assignment mismatch blocking after the single revision', async () => {
    const mismatch = {
      issues: [
        {
          code: 'assignment_mismatch',
          note: 'Replace the unsolicited nonviolence lesson with the requested argument.',
          blocking: true,
        },
      ],
    }
    const moralizing = { ...draft, title: 'Want Communism Defeated? Fight It Without Bloodshed' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(mismatch, 10) as never)
      .mockResolvedValueOnce(response(moralizing, 20) as never)
      .mockResolvedValueOnce(response(unfixed, 5) as never)
    const generation = await streamArticle('site', 'Fuck communism', {
      research: false,
      format: 'opinion',
      modules: [],
    })

    expect(await generation.review(moralizing)).toEqual(moralizing)
    expect(generation.editorialReview).toMatchObject({
      approved: false,
      revised: true,
      checkedAfterRevision: true,
      issues: mismatch.issues,
      resolvedIssues: [],
    })
    expect(generateStructuredText).toHaveBeenCalledTimes(3)
    expect(generation.editorialTokens).toBe(35)
  })

  it('returns the reviewed original with a warning when the revision call fails', async () => {
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(rejected, 10) as never)
      .mockRejectedValueOnce(new Error('revision unavailable'))
    vi.stubGlobal('reportCaughtError', vi.fn())
    const generation = await streamArticle('site', 'Write a report', { research: false })
    expect(await generation.review(draft)).toEqual(draft)
    expect(generation.editorialReview).toMatchObject({ approved: false, revised: false })
    expect(generation.editorialTokens).toBe(10)
  })

  it('revises non-blocking edits but never holds the article for them', async () => {
    const edits = {
      issues: [
        { code: 'missing_specifics', note: 'Add the fine tiers from the brief to the cost section.', blocking: false },
        { code: 'hedging', note: 'Delete the sentence telling readers to check elsewhere.', blocking: true },
      ],
    }
    const revision = { ...draft, title: 'Fines up to 2 million' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(edits, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(response({ findings: [], introduced: [], units: [] }, 5) as never)
    const generation = await streamArticle('site', 'Write a guide', { research: false })

    expect(await generation.review(draft)).toEqual(revision)
    // Hedging never blocks, whatever the copy desk says; unresolved edits stay as tips.
    expect(generation.editorialReview).toMatchObject({ approved: true, revised: true })
    expect(generation.editorialReview?.issues.every((issue) => !issue.blocking)).toBe(true)
  })

  it('holds the reviewed text when its fix was undone and the deletion pass changed nothing', async () => {
    const revision = { ...draft, content: '<p>The fine is up to 7 million.</p>' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(rejected, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(
        response(
          { findings: [{ id: 1, resolved: true }], units: [undone('introduced', '"7 million" has no source.')] },
          5,
        ) as never,
      )
      .mockResolvedValueOnce(response(asEdits({}), 2) as never)
    const generation = await streamArticle('site', 'Write a report', { research: false })

    // The invented figure never ships: the edit is undone and the finding it served blocks again.
    expect((await generation.review(draft)).content).toBe(draft.content)
    expect(generation.editorialReview).toMatchObject({
      approved: false,
      issues: [{ code: 'unsupported_claim', blocking: true }],
    })
    // No third check: it would read the same text that the second one held.
    expect(generateStructuredText).toHaveBeenCalledTimes(4)
  })

  it('keeps every finding open when the revision edit list changed nothing', async () => {
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(rejected, 10) as never)
      .mockResolvedValueOnce(response(asEdits({}), 20) as never)
      .mockResolvedValueOnce(response(asEdits({}), 2) as never)
    const generation = await streamArticle('site', 'Write a report', { research: false })

    expect(await generation.review(draft)).toEqual(draft)
    expect(generation.editorialReview).toMatchObject({
      approved: false,
      issues: [{ code: 'unsupported_claim', blocking: true }],
    })
    // The review, the edit list and the deletion pass; no recheck of unchanged text.
    expect(generateStructuredText).toHaveBeenCalledTimes(3)
  })

  it('keeps the reviewed original publishable when only edits were pending and the revision fails', async () => {
    const edits = {
      issues: [{ code: 'missing_specifics', note: 'Add the subsidy cap from the brief.', blocking: false }],
    }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(edits, 10) as never)
      .mockRejectedValueOnce(new Error('revision unavailable'))
    vi.stubGlobal('reportCaughtError', vi.fn())
    const generation = await streamArticle('site', 'Write a guide', { research: false })

    expect(await generation.review(draft)).toEqual(draft)
    expect(generation.editorialReview).toMatchObject({ approved: true, revised: false })
  })

  it('asks for the edit list again when the first one is cut off mid-object', async () => {
    const edits = {
      issues: [{ code: 'filler', note: 'Delete the closing sentence that repeats the link.', blocking: false }],
    }
    const revision = { ...draft, content: '<h2>Ciri</h2><p>A revised draft.</p>' }
    const usage = { outputTokens: 16_000, outputTokenDetails: { reasoningTokens: 15_800 } }
    const truncated = new NoObjectGeneratedError({
      text: '{"edits":[{"find":"<p>A draft.</p>","replace":"<p>A revised draft.</p>"',
      response: {} as never,
      usage: usage as never,
      finishReason: 'length',
    })
    const reported = vi.fn()
    vi.stubGlobal('reportCaughtError', reported)
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(edits, 10) as never)
      .mockRejectedValueOnce(truncated)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(response({ findings: [{ id: 1, resolved: true }], introduced: [], units: [] }, 5) as never)
    const generation = await streamArticle('site', 'Write a guide', { research: false })

    expect(await generation.review(draft)).toEqual(revision)
    expect(generation.editorialReview).toMatchObject({ approved: true, revised: true, revisionMode: 'edits' })
    expect(generateStructuredText).toHaveBeenCalledTimes(4)
    expect(reported).toHaveBeenCalledWith('Revision edits returned no usable answer; asking again', truncated, {
      finishReason: 'length',
      outputTokens: 16_000,
      reasoningTokens: 15_800,
    })
  })

  describe('a revision that adds an ungrounded specific', () => {
    const revision = { ...draft, content: '<p>The fine is up to 7 million.</p>' }
    const added = response(
      { findings: [{ id: 1, resolved: true }], units: [undone('introduced', '"up to 7 million" has no source.')] },
      5,
    )
    const removal = (find: string, replace: string) =>
      response({ ...asEdits({}), edits: [{ find, replace, insertAfter: false, finding: 1 }] }, 3)

    it('undoes it, deletes the claim it was meant to fix in a removal-only pass and then publishes', async () => {
      vi.mocked(generateStructuredText)
        .mockResolvedValueOnce(response(rejected, 10) as never)
        .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
        .mockResolvedValueOnce(added as never)
        .mockResolvedValueOnce(removal('<p>A draft.</p>', '') as never)
        .mockResolvedValueOnce(response(fixed, 2) as never)
      const generation = await streamArticle('site', 'Write a report', { research: false })

      expect((await generation.review(draft)).content).toBe('<h2>Ciri</h2>')
      expect(generation.editorialReview).toMatchObject({ approved: true, removalPass: true, revisionMode: 'edits' })
      expect(generation.editorialTokens).toBe(40)
      // The removal pass runs on the cheap copy-desk model, never the writer.
      expect(vi.mocked(generateStructuredText).mock.calls[3]![0].prompt).toContain('Remove from the article')
    })

    it('stays held when the "removal" would add words', async () => {
      vi.stubGlobal('reportCaughtError', vi.fn())
      vi.mocked(generateStructuredText)
        .mockResolvedValueOnce(response(rejected, 10) as never)
        .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
        .mockResolvedValueOnce(added as never)
        .mockResolvedValueOnce(removal('A draft.', 'Several drafts.') as never)
      const generation = await streamArticle('site', 'Write a report', { research: false })

      expect((await generation.review(draft)).content).toBe(draft.content)
      expect(generation.editorialReview).toMatchObject({
        approved: false,
        issues: [{ code: 'unsupported_claim', blocking: true }],
        resolvedIssues: [],
      })
      expect(generateStructuredText).toHaveBeenCalledTimes(4)
    })
  })

  it('keeps a deletion that cleared one finding while another still holds the article', async () => {
    vi.stubGlobal('reportCaughtError', vi.fn())
    const revision = { ...draft, content: '<p>The office approves it in 30 days.</p><p>Bring the drawing.</p>' }
    const second = { code: 'unsupported_claim', note: 'Remove the unsupported approval deadline.', blocking: true }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response({ issues: [...rejected.issues, second] }, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(
        response(
          {
            findings: [
              { id: 1, resolved: false, reason: 'The claim is reworded, not removed.' },
              { id: 2, resolved: false, reason: 'The deadline is still there.' },
            ],
            units: [{ unit: 1, verdict: 'keep', reason: 'none', note: '' }],
          },
          5,
        ) as never,
      )
      .mockResolvedValueOnce(
        response(
          {
            ...asEdits({}),
            edits: [{ find: '<p>The office approves it in 30 days.</p>', replace: '', insertAfter: false, finding: 2 }],
          },
          3,
        ) as never,
      )
      .mockResolvedValueOnce(
        response(
          {
            findings: [
              { id: 1, resolved: false, reason: 'Still claims characters return.' },
              { id: 2, resolved: true, reason: '' },
            ],
            introduced: [],
          },
          2,
        ) as never,
      )
    const generation = await streamArticle('site', 'Write a report', { research: false })

    expect((await generation.review(draft)).content).toBe('<p>Bring the drawing.</p>')
    expect(generation.editorialReview).toMatchObject({
      approved: false,
      removalPass: true,
      issues: [{ code: 'unsupported_claim', blocking: true }],
    })
    expect(generation.editorialReview?.issues).toHaveLength(1)
  })

  it('revises with targeted edits when the only stance note is not blocking', async () => {
    const review = {
      issues: [
        { code: 'assignment_mismatch', note: 'The tone could be a little sharper.', blocking: false },
        ...rejected.issues,
      ],
    }
    const revision = { ...draft, content: '<p>A corrected draft.</p>' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(review, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(
        // Blocking findings now precede prose suggestions before the review's issue cap.
        response({ findings: [{ id: 1, resolved: true, reason: '' }], introduced: [], units: [] }, 5) as never,
      )
    const generation = await streamArticle('site', 'Write a report', { research: false })

    expect((await generation.review(draft)).content).toBe(revision.content)
    expect(generation.editorialReview).toMatchObject({ approved: true, revisionMode: 'edits' })
    expect(vi.mocked(generateStructuredText).mock.calls[1]![0].prompt).not.toContain('complete replacement object')
  })

  it('publishes an article whose tone the revision could not sharpen, revising it with edits', async () => {
    const tone = { code: 'tone_mismatch', note: 'Úvod je uhlazený; přepište ho sarkasticky.', blocking: true }
    const revision = { ...draft, content: '<p>A sharper draft.</p>' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response({ issues: [tone] }, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(
        response(
          { findings: [{ id: 1, resolved: false, reason: 'Still polite.' }], introduced: [], units: [] },
          5,
        ) as never,
      )
    const generation = await streamArticle('site', 'Write a report', { research: false })

    expect((await generation.review(draft)).content).toBe(revision.content)
    expect(generation.editorialReview).toMatchObject({
      approved: true,
      revisionMode: 'edits',
      issues: [{ code: 'tone_mismatch', blocking: false }],
    })
    const revisionCall = vi.mocked(generateStructuredText).mock.calls[1]![0]
    expect(`${revisionCall.instructions}${revisionCall.prompt}`).toContain(
      'where it asks for restraint, replace the unrequested verdict, polemic or irony with explanation',
    )
    expect(`${revisionCall.instructions}${revisionCall.prompt}`).toContain(
      'When a correction narrows a sharp claim, keep its edge',
    )
    // The eval saw the recheck accept a single sharp line as a restored HIGH voice.
    expect(vi.mocked(generateStructuredText).mock.calls[2]![0].instructions).toContain(
      'one changed word or a single sharp line in otherwise measured prose does not resolve a missing edge',
    )
  })

  it('falls back to a full rewrite when an edit quotes text that is not in the draft', async () => {
    const rewrite = { ...draft, title: 'Rewritten after a failed edit' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(rejected, 10) as never)
      .mockResolvedValueOnce(
        response(
          { ...asEdits({}), edits: [{ find: 'Not in the draft', replace: 'x', insertAfter: false }] },
          4,
        ) as never,
      )
      .mockResolvedValueOnce(response(rewrite, 20) as never)
      .mockResolvedValueOnce(response(fixed, 5) as never)
    const generation = await streamArticle('site', 'Write a report', { research: false })

    expect((await generation.review(draft)).title).toBe(rewrite.title)
    expect(generation.editorialReview).toMatchObject({ approved: true, revisionMode: 'rewrite' })
    expect(vi.mocked(generateStructuredText).mock.calls[2]![0].prompt).toContain('complete replacement object')
    expect(vi.mocked(generateStructuredText).mock.calls[2]![0].providerOptions).toEqual(
      vi.mocked(streamText).mock.calls.at(-1)![0].providerOptions,
    )
    // The recheck of a rewrite compares both drafts; an edit list would send only the changes.
    expect(vi.mocked(generateStructuredText).mock.calls[3]![0].prompt).toContain('originalDraft')
  })

  it('keeps the edits that apply when another quotes text that is not in the draft', async () => {
    const corrected = '<p>A corrected draft.</p>'
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(rejected, 10) as never)
      .mockResolvedValueOnce(
        response(
          {
            ...asEdits({}),
            edits: [
              { find: 'Not in the draft', replace: 'x', insertAfter: false },
              { find: '<p>A draft.</p>', replace: corrected, insertAfter: false },
            ],
          },
          4,
        ) as never,
      )
      .mockResolvedValueOnce(response(fixed, 5) as never)
    const generation = await streamArticle('site', 'Write a report', { research: false })

    expect((await generation.review(draft)).content).toBe(`<h2>Ciri</h2>${corrected}`)
    expect(generation.editorialReview).toMatchObject({ approved: true, revisionMode: 'edits' })
    expect(generateStructuredText).toHaveBeenCalledTimes(3)
  })

  it('rechecks an edit list against the changed passages only', async () => {
    const revision = { ...draft, content: '<h2>Ciri</h2><p>A corrected draft.</p>' }
    vi.mocked(generateStructuredText)
      .mockResolvedValueOnce(response(rejected, 10) as never)
      .mockResolvedValueOnce(response(asEdits(revision), 20) as never)
      .mockResolvedValueOnce(response(fixed, 5) as never)
    const generation = await streamArticle('site', 'Write a report', { research: false })

    await generation.review(draft)
    const recheck = JSON.parse(vi.mocked(generateStructuredText).mock.calls[2]![0].prompt as string)
    // One unit per finding, each edit with the text around it so the checker can tell whether it still reads.
    expect(recheck.changes).toEqual([
      { unit: 1, edits: [{ finding: 1, previous: '', next: '', before: draft.content, after: revision.content }] },
    ])
    expect(recheck).not.toHaveProperty('originalDraft')
    // Edits think at medium effort; the writer and a full rewrite keep the quality tier's effort.
    const { aiReasoning } = await import('../../../server/utils/ai/reasoning')
    expect(vi.mocked(generateStructuredText).mock.calls[1]![0].providerOptions).toEqual(aiReasoning('medium'))
  })

  it('holds without a paid revision when only the verification failed', async () => {
    const source = 'https://example.test/positions'
    vi.stubGlobal('aiWebSearchTool', () => ({}))
    vi.mocked(generatePlainText)
      .mockResolvedValueOnce({
        text: `The organizations describe different policies. ${source}`,
        sources: [{ sourceType: 'url', url: source }],
        usage: { totalTokens: 4 },
      } as never)
      .mockResolvedValue({ text: '', sources: [], usage: { totalTokens: 7 }, finishReason: 'length' } as never)
    const generation = await streamArticle('site', 'Compare decision-making', { format: 'comparison', modules: [] })

    expect((await generation.review({ ...draft, sources: [source] })).content).toBe(draft.content)
    expect(generateStructuredText).not.toHaveBeenCalled()
    expect(generation.editorialReview).toMatchObject({
      approved: false,
      revised: false,
      issues: [{ key: 'verificationIncomplete', blocking: true }],
    })
  })

  it('does not rewrite an approved draft', async () => {
    vi.mocked(generateStructuredText).mockResolvedValueOnce(response(approved, 10) as never)
    const generation = await streamArticle('site', 'Write a report', { research: false })
    expect(await generation.review(draft)).toBe(draft)
    expect(generateStructuredText).toHaveBeenCalledTimes(1)
    expect(generation.editorialTokens).toBe(10)
  })
})

beforeEach(stubImports)
