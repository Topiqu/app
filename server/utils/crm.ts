import type Stripe from 'stripe'
import type { H3Event } from 'h3'

import { TRIAL_PLAN } from '~~/shared/utils/trial'
import { articlePath } from '~~/shared/utils/routes'

const TIMEOUT_MS = 5000
const CURRENCIES = ['USD', 'EUR', 'CZK'] as const

type TermsEventType = 'subscription_started' | 'subscription_changed' | 'subscription_cancelled'
type CancellationEventType = 'subscription_cancel_scheduled' | 'subscription_cancel_reverted'
type EndEventType = 'subscription_cancelled' | 'trial_ended'
type Lead = { email: string; name?: string; company?: string; website?: string }

export type CrmSubscriptionTerms = {
  plan: string
  interval: 'month' | 'year'
  amount: number
  currency: (typeof CURRENCIES)[number]
}

type StripeCrmPayload =
  | { type: TermsEventType; data: CrmSubscriptionTerms }
  | { type: 'trial_started'; data: Partial<CrmSubscriptionTerms> & { endsAt?: string } }
  | { type: 'subscription_cancel_scheduled'; data: { plan?: string; endsAt?: string } }
  | { type: 'trial_ended' | 'subscription_cancel_reverted'; data: { plan?: string } }
type StripeCrmEventType = StripeCrmPayload['type']

export type CrmEvent = Lead & { eventId: string; occurredAt?: string } & (
    { type: 'article_published'; data?: { title?: string; url?: string } } | StripeCrmPayload
  )

const crmTarget = () => {
  const url = process.env.CRM_URL?.trim().replace(/\/+$/, '')
  const key = process.env.CRM_API_KEY?.trim()
  // Nitro's `$fetch` routes a relative URL to this app, which would hand it the key.
  return url && key && /^https?:\/\/[^/]/i.test(url) ? { url, key } : null
}

const clip = (value: string | null | undefined, max: number) => value?.trim().slice(0, max) || undefined
// A shortened URL points somewhere else, so one that is too long is left out.
const fit = (value: string | null | undefined, max: number) => (value && value.length <= max ? value : undefined)

/** Never throws and tries once: the CRM answers a repeated `eventId` as a duplicate, so resending is safe. */
export const sendCrmEvent = async (event: CrmEvent) => {
  const crm = crmTarget()
  if (!crm) return false
  try {
    await $fetch<unknown, string>(`${crm.url}/api/v1/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${crm.key}` },
      body: event,
      timeout: TIMEOUT_MS,
      retry: 0,
    })
    return true
  } catch (error) {
    const failure = error as { statusCode?: number; name?: string; cause?: { name?: string } }
    await logger.warn('crm:event failed', {
      source: 'crm',
      type: event.type,
      eventId: event.eventId,
      status: failure.statusCode,
      reason: failure.statusCode ? undefined : (failure.cause?.name ?? failure.name),
    })
    return false
  }
}

/** Nothing waits on the CRM; `waitUntil` only lets a graceful shutdown finish the send. */
const detach = (work: () => Promise<void>, event?: H3Event) => {
  if (!crmTarget()) return
  const pending = work().catch((error: unknown) =>
    logger.warn('crm:report failed', {
      source: 'crm',
      error: (error instanceof Error ? error.message : String(error)).slice(0, 300),
    }),
  )
  event?.waitUntil?.(pending)
}

const crmLead = async (clientSiteId: string) => {
  const site = await prisma.clientSite.findUnique({
    where: { id: clientSiteId },
    select: {
      name: true,
      domain: true,
      websiteUrl: true,
      firstPaidAt: true,
      stripeSubscriptionId: true,
      tenantMemberships: {
        where: { role: 'OWNER', deletedAt: null, user: { deletedAt: null } },
        orderBy: { createdAt: 'asc' },
        take: 1,
        select: { user: { select: { email: true, username: true } } },
      },
    },
  })
  const owner = site?.tenantMemberships[0]?.user
  if (!site || !owner) return null
  const lead: Lead = {
    email: owner.email,
    name: clip(owner.username, 200),
    company: clip(site.name, 200),
    website: fit(site.websiteUrl, 300) ?? fit(`https://${site.domain}`, 300),
  }
  return { lead, firstPaidAt: site.firstPaidAt, stripeSubscriptionId: site.stripeSubscriptionId }
}

const sendFirstArticle = async (clientSiteId: string, article: { title: string; url: string; at: Date }) => {
  const found = await crmLead(clientSiteId)
  if (!found) return
  await sendCrmEvent({
    eventId: `article-first:${clientSiteId}`,
    type: 'article_published',
    ...found.lead,
    occurredAt: article.at.toISOString(),
    data: { title: clip(article.title, 300), url: fit(article.url, 500) },
  })
}

