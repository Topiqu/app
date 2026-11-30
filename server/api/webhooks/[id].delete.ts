export default defineEventHandler(async (event) => {
  const { user, db, clientSiteId } = await requireWebhookAccess(event, { requirePlan: false })
  const id = getRouterParam(event, 'id')!

  await deleteWebhook(db, clientSiteId, id)
  await logAction({
    action: 'WEBHOOK_DELETED',
    userId: user.id,
    clientSiteId,
    ip: getIp(event),
    metadata: { webhookId: id },
  })
  return { success: true }
})
