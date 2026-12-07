export default defineEventHandler(async (event) => {
  const { key, site } = await requireApiKey(event, 'WRITE')
  const input = await readValidatedBody(event, apiArticleCreateSchema.parse)
  if (requiresPublishScope(input, false)) requirePublishScope(key)
  await actAsApiKeyMember(event, key)
  setResponseHeader(event, 'X-API-Version', '1')

  return withIdempotency(event, key, input, async () => {
    const { tags, coverMediaId, faq, ...fields } = input
    const article = await createArticle(event, {
      ...fields,
      // A new article has no FAQ to remove, and its Json column takes no plain null.
      ...(faq ? { faq } : {}),
      ...(await coverFromMedia(key.clientSiteId, coverMediaId)),
      tags: await resolveTagSlugs(key.clientSiteId, tags),
    })
    await logApiAction(event, key, 'API_ARTICLE_CREATED', { articleId: article.id, status: article.status })
    setResponseStatus(event, 201)
    return { data: await loadOwnedArticleV1(key.clientSiteId, article.id, { site }) }
  })
})
