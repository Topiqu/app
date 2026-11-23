import * as cheerio from 'cheerio'
import { randomUUID } from 'node:crypto'

import {
  normalizePollOptions,
  QUIZ_ID_PATTERN,
  readQuizAttrs,
  type PollOptionData,
  type QuizOptionData,
} from '../../shared/utils/polls'

/**
 * Minimal surface of the (enhanced) Prisma client this util needs. Kept loose so
 * it works with both the raw and the ZenStack-enhanced client.
 */
type PollDb = {
  poll: {
    findFirst: (args: any) => Promise<{ id: string; options: { id: string }[] } | null>
    create: (args: any) => Promise<{ id: string }>
    update: (args: any) => Promise<unknown>
    deleteMany: (args: any) => Promise<unknown>
  }
  pollOption: {
    create: (args: any) => Promise<{ id: string }>
    update: (args: any) => Promise<unknown>
    deleteMany: (args: any) => Promise<unknown>
  }
}

const DEFAULT_QUESTION = 'Q1'
const DEFAULT_OPTION = 'A1'

// Falls back to one default option on anything that is not an array.
const parsePollOptions = (raw: string | undefined) => {
  try {
    return normalizePollOptions(JSON.parse(raw || '[]'))
  } catch {
    return normalizePollOptions([])
  }
}

/** The single-question quiz attributes that `data-questions` replaced. */
const LEGACY_QUIZ_ATTRS = ['data-poll-id', 'data-question', 'data-options', 'data-explanation']

/**
 * Reconciles the `Poll` / `PollOption` rows of an article with the poll and quiz blocks embedded in
 * its HTML content, and stamps server-assigned ids back into the blocks: `data-poll-id` and option ids
 * in `data-options` on a poll; `data-quiz-id` plus a `pollId` and option ids per question inside
 * `data-questions` on a quiz, where every question is a poll of its own.
 *
 * Question/option labels stay mirrored in the HTML so the editor round-trips and client rendering
 * needs no DB read; votes (`PollResult`) reference the option by FK, so renaming a label never splits
 * counts and removing one cleans up its votes. The correct answer is flagged in the HTML only. A quiz
 * in the single-question format is rewritten to `data-questions`, keeping its poll and votes.
 *
 * @returns the (possibly mutated) content HTML fragment to persist.
 */
export const syncArticlePolls = async (db: PollDb, articleId: string, content: string | null): Promise<string> => {
  if (!content) {
    await db.poll.deleteMany({ where: { articleId } })
    return content ?? ''
  }

  const $ = cheerio.load(content)
  // One selector list, so polls and quizzes come back in document order and share `order`.
  const nodes = $('div[data-type="poll"], div[data-type="quiz"]').toArray()
  const seenPollIds: string[] = []
  const seenQuizIds = new Set<string>()

  const syncPoll = async <T extends QuizOptionData>(existingId: string | undefined, question: string, options: T[]) => {
    const order = seenPollIds.length
    let pollId: string | undefined
    let knownOptionIds = new Set<string>()

    // A row already claimed earlier in this document (a copied block, a poll and a quiz sharing an id)
    // is foreign to this block: adopting it would overwrite the other block's options and delete its votes.
    if (existingId && !seenPollIds.includes(existingId)) {
      const existing = await db.poll.findFirst({
        where: { id: existingId, articleId },
        select: { id: true, options: { select: { id: true } } },
      })
      if (existing) {
        await db.poll.update({ where: { id: existingId }, data: { question, order } })
        pollId = existingId
        knownOptionIds = new Set(existing.options.map((o) => o.id))
      }
    }

    if (!pollId) pollId = (await db.poll.create({ data: { articleId, question, order } })).id

    const stamped: (T & { id: string })[] = []
    for (const [oi, opt] of options.entries()) {
      const label = opt.label.trim() || DEFAULT_OPTION
      if (opt.id && knownOptionIds.has(opt.id)) {
        await db.pollOption.update({ where: { id: opt.id }, data: { label, order: oi } })
        stamped.push({ ...opt, id: opt.id, label })
      } else {
        const created = await db.pollOption.create({ data: { pollId, label, order: oi } })
        stamped.push({ ...opt, id: created.id, label })
      }
    }

    if (stamped.length) {
      await db.pollOption.deleteMany({ where: { pollId, id: { notIn: stamped.map((o) => o.id) } } })
    }
    seenPollIds.push(pollId)
    return { pollId, options: stamped }
  }

  for (const node of nodes) {
    const $el = $(node)

    if ($el.attr('data-type') === 'poll') {
      const question = ($el.attr('data-question') || '').trim() || DEFAULT_QUESTION
      const poll = await syncPoll<PollOptionData>(
        $el.attr('data-poll-id'),
        question,
        parsePollOptions($el.attr('data-options')),
      )
      $el.attr('data-poll-id', poll.pollId)
      $el.attr('data-options', JSON.stringify(poll.options.map(({ id, label }) => ({ id, label }))))
      continue
    }

    const quiz = readQuizAttrs((name) => $el.attr(name))
    const questions = []
    for (const q of quiz.questions) {
      const poll = await syncPoll(q.pollId, q.question || DEFAULT_QUESTION, q.options)
      questions.push({
        pollId: poll.pollId,
        question: q.question,
        options: poll.options.map(({ id, label, correct }) => ({ id, label, ...(correct && { correct: true }) })),
        ...(q.explanation && { explanation: q.explanation }),
      })
    }

    // A copied block carries the original's id, and the quiz endpoint finds a block by it.
    const quizId =
      quiz.quizId && QUIZ_ID_PATTERN.test(quiz.quizId) && !seenQuizIds.has(quiz.quizId) ? quiz.quizId : randomUUID()
    seenQuizIds.add(quizId)
    for (const name of LEGACY_QUIZ_ATTRS) $el.removeAttr(name)
    $el.attr('data-quiz-id', quizId)
    if (quiz.title) $el.attr('data-title', quiz.title)
    else $el.removeAttr('data-title')
    $el.attr('data-questions', JSON.stringify(questions))
  }

  if (seenPollIds.length) {
    await db.poll.deleteMany({
      where: { articleId, id: { notIn: seenPollIds } },
    })
  } else {
    await db.poll.deleteMany({ where: { articleId } })
  }

  return $('body').html() ?? content
}
