export default defineEventHandler(async (event) => {
  const { user, db, clientSiteId } = await requireWebhookAccess(event)
  const id = getRouterParam(event, 'id')!

  const secret = await rotateWebhookSecret(db, clientSiteId, id)
  await logAction({
    action: 'WEBHOOK_SECRET_ROTATED',
    userId: user.id,
    clientSiteId,
    ip: getIp(event),
    metadata: { webhookId: id },
  })
  return { secret, previousSecretExpiresAt: new Date(Date.now() + WEBHOOK_SECRET_OVERLAP_MS).toISOString() }
})
