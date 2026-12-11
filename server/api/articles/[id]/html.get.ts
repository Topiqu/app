import { z } from 'zod'

/** The article as HTML for another website, for someone copying it by hand: the API's `format=html`. */
export default defineEventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(event, z.object({ id: z.uuid() }).parse)
  const { language } = await getValidatedQuery(event, z.object({ language: z.enum(LANGUAGE_OPTIONS).optional() }).parse)
  const { user, article } = await requireArticleAccess(event, id)
  const db = await getEnhancedPrisma(user)
  const site = await db.clientSite.findUnique({
    where: { id: article.clientSiteId },
    select: { id: true, domain: true, discloseAiContent: true },
  })
  const owned = site && (await loadOwnedArticleV1(site.id, id, { site, format: 'html', language }, db))
  if (!owned) throw createError({ statusCode: 404, message: 'Article not found', data: { code: 'NOT_FOUND' } })
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  return { html: owned.content }
})
