import type { H3Event } from 'h3'

import { z } from 'zod'
import { randomUUID } from 'node:crypto'

type WebhookDb = Pick<DatabaseClient, 'webhook' | 'webhookDelivery' | '$transaction'>

const notFound = () => createError({ statusCode: 404, message: 'Webhook not found', data: { code: 'NOT_FOUND' } })

export const webhookGroupsSchema = z
  .array(z.enum([...WEBHOOK_EVENT_GROUPS, ALL_EVENTS_GROUP]))
  .max(WEBHOOK_EVENT_GROUPS.length + 1)
  .transform((groups) => [...new Set(groups)])

/** The API names events as receivers see them: `article.published`, a family `article.*`, or `*`. */
export const webhookSelectorsSchema = z
  .array(z.string().trim().min(1).max(64))
  .min(1)
  .max(WEBHOOK_EVENTS.length + WEBHOOK_EVENT_GROUPS.length + 1)
  .transform((selectors, context) => {
    const parsed = parseEventSelectors(selectors)
    if (!parsed) {
      context.addIssue({ code: 'custom', message: 'Unknown event; use names like article.published or article.*' })
      return z.NEVER
    }
    return parsed
  })

const assertSubscribes = (events: readonly string[], groups: readonly string[]) => {
  if (!events.length && !groups.length)
    throw createError({ statusCode: 400, message: 'Choose at least one event', data: { code: 'INVALID_REQUEST' } })
}

export const createWebhook = async (
  db: WebhookDb,
  input: { clientSiteId: string; url: string; events: WebhookEventCode[]; eventGroups: string[] },
) => {
  assertSubscribes(input.events, input.eventGroups)
  if ((await db.webhook.count({ where: { clientSiteId: input.clientSiteId } })) >= MAX_WEBHOOKS)
    throw createError({
      statusCode: 409,
      message: `At most ${MAX_WEBHOOKS} webhooks per site`,
      data: { code: 'WEBHOOK_LIMIT', max: MAX_WEBHOOKS },
    })
  await assertPublicWebhookUrl(input.url)
  const secret = webhookSecret()
  const webhook = await db.webhook.create({
    data: {
      clientSiteId: input.clientSiteId,
      url: input.url,
      events: input.events,
      eventGroups: input.eventGroups,
      secret,
    },
    select: WEBHOOK_VIEW,
  })
  // The only time the secret leaves the server besides a rotation.
  return { webhook, secret }
}

/**
 * Re-enabling gives an auto-disabled endpoint a clean slate and sends what it missed meanwhile, unless the same
 * request moves it to another URL: history goes only to the receiver that missed it.
 */
export const updateWebhook = async (
  db: WebhookDb,
  clientSiteId: string,
  id: string,
  body: { url?: string; events?: WebhookEventCode[]; eventGroups?: string[]; active?: boolean },
) => {
  const existing = await db.webhook.findFirst({
    where: { id, clientSiteId },
    select: { id: true, url: true, active: true, events: true, eventGroups: true },
  })
  if (!existing) throw notFound()
  if (body.events !== undefined || body.eventGroups !== undefined)
    assertSubscribes(body.events ?? existing.events, body.eventGroups ?? existing.eventGroups)
  if (body.url) await assertPublicWebhookUrl(body.url)

  // The guarded flip lets only one of two concurrent re-enables replay.
  const reenabled =
    body.active === true &&
    !existing.active &&
    (await db.webhook.updateMany({ where: { id, clientSiteId, active: false }, data: { active: true } })).count === 1
  const webhook = await db.webhook.update({
    where: { id },
    data: { ...body, ...(body.active ? { failureStreak: 0, disabledAt: null } : {}) },
    select: WEBHOOK_VIEW,
  })
  const replay =
    reenabled && (!body.url || body.url === existing.url)
      ? await replayMissedEvents({ ...webhook, clientSiteId }).catch(async (error: unknown) => {
          await reportCaughtError('Webhook replay failed', error, { clientSiteId, webhookId: id })
          return null
        })
      : null
  return { webhook, replay }
}

/** The replaced secret keeps signing as a second `v1` for a day, so receivers can switch without dropping events. */
export const rotateWebhookSecret = async (db: WebhookDb, clientSiteId: string, id: string) => {
  const secret = webhookSecret()
  await db.$transaction(async (tx) => {
    const current = await tx.webhook.findFirst({ where: { id, clientSiteId }, omit: { secret: false } })
    if (!current) throw notFound()
    await tx.webhook.update({
      where: { id },
      data: {
        secret,
        previousSecret: current.secret,
        previousSecretExpiresAt: new Date(Date.now() + WEBHOOK_SECRET_OVERLAP_MS),
      },
    })
  })
  return secret
}

