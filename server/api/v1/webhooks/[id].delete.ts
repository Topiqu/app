/** The unsubscribe call of a REST-hook integration. Undelivered requests are dropped. */
export default defineEventHandler(async (event) => {
  const { key, db } = await requireWebhookApiAccess(event)
  const id = getRouterParam(event, 'id')!
  await deleteWebhook(db, key.clientSiteId, id)
  await logApiAction(event, key, 'API_WEBHOOK_DELETED', { webhookId: id })
  setResponseStatus(event, 204)
  return null
})
