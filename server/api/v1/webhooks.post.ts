import { z } from 'zod'

const bodySchema = z.object({ url: webhookUrlSchema, events: webhookSelectorsSchema }).strict()

/** The subscribe call of a REST-hook integration. The signing secret is returned once. */
export default defineEventHandler(async (event) => {
  const { key, db } = await requireWebhookApiAccess(event)
  const input = await readValidatedBody(event, bodySchema.parse)

  let secret: string | undefined
  const response = await withIdempotency(event, key, input, async () => {
    const created = await createWebhook(db, {
      clientSiteId: key.clientSiteId,
      url: input.url,
      events: input.events.events,
      eventGroups: input.events.groups,
    })
    secret = created.secret
    await logApiAction(event, key, 'API_WEBHOOK_CREATED', { webhookId: created.webhook.id })
    setResponseStatus(event, 201)
    return { data: serializeWebhookV1(created.webhook) }
  })
  // Kept out of the stored idempotent response: a replay answers without it, and a rotation issues a new one.
  return secret ? { data: { ...response.data, secret } } : response
})
