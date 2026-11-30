import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { user, db, clientSiteId } = await requireWebhookAccess(event)
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(
    event,
    z.object({
      url: webhookUrlSchema.optional(),
      events: webhookEventsSchema.optional(),
      eventGroups: webhookGroupsSchema.optional(),
      active: z.boolean().optional(),
    }).parse,
  )

  const { webhook, replay } = await updateWebhook(db, clientSiteId, id, body)
  await logAction({
    action: 'WEBHOOK_UPDATED',
    userId: user.id,
    clientSiteId,
    ip: getIp(event),
    metadata: { webhookId: id, updatedFields: Object.keys(body), replayed: replay?.replayed ?? 0 },
  })
  return { webhook, replay }
})
