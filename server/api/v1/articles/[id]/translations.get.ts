/** Published translations for any key; a key that can write sees every status, so it can follow a request. */
export default defineEventHandler(async (event) => {
  const { key } = await requireApiKey(event, 'READ')
  const id = getRouterParam(event, 'id')
  setResponseHeader(event, 'X-API-Version', '1')
  const owned = key.scopes.includes('WRITE')
  if (owned) {
    await actAsApiKeyMember(event, key)
    await requireTenantScope(event, 'ARTICLE_WRITE', key.clientSiteId)
  }

  const article = id
    ? await prisma.article.findFirst({
        where: { id, clientSiteId: key.clientSiteId, ...(owned ? { deletedAt: null } : publicArticleWhere()) },
        select: { id: true, language: true },
      })
    : null
  if (!article) throw createError({ statusCode: 404, message: 'Article not found', data: { code: 'NOT_FOUND' } })

  const translations = await prisma.articleTranslation.findMany({
    where: { articleId: article.id, clientSiteId: key.clientSiteId, ...(owned ? {} : { status: 'PUBLISHED' }) },
    select: { id: true, language: true, slug: true, title: true, status: true, translatedAt: true, updatedAt: true },
    orderBy: { language: 'asc' },
  })
  return {
    data: translations.map(({ status, translatedAt, updatedAt, ...translation }) => ({
      ...translation,
      ...(owned ? { status: status.toLowerCase() } : {}),
      translatedAt: translatedAt?.toISOString() ?? null,
      updatedAt: updatedAt?.toISOString() ?? null,
    })),
    meta: { sourceLanguage: article.language },
  }
})
