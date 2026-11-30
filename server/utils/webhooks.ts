import type { H3Event } from 'h3'

import { createHmac, randomBytes } from 'node:crypto'

/** Minutes before each retry; the delivery fails for good after the last one. */
export const WEBHOOK_RETRY_MINUTES = [1, 5, 30, 120, 720]
export const WEBHOOK_DISABLE_AFTER = 20
/** How long deliveries also carry a signature with the secret a rotation replaced. */
export const WEBHOOK_SECRET_OVERLAP_MS = 24 * 60 * 60_000
const SEND_LEASE_MS = 5 * 60_000
const SEND_CONCURRENCY = 10

export const WEBHOOK_VIEW = {
  id: true,
  url: true,
  events: true,
  eventGroups: true,
  active: true,
  failureStreak: true,
  disabledAt: true,
  lastDeliveryAt: true,
  lastStatusCode: true,
  previousSecretExpiresAt: true,
  createdAt: true,
} as const

/** Endpoints are Pro+; a downgraded tenant may still list and delete theirs (`requirePlan: false`). */
export const requireWebhookAccess = async (event: H3Event, { requirePlan = true } = {}) => {
  const { user, db } = await requireDb(event, { role: ['admin', 'superadmin'], clientSite: true })
  const clientSiteId = user.clientSiteId!
  if (user.role !== 'superadmin') await requireTenantScope(event, 'INTEGRATION_CONTROL', clientSiteId)
  if (requirePlan) {
    const site = await db.clientSite.findUnique({ where: { id: clientSiteId }, select: { plan: true } })
    if (!site || site.plan === 'BASIC')
      throw createError({
        statusCode: 403,
        message: 'Webhooks require a paid plan',
        data: { code: 'PAID_PLAN_REQUIRED' },
      })
  }
  return { user, db, clientSiteId }
}

export const webhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`

const hmac = (secret: string, timestamp: number, body: string) =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')

/**
 * Stripe-style `t=…,v1=…`: the timestamp is signed with the body so a captured request cannot be replayed
 * later. During a rotation's overlap a second `v1` signs with the previous secret; receivers accept any match.
 */
export const signWebhook = (secret: string, timestamp: number, body: string, previousSecret?: string | null) =>
  [
    `t=${timestamp}`,
    `v1=${hmac(secret, timestamp, body)}`,
    ...(previousSecret ? [`v1=${hmac(previousSecret, timestamp, body)}`] : []),
  ].join(',')

/** The secret a rotation replaced, while its overlap lasts. */
export const activePreviousSecret = (
  webhook: { previousSecret?: string | null; previousSecretExpiresAt?: Date | null },
  now = new Date(),
) =>
  webhook.previousSecret && webhook.previousSecretExpiresAt && webhook.previousSecretExpiresAt > now
    ? webhook.previousSecret
    : null

export const webhookRetryAt = (attempts: number, now: Date) => {
  const minutes = WEBHOOK_RETRY_MINUTES[attempts - 1]
  return minutes === undefined ? null : new Date(now.getTime() + minutes * 60_000)
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500)

export const sendWebhookRequest = async (
  url: string,
  secrets: { secret: string; previousSecret?: string | null },
  deliveryId: string,
  body: string,
  type: string,
  eventId?: string | null,
) => {
  try {
    const response = await postPublicUrl(url, body, {
      'Content-Type': 'application/json',
      'Topiqu-Delivery': deliveryId,
      'Topiqu-Event': type,
      ...(eventId ? { 'Topiqu-Event-Id': eventId } : {}),
      'Topiqu-Signature': signWebhook(secrets.secret, Math.floor(Date.now() / 1000), body, secrets.previousSecret),
    })
    await response.body?.cancel()
    return { status: response.status, ok: response.status >= 200 && response.status < 300, error: null }
  } catch (error) {
    return { status: null, ok: false, error: errorText(error) }
  }
}

const sendDelivery = async (id: string) => {
  const now = new Date()
  // The lease doubles as crash recovery: a SENDING row whose lease ran out is due again.
  const claimed = await prisma.webhookDelivery.updateMany({
    where: { id, status: 'PENDING', nextAttemptAt: { lte: now } },
    data: { status: 'SENDING', attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + SEND_LEASE_MS) },
  })
  if (!claimed.count) return null

  const delivery = await prisma.webhookDelivery.findUniqueOrThrow({
    where: { id },
    select: { attempts: true, payload: true, webhookId: true, eventId: true },
  })
  const webhook = await prisma.webhook.findUnique({
    where: { id: delivery.webhookId },
    omit: { secret: false, previousSecret: false },
  })
  if (!webhook?.active || webhook.deletedAt) {
    await prisma.webhookDelivery.update({
      where: { id },
      data: { status: 'FAILED', nextAttemptAt: now, lastError: 'Endpoint disabled' },
    })
    return false
  }

  const payload = delivery.payload as { type: string }
  const result = await sendWebhookRequest(
    webhook.url,
    { secret: webhook.secret, previousSecret: activePreviousSecret(webhook, now) },
    id,
    JSON.stringify(payload),
    payload.type,
    delivery.eventId,
  )
  const finishedAt = new Date()
  const retryAt = result.ok ? null : webhookRetryAt(delivery.attempts, finishedAt)
  await prisma.webhookDelivery.update({
    where: { id },
    data: {
      status: result.ok ? 'SUCCEEDED' : retryAt ? 'PENDING' : 'FAILED',
      nextAttemptAt: retryAt ?? finishedAt,
      deliveredAt: result.ok ? finishedAt : null,
      lastStatusCode: result.status,
      lastError: result.ok ? null : (result.error ?? `HTTP ${result.status}`),
    },
  })
  await prisma.webhook.update({
    where: { id: delivery.webhookId },
    data: {
      lastDeliveryAt: finishedAt,
      lastStatusCode: result.status,
      failureStreak: result.ok ? 0 : { increment: 1 },
    },
  })
  if (!result.ok)
    await prisma.webhook.updateMany({
      where: { id: delivery.webhookId, active: true, failureStreak: { gte: WEBHOOK_DISABLE_AFTER } },
      data: { active: false, disabledAt: finishedAt },
    })
  return result.ok
}

export const deliverDueWebhooks = async (limit = 50) => {
  const now = new Date()
  await prisma.webhookDelivery.updateMany({
    where: { status: 'SENDING', nextAttemptAt: { lt: now } },
    data: { status: 'PENDING' },
  })
  const due = await prisma.webhookDelivery.findMany({
    where: { status: 'PENDING', nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: 'asc' },
    take: limit,
    select: { id: true },
  })

  let delivered = 0
  let failed = 0
  for (let i = 0; i < due.length; i += SEND_CONCURRENCY) {
    const results = await Promise.all(due.slice(i, i + SEND_CONCURRENCY).map(({ id }) => sendDelivery(id)))
    delivered += results.filter((ok) => ok === true).length
    failed += results.filter((ok) => ok === false).length
  }
  return { due: due.length, delivered, failed }
}
