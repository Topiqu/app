export default defineEventHandler(async (event) => {
  const { translate: t } = await useServerI18n(event)
  const user = await getSessionUser(event)
  if (!user) throw createError({ statusCode: 401, message: t('common.errors.unauthorized')! })
  const db = await getEnhancedPrisma(user)
  const articleId = getRouterParam(event, 'id')
  if (!articleId) throw createError({ statusCode: 400, message: t('common.errors.missing')! })

  const article = await prisma.article.findUnique({
    where: { id: articleId },
    select: { clientSiteId: true, clientSite: { select: { plan: true } } },
  })
  if (!article) throw createError({ statusCode: 404, message: t('common.errors.articleNotFound')! })
  // Emoji uploaded before a downgrade stay stored but are no longer offered.
  if (!isPaidPlan(article.clientSite.plan)) return []

  return await db.emoji.findMany({
    where: { clientSiteId: article.clientSiteId },
    select: { id: true, shortcode: true, imageUrl: true },
  })
})
