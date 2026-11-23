/** A poll option as it travels through the editor, HTML and render layers. */
export type PollOptionData = { id?: string; label: string }

/** A quiz option: a poll option, of which exactly one carries `correct: true`. */
export type QuizOptionData = PollOptionData & { correct?: boolean }

export const QUIZ_MIN_OPTIONS = 2
export const QUIZ_MAX_OPTIONS = 5

const DEFAULT_LABEL = 'A1'

const readOption = (o: unknown): PollOptionData | null => {
  if (typeof o === 'string') return { label: o }
  if (o && typeof (o as any).label === 'string') {
    const id = (o as any).id
    return { id: typeof id === 'string' && id ? id : undefined, label: (o as any).label }
  }
  return null
}

const hasLabel = (o: PollOptionData | null): o is PollOptionData => !!o && o.label.trim().length > 0

/**
 * Coerces whatever sits in a poll block's `data-options` into a clean
 * `{ id?, label }[]`. Tolerates the legacy shape (array of plain string labels)
 * and drops empty/invalid entries. Never returns an empty array.
 */
export const normalizePollOptions = (raw: unknown): PollOptionData[] => {
  const opts = (Array.isArray(raw) ? raw : []).map(readOption).filter(hasLabel)
  return opts.length ? opts : [{ label: DEFAULT_LABEL }]
}

/**
 * `normalizePollOptions` plus the `correct` flag, kept on the first flagged option only. Read per entry
 * before dropping invalid ones, so the flag stays on the option it was written on.
 */
export const normalizeQuizOptions = (raw: unknown): QuizOptionData[] => {
  let flagged = false
  const opts = (Array.isArray(raw) ? raw : []).flatMap((o): QuizOptionData[] => {
    const opt = readOption(o)
    if (!hasLabel(opt)) return []
    if (flagged || (o as any)?.correct !== true) return [opt]
    flagged = true
    return [{ ...opt, correct: true }]
  })
  return opts.length ? opts : [{ label: DEFAULT_LABEL }]
}

/**
 * Serializes parsed `data-options` back into the attribute. The editor rewrites it on every
 * keystroke, so this has to carry the server-assigned ids through untouched — a vote keys off
 * them — and be idempotent, or each pass would dirty the document again.
 */
export const pollOptionsAttr = (raw: unknown, fallbackLabel: string): string =>
  JSON.stringify(Array.isArray(raw) && raw.length ? normalizePollOptions(raw) : [{ label: fallbackLabel }])

/** One quiz question: a poll of its own (`pollId`), with one option flagged `correct`. */
export type QuizQuestionData = { pollId?: string; question: string; options: QuizOptionData[]; explanation?: string }

/** A quiz block: `data-quiz-id` (server-stamped), optional `data-title`, `data-questions`. */
export type QuizData = { quizId?: string; title: string; questions: QuizQuestionData[] }

/** A question the reader can answer and the server can score: stamped ids and exactly one answer. */
export type ScorableQuizQuestion = { pollId: string; question: string; options: QuizOptionData[]; explanation: string }

export const QUIZ_MAX_QUESTIONS = 10

/** Server-minted ids only: anything else is replaced on save, and the quiz endpoint rejects it. */
export const QUIZ_ID_PATTERN = /^[\w-]{1,64}$/

const parseJson = (raw: string | null | undefined): unknown => {
  try {
    return JSON.parse(raw || '[]')
  } catch {
    return []
  }
}

const readQuestion = (raw: unknown): QuizQuestionData | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { pollId, question, options, explanation } = raw as Record<string, unknown>
  const text = typeof explanation === 'string' ? explanation.trim() : ''
  // Fixed key order, so serializing twice gives the same string (the editor compares them).
  return {
    ...(typeof pollId === 'string' && pollId && { pollId }),
    question: typeof question === 'string' ? question.trim() : '',
    options: normalizeQuizOptions(options),
    ...(text && { explanation: text }),
  }
}

/** Cleans `data-questions`. Blank question texts stay (the author may be retyping one); at most 10. */
export const normalizeQuizQuestions = (raw: unknown): QuizQuestionData[] =>
  (Array.isArray(raw) ? raw : [])
    .map(readQuestion)
    .filter((q): q is QuizQuestionData => !!q)
    .slice(0, QUIZ_MAX_QUESTIONS)

/** `data-questions` as stored. Idempotent, and it carries poll and option ids through untouched. */
export const quizQuestionsAttr = (raw: unknown): string => JSON.stringify(normalizeQuizQuestions(raw))

/**
 * Reads a quiz block in either stored format. The original single-question one (`data-poll-id`,
 * `data-question`, `data-options`, `data-explanation`) is a one-question quiz whose id is its poll id,
 * so links to it keep working after `syncArticlePolls` rewrites the block.
 */
export const readQuizAttrs = (attr: (name: string) => string | null | undefined): QuizData => {
  const stored = attr('data-questions')
  const legacyPollId = stored == null ? attr('data-poll-id') || undefined : undefined
  const questions =
    stored == null
      ? normalizeQuizQuestions([
          {
            pollId: legacyPollId,
            question: attr('data-question'),
            options: parseJson(attr('data-options')),
            explanation: attr('data-explanation'),
          },
        ])
      : normalizeQuizQuestions(parseJson(stored))
  return { quizId: attr('data-quiz-id') || legacyPollId, title: attr('data-title')?.trim() ?? '', questions }
}

/** The questions a reader sees and the quiz endpoint scores; the two must agree on what "every question" is. */
export const scorableQuizQuestions = (quiz: QuizData): ScorableQuizQuestion[] =>
  quiz.questions.flatMap((q) => {
    const answers = q.options.filter((o) => o.correct)
    if (!q.pollId || !q.question || q.options.length < QUIZ_MIN_OPTIONS || answers.length !== 1) return []
    if (q.options.some((o) => !o.id)) return []
    return [{ pollId: q.pollId, question: q.question, options: q.options, explanation: q.explanation ?? '' }]
  })
