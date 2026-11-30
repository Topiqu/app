export default defineEventHandler(async (event) => {
  const { user, db, clientSiteId } = await requireWebhookAccess(event)
  const id = getRouterParam(event, 'id')!
  const deliveryId = getRouterParam(event, 'deliveryId')!

  if (!(await consumeRateLimit(`webhook-redeliver:${clientSiteId}`, 30, 60)))
    throw createError({ statusCode: 429, message: 'Too many redeliveries', data: { code: 'RATE_LIMITED' } })

  const delivery = await redeliverWebhook(db, clientSiteId, id, deliveryId)
  await logAction({
    action: 'WEBHOOK_REDELIVERED',
    userId: user.id,
    clientSiteId,
    ip: getIp(event),
    metadata: { webhookId: id, deliveryId, newDeliveryId: delivery.id },
  })
  return { delivery }
})
