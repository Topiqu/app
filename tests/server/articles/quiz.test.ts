// @vitest-environment node
import { createError } from 'h3'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { QUIZ_ID_PATTERN } from '../../../shared/utils/polls'
import { findArticleQuiz, quizStanding } from '../../../server/utils/articleQuiz'
import { articleAccessSelect, canReadArticle, isArticleLive } from '../../../server/utils/articleViewerAccess'

const db = {
  article: { findFirst: vi.fn() },
  pollResult: { groupBy: vi.fn(), findMany: vi.fn() },
  $queryRaw: vi.fn(),
}
const sessionUser = vi.fn()
const anonSession = vi.fn()
let query: Record<string, unknown>
let readQuiz: typeof import('../../../server/api/articles/[id]/quiz.get').default

const question = (pollId: string, correct: string, other: string) => ({
  pollId,
  question: `Otázka ${pollId}`,
  options: [
    { id: correct, label: 'Ano', correct: true },
    { id: other, label: 'Ne' },
  ],
})
const quizHtml = (questions: unknown[], quizId = 'quiz-1') =>
  `<p>Úvod</p><div data-type="quiz" data-quiz-id="${quizId}" data-questions="${JSON.stringify(questions).replace(/"/g, '&quot;')}"></div>`
const CONTENT = quizHtml([question('p1', 'a1', 'a2'), question('p2', 'b1', 'b2')])

const article = (overrides: Record<string, unknown> = {}) => ({
  clientSiteId: 'site-1',
  status: 'published',
  deletedAt: null,
  releaseAt: null,
  clientSite: { deletedAt: null },
  content: CONTENT,
  ...overrides,
})
const admin = { id: 'admin-1', role: 'admin', clientSiteId: 'site-1' }

beforeAll(async () => {
  vi.stubGlobal('defineEventHandler', (run: unknown) => run)
  readQuiz = (await import('../../../server/api/articles/[id]/quiz.get')).default
})
beforeEach(() => {
  vi.clearAllMocks()
  query = { quizId: 'quiz-1' }
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('useServerI18n', async () => ({ translate: (key: string) => key }))
  vi.stubGlobal('getSessionUser', sessionUser)
  vi.stubGlobal('getRouterParams', () => ({ id: 'article-1' }))
  vi.stubGlobal('getQuery', () => query)
  vi.stubGlobal('prisma', db)
  vi.stubGlobal('readAnonSession', anonSession)
  vi.stubGlobal('canReadArticle', canReadArticle)
  vi.stubGlobal('isArticleLive', isArticleLive)
  vi.stubGlobal('articleAccessSelect', articleAccessSelect)
  vi.stubGlobal('QUIZ_ID_PATTERN', QUIZ_ID_PATTERN)
  vi.stubGlobal('findArticleQuiz', findArticleQuiz)
  vi.stubGlobal('quizStanding', quizStanding)
  sessionUser.mockResolvedValue(null)
  anonSession.mockReturnValue('anon-1')
  db.article.findFirst.mockResolvedValue(article())
  db.pollResult.groupBy.mockResolvedValue([
    { optionId: 'a1', _count: { optionId: 3 } },
    { optionId: 'a2', _count: { optionId: 1 } },
    { optionId: 'b2', _count: { optionId: 2 } },
  ])
  db.pollResult.findMany.mockResolvedValue([])
  db.$queryRaw.mockResolvedValue([])
})
afterEach(() => vi.unstubAllGlobals())

const counts = [
  { a1: 3, a2: 1 },
  { b1: 0, b2: 2 },
]

