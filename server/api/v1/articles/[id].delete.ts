/** Deleting a draft needs WRITE; deleting a published article takes it off the site, so PUBLISH as well. */
export default defineEventHandler(async (event) => {
  const { key } = await requireApiKey(event, 'WRITE')
  const id = getRouterParam(event, 'id')
  await actAsApiKeyMember(event, key)
  setResponseHeader(event, 'X-API-Version', '1')

  const current = id
    ? await prisma.article.findFirst({
        where: { id, clientSiteId: key.clientSiteId, deletedAt: null },
        select: { status: true },
      })
    : null
  if (!id || !current) throw createError({ statusCode: 404, message: 'Article not found' })
  if (current.status === 'published') requirePublishScope(key)

  await deleteArticle(event, id)
  await logApiAction(event, key, 'API_ARTICLE_DELETED', { articleId: id, status: current.status })
  setResponseStatus(event, 204)
  return null
})
