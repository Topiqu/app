import { reportCrmFirstArticle } from '../utils/crm'

export default defineMonitoredTask({
  meta: {
    name: 'publish-check',
    description: 'Publishes scheduled articles and notifies users',
  },
  async run() {
    const now = new Date()
    const touched = new Set<string>()
    const result = await prisma.$transaction(async (ctx) => {
      // Transaction-scoped, cross-replica claim. A concurrent scheduler exits without side effects.
      const [lock] = await ctx.$queryRaw<
        { locked: boolean }[]
      >`SELECT pg_try_advisory_xact_lock(7420190001::bigint) AS locked`
      if (!lock?.locked) return { result: { count: 0, timestamp: now.toISOString() }, published: [], eventIds: [] }
      // console.log('now', now.toISOString())
      const articles = await ctx.article.findMany({
        where: {
          status: 'draft',
          deletedAt: null,
          releaseAt: { not: null, lte: now },
          clientSite: { publishToWeb: true, deletedAt: null },
        },
        take: 100,
        orderBy: [{ releaseAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          title: true,
          userId: true,
          clientSiteId: true,
          slug: true,
          language: true,
          imageUrl: true,
          coverMediaId: true,
          content: true,
          clientSite: { select: { language: true } },
          mediaRightsSnapshots: { orderBy: { createdAt: 'desc' }, take: 1, select: { fingerprint: true } },
          user: { select: { language: true } },
        },
      })
      if (!articles.length) return { result: { count: 0, timestamp: now.toISOString() }, published: [], eventIds: [] }
      // console.log(articles)

      const publishable = []
      const held = []
      for (const article of articles) {
        const report = await evaluateMediaRights(ctx as typeof prisma, article.clientSiteId, article)
        const approval = article.mediaRightsSnapshots[0]
        if (approval && approval.fingerprint !== report.fingerprint) {
          await ctx.article.update({ where: { id: article.id }, data: { releaseAt: null } })
          const translate = await getServerTranslator(article.user?.language || 'en')
          await ctx.notification.create({
            data: {
              message:
                translate('articles.editor.mediaRights.scheduleChanged') ||
                'Scheduled publication was paused because its media rights information changed.',
              userId: article.userId,
              articleId: article.id,
              type: 'ARTICLE_PUBLISHED',
            },
          })
          held.push(article)
        } else publishable.push({ ...article, mediaReport: report, legacySchedule: !approval })
      }

      const articleIds = publishable.map((a) => a.id)
      const update = await ctx.article.updateMany({
        where: { id: { in: articleIds }, status: 'draft' },
        data: { status: 'published', releaseAt: null },
      })
      await ctx.article.updateMany({
        where: { id: { in: articleIds }, status: 'published', publishedAt: null },
        data: { publishedAt: now },
      })

      for (const a of publishable) touched.add(a.clientSiteId)

      for (const a of publishable) {
        await syncArticleTranslationQueue(ctx, a.id, a.clientSiteId)
        if (a.legacySchedule) {
          await ctx.mediaRightsPublicationSnapshot.create({
            data: {
              articleId: a.id,
              clientSiteId: a.clientSiteId,
              language: a.clientSite.language,
              fingerprint: a.mediaReport.fingerprint,
              items: JSON.parse(JSON.stringify(mediaRightsSnapshotItems(a.mediaReport))),
              issueCount: a.mediaReport.counts.needsAttention,
              overrideConfirmed: false,
              legacySchedule: true,
            },
          })
        }
      }

      for (const a of publishable) {
        await notifyArticlePublished(ctx, a, { notifyAuthor: true })
      }

      const eventIds: string[] = []
      for (const a of publishable)
        eventIds.push(await recordEvent(ctx, articleEvent('ARTICLE_PUBLISHED', { ...a, status: 'published' })))
      // A paused schedule is a hold: whoever followed `article.scheduled` learns it will not go out.
      for (const a of held)
        eventIds.push(await recordEvent(ctx, articleEvent('ARTICLE_HELD', { ...a, status: 'draft', releaseAt: null })))

      return {
        result: { count: update.count, held: held.length, timestamp: now.toISOString() },
        published: publishable,
        eventIds,
      }
    })

    // The global audit-chain lock must not hold this transaction's Article locks while it waits.
    await Promise.all(
      (result.published ?? []).map((article) =>
        logAction({
          action: 'ARTICLE_PUBLISHED',
          userId: article.userId,
          clientSiteId: article.clientSiteId,
          metadata: { articleId: article.id, title: article.title },
        }),
      ),
    )

    // After commit — a rolled-back publish must not flush anyone's listings.
    await Promise.all([...touched].map(invalidateFeed))
    await fanOutEvents(result.eventIds)
    for (const article of result.published ?? []) {
      await announceArticle(article.id, article.clientSiteId)
      reportCrmFirstArticle(article)
    }
    return { result: result.result }
  },
})
