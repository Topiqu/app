import { z } from 'zod'

const languageQuery = z.enum(LANGUAGE_OPTIONS).optional()

export default defineEventHandler(async (event) => {
  const { key, site } = await requireApiKey(event, 'READ')
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Missing article ID' })
  const query = getQuery(event)
  const format = parseExternalFormat(query.format)
  const language = languageQuery.safeParse(query.language || undefined)
  if (!language.success)
    throw createError({ statusCode: 400, message: 'Unsupported language', data: { code: 'INVALID_REQUEST' } })
  setResponseHeader(event, 'X-API-Version', '1')
  const view = { site, format, language: language.data }

  // A key that can write reads drafts too, so it can follow up on what it created or generated.
  if (key.scopes.includes('WRITE')) {
    const user = await actAsApiKeyMember(event, key)
    await requireTenantScope(event, 'ARTICLE_WRITE', key.clientSiteId)
    const owned = await loadOwnedArticleV1(key.clientSiteId, id, view, await getEnhancedPrisma(user))
    if (!owned) throw createError({ statusCode: 404, message: 'Article not found' })
    return conditionalArticleResponse(event, owned)
  }

  return conditionalArticleResponse(event, await loadPublishedArticleV1(key.clientSiteId, id, view))
})
