import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateText, NoObjectGeneratedError, NoOutputGeneratedError } from 'ai'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
  await stubNitroImports(
    import('../../../server/utils/ai/editorialPolicy'),
    'AUTHORIAL_REASONING',
    'ILLUSTRATIVE_STORY',
  )
  await stubNitroImports(
    import('../../../server/utils/ai/researchEvidence'),
    'extractResearchUrls',
    'researchEvidence',
    'retrievedResearchSources',
  )
}

await stubImports()

const { recheckEdits, recheckRevision, reviewArticle, reviewWithStructure } =
  await import('../../../server/utils/ai/articleQuality')

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: vi.fn(),
}))

beforeEach(() => {
  vi.stubGlobal('aiModel', (task: string) => task)
  vi.mocked(generateText).mockResolvedValue({ output: { approved: true, issues: [] }, usage: {} } as never)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(generateText).mockReset()
})

describe("imitation of the publisher's samples", () => {
  const sample =
    'Vymyslíme si omajdu, uvaříme jí jednu várku a recepturu rituálně spálíme, abychom ji už nikdy neuvařili znova.'
  const voice = {
    samples: [{ text: sample, source: 'Blog' }],
    address: 'INFORMAL' as const,
    register: 'COLLOQUIAL' as const,
    speaker: 'WE' as const,
    ownWords: ['omajda'],
    edited: false,
  }
  const context = { prompt: 'Dárek pro tátu', researchBrief: null, verifyFacts: false, voice }

  it('reports a lifted phrase and an overused coinage as tone findings that never hold the article', () => {
    const content =
      '<p>Uvaříme jí jednu várku a recepturu rituálně spálíme.</p><p>Omajda sem, omajdu tam, omajdy všude.</p>'
    const review = reviewWithStructure({ title: 'Dárek', perex: 'Tip.', content }, context, [])
    expect(review.approved).toBe(true)
    expect(review.issues.map(({ code, key, blocking }) => [code, key, blocking])).toEqual([
      ['tone_mismatch', 'voiceCopied', false],
      ['tone_mismatch', 'voiceOveruse', false],
    ])
    expect(review.issues[1]!.params).toEqual({ word: 'omajda', count: '3' })
    expect(review.issues[1]!.note).toContain('at most 2 times')
  })

  it('is read from the text each time, so a fixed article loses the finding', () => {
    const fixed = { title: 'Dárek', perex: 'Tip.', content: '<p>Tahle omajda se hodí ke grilu.</p>' }
    const carried = [{ code: 'tone_mismatch' as const, note: 'old', key: 'voiceCopied' as const, blocking: false }]
    expect(reviewWithStructure(fixed, context, carried).issues).toEqual([])
  })
})

describe('copy desk per quality', () => {
  const draft = { title: 'Dvě slova', perex: 'Srovnání významů.', content: '<p>Text.</p>' }
  const context = { prompt: 'Porovnej dvě slova', researchBrief: null, verifyFacts: false }
  const desks = [
    [undefined, 'claude-sonnet-5-5'],
    ['STANDARD', 'claude-sonnet-5-5'],
    ['HIGH', 'claude-sonnet-5-5'],
    ['ULTRA', 'claude-sonnet-5-5'],
  ] as const
  beforeEach(() => vi.stubGlobal('aiModel', (_task: string, model = 'claude-haiku-5-5') => model))

  it.each(desks)('reviews %s with %s', async (articleQuality, desk) => {
    await reviewArticle(draft, { ...context, articleQuality })
    expect(vi.mocked(generateText).mock.calls.at(-1)![0].model).toBe(desk)
  })

  it.each(desks)('rechecks a %s revision with %s', async (articleQuality, desk) => {
    vi.mocked(generateText).mockResolvedValue({
      output: { findings: [{ id: 1, resolved: true, reason: '' }], introduced: [], omitted: [] },
      usage: {},
    } as never)
    const issues = [{ code: 'hedging' as const, note: 'State the offer directly.', blocking: false }]
    await recheckRevision(draft, draft, issues, { ...context, articleQuality })
    expect(vi.mocked(generateText).mock.calls.at(-1)![0].model).toBe(desk)
  })

  it('holds a revision only for a checkable change the checker lists, not for advice or voice', async () => {
    const note = 'Quoted passage and the edit needed.'
    const recheck = async (kind: string) => {
      vi.mocked(generateText).mockResolvedValue({
        output: { findings: [{ id: 1, resolved: true, reason: '' }], introduced: [{ kind, note }], omitted: [] },
        usage: {},
      } as never)
      const issues = [{ code: 'hedging' as const, note: 'State the offer directly.', blocking: false }]
      return recheckRevision(draft, draft, issues, context)
    }
    for (const kind of ['specific', 'rule']) {
      const held = await recheck(kind)
      expect(held.review.approved).toBe(false)
      expect(held.introduced).toEqual([{ code: 'invented_detail', note, blocking: true }])
    }
    const advised = await recheck('advice')
    expect(advised.review).toEqual({ approved: true, issues: [{ code: 'unsupported_claim', note, blocking: false }] })
    expect(advised.introduced).toEqual([])
    const voiced = await recheck('voice')
    expect(voiced.review).toEqual({ approved: true, issues: [] })
  })
})

