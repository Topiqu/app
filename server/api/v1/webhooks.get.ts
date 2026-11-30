export default defineEventHandler(async (event) => {
  const { key, db } = await requireWebhookApiAccess(event)
  const webhooks = await db.webhook.findMany({
    where: { clientSiteId: key.clientSiteId },
    select: WEBHOOK_VIEW,
    orderBy: { createdAt: 'asc' },
  })
  return { data: webhooks.map(serializeWebhookV1) }
})
