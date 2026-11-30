export default defineEventHandler(async (event) => {
  const { db, clientSiteId } = await requireWebhookAccess(event, { requirePlan: false })
  const id = getRouterParam(event, 'id')!
  return { deliveries: await listWebhookDeliveries(db, clientSiteId, id) }
})
