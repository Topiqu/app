import type Stripe from 'stripe'

import { z } from 'zod'
import { createHash } from 'node:crypto'
import { INCLUDED_TEAM_SEATS } from '~~/shared/utils/teamSeats'
import { CUSTOM_MIN_SEATS, CUSTOM_MAX_SEATS } from '~~/shared/utils/billingCatalog'

const bodySchema = z.object({
  seats: z.number().int().min(1).max(CUSTOM_MAX_SEATS),
  quote: z.string().max(4096).optional(),
})

/**
 * Explicit owner confirmation buys capacity; inviting a colleague never charges a card. Seats are a
 * member line next to the plan, which stays what it is: CUSTOM is arranged with us, never bought here.
 */
export default defineEventHandler(async (event) => {
  const { user, membership } = await requireTenantScope(event, 'BILLING_CHANGE')
  if (!(await consumeRateLimit(`billing-seats:${membership.clientSiteId}`, 10, 60)))
    throw createError({ statusCode: 429, message: 'Too many billing changes', data: { code: 'RATE_LIMITED' } })
  await assertBlogNotClosing(membership.clientSiteId, 'This blog is closing')
  const body = await readValidatedBody(event, bodySchema.parse)
  return withBillingLease(membership.clientSiteId, async (leaseId) => {
    const site = await prisma.clientSite.findUniqueOrThrow({
      where: { id: membership.clientSiteId },
      select: {
        plan: true,
        paidTeamSeats: true,
        stripeSubscriptionId: true,
        billingProvider: true,
        billingAccountId: true,
      },
    })
    rejectShopifyBilled(event, site.billingProvider)
    rejectAgencyBilled(site)
    if (!site.stripeSubscriptionId || (site.plan === 'CUSTOM' && site.paidTeamSeats === null))
      throw createError({
        statusCode: 409,
        message: 'Managed subscription required',
        data: { code: 'SUBSCRIPTION_NEEDS_SUPPORT' },
      })
    const stripe = useStripe()
    const subscription = await stripe.subscriptions.retrieve(site.stripeSubscriptionId)
    if (
      subscription.status !== 'active' ||
      subscription.pending_update ||
      subscription.schedule ||
      subscription.cancel_at_period_end
    )
      throw createError({
        statusCode: 409,
        message: 'Resolve the existing subscription change first',
        data: { code: 'SUBSCRIPTION_CHANGE_PENDING' },
      })
    const primary = primaryPlanItem(subscription)
    const rawInterval = primary?.price.recurring?.interval
    const plan = subscriptionPlan(subscription)
    if (!primary || (rawInterval !== 'month' && rawInterval !== 'year') || !plan || primary.quantity !== 1)
      throw createError({
        statusCode: 409,
        message: 'Unsupported subscription',
        data: { code: 'SUBSCRIPTION_NEEDS_SUPPORT' },
      })
    const interval = rawInterval === 'year' ? 'year' : 'month'
    const member = await getConfiguredMemberPrice(interval)
    if (!member) throw createError({ statusCode: 503, message: 'Seat price unavailable' })
    const existingMember = subscription.items.data.find((item) => item.price.id === member.id)
    if (subscription.items.data.length !== (existingMember ? 2 : 1) || (plan === 'CUSTOM' && !existingMember))
      throw createError({
        statusCode: 409,
        message: 'Subscription items need operator review',
        data: { code: 'SUBSCRIPTION_NEEDS_SUPPORT' },
      })
    // CUSTOM's base price covers only the owner; a self-serve plan covers its included seats.
    const included = plan === 'CUSTOM' ? 1 : INCLUDED_TEAM_SEATS[plan]
    const minSeats = plan === 'CUSTOM' ? CUSTOM_MIN_SEATS : included
    if (body.seats < minSeats)
      throw createError({ statusCode: 400, message: 'Too few seats', data: { code: 'INVALID_SEATS' } })
    const [members, invites] = await Promise.all([
      prisma.tenantMembership.count({
        where: { clientSiteId: membership.clientSiteId, deletedAt: null, user: { deletedAt: null } },
      }),
      prisma.tenantInvitation.count({
        where: {
          clientSiteId: membership.clientSiteId,
          deletedAt: null,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
      }),
    ])
    if (body.seats < members + invites)
      throw createError({ statusCode: 409, message: 'Seats are still in use', data: { code: 'TEAM_SEATS_IN_USE' } })
    const currentSeats = subscriptionSeats(subscription, plan) ?? included
    if (currentSeats === body.seats) return { applied: true, pending: false, url: null }
    const extra = body.seats - included
    // Back to the included seats: the member line goes, rather than staying at quantity 0.
    const memberChange: Stripe.SubscriptionUpdateParams.Item =
      extra > 0
        ? { ...(existingMember ? { id: existingMember.id } : {}), price: member.id, quantity: extra }
        : { id: existingMember!.id, deleted: true }
    const items: Stripe.SubscriptionUpdateParams.Item[] = [{ id: primary.id, quantity: 1 }, memberChange]
    const decrease = body.seats < currentSeats
    const quote = body.quote ? readSeatQuote(body.quote, user.id, membership.clientSiteId) : null
    const prorationDate = quote?.prorationDate ?? Math.floor(Date.now() / 1000)
    if (
      quote &&
      (quote.subscriptionId !== subscription.id ||
        quote.fingerprint !== billingFingerprint(subscription) ||
        quote.plan !== plan ||
        quote.seats !== body.seats ||
        quote.interval !== interval)
    )
      throw createError({
        statusCode: 409,
        message: 'Subscription changed; request a new quote',
        data: { code: 'BILLING_QUOTE_STALE' },
      })
    // Decreases remove unused capacity now, bill the lower amount at renewal, and never issue a surprise refund.
    const preview = decrease
      ? null
      : await stripe.invoices.createPreview({
          subscription: subscription.id,
          subscription_details: { items, proration_date: prorationDate, proration_behavior: 'always_invoice' },
        })
    const due = preview?.amount_due ?? 0
    // From the subscription's own prices, so a retired plan price is shown as it is billed.
    const recurring = (primary.price.unit_amount ?? 0) + Math.max(0, extra) * (member.unit_amount ?? 0)
    if (!quote)
      return {
        quote: signSeatQuote({
          userId: user.id,
          clientSiteId: membership.clientSiteId,
          subscriptionId: subscription.id,
          fingerprint: billingFingerprint(subscription),
          plan,
          seats: body.seats,
          interval,
          prorationDate,
          due,
        }),
        due,
        recurring,
        currency: 'USD',
        interval,
        decrease,
      }
    if (quote.due !== due)
      throw createError({
        statusCode: 409,
        message: 'Invoice changed; request a new quote',
        data: { code: 'BILLING_QUOTE_STALE' },
      })
    await renewBillingLease(membership.clientSiteId, leaseId)
    await stripe.subscriptions.update(
      subscription.id,
      {
        items,
        proration_behavior: decrease ? 'none' : 'always_invoice',
        ...(decrease ? {} : { proration_date: prorationDate, payment_behavior: 'pending_if_incomplete' as const }),
        expand: ['latest_invoice'],
      },
      {
        idempotencyKey: `seats:${createHash('sha256').update(body.quote!).digest('hex')}`,
        timeout: 30_000,
        maxNetworkRetries: 0,
      },
    )
    // Stripe may return a cached idempotent response after the seats changed again.
    const updated = await stripe.subscriptions.retrieve(subscription.id, { expand: ['latest_invoice'] })
    const paidSeats = subscriptionSeats(updated, plan)
    if (!updated.pending_update && (paidSeats ?? included) !== body.seats)
      throw createError({
        statusCode: 409,
        message: 'Billing quote already used; review the current price',
        data: { code: 'BILLING_QUOTE_STALE' },
      })
    if (!updated.pending_update && updated.status === 'active') {
      await serializableTransaction(async (tx) => {
        await assertBillingLease(tx, membership.clientSiteId, leaseId)
        const changed = await tx.clientSite.updateMany({
          where: { id: membership.clientSiteId, stripeSubscriptionId: updated.id },
          data: { paidTeamSeats: paidSeats },
        })
        if (changed.count) await syncPlanFeatures(tx, membership.clientSiteId)
      })
    }
    const invoice = typeof updated.latest_invoice === 'object' ? updated.latest_invoice : null
    await logAction({
      action: 'BILLING_SEATS_CHANGED',
      userId: user.id,
      clientSiteId: membership.clientSiteId,
      metadata: { from: currentSeats, to: body.seats, due, interval, pending: Boolean(updated.pending_update) },
    })
    return {
      applied: !updated.pending_update,
      pending: Boolean(updated.pending_update),
      url: updated.pending_update ? (invoice?.hosted_invoice_url ?? null) : null,
    }
  })
})
