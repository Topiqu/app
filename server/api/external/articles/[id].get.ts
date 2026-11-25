export default defineEventHandler(async (event) => {
  const clientSite = await requireExternalClient(event)
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Missing article ID', data: { code: 'INVALID_REQUEST' } })

  const article = await prisma.article.findFirst({
    where: { id, clientSiteId: clientSite.id, ...publicArticleWhere() },
    select: externalArticleSelect,
  })

  if (!article) throw createError({ statusCode: 404, message: 'Article not found', data: { code: 'NOT_FOUND' } })
  return { data: flattenExternalArticle(article, article.language) }
})