export const deleteWebhook = async (db: WebhookDb, clientSiteId: string, id: string) => {
  const deleted = await db.webhook.deleteMany({ where: { id, clientSiteId } })
  if (!deleted.count) throw notFound()
}

export const WEBHOOK_DELIVERY_VIEW = {
  id: true,
  event: true,
  eventId: true,
  status: true,
  attempts: true,
  lastStatusCode: true,
  nextAttemptAt: true,
  deliveredAt: true,
  createdAt: true,
} as const

export const listWebhookDeliveries = async (db: WebhookDb, clientSiteId: string, webhookId: string, take = 50) => {
  const webhook = await db.webhook.findFirst({ where: { id: webhookId, clientSiteId }, select: { id: true } })
  if (!webhook) throw notFound()
  return db.webhookDelivery.findMany({
    where: { webhookId, clientSiteId },
    orderBy: { createdAt: 'desc' },
    take,
    select: WEBHOOK_DELIVERY_VIEW,
  })
}

/** A new delivery with the same frozen payload, so the original attempt history stays readable. */
export const redeliverWebhook = async (db: WebhookDb, clientSiteId: string, webhookId: string, deliveryId: string) => {
  const original = await db.webhookDelivery.findFirst({
    where: { id: deliveryId, webhookId, clientSiteId },
    select: { event: true, eventId: true, payload: true, webhook: { select: { active: true, deletedAt: true } } },
  })
  if (!original) throw createError({ statusCode: 404, message: 'Delivery not found', data: { code: 'NOT_FOUND' } })
  if (!original.webhook.active || original.webhook.deletedAt)
    throw createError({ statusCode: 409, message: 'Enable the webhook first', data: { code: 'WEBHOOK_INACTIVE' } })
  // Deliveries have no create policy: only server code adds them, for an endpoint the caller was checked against.
  const delivery = await prisma.webhookDelivery.create({
    data: {
      webhookId,
      clientSiteId,
      event: original.event,
      eventId: original.eventId,
      payload: toDatabaseJson(original.payload),
    },
    select: WEBHOOK_DELIVERY_VIEW,
  })
  deliverDueWebhooks().catch((error) => console.error('[webhooks] Redelivery failed:', error))
  return delivery
}

/** A ping signed like a real delivery; the transport error stays server-side, the status is what one acts on. */
export const pingWebhook = async (db: WebhookDb, clientSiteId: string, id: string) => {
  const webhook = await db.webhook.findFirst({
    where: { id, clientSiteId },
    omit: { secret: false, previousSecret: false },
  })
  if (!webhook) throw notFound()
  const eventId = `evt_test_${randomUUID().replaceAll('-', '')}`
  const payload = {
    id: eventId,
    type: 'ping',
    createdAt: new Date().toISOString(),
    apiVersion: 1,
    data: { webhookId: id },
  }
  const result = await sendWebhookRequest(
    webhook.url,
    { secret: webhook.secret, previousSecret: activePreviousSecret(webhook) },
    `test_${randomUUID()}`,
    JSON.stringify(payload),
    'ping',
    eventId,
  )
  return { ok: result.ok, status: result.status }
}

/** API keys with the WEBHOOKS scope manage endpoints as their member, so Zapier, Make or n8n can subscribe. */
export const requireWebhookApiAccess = async (event: H3Event) => {
  const { key } = await requireApiKey(event, 'WEBHOOKS')
  const user = await actAsApiKeyMember(event, key)
  await requireTenantScope(event, 'INTEGRATION_CONTROL', key.clientSiteId)
  setResponseHeader(event, 'X-API-Version', '1')
  return { key, db: await getEnhancedPrisma(user) }
}

/** Events as receivers see them: concrete types, then families as `article.*` (or `*`). */
export const serializeWebhookV1 = (webhook: {
  id: string
  url: string
  events: WebhookEventCode[]
  eventGroups: string[]
  active: boolean
  disabledAt: Date | null
  lastDeliveryAt: Date | null
  lastStatusCode: number | null
  createdAt: Date
}) => ({
  id: webhook.id,
  url: webhook.url,
  events: [
    ...webhook.events.map(webhookEventType),
    ...webhook.eventGroups.map((group) => (group === ALL_EVENTS_GROUP ? group : `${group}.*`)),
  ],
  active: webhook.active,
  disabledAt: webhook.disabledAt?.toISOString() ?? null,
  lastDeliveryAt: webhook.lastDeliveryAt?.toISOString() ?? null,
  lastStatusCode: webhook.lastStatusCode,
  createdAt: webhook.createdAt.toISOString(),
})
