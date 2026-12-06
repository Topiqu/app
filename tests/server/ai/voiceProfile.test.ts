// @vitest-environment node
import { generateText } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readVoiceProfile } from '../../../shared/utils/voiceProfile'

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: vi.fn(),
}))

const { checkedVoiceProfile, voiceProfileFor } = await import('../../../server/utils/ai/voiceProfile')

const blog =
  'Vymyslíme si omajdu, uvaříme jí jednu várku a recepturu rituálně spálíme. Šílený? Asi jo. Ale exkluzivní! I etiketu jsme poladili.'
const pages = [
  { title: 'Small Batch', text: blog },
  { title: 'Obchodní podmínky', text: 'Zboží zasíláme do tří pracovních dnů od přijetí platby na účet prodávajícího.' },
]
const output = (samples: { page: number; quote: string }[], ownWords = ['omajdu']) => ({
  samples,
  address: 'INFORMAL' as const,
  register: 'COLLOQUIAL' as const,
  speaker: 'NONE' as const,
  ownWords,
})
const stored = {
  samples: [{ text: blog, source: 'Small Batch' }],
  address: 'INFORMAL',
  register: 'COLLOQUIAL',
  speaker: 'WE',
  ownWords: [],
  edited: false,
}

describe('what the reading keeps', () => {
  it('keeps a passage the page literally contains and drops one the model reworded or invented', () => {
    const profile = checkedVoiceProfile(
      output([
        { page: 1, quote: 'Vymyslíme si omajdu, uvaříme jí jednu várku a recepturu rituálně spálíme. Šílený? Asi jo.' },
        {
          page: 1,
          quote: 'Vymyslíme si omáčku, uvaříme jednu várku a recept spálíme. Šílené? Asi ano. Ale exkluzivní to je.',
        },
        { page: 9, quote: blog },
      ]),
      pages,
    )
    expect(profile?.samples).toEqual([
      {
        text: 'Vymyslíme si omajdu, uvaříme jí jednu várku a recepturu rituálně spálíme. Šílený? Asi jo.',
        source: 'Small Batch',
      },
    ])
    expect(profile).toMatchObject({ address: 'INFORMAL', register: 'COLLOQUIAL', speaker: null, edited: false })
  })

  it('keeps a coinage only when a kept passage carries it', () => {
    const profile = checkedVoiceProfile(output([{ page: 1, quote: blog }], ['omajdu', 'kapišto', 'x']), pages)
    expect(profile?.ownWords).toEqual(['omajdu'])
  })

  it('is no profile when nothing verbatim remains', () => {
    expect(checkedVoiceProfile(output([{ page: 2, quote: 'Zboží zasíláme.' }]), pages)).toBeNull()
    expect(checkedVoiceProfile(output([]), pages)).toBeNull()
  })
})

describe('voiceProfileFor', () => {
  const db = {
    $queryRaw: vi.fn(),
    knowledgeSource: { findFirst: vi.fn() },
    clientSite: { update: vi.fn() },
  }
  const logError = vi.fn()
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('prisma', db)
    vi.stubGlobal('aiModel', () => 'test-model')
    vi.stubGlobal('aiReasoning', () => ({}))
    vi.stubGlobal('withAiSpend', (_site: string, run: () => unknown) => run())
    vi.stubGlobal('recordAiUsage', vi.fn())
    vi.stubGlobal('toDatabaseJson', (value: unknown) => value)
    vi.stubGlobal('logger', { error: logError })
    db.$queryRaw.mockResolvedValueOnce(pages).mockResolvedValueOnce([])
    db.knowledgeSource.findFirst.mockResolvedValue({ indexedAt: daysAgo(1) })
    vi.mocked(generateText).mockResolvedValue({
      output: output([{ page: 1, quote: blog }]),
      usage: { totalTokens: 10 },
    } as never)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('reads the pages once they changed and stores what it found', async () => {
    const profile = await voiceProfileFor({ id: 'site', voiceProfile: null, voiceProfileAt: null })
    expect(profile?.samples[0]!.source).toBe('Small Batch')
    expect(db.clientSite.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { voiceProfile: profile, voiceProfileAt: expect.any(Date) } }),
    )
  })

  it("never replaces the owner's version, even an empty one", async () => {
    const edited = { ...stored, edited: true }
    expect(await voiceProfileFor({ id: 'site', voiceProfile: edited, voiceProfileAt: null })).toEqual(
      readVoiceProfile(edited),
    )
    expect(
      await voiceProfileFor({ id: 'site', voiceProfile: { ...edited, samples: [] }, voiceProfileAt: null }),
    ).toBeNull()
    expect(generateText).not.toHaveBeenCalled()
  })

  it('does not read again within a week or while the pages are unchanged', async () => {
    await voiceProfileFor({ id: 'site', voiceProfile: stored, voiceProfileAt: daysAgo(2) })
    expect(db.knowledgeSource.findFirst).not.toHaveBeenCalled()

    db.knowledgeSource.findFirst.mockResolvedValue({ indexedAt: daysAgo(30) })
    expect(await voiceProfileFor({ id: 'site', voiceProfile: stored, voiceProfileAt: daysAgo(10) })).toEqual(
      readVoiceProfile(stored),
    )
    expect(generateText).not.toHaveBeenCalled()
  })

  it('remembers a reading that found no voice, so the same pages are not read for every article', async () => {
    vi.mocked(generateText).mockResolvedValue({ output: output([]), usage: { totalTokens: 5 } } as never)
    expect(await voiceProfileFor({ id: 'site', voiceProfile: null, voiceProfileAt: null })).toBeNull()
    expect(db.clientSite.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ voiceProfileAt: expect.any(Date) }) }),
    )
  })

  it('writes the article without samples when the reading fails', async () => {
    vi.mocked(generateText).mockRejectedValue(new Error('provider down'))
    expect(await voiceProfileFor({ id: 'site', voiceProfile: stored, voiceProfileAt: null })).toEqual(
      readVoiceProfile(stored),
    )
    expect(logError).toHaveBeenCalled()
    expect(db.clientSite.update).not.toHaveBeenCalled()
  })
})
