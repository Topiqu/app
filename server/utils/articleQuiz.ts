import * as cheerio from 'cheerio'

import { readQuizAttrs, scorableQuizQuestions, type ScorableQuizQuestion } from '../../shared/utils/polls'

/** The scorable questions of the quiz block `quizId` in stored article HTML, or null when there is none. */
export const findArticleQuiz = (content: string | null, quizId: string): ScorableQuizQuestion[] | null => {
  if (!content) return null
  const $ = cheerio.load(content)
  // Compared as a value, never put into a selector: the id comes from the query string.
  for (const el of $('div[data-type="quiz"]').toArray()) {
    const quiz = readQuizAttrs((name) => $(el).attr(name))
    if (quiz.quizId !== quizId) continue
    const questions = scorableQuizQuestions(quiz)
    return questions.length ? questions : null
  }
  return null
}

/**
 * How a finished reader's `score` compares: `finished` counts every reader who answered every question
 * (the caller included), `lowerShare` the percentage of the others who scored lower — null while nobody
 * else has finished. `histogram` holds one row per score.
 */
export const quizStanding = (histogram: { score: number; readers: number }[], score: number) => {
  const finished = histogram.reduce((sum, row) => sum + row.readers, 0)
  const lower = histogram.reduce((sum, row) => (row.score < score ? sum + row.readers : sum), 0)
  const others = finished - 1
  return { finished, lowerShare: others > 0 ? Math.round((lower / others) * 100) : null }
}