/** Called on every blog publication; only the tenant's first reaches the CRM. */
export const reportCrmFirstArticle = (article: { id: string; clientSiteId: string }, event?: H3Event) =>
  detach(async () => {
    const { id, clientSiteId } = article
    const row = await prisma.article.findFirst({
      where: { id, clientSiteId, status: 'published', publishedAt: { not: null } },
      select: { title: true, slug: true, language: true, publishedAt: true, clientSite: { select: { domain: true } } },
    })
    if (!row?.publishedAt) return
    // Deleted, archived and unpublished articles still count. Ties go to the lower id, so a batch
    // published in one transaction reports once.
    const earlier = await prisma.article.findFirst({
      where: {
        clientSiteId,
        id: { not: id },
        OR: [
          { publishedAt: { lt: row.publishedAt } },
          { publishedAt: row.publishedAt, id: { lt: id } },
          { publishedAt: null, status: 'published' },
        ],
      },
      select: { id: true },
    })
    if (earlier) return
    await sendFirstArticle(clientSiteId, {
      title: row.title,
      url: `https://${row.clientSite.domain}${articlePath(row.language, row.slug)}`,
      at: row.publishedAt,
    })
  }, event)

/** A store can publish to Shopify without ever publishing on its blog; the blog path covers the rest. */
export const reportCrmFirstShopifyArticle = (publication: { id: string; clientSiteId: string; url: string }) =>
  detach(async () => {
    const { id, clientSiteId } = publication
    const own = await prisma.shopifyPublication.findUnique({
      where: { id },
      select: { createdAt: true, article: { select: { title: true } } },
    })
    if (!own) return
    const [blog, shop] = await Promise.all([
      prisma.article.findFirst({
        where: { clientSiteId, OR: [{ publishedAt: { not: null } }, { status: 'published' }] },
        select: { id: true },
      }),
      prisma.shopifyPublication.findFirst({
        where: {
          clientSiteId,
          isPublished: true,
          id: { not: id },
          OR: [{ createdAt: { lt: own.createdAt } }, { createdAt: own.createdAt, id: { lt: id } }],
        },
        select: { id: true },
      }),
    ])
    if (blog || shop) return
    await sendFirstArticle(clientSiteId, { title: own.article.title, url: publication.url, at: new Date() })
  })

const isCrmCurrency = (value: string | undefined): value is CrmSubscriptionTerms['currency'] =>
  CURRENCIES.includes(value as CrmSubscriptionTerms['currency'])

/** List price per interval: coupons live on discount objects the webhook does not expand. */
export const crmSubscriptionTerms = (subscription: Stripe.Subscription, plan: string): CrmSubscriptionTerms | null => {
  const items = subscription.items?.data ?? []
  // Stripe requires every item of a subscription to share one interval.
  const recurring = items[0]?.price.recurring?.interval
  const interval = recurring === 'month' ? 'month' : recurring === 'year' ? 'year' : null
  const currency = subscription.currency?.toUpperCase()
  if (!interval || !isCrmCurrency(currency)) return null
  const cents = items.reduce((total, item) => total + (item.price.unit_amount ?? 0) * (item.quantity ?? 1), 0)
  return { plan, interval, amount: cents / 100, currency }
}

const soldItems = (items: { data?: Stripe.SubscriptionItem[] } | undefined) =>
  items?.data
    ?.map((item) => `${item.price.id}x${item.quantity ?? 1}`)
    .sort()
    .join(',')

/** Basil moved billing periods onto items, so every renewal lists `items` as changed: compare what is sold. */
export const changesSubscriptionTerms = (
  previous: Partial<Stripe.Subscription> | undefined,
  subscription: Stripe.Subscription,
) => {
  const before = soldItems(previous?.items)
  return before !== undefined && before !== soldItems(subscription.items)
}

const endScheduled = (subscription: Partial<Stripe.Subscription>) =>
  !!subscription.cancel_at_period_end || !!subscription.cancel_at

/**
 * `previous_attributes` lists only what changed. A retry that a later change overtook disagrees with the
 * current state and is dropped; moving the date of an end that stays scheduled is no news.
 */
export const cancellationChange = (
  previous: Partial<Stripe.Subscription> | undefined,
  subscription: Stripe.Subscription,
  current: Stripe.Subscription,
): CancellationEventType | null => {
  if (!previous || !('cancel_at_period_end' in previous || 'cancel_at' in previous)) return null
  const scheduled = endScheduled(subscription)
  if (endScheduled({ ...subscription, ...previous }) === scheduled || endScheduled(current) !== scheduled) return null
  return scheduled ? 'subscription_cancel_scheduled' : 'subscription_cancel_reverted'
}

/**
 * A start or an end is keyed by its subscription, because several Stripe events announce the same one
 * (Checkout and its async payment or first invoice, trial end and resume, `updated → canceled` and `deleted`).
 * A change is keyed by its Stripe event, which a webhook retry repeats. One `updated` can change the plan
 * and schedule the end at once, and the CRM applies an id only once, so those two never share one.
 */
const SUBSCRIPTION_KEYS: Partial<Record<StripeCrmEventType, string>> = {
  subscription_started: 'started',
  subscription_cancelled: 'cancelled',
  trial_started: 'trial',
  trial_ended: 'trial-ended',
}
const EVENT_SUFFIXES: Partial<Record<StripeCrmEventType, string>> = {
  subscription_cancel_scheduled: ':cancel-scheduled',
  subscription_cancel_reverted: ':cancel-reverted',
}

