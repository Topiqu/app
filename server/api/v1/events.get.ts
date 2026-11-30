import type { TenantScope } from '~~/generated/zenstack/models'

import { z } from 'zod'

const querySchema = z.object({
  after: z
    .string()
    .regex(/^cur_[\w-]{1,64}$/, 'after must be the next value of an earlier page')
    .optional(),
  types: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(EVENT_PAGE_MAX).default(50),
})

/** False instead of 401/403 when the key's creator lost access: the public events stay readable. */
const granted = (check: Promise<unknown>) =>
  check.then(
    () => true,
    (error: { statusCode?: number }) => {
      if (error?.statusCode === 401 || error?.statusCode === 403) return false
      throw error
    },
  )

/** The change feed: catch up after missed webhooks or poll instead of them. Thin items; read state through the API. */
export default defineEventHandler(async (event) => {
  const { key } = await requireApiKey(event, 'READ')
  setResponseHeader(event, 'X-API-Version', '1')
  const query = querySchema.safeParse(getQuery(event))
  if (!query.success)
    throw createError({
      statusCode: 400,
      message: query.error.issues[0]?.message ?? 'Invalid query',
      data: { code: 'INVALID_REQUEST' },
    })

  const selection = query.data.types ? parseEventSelectors(query.data.types.split(',').filter(Boolean)) : null
  if (query.data.types && !selection)
    throw createError({
      statusCode: 400,
      message: 'Unknown event type; use names like article.published or article.*',
      data: { code: 'INVALID_REQUEST' },
    })

  const visible: WebhookEventCode[] = [...FEED_SCOPE_EVENTS.READ]
  const write = key.scopes.includes('WRITE')
  const generate = key.scopes.includes('GENERATE')
  if ((write || generate) && (await granted(actAsApiKeyMember(event, key)))) {
    const holds = (scope: TenantScope) => granted(requireTenantScope(event, scope, key.clientSiteId))
    if (write && (await holds('ARTICLE_WRITE'))) visible.push(...FEED_SCOPE_EVENTS.WRITE)
    if (generate && (await holds('AI_USE'))) visible.push(...FEED_SCOPE_EVENTS.GENERATE)
  }
  // A named type the key cannot read is refused; a family (`article.*`, `*`) narrows to what it can.
  const hidden = selection?.events.filter((type) => !visible.includes(type)) ?? []
  if (hidden.length)
    throw createError({
      statusCode: 403,
      message: `This key cannot read ${hidden.map(webhookEventType).join(', ')}`,
      data: { code: 'MISSING_SCOPE' },
    })

  return readEvents(key.clientSiteId, {
    after: query.data.after,
    types: selection ? expandEventSelectors(selection).filter((type) => visible.includes(type)) : visible,
    limit: query.data.limit,
  })
})