describe('comparison table review', () => {
  const context = { prompt: 'Porovnej dvě slova', researchBrief: null, verifyFacts: false, modules: ['table'] }
  const draft = {
    title: 'Dvě slova',
    perex: 'Srovnání významů.',
    content:
      '<table><tbody><tr><td>dědek</td><td>starší muž</td></tr><tr><td>kokot</td><td>nadávka</td></tr><tr><td>dědek</td><td>dědeček</td></tr></tbody></table>',
  }

  it('requires a revision even if the AI copy desk approves duplicate subjects', async () => {
    const result = await reviewArticle(draft, context)
    expect(result.review.approved).toBe(false)
    expect(result.review.issues).toContainEqual(
      expect.objectContaining({ code: 'broken_structure', note: expect.stringContaining('dědek') }),
    )
  })

  it('approves a table once each subject has one row', async () => {
    const result = await reviewArticle(
      { ...draft, content: draft.content.replace(/<tr><td>dědek<\/td><td>dědeček<\/td><\/tr>/, '') },
      context,
    )
    expect(result.review.approved).toBe(true)
  })
})

describe('story and video structure review', () => {
  const story = {
    title: 'Johnny Cage na vlakáči',
    perex: 'Co kdyby filmová hvězda zmeškala vlak ve Vsetíně?',
    content: '<h2>Nádraží</h2><p>Cage zaváhal.</p>',
  }
  const verifiedVideo = 'Brief.\nVerified YouTube video (checked against YouTube oEmbed): https://youtu.be/abc'

  it('requires a story to narrate a choice instead of listing it, even if the copy desk approves', async () => {
    const result = await reviewArticle(
      { ...story, content: `${story.content}<ul><li>nastoupit</li><li>pomoct</li></ul>` },
      { prompt: 'Příběh', researchBrief: null, verifyFacts: false, format: 'story' },
    )
    expect(result.review.issues).toContainEqual(
      expect.objectContaining({ code: 'broken_structure', note: expect.stringContaining('list'), key: 'storyList' }),
    )
  })

  it('asks the copy desk for notes in the interface language only when one is given', async () => {
    vi.stubGlobal('LANGUAGE_NAMES', { cs: 'Czech' })
    const context = { prompt: 'Příběh', researchBrief: null, verifyFacts: false, format: 'story' }
    await reviewArticle(story, { ...context, noteLanguage: 'cs' as const })
    await reviewArticle(story, context)
    const [localized, plain] = vi.mocked(generateText).mock.calls.map((call) => call[0].instructions as string)
    expect(localized).toContain('Write every note in Czech')
    expect(plain).not.toContain('Write every note in')
  })

  it('owes a requested video only when research verified one', async () => {
    const context = { prompt: 'Příběh', verifyFacts: false, format: 'story', modules: ['youtube'] }
    expect((await reviewArticle(story, { ...context, researchBrief: 'Brief.' })).review.approved).toBe(true)

    const missing = await reviewArticle(story, { ...context, researchBrief: verifiedVideo })
    expect(missing.review.issues).toContainEqual(
      expect.objectContaining({
        code: 'broken_structure',
        note: expect.stringContaining('[[VIDEO1]]'),
        key: 'module.youtube',
        blocking: false,
      }),
    )
    // The revision is still asked for it, but a missing video never holds the article.
    expect(missing.review.approved).toBe(true)

    const embedded = { ...story, content: `${story.content}[[VIDEO1]]`, videos: [{ url: 'https://youtu.be/abc' }] }
    expect((await reviewArticle(embedded, { ...context, researchBrief: verifiedVideo })).review.approved).toBe(true)
  })
})

