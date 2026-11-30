import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { user, db, clientSiteId } = await requireWebhookAccess(event)
  const body = await readValidatedBody(
    event,
    z.object({
      url: webhookUrlSchema,
      events: webhookEventsSchema.default([]),
      eventGroups: webhookGroupsSchema.default([]),
    }).parse,
  )

  const { webhook, secret } = await createWebhook(db, { clientSiteId, ...body })
  await logAction({
    action: 'WEBHOOK_CREATED',
    userId: user.id,
    clientSiteId,
    ip: getIp(event),
    metadata: { webhookId: webhook.id, events: body.events, eventGroups: body.eventGroups },
  })
  return { webhook, secret }
})
