import { beforeEach, describe, expect, it, vi } from 'vitest'

const { generateText } = vi.hoisted(() => ({ generateText: vi.fn() }))
vi.mock('ai', async (importOriginal) => ({ ...(await importOriginal<typeof import('ai')>()), generateText }))

const { isCorrection, proofreadArticle } = await import('../../../server/utils/ai/proofread')

const draft = {
  title: 'Spáry po topení',
  perex: 'Kdy nás zavolat.',
  answer: 'V krabičce je 4 oplatky.',
  content: '<p>Nás technik radí <strong>27 °C</strong>, jde o rule of thumb.</p><p>Dají se snědst.</p>',
  faq: [{ question: 'Zavřou se spáry sami?', answer: 'Většinou ano.' }],
}

beforeEach(() => {
  vi.stubGlobal('aiModel', () => 'proofreader')
  vi.stubGlobal('aiReasoning', () => ({}))
  vi.stubGlobal('LANGUAGE_NAMES', { cs: 'Czech' })
})

describe('proofreading', () => {
  it('accepts a correction of language and refuses a rewrite', () => {
    expect(isCorrection('Dají se snědst.', 'Dají se sníst.')).toBe(true)
    expect(isCorrection('jde o rule of thumb', 'jde o orientační pravidlo')).toBe(true)
    // A figure, a tag or much of the length changed: that is no longer spelling.
    expect(isCorrection('do 27 °C', 'do 29 °C')).toBe(false)
    expect(isCorrection('<strong>27 °C</strong>', '27 °C')).toBe(false)
    expect(isCorrection('Dají se snědst.', 'Dají se sníst, a to nejlépe hned po dokončení obrázku.')).toBe(false)
    expect(isCorrection('Beze změny.', 'Beze změny.')).toBe(false)
  })

  it('applies corrections wherever the words stand and reports what it refused or did not find', async () => {
    const edits = [
      { find: 'Nás technik', replace: 'Náš technik' },
      { find: 'Dají se snědst.', replace: 'Dají se sníst.' },
      { find: 'V krabičce je 4 oplatky.', replace: 'V krabičce jsou 4 oplatky.' },
      { find: 'Zavřou se spáry sami?', replace: 'Zavřou se spáry samy?' },
      { find: '<strong>27 °C</strong>', replace: '<strong>29 °C</strong>' },
      { find: 'Tohle v článku není.', replace: 'Tohle v článku nebylo.' },
    ]
    generateText.mockResolvedValue({ output: { edits }, usage: { totalTokens: 40 } })

    const result = await proofreadArticle(draft, 'cs')
    expect(result.draft).toEqual({
      ...draft,
      answer: 'V krabičce jsou 4 oplatky.',
      content: '<p>Náš technik radí <strong>27 °C</strong>, jde o rule of thumb.</p><p>Dají se sníst.</p>',
      faq: [{ question: 'Zavřou se spáry samy?', answer: 'Většinou ano.' }],
    })
    expect(result.applied).toEqual(edits.slice(0, 4))
    expect(result.skipped).toEqual(edits.slice(4))
    expect(result.tokens).toBe(40)
    expect(generateText.mock.calls[0]![0].instructions).toContain('You proofread Czech text')
  })
})