describe('copy desk answer', () => {
  const draft = { title: 'Dub, nebo buk', perex: 'Srovnání dřevin.', content: '<h2>Dub</h2><p>Dub je tvrdý.</p>' }
  const context = { prompt: 'Dub, nebo buk', researchBrief: null, verifyFacts: false }

  const usage = { outputTokens: 18_000, outputTokenDetails: { reasoningTokens: 17_950 } } as never
  const noAnswer = {
    usage,
    rawFinishReason: 'max_tokens',
    get output(): never {
      throw new NoOutputGeneratedError()
    },
  }
  const rejected = new NoObjectGeneratedError({ response: {} as never, usage, finishReason: 'stop' })

  const reported = vi.fn()
  beforeEach(() => {
    reported.mockClear()
    vi.stubGlobal('reportCaughtError', reported)
  })

  it.each([
    ['no answer text', async () => noAnswer, 'max_tokens'],
    ['JSON the schema rejects', async () => Promise.reject(rejected), 'stop'],
  ])('asks once more after %s instead of holding the article', async (_label, unusable, finishReason) => {
    vi.mocked(generateText).mockImplementationOnce(unusable as never)
    const result = await reviewArticle(draft, context)
    expect(generateText).toHaveBeenCalledTimes(2)
    expect(result.review.approved).toBe(true)
    expect(reported).toHaveBeenCalledWith(expect.any(String), expect.anything(), {
      finishReason,
      outputTokens: 18_000,
      reasoningTokens: 17_950,
    })
  })

  it('does not repeat a copy desk that timed out', async () => {
    vi.mocked(generateText).mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))
    await expect(reviewArticle(draft, context)).rejects.toThrow('Timed out')
    expect(generateText).toHaveBeenCalledTimes(1)
  })
})

beforeEach(stubImports)

describe('the check of an edit list', () => {
  const draft = { title: 'Dvě slova', perex: 'Srovnání významů.', content: '<p>Text.</p>' }
  const context = { prompt: 'Porovnej dvě slova', researchBrief: null, verifyFacts: false }
  const issues = [
    { code: 'broken_structure' as const, note: 'Add the table.', key: 'module.table' as const, blocking: true },
    { code: 'hedging' as const, note: 'State the offer directly.', blocking: false },
    { code: 'unsupported_claim' as const, note: 'Remove the claim.', blocking: true },
  ]
  const changes = [
    { unit: 1, finding: 2, before: 'maybe', after: 'yes', previous: '', next: '' },
    { unit: 2, finding: 3, before: 'claim', after: '', previous: '', next: '' },
  ]

  it('numbers findings by their place in the review and reports only the units it was given', async () => {
    vi.mocked(generateText).mockResolvedValue({
      output: {
        findings: [
          { id: 2, resolved: true, reason: '' },
          { id: 3, resolved: false, reason: 'Still there.' },
        ],
        units: [
          { unit: 1, verdict: 'keep', reason: 'none', note: '' },
          { unit: 2, verdict: 'reject', reason: 'continuity', note: 'The next sentence leans on it.' },
          { unit: 9, verdict: 'reject', reason: 'introduced', note: 'No such unit.' },
        ],
      },
      usage: {},
    } as never)
    const result = await recheckEdits(draft, issues, context, changes)
    // The structure finding is code's to judge, so the model is asked about findings 2 and 3 only.
    const prompt = JSON.parse(vi.mocked(generateText).mock.calls.at(-1)![0].prompt as string)
    expect(prompt.findings.map((finding: { id: number }) => finding.id)).toEqual([2, 3])
    expect(prompt.changes.map((unit: { unit: number }) => unit.unit)).toEqual([1, 2])
    expect(result.resolvedIssues).toEqual([issues[1]])
    expect(result.open).toEqual([issues[2]])
    expect(result.rejected).toEqual([{ unit: 2, reason: 'continuity', note: 'The next sentence leans on it.' }])
  })

  it('asks nobody when the edit list changed nothing', async () => {
    const result = await recheckEdits(draft, issues, context, [])
    expect(generateText).not.toHaveBeenCalled()
    expect(result.open).toEqual([issues[1], issues[2]])
  })
})
