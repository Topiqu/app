/**
 * One quiz block's state for the caller: their answer and the vote counts per question, and once they
 * have answered every question their score and how it compares with the other readers who finished.
 * Questions and answers come from the stored article, never from the request.
 */
export default defineEventHandler(async (event) => {
  const { translate: t } = await useServerI18n(event)
  const user = await getSessionUser(event)
  const { id } = getRouterParams(event)
  const { quizId } = getQuery(event)

  if (!id || typeof quizId !== 'string' || !QUIZ_ID_PATTERN.test(quizId)) {
    throw createError({ statusCode: 400, message: t('common.errors.missing')! })
  }
  const article = await prisma.article.findFirst({
    where: { id },
    select: { ...articleAccessSelect, content: true },
  })
  if (!article || !canReadArticle(user, article)) {
    throw createError({ statusCode: 404, message: t('common.errors.articleNotFound')! })
  }
  const questions = findArticleQuiz(article.content, quizId)
  if (!questions) throw createError({ statusCode: 404, message: t('common.errors.notFound')! })

  // At most QUIZ_MAX_QUESTIONS polls, so every query below is bounded.
  const pollIds = questions.map((q) => q.pollId)
  const correctIds = questions.map((q) => q.options.find((o) => o.correct)!.id!)
  // Read-only, as in vote.ts: a GET never mints an identity, so a first-time visitor has no answers.
  const sessionId = user?.id ? null : readAnonSession(event)
  const identity = user?.id ? { userId: user.id } : sessionId ? { sessionId, userId: null } : null

  const [grouped, own] = await Promise.all([
    prisma.pollResult.groupBy({
      by: ['optionId'],
      where: { articleId: id, pollId: { in: pollIds } },
      _count: { optionId: true },
    }),
    identity
      ? prisma.pollResult.findMany({
          where: { articleId: id, pollId: { in: pollIds }, ...identity },
          select: { pollId: true, optionId: true },
        })
      : Promise.resolve([]),
  ])

  const counts = new Map(grouped.map((g) => [g.optionId, g._count.optionId]))
  const answers = new Map(own.map((row) => [row.pollId, row.optionId]))
  const payload = {
    open: isArticleLive(article),
    questions: questions.map((q) => ({
      pollId: q.pollId,
      answer: answers.get(q.pollId) ?? null,
      voteCounts: Object.fromEntries(q.options.map((o) => [o.id!, counts.get(o.id!) ?? 0])),
    })),
    result: null as null | { score: number; total: number; finished: number; lowerShare: number | null },
  }
  if (answers.size < questions.length) return payload

  const score = correctIds.filter((optionId, i) => answers.get(pollIds[i]!) === optionId).length
  // One row per score (at most 11): only identities with an answer to every question are counted.
  const histogram = await prisma.$queryRaw<{ score: number; readers: number }[]>`
    SELECT score, COUNT(*)::int AS readers
    FROM (
      SELECT COUNT(*) AS answered, COUNT(*) FILTER (WHERE "optionId" = ANY(${correctIds}::text[]))::int AS score
      FROM "PollResult"
      WHERE "articleId" = ${id} AND "pollId" = ANY(${pollIds}::text[])
      GROUP BY "userId", "sessionId"
    ) AS per_reader
    WHERE answered = ${questions.length}
    GROUP BY score
  `
  payload.result = { score, total: questions.length, ...quizStanding(histogram, score) }
  return payload
})