describe('GET /api/articles/:id/quiz', () => {
  it('returns the counts per question and no result before the reader has answered', async () => {
    expect(await readQuiz({} as never)).toEqual({
      open: true,
      questions: [
        { pollId: 'p1', answer: null, voteCounts: counts[0] },
        { pollId: 'p2', answer: null, voteCounts: counts[1] },
      ],
      result: null,
    })
    expect(db.pollResult.groupBy).toHaveBeenCalledWith({
      by: ['optionId'],
      where: { articleId: 'article-1', pollId: { in: ['p1', 'p2'] } },
      _count: { optionId: true },
    })
    expect(db.pollResult.findMany).toHaveBeenCalledWith({
      where: { articleId: 'article-1', pollId: { in: ['p1', 'p2'] }, sessionId: 'anon-1', userId: null },
      select: { pollId: true, optionId: true },
    })
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })

  it('reads no answers for a visitor without an identity cookie', async () => {
    anonSession.mockReturnValue(null)
    expect((await readQuiz({} as never)).questions.every((q) => q.answer === null)).toBe(true)
    expect(db.pollResult.findMany).not.toHaveBeenCalled()
  })

  it('keeps a partly answered quiz without a score', async () => {
    db.pollResult.findMany.mockResolvedValue([{ pollId: 'p1', optionId: 'a2' }])
    const res = await readQuiz({} as never)
    expect(res.questions.map((q) => q.answer)).toEqual(['a2', null])
    expect(res.result).toBeNull()
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })

  it('scores a signed-in reader who answered every question against the others who finished', async () => {
    sessionUser.mockResolvedValue({ id: 'user-1', role: 'user' })
    db.pollResult.findMany.mockResolvedValue([
      { pollId: 'p1', optionId: 'a1' },
      { pollId: 'p2', optionId: 'b2' },
    ])
    // Readers who finished: 2 scored 0, 3 scored 1 (the caller among them), 1 scored 2.
    db.$queryRaw.mockResolvedValue([
      { score: 0, readers: 2 },
      { score: 1, readers: 3 },
      { score: 2, readers: 1 },
    ])

    const res = await readQuiz({} as never)

    expect(db.pollResult.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { articleId: 'article-1', pollId: { in: ['p1', 'p2'] }, userId: 'user-1' } }),
    )
    // 2 of the 5 other finishers scored lower.
    expect(res.result).toEqual({ score: 1, total: 2, finished: 6, lowerShare: 40 })

    // Only identities with an answer to every question count, scored against the stored answers.
    const [strings, ...values] = db.$queryRaw.mock.calls[0]!
    const sql = (strings as string[]).join('?')
    expect(sql).toContain('GROUP BY "userId", "sessionId"')
    expect(sql).toContain('WHERE answered = ?')
    expect(values).toEqual([['a1', 'b1'], 'article-1', ['p1', 'p2'], 2])
  })

  it('reads the single-question format by its poll id', async () => {
    const legacy = `<div data-type="quiz" data-poll-id="p9" data-question="Kolik?" data-options="${JSON.stringify(
      question('p9', 'x1', 'x2').options,
    ).replace(/"/g, '&quot;')}"></div>`
    db.article.findFirst.mockResolvedValue(article({ content: legacy }))
    db.pollResult.findMany.mockResolvedValue([{ pollId: 'p9', optionId: 'x1' }])
    db.$queryRaw.mockResolvedValue([{ score: 1, readers: 1 }])
    query = { quizId: 'p9' }

    const res = await readQuiz({} as never)

    expect(res.questions).toEqual([{ pollId: 'p9', answer: 'x1', voteCounts: { x1: 0, x2: 0 } }])
    expect(res.result).toEqual({ score: 1, total: 1, finished: 1, lowerShare: null })
  })

  it('shows an admin the quiz on a draft as closed', async () => {
    sessionUser.mockResolvedValue(admin)
    db.article.findFirst.mockResolvedValue(article({ status: 'draft' }))
    expect(await readQuiz({} as never)).toMatchObject({ open: false })
  })

  it.each([
    ['a draft', { status: 'draft' }],
    ['a deleted article', { deletedAt: new Date() }],
  ])('hides %s from a public reader', async (_, overrides) => {
    db.article.findFirst.mockResolvedValue(article(overrides))
    await expect(readQuiz({} as never)).rejects.toMatchObject({
      statusCode: 404,
      message: 'common.errors.articleNotFound',
    })
    expect(db.pollResult.groupBy).not.toHaveBeenCalled()
  })

  it("does not open another publication's draft to a foreign admin", async () => {
    sessionUser.mockResolvedValue({ ...admin, clientSiteId: 'site-2' })
    db.article.findFirst.mockResolvedValue(article({ status: 'draft' }))
    await expect(readQuiz({} as never)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('answers 404 for a quiz id the article does not contain', async () => {
    query = { quizId: 'quiz-2' }
    await expect(readQuiz({} as never)).rejects.toMatchObject({ statusCode: 404, message: 'common.errors.notFound' })
  })

  it.each([[undefined], [''], ['a"]'], [['quiz-1']], ['x'.repeat(65)]])('rejects the quiz id %j', async (quizId) => {
    query = { quizId }
    await expect(readQuiz({} as never)).rejects.toMatchObject({ statusCode: 400 })
    expect(db.article.findFirst).not.toHaveBeenCalled()
  })
})

describe('findArticleQuiz', () => {
  it('compares the id as a value and skips questions it cannot score', () => {
    const html = quizHtml([question('p1', 'a1', 'a2'), { ...question('p2', 'b1', 'b2'), pollId: '' }])
    expect(findArticleQuiz(html, 'quiz-1')!.map((q) => q.pollId)).toEqual(['p1'])
    expect(findArticleQuiz(html, '"], div[data-type="quiz')).toBeNull()
    expect(findArticleQuiz(quizHtml([{ ...question('p1', 'a1', 'a2'), pollId: '' }]), 'quiz-1')).toBeNull()
    expect(findArticleQuiz(null, 'quiz-1')).toBeNull()
  })
})

describe('quizStanding', () => {
  it('compares with the other finishers only', () => {
    expect(quizStanding([{ score: 3, readers: 1 }], 3)).toEqual({ finished: 1, lowerShare: null })
    expect(
      quizStanding(
        [
          { score: 1, readers: 1 },
          { score: 3, readers: 2 },
        ],
        3,
      ),
    ).toEqual({ finished: 3, lowerShare: 50 })
    expect(quizStanding([{ score: 0, readers: 4 }], 0)).toEqual({ finished: 4, lowerShare: 0 })
  })
})
