import { describe, expect, it } from 'vitest'

import {
  normalizePollOptions,
  normalizeQuizOptions,
  normalizeQuizQuestions,
  pollOptionsAttr,
  quizQuestionsAttr,
  readQuizAttrs,
  scorableQuizQuestions,
} from '../../shared/utils/polls'

describe('normalizePollOptions', () => {
  it('keeps the id/label shape and the legacy plain-string shape', () => {
    expect(normalizePollOptions([{ id: 'o1', label: 'Ano' }])).toEqual([{ id: 'o1', label: 'Ano' }])
    expect(normalizePollOptions(['Ano', 'Ne'])).toEqual([{ label: 'Ano' }, { label: 'Ne' }])
  })

  it('drops entries whose label is empty or not a string', () => {
    expect(normalizePollOptions([{ id: 'o1', label: '  ' }, { label: 'Ne' }, { id: 'o3' }, null])).toEqual([
      { label: 'Ne' },
    ])
  })

  it('never returns an empty array', () => {
    expect(normalizePollOptions([])).toHaveLength(1)
    expect(normalizePollOptions('nonsense')).toHaveLength(1)
  })
})

describe('pollOptionsAttr', () => {
  const options = [
    { id: 'o1', label: 'Do 30 faktur měsíčně' },
    { id: 'o2', label: '30–100 faktur měsíčně' },
  ]

  it('carries the option ids through — a vote keys off them', () => {
    expect(JSON.parse(pollOptionsAttr(options, 'Možnost 1'))).toEqual(options)
  })

  it('never stringifies an option object into its label', () => {
    // The regression: `String({id, label})` wrote "[object Object]" over every label and
    // orphaned the ids, so ArticlePoll rendered buttons that could not be voted on.
    expect(pollOptionsAttr(options, 'Možnost 1')).not.toContain('[object Object]')
  })

  it('is idempotent, so a keystroke does not re-dirty an already normalized block', () => {
    const once = pollOptionsAttr(options, 'Možnost 1')
    expect(pollOptionsAttr(JSON.parse(once), 'Možnost 1')).toBe(once)
  })

  it('falls back to the caller-supplied label only when there is nothing to normalize', () => {
    expect(pollOptionsAttr([], 'Možnost 1')).toBe(JSON.stringify([{ label: 'Možnost 1' }]))
    expect(pollOptionsAttr(null, 'Option 1')).toBe(JSON.stringify([{ label: 'Option 1' }]))
  })

  it('upgrades the legacy string shape without inventing ids', () => {
    expect(JSON.parse(pollOptionsAttr(['Ano', 'Ne'], 'Možnost 1'))).toEqual([{ label: 'Ano' }, { label: 'Ne' }])
  })
})

describe('normalizeQuizOptions', () => {
  it('keeps the flag on the option it was written on, even after a dropped entry', () => {
    expect(
      normalizeQuizOptions([{ label: ' ' }, { id: 'o1', label: 'Ano' }, { id: 'o2', label: 'Ne', correct: true }]),
    ).toEqual([
      { id: 'o1', label: 'Ano' },
      { id: 'o2', label: 'Ne', correct: true },
    ])
  })

  it('keeps only the first flagged option and omits the key elsewhere', () => {
    const options = normalizeQuizOptions([
      { label: 'A', correct: false },
      { label: 'B', correct: true },
      { label: 'C', correct: true },
    ])
    expect(options).toEqual([{ label: 'A' }, { label: 'B', correct: true }, { label: 'C' }])
    expect(options.filter((o) => 'correct' in o)).toHaveLength(1)
  })

  it('accepts only a literal true and tolerates the legacy string shape', () => {
    expect(normalizeQuizOptions([{ label: 'A', correct: 'true' }, 'B'])).toEqual([{ label: 'A' }, { label: 'B' }])
  })

  it('never returns an empty array', () => {
    expect(normalizeQuizOptions([])).toHaveLength(1)
    expect(normalizeQuizOptions({ label: 'A', correct: true })).toHaveLength(1)
  })
})

describe('quiz questions', () => {
  const question = {
    pollId: 'p1',
    question: 'Kolik?',
    options: [
      { id: 'o1', label: 'Šest' },
      { id: 'o2', label: 'Osm', correct: true },
    ],
    explanation: 'Protože.',
  }

  it('carries poll ids, option ids, the answer and the explanation through, idempotently', () => {
    const once = quizQuestionsAttr([question])
    expect(JSON.parse(once)).toEqual([question])
    expect(quizQuestionsAttr(JSON.parse(once))).toBe(once)
  })

  it('trims texts, keeps a blank question being retyped and caps the count at ten', () => {
    expect(normalizeQuizQuestions([{ question: '  ', options: ['A', 'B'], explanation: ' ' }, 'x', null])).toEqual([
      { question: '', options: [{ label: 'A' }, { label: 'B' }] },
    ])
    expect(normalizeQuizQuestions(Array.from({ length: 12 }, () => question))).toHaveLength(10)
    expect(normalizeQuizQuestions('nope')).toEqual([])
  })

  it('reads the stored format', () => {
    const attrs: Record<string, string> = {
      'data-quiz-id': 'quiz-1',
      'data-title': ' Pavouci ',
      'data-questions': JSON.stringify([question]),
    }
    expect(readQuizAttrs((name) => attrs[name])).toEqual({ quizId: 'quiz-1', title: 'Pavouci', questions: [question] })
  })

  it('reads the single-question format as a one-question quiz keyed by its poll id', () => {
    const attrs: Record<string, string> = {
      'data-poll-id': 'p1',
      'data-question': 'Kolik?',
      'data-options': JSON.stringify(question.options),
      'data-explanation': 'Protože.',
    }
    expect(readQuizAttrs((name) => attrs[name])).toEqual({ quizId: 'p1', title: '', questions: [question] })
  })

  it('scores only stamped questions with text and exactly one answer', () => {
    const quiz = (questions: unknown[]) => ({ title: '', questions: normalizeQuizQuestions(questions) })
    expect(scorableQuizQuestions(quiz([question]))).toEqual([question])
    expect(scorableQuizQuestions(quiz([{ ...question, pollId: undefined }]))).toEqual([])
    expect(scorableQuizQuestions(quiz([{ ...question, question: ' ' }]))).toEqual([])
    expect(scorableQuizQuestions(quiz([{ ...question, options: [{ id: 'o1', label: 'A', correct: true }] }]))).toEqual(
      [],
    )
    expect(
      scorableQuizQuestions(
        quiz([
          {
            ...question,
            options: [
              { id: 'o1', label: 'A' },
              { label: 'B', correct: true },
            ],
          },
        ]),
      ),
    ).toEqual([])
    expect(
      scorableQuizQuestions(
        quiz([
          {
            ...question,
            options: [
              { id: 'o1', label: 'A' },
              { id: 'o2', label: 'B' },
            ],
          },
        ]),
      ),
    ).toEqual([])
    expect(scorableQuizQuestions(quiz([{ ...question, explanation: undefined }]))[0]!.explanation).toBe('')
  })
})
