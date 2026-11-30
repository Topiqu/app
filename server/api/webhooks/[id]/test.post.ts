export default defineEventHandler(async (event) => {
  const { db, clientSiteId } = await requireWebhookAccess(event)
  const id = getRouterParam(event, 'id')!

  if (!(await consumeRateLimit(`webhook-test:${clientSiteId}`, 10, 60)))
    throw createError({ statusCode: 429, message: 'Too many test deliveries', data: { code: 'RATE_LIMITED' } })

  return pingWebhook(db, clientSiteId, id)
})
