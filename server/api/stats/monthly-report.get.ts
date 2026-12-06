import { monthlyReportWindows } from '~~/server/utils/dashboardStats'

export default defineEventHandler(async (event) => {
  const { user, db } = await requireDb(event, { clientSite: true })
  await requireTenantScope(event, 'ANALYTICS_READ', user.clientSiteId)
  const clientSiteId = user.clientSiteId!
  const windows = monthlyReportWindows()
  const [viewCoverage, publishedCoverage, connection, rates, pendingApprovals] = await Promise.all([
    prisma.articleView.aggregate({ where: { clientSiteId, deletedAt: null }, _min: { viewedOn: true } }),
    db.article.count({ where: { clientSiteId, status: 'published', publishedAt: null } }),
    db.searchConsoleConnection.findFirst({
      where: { clientSiteId, deletedAt: null, status: 'CONNECTED' },
      select: { propertyUrl: true },
    }),
    db.clientSite.findUnique({
      where: { id: clientSiteId },
      select: { humanHourlyRateUsd: true, humanWordsPerHour: true },
    }),
    prisma.$queryRaw<{ pending: number }[]>`
      SELECT count(r.id)::int AS pending FROM "ArticleApproval" r
      JOIN "Article" a ON a.id = r."articleId" AND a."editVersion" = r."editVersion"
      WHERE a."clientSiteId" = ${clientSiteId} AND a."deletedAt" IS NULL AND a.status = 'draft' AND r.status = 'PENDING'
    `,
  ])
  // Search Console is often connected to a whole domain. Restrict the report to known article
  // slugs, including published translations and old published URLs, rather than shop/home pages.
  const publishedSlugs = connection?.propertyUrl
    ? new Set(
        (
          await db.article.findMany({
            where: { clientSiteId, publishedAt: { not: null }, deletedAt: null },
            select: {
              slug: true,
              translations: { where: { status: 'PUBLISHED', deletedAt: null }, select: { slug: true } },
              slugRedirects: { select: { slug: true } },
            },
          })
        )
          .flatMap((article) => [
            article.slug,
            ...article.translations.map((row) => row.slug),
            ...article.slugRedirects.map((row) => row.slug),
          ])
          .filter(Boolean),
      )
    : null
  const period = async ({ from, to }: (typeof windows)['current']) => {
    const dates = { gte: from, lt: to }
    const [published, created, sessions, scheduled, usage, views, search, decisions] = await Promise.all([
      db.article.count({ where: { clientSiteId, publishedAt: dates, deletedAt: null } }),
      db.article.count({ where: { clientSiteId, createdAt: dates, deletedAt: null } }),
      prisma.articleGenerationSession.aggregate({
        where: {
          clientSiteId,
          charged: true,
          completedAt: dates,
          OR: [{ generatedWordCount: { not: null } }, { status: 'COMPLETED' }],
        },
        _sum: { generatedWordCount: true },
        _count: { _all: true, generatedWordCount: true },
      }),
      prisma.$queryRaw<{ count: number; words: number; recorded: number }[]>`
        SELECT count(*)::int AS count,
          COALESCE(SUM(CASE WHEN "metadata"->>'generatedWordCount' ~ '^[0-9]+$'
            THEN ("metadata"->>'generatedWordCount')::integer ELSE 0 END), 0)::int AS words,
          count(*) FILTER (WHERE "metadata"->>'generatedWordCount' ~ '^[0-9]+$')::int AS recorded
        FROM "Log" WHERE "clientSiteId" = ${clientSiteId}
          AND action IN ('CRON_ARTICLE_PUBLISHED', 'CRON_ARTICLE_SAVED_AS_DRAFT')
          AND "createdAt" >= ${from} AND "createdAt" < ${to}
      `,
      prisma.articleCreditOperation.aggregate({
        where: { clientSiteId, status: 'COMPLETED', completedAt: dates },
        _sum: { charged: true },
      }),
      prisma.articleView.count({
        where: { clientSiteId, viewedOn: dates, deletedAt: null, article: { status: 'published', deletedAt: null } },
      }),
      connection?.propertyUrl
        ? db.searchConsoleMetric.groupBy({
            by: ['page'],
            where: { clientSiteId, propertyUrl: connection.propertyUrl, date: dates, deletedAt: null },
            _sum: { clicks: true, impressions: true },
            _min: { date: true },
            _max: { date: true },
          })
        : null,
      prisma.articleApproval.count({
        where: {
          article: { clientSiteId, deletedAt: null },
          status: { in: ['APPROVED', 'RETURNED'] },
          decidedAt: dates,
        },
      }),
    ])
    const matching = (search ?? []).filter((row) => publishedSlugs?.has(articleSlugFromSearchPage(row.page)))
    const firstDate = matching
      .flatMap((row) => (row._min.date ? [new Date(row._min.date).toISOString().slice(0, 10)] : []))
      .sort()[0]
    const lastDate = matching
      .flatMap((row) => (row._max.date ? [new Date(row._max.date).toISOString().slice(0, 10)] : []))
      .sort()
      .at(-1)
    const cron = scheduled[0]!
    const words = (sessions._sum.generatedWordCount ?? 0) + cron.words
    const value = words > 0 ? completedWritingValue(words, rates?.humanHourlyRateUsd, rates?.humanWordsPerHour) : null
    return {
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
      published,
      publicationHistoryIncomplete: publishedCoverage > 0,
      created,
      generations: sessions._count._all + cron.count,
      reviewDecisions: decisions,
      estimatedMinutes: value?.estimatedMinutes ?? null,
      estimatedAmountUsd: value?.estimatedAmountUsd ?? null,
      writingHistoryIncomplete:
        sessions._count._all !== sessions._count.generatedWordCount || cron.count !== cron.recorded,
      articlesSpent: usage._sum.charged ?? 0,
      // Tracking began no earlier than its first observed event. A missing history is not zero.
      views: viewCoverage._min.viewedOn && new Date(viewCoverage._min.viewedOn) <= from ? views : null,
      search:
        firstDate && lastDate
          ? {
              clicks: matching.reduce((sum, row) => sum + (row._sum.clicks ?? 0), 0),
              impressions: matching.reduce((sum, row) => sum + (row._sum.impressions ?? 0), 0),
              from: firstDate,
              through: lastDate,
            }
          : null,
    }
  }
  const [current, previous] = await Promise.all([period(windows.current), period(windows.previous)])
  return { current, previous, pendingApprovals: pendingApprovals[0]?.pending ?? 0 }
})
