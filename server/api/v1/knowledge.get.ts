import { z } from 'zod'

const querySchema = z.object({
  query: z.string().trim().min(3).max(500),
  language: z.enum(LANGUAGE_OPTIONS).optional(),
})
const SEARCHES_PER_HOUR = 300

/** The grounding Topiqu's writer gets for a topic: the publisher's own pages and live product data. */
export default defineEventHandler(async (event) => {
  const { key, site } = await requireApiKey(event, 'GENERATE')
  await actAsApiKeyMember(event, key)
  await requireTenantScope(event, 'AI_USE', key.clientSiteId)
  await requireTenantScope(event, 'ARTICLE_WRITE', key.clientSiteId)
  // The brief quotes internal notes and files too, which in the app only the Knowledge page shows. No key scope
  // carries its right (TENANT_SETTINGS), so the member who created the key must hold it.
  if (!(await apiKeyCreatorHolds(key, 'TENANT_SETTINGS')))
    throw createError({ statusCode: 403, message: 'The member who created this key cannot see the knowledge base' })
  const input = await getValidatedQuery(event, querySchema.parse)
  // Every search embeds its query at our cost. Per site, not per IP: agents of many customers
  // call from the same few addresses of their platform.
  if (!(await consumeRateLimit(`knowledge:api-search:site:${key.clientSiteId}`, SEARCHES_PER_HOUR, 60 * 60))) {
    setResponseHeader(event, 'Retry-After', 60 * 60)
    throw createError({ statusCode: 429, message: 'Too many knowledge searches; try again later' })
  }
  setResponseHeader(event, 'X-API-Version', '1')

  const found = await retrieveKnowledge(key.clientSiteId, input.query, {
    track: false,
    language: input.language ?? site.language,
  })
  return {
    data: {
      brief: found.brief,
      links: found.linkTargets.map(({ url, title, productId }) => ({ url, title, product: productId !== null })),
      sources: found.names,
    },
  }
})