export const stripeCrmEventId = (type: StripeCrmEventType, stripeEventId: string, subscriptionId: string) => {
  const key = SUBSCRIPTION_KEYS[type]
  return key ? `stripe:${subscriptionId}:${key}` : `stripe:${stripeEventId}${EVENT_SUFFIXES[type] ?? ''}`
}

type StripeReport = {
  clientSiteId: string
  plan: string
  subscription: Stripe.Subscription
  stripeEvent: Pick<Stripe.Event, 'id' | 'created'>
}

const isoTime = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000).toISOString() : undefined)

// Newer API versions fill `cancel_at` for a period-end cancellation too; Basil keeps the period on items.
const scheduledEnd = (subscription: Stripe.Subscription) =>
  subscription.cancel_at ??
  (subscription.cancel_at_period_end ? subscription.items?.data[0]?.current_period_end : undefined)

const stripeCrmPayload = (type: StripeCrmEventType, { plan, subscription }: StripeReport): StripeCrmPayload | null => {
  if (type === 'trial_started')
    return {
      type,
      data: { ...(crmSubscriptionTerms(subscription, plan) ?? { plan }), endsAt: isoTime(subscription.trial_end) },
    }
  if (type === 'subscription_cancel_scheduled')
    return { type, data: { plan, endsAt: isoTime(scheduledEnd(subscription)) } }
  if (type === 'trial_ended' || type === 'subscription_cancel_reverted') return { type, data: { plan } }
  const data = crmSubscriptionTerms(subscription, plan)
  return data && { type, data }
}

const unsupportedTerms = async (type: StripeCrmEventType, subscription: Stripe.Subscription) => {
  await logger.warn('crm:subscription terms unsupported', { source: 'crm', type, subscriptionId: subscription.id })
}

const sendStripeCrmEvent = (lead: Lead, payload: StripeCrmPayload, { subscription, stripeEvent }: StripeReport) => {
  const ends = payload.type === 'subscription_cancelled' || payload.type === 'trial_ended'
  return sendCrmEvent({
    eventId: stripeCrmEventId(payload.type, stripeEvent.id, subscription.id),
    ...lead,
    occurredAt: isoTime((ends && subscription.ended_at) || stripeEvent.created),
    ...payload,
  })
}

export const reportCrmSubscription = (
  type: Exclude<StripeCrmEventType, EndEventType>,
  report: StripeReport,
  event?: H3Event,
) =>
  detach(async () => {
    const payload = stripeCrmPayload(type, report)
    if (!payload) return unsupportedTerms(type, report.subscription)
    const found = await crmLead(report.clientSiteId)
    if (!found) return
    // Only a paying customer can be lost, and only on the subscription the tenant is on.
    const cancellation = type === 'subscription_cancel_scheduled' || type === 'subscription_cancel_reverted'
    if (cancellation && (!found.firstPaidAt || found.stripeSubscriptionId !== report.subscription.id)) return
    await sendStripeCrmEvent(found.lead, payload, report)
  }, event)

/**
 * Called whenever the webhook revokes the plan. A paying subscription ends only once it is `canceled`:
 * `unpaid` and `paused` keep it and can still recover. A trial that never paid ends in any of them;
 * if it pays later, `subscription_started` follows.
 */
export const reportCrmSubscriptionEnd = (report: StripeReport, event?: H3Event) =>
  detach(async () => {
    const { subscription } = report
    const found = await crmLead(report.clientSiteId)
    if (!found || !(found.firstPaidAt ? subscription.status === 'canceled' : subscription.trial_end)) return
    const type = found.firstPaidAt ? 'subscription_cancelled' : 'trial_ended'
    const payload = stripeCrmPayload(type, report)
    if (!payload) return unsupportedTerms(type, subscription)
    await sendStripeCrmEvent(found.lead, payload, report)
  }, event)

/**
 * The card-less trial every onboarding tenant starts on. It never touches Stripe, so the webhook
 * cannot see it: the account creation reports the start and `trial-expiry` the lapse.
 */
export const reportCrmCardlessTrial = (
  type: 'trial_started' | 'trial_ended',
  trial: { clientSiteId: string; endsAt?: Date | null },
  event?: H3Event,
) =>
  detach(async () => {
    const found = await crmLead(trial.clientSiteId)
    // A tenant that paid in the meantime converted; Stripe reports that.
    if (!found || found.firstPaidAt) return
    await sendCrmEvent({
      eventId: `trial:${trial.clientSiteId}:${type === 'trial_started' ? 'started' : 'ended'}`,
      ...found.lead,
      ...(type === 'trial_started'
        ? { type, data: { plan: TRIAL_PLAN, ...(trial.endsAt && { endsAt: trial.endsAt.toISOString() }) } }
        : { type, data: { plan: TRIAL_PLAN } }),
    })
  }, event)
