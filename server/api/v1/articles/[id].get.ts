export default defineEventHandler(async (event) => {
  const { key, site } = await requireApiKey(event, 'READ')
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Missing article ID' })
  const format = parseExternalFormat(getQuery(event).format)
  setResponseHeader(event, 'X-API-Version', '1')

  // A key that can write reads drafts too, so it can follow up on what it created or generated.
  if (key.scopes.includes('WRITE')) {
    const user = await actAsApiKeyMember(event, key)
    await requireTenantScope(event, 'ARTICLE_WRITE', key.clientSiteId)
    const owned = await loadOwnedArticleV1(key.clientSiteId, id, await getEnhancedPrisma(user), { site, format })
    if (!owned) throw createError({ statusCode: 404, message: 'Article not found' })
    return { data: owned }
  }

  const article = await prisma.article.findFirst({
    where: { id, clientSiteId: key.clientSiteId, ...publicArticleWhere() },
    select: externalArticleDetailV1Select,
  })
  if (!article) throw createError({ statusCode: 404, message: 'Article not found' })
  return { data: serializeExternalArticleV1(await presentExternalArticle(article, site, format), article.language) }
})
