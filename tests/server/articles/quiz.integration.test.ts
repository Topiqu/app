// @vitest-environment node
import { createError } from 'h3'
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

import { QUIZ_ID_PATTERN } from '../../../shared/utils/polls'
import { createDatabaseClient } from '../../../server/utils/database'
import { syncArticlePolls } from '../../../server/utils/articlePolls'
import { findArticleQuiz, quizStanding } from '../../../server/utils/articleQuiz'
import { articleAccessSelect, canReadArticle, isArticleLive } from '../../../server/utils/articleViewerAccess'

const url = process.env.TEST_DATABASE_URL
const enabled = !!url && /test/i.test(new URL(url).pathname) && url !== process.env.DATABASE_URL
const db = enabled ? createDatabaseClient(url) : null
const sites: string[] = []
const users: string[] = []
afterEach(() => vi.unstubAllGlobals())

afterAll(async () => {
  if (!db) return
  await db.clientSite.deleteMany({ where: { id: { in: sites } } })
  await db.user.deleteMany({ where: { id: { in: users } } })
  await db.$disconnect()
})

const questionsAttr = (questions: unknown[]) => JSON.stringify(questions).replace(/"/g, '&quot;')
const question = (text: string) => ({
  question: text,
  options: [{ label: 'Ano', correct: true }, { label: 'Ne' }],
})

describe.skipIf(!enabled)('quiz standing on PostgreSQL', () => {
  it('counts only readers who answered every question and compares scores among them', async () => {
    const clientSiteId = randomUUID()
    sites.push(clientSiteId)
    await db!.clientSite.create({
      data: { id: clientSiteId, name: `quiz-${clientSiteId}`, domain: `${clientSiteId}.test` },
    })
    const userId = randomUUID()
    users.push(userId)
    await db!.user.create({ data: { id: userId, username: `quiz-${userId}`, email: `${userId}@example.test` } })
    const raw = `<div data-type="quiz" data-questions="${questionsAttr([question('Q1'), question('Q2')])}"></div>`
    const article = await db!.article.create({
      data: {
        clientSiteId,
        userId,
        slug: randomUUID(),
        language: 'en',
        title: 'Quiz',
        content: raw,
        status: 'published',
      },
    })
    const content = await syncArticlePolls(db as never, article.id, raw)
    await db!.article.update({ where: { id: article.id }, data: { content } })
    const quizId = /data-quiz-id="([^"]+)"/.exec(content)![1]!
    const [q1, q2] = findArticleQuiz(content, quizId)!
    const [right1, wrong1] = q1!.options.map((o) => o.id!)
    const [right2, wrong2] = q2!.options.map((o) => o.id!)

    const answer = (sessionId: string, picks: [string, string][]) =>
      Promise.all(
        picks.map(([pollId, optionId]) =>
          db!.pollResult.create({ data: { articleId: article.id, pollId, optionId, sessionId } }),
        ),
      )
    // Finished: two with 0, one with 1, the caller with 2. Unfinished readers with a right answer don't count.
    await answer('zero-a', [
      [q1!.pollId, wrong1!],
      [q2!.pollId, wrong2!],
    ])
    await answer('zero-b', [
      [q1!.pollId, wrong1!],
      [q2!.pollId, wrong2!],
    ])
    await answer('one', [
      [q1!.pollId, right1!],
      [q2!.pollId, wrong2!],
    ])
    await answer('half-a', [[q1!.pollId, right1!]])
    await answer('half-b', [[q2!.pollId, right2!]])
    await answer('caller', [
      [q1!.pollId, right1!],
      [q2!.pollId, right2!],
    ])

    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    vi.stubGlobal('createError', createError)
    vi.stubGlobal('useServerI18n', async () => ({ translate: (key: string) => key }))
    vi.stubGlobal('getSessionUser', async () => null)
    vi.stubGlobal('getRouterParams', () => ({ id: article.id }))
    vi.stubGlobal('getQuery', () => ({ quizId }))
    vi.stubGlobal('prisma', db)
    vi.stubGlobal('readAnonSession', () => 'caller')
    vi.stubGlobal('canReadArticle', canReadArticle)
    vi.stubGlobal('isArticleLive', isArticleLive)
    vi.stubGlobal('articleAccessSelect', articleAccessSelect)
    vi.stubGlobal('QUIZ_ID_PATTERN', QUIZ_ID_PATTERN)
    vi.stubGlobal('findArticleQuiz', findArticleQuiz)
    vi.stubGlobal('quizStanding', quizStanding)
    const handler = (await import('../../../server/api/articles/[id]/quiz.get')).default

    const res = await handler({} as never)

    expect(res.questions.map((q) => q.answer)).toEqual([right1, right2])
    expect(res.questions[0]!.voteCounts).toEqual({ [right1!]: 3, [wrong1!]: 2 })
    expect(res.result).toEqual({ score: 2, total: 2, finished: 4, lowerShare: 100 })
  })
})
