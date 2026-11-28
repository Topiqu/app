import type Stripe from 'stripe'
import type { H3Event } from 'h3'
import type { ClientPlan } from '~~/generated/zenstack/models'
import type { AiUsagePackId } from '~~/shared/utils/billingCatalog'

import { reportMetaSubscribe } from '~~/server/utils/metaConversions'
import {
  cancellationChange,
  changesSubscriptionTerms,
  reportCrmSubscription,
  reportCrmSubscriptionEnd,
} from '~~/server/utils/crm'

/** Read provider state inside the same lease as app billing changes. A preliminary read,
 * when needed, supplies identity only; it is never used for entitlement reconciliation. */
const withSubscriptionBilling = async <T>(
  stripe: Stripe,
  subscriptionId: string,
  hint: string | undefined,
  run: (subscription: Stripe.Subscription, clientSiteId: string, leaseId: string) => Promise<T>,
) => {
  const clientSiteId = hint ?? (await stripe.subscriptions.retrieve(subscriptionId)).metadata?.clientSiteId
  if (!clientSiteId) return { received: true }
  return withBillingLease(clientSiteId, async (leaseId) => {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId)
    if (subscription.metadata?.clientSiteId !== clientSiteId) return { received: true }
    return run(subscription, clientSiteId, leaseId)
  })
}

/** True only for the call that set it, so the first payment is reported once. */
const recordFirstPayment = async (tx: DatabaseTransaction, clientSiteId: string, subscriptionId: string) =>
  (
    await tx.clientSite.updateMany({
      where: { id: clientSiteId, stripeSubscriptionId: subscriptionId, firstPaidAt: null },
      data: { firstPaidAt: new Date() },
    })
  ).count > 0

const paidValue = (cents?: number | null, currency?: string | null) =>
  cents && currency ? { amount: cents / 100, currency } : undefined

const subscriptionValue = ({ items }: Stripe.Subscription) =>
  paidValue(
    items.data.reduce((total, item) => total + (item.price.unit_amount ?? 0) * (item.quantity ?? 1), 0),
    items.data[0]?.price.currency,
  )

/**
 * `clearSubscription` only for a terminal deletion — an `unpaid` subscription still exists in
 * Stripe and revives the moment the invoice is paid, so we keep the id to stay attached to it.
 * `stripeCustomerId` survives either way, or the tenant loses portal access to their invoices.
 */
const revokeToBasic = async (
  clientSiteId: string,
  subscriptionId: string,
  { clearSubscription }: { clearSubscription: boolean },
  leaseId: string,
) => {
  const revoked = await serializableTransaction(async (tx) => {
    await assertBillingLease(tx, clientSiteId, leaseId)
    const changed = await tx.clientSite.updateMany({
      where: {
        id: clientSiteId,
        stripeSubscriptionId: subscriptionId,
        billingProvider: 'STRIPE',
        billingAccountId: null,
        deletedAt: null,
      },
      data: {
        plan: 'BASIC',
        stripePriceId: null,
        paidTeamSeats: null,
        ...(clearSubscription ? { stripeSubscriptionId: null } : {}),
      },
    })

    if (changed.count) await syncPlanFeatures(tx, clientSiteId)
    return changed.count > 0
  })
  // The add-on helper rechecks BASIC; retries must reach it even after the primary ID was cleared.
  await cancelTranslationLanguageSubscription(clientSiteId)
  return revoked
}

/**
 * `canceled` reaches the `updated` or the `deleted` handler first, and only that one revokes, because it
 * clears the subscription. `unpaid` and `paused` keep it, so a repeat reaches the CRM as a duplicate.
 */
const reportRevoked = (
  { clientSiteId, subscription, stripeEvent }: Omit<Parameters<typeof reportCrmSubscriptionEnd>[0], 'plan'>,
  event: H3Event,
) => {
  const plan = subscriptionPlan(subscription)
  if (plan) reportCrmSubscriptionEnd({ clientSiteId, plan, subscription, stripeEvent }, event)
}

export default defineEventHandler(async (event) => {
  const body = await readRawBody(event, false)
  const sig = getHeader(event, 'stripe-signature')
  const stripe = useStripe()

  let stripeEvent: Stripe.Event | undefined
  // Accept both endpoint signatures while the versioned webhook is rolled out.
  for (const secret of new Set([process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_WEBHOOK_SECRET_NEXT])) {
    if (!secret) continue
    try {
      stripeEvent = await stripe.webhooks.constructEventAsync(body!, sig!, secret)
      break
    } catch {
      // A mismatched endpoint secret must not bypass signature verification.
    }
  }
  if (!stripeEvent) throw createError({ statusCode: 400 })
  if (await handleAgencyStripeEvent(stripe, stripeEvent)) return { received: true }

  if (
    stripeEvent.type === 'checkout.session.completed' ||
    stripeEvent.type === 'checkout.session.async_payment_succeeded'
  ) {
    const session = stripeEvent.data.object as Stripe.Checkout.Session
    const clientSiteId = session.client_reference_id ?? session.metadata?.clientSiteId
    if (!clientSiteId) return { received: true }

    if (session.metadata?.kind === 'AI_USAGE_PACK') {
      const pack = aiUsagePack(session.metadata.packId)
      if (
        pack &&
        session.mode === 'payment' &&
        session.payment_status === 'paid' &&
        session.currency === 'usd' &&
        session.amount_total === pack.priceCents
      )
        await creditAiUsagePack(clientSiteId, session.metadata.packId as AiUsagePackId, session.id)
      return { received: true }
    }

    if (isTranslationLanguageSubscription(session.metadata)) {
      const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id
      if (subscriptionId) await syncTranslationLanguageSubscription(await stripe.subscriptions.retrieve(subscriptionId))
      return { received: true }
    }

    if (session.mode === 'subscription') {
      const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id
      if (!subscriptionId) return { received: true }
      return withSubscriptionBilling(
        stripe,
        subscriptionId,
        clientSiteId,
        async (subscription, clientSiteId, leaseId) => {
          const customerId = typeof session.customer === 'string' ? session.customer : session.customer?.id
          if (!subscription || !['active', 'trialing'].includes(subscription.status)) return { received: true }
          const priceId = primaryPlanItem(subscription)?.price.id ?? null
          const subscriptionInterval = primaryPlanItem(subscription)?.price.recurring?.interval
          const billingPlan =
            subscriptionInterval === 'year' ? 'ANNUAL' : subscriptionInterval === 'month' ? 'MONTHLY' : null

          const metadataPlan = session.metadata?.plan
          const derivedPlan = subscriptionPlan(subscription, metadataPlan)
          const paid = marksFirstPayment(subscription?.status, derivedPlan)

          const { firstPaid, bound } = await serializableTransaction(async (tx) => {
            await assertBillingLease(tx, clientSiteId, leaseId)
            const changed = await tx.clientSite.updateMany({
              where: {
                id: clientSiteId,
                deletedAt: null,
                billingProvider: 'STRIPE',
                // An agency blog's plan is the agency's; a stray blog subscription cannot override it.
                billingAccountId: null,
                OR: [{ stripeSubscriptionId: null }, { stripeSubscriptionId: subscriptionId }],
              },
              data: {
                ...(derivedPlan ? { plan: derivedPlan as ClientPlan } : {}),
                ...(derivedPlan ? { paidTeamSeats: subscriptionSeats(subscription, derivedPlan) } : {}),
                ...(paid ? { lastPaidAt: new Date() } : {}),
                stripeCustomerId: customerId ?? undefined,
                stripeSubscriptionId: subscriptionId ?? undefined,
                stripePriceId: priceId ?? undefined,
                ...(billingPlan ? { billingPlan } : {}),
              },
            })

            const first =
              changed.count && paid && subscriptionId
                ? await recordFirstPayment(tx, clientSiteId, subscriptionId)
                : false
            if (changed.count && derivedPlan) await syncPlanFeatures(tx, clientSiteId)
            return { firstPaid: first, bound: changed.count > 0 }
          })
          if (firstPaid) void reportMetaSubscribe({ clientSiteId }, paidValue(session.amount_total, session.currency))
          // Only `active` and `trialing` get here; a trial starts paying at its end, reported by `subscription.updated`.
          if (bound && derivedPlan)
            reportCrmSubscription(
              paid ? 'subscription_started' : 'trial_started',
              { clientSiteId, plan: derivedPlan, subscription, stripeEvent },
              event,
            )
          return { received: true }
        },
      )
    }

    const articles = Number(session.metadata?.articles ?? 0)
    if (Number.isSafeInteger(articles) && articles > 0 && session.payment_status === 'paid') {
      await creditArticleCredits({
        clientSiteId,
        amount: articles,
        source: 'PURCHASE',
        idempotencyKey: `stripe:checkout:${session.id}`,
        reason: 'Article pack purchase',
      })
    }
    return { received: true }
  }

  if (
    stripeEvent.type === 'customer.subscription.updated' ||
    stripeEvent.type === 'customer.subscription.paused' ||
    stripeEvent.type === 'customer.subscription.resumed'
  ) {
    // Events can be duplicated or delivered out of order: reconcile the provider's current state.
    const eventSubscription = stripeEvent.data.object as Stripe.Subscription
    return withSubscriptionBilling(
      stripe,
      eventSubscription.id,
      eventSubscription.metadata?.clientSiteId,
      async (subscription, clientSiteId, leaseId) => {
        const previous = stripeEvent.data.previous_attributes as Partial<Stripe.Subscription> | undefined
        if (isTranslationLanguageSubscription(subscription.metadata)) {
          await syncTranslationLanguageSubscription(subscription)
          return { received: true }
        }

        const currentPriceId = primaryPlanItem(subscription)?.price.id ?? null
        const currentInterval = primaryPlanItem(subscription)?.price.recurring?.interval
        const billingPlan = currentInterval === 'year' ? 'ANNUAL' : currentInterval === 'month' ? 'MONTHLY' : null
        const metadataPlan = subscription.metadata?.plan
        const derivedPlan = subscriptionPlan(subscription, metadataPlan)
        const trialEnded =
          (previous?.status === 'trialing' ||
            previous?.status === 'paused' ||
            stripeEvent.type === 'customer.subscription.resumed') &&
          subscription.status === 'active'

        // Non-paying states may not produce a `deleted` event, so access is also revoked here.
        if (revokesPlan(subscription.status)) {
          const revoked = await revokeToBasic(
            clientSiteId,
            subscription.id,
            { clearSubscription: subscription.status === 'canceled' },
            leaseId,
          )
          if (revoked) reportRevoked({ clientSiteId, subscription, stripeEvent }, event)
          return { received: true }
        }

        const cancellation =
          stripeEvent.type === 'customer.subscription.updated' &&
          cancellationChange(previous, eventSubscription, subscription)
        if (cancellation && derivedPlan)
          reportCrmSubscription(cancellation, { clientSiteId, plan: derivedPlan, subscription, stripeEvent }, event)

        // Fires on both trial-end promotion and portal-driven plan changes (PRO↔PREMIUM).
        if (subscription.status === 'active' && derivedPlan) {
          const { firstPaid, bound } = await serializableTransaction(async (tx) => {
            await assertBillingLease(tx, clientSiteId, leaseId)
            const changed = await tx.clientSite.updateMany({
              where: {
                id: clientSiteId,
                stripeSubscriptionId: subscription.id,
                billingProvider: 'STRIPE',
                billingAccountId: null,
                deletedAt: null,
              },
              data: {
                plan: derivedPlan as ClientPlan,
                paidTeamSeats: subscriptionSeats(subscription, derivedPlan),
                stripePriceId: currentPriceId ?? undefined,
                ...(billingPlan ? { billingPlan } : {}),
                ...(trialEnded ? { lastPaidAt: new Date() } : {}),
              },
            })

            const first =
              changed.count && trialEnded ? await recordFirstPayment(tx, clientSiteId, subscription.id) : false
            if (changed.count) await syncPlanFeatures(tx, clientSiteId)
            return { firstPaid: first, bound: changed.count > 0 }
          })
          if (firstPaid) void reportMetaSubscribe({ clientSiteId }, subscriptionValue(subscription))
          const report = { clientSiteId, plan: derivedPlan, subscription, stripeEvent }
          if (bound && trialEnded) reportCrmSubscription('subscription_started', report, event)
          else if (bound && changesSubscriptionTerms(previous, eventSubscription))
            reportCrmSubscription('subscription_changed', report, event)
        }
        return { received: true }
      },
    )
  }

  if (stripeEvent.type === 'customer.subscription.deleted') {
    const subscription = stripeEvent.data.object as Stripe.Subscription
    const clientSiteId = subscription.metadata?.clientSiteId
    if (!clientSiteId) return { received: true }
    if (isTranslationLanguageSubscription(subscription.metadata)) {
      await syncTranslationLanguageSubscription(subscription)
      return { received: true }
    }

    return withBillingLease(clientSiteId, async (leaseId) => {
      if (await revokeToBasic(clientSiteId, subscription.id, { clearSubscription: true }, leaseId))
        reportRevoked({ clientSiteId, subscription, stripeEvent }, event)
      return { received: true }
    })
  }

  if (stripeEvent.type === 'invoice.paid' || stripeEvent.type === 'invoice.payment_succeeded') {
    const invoice = stripeEvent.data.object as Stripe.Invoice
    const subscriptionId = extractSubscriptionId(invoice)
    if (!subscriptionId) return { received: true }

    return withSubscriptionBilling(
      stripe,
      subscriptionId,
      invoice.parent?.subscription_details?.metadata?.clientSiteId,
      async (subscription, clientSiteId, leaseId) => {
        if (isTranslationLanguageSubscription(subscription.metadata) || subscription.status !== 'active')
          return { received: true }

        const linePeriod = invoice.lines.data[0]?.period
        // A free trial has a paid zero-value invoice too, including when delivered after trial end.
        if (subscription.trial_end && linePeriod && linePeriod.start < subscription.trial_end) return { received: true }

        const price = primaryPlanItem(subscription)?.price
        const derivedPlan = subscriptionPlan(subscription)
        if (!derivedPlan) return { received: true }
        const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id
        let periodStart = linePeriod ? new Date(linePeriod.start * 1000) : new Date()
        const invoicePeriodEnd = linePeriod ? new Date(linePeriod.end * 1000) : new Date(Date.now() + 31 * 86400000)
        const annual = price?.recurring?.interval === 'year'
        let periodEnd = annual ? nextArticleCreditMonth(periodStart) : invoicePeriodEnd
        // Previewing recurring charges creates no invoice or payment. Stripe applies the
        // contract's discounts; list price cannot fund discounted annual continuation slots.
        const recurringBaseCents =
          invoice.billing_reason === 'subscription_update' && price
            ? invoiceBaseNetCents(
                await stripe.invoices.createPreview({ subscription: subscriptionId, preview_mode: 'recurring' }),
                price.id,
              )
            : undefined

        const firstPaid = await serializableTransaction(async (tx) => {
          let first = false
          await assertBillingLease(tx, clientSiteId, leaseId)
          if (invoice.billing_reason === 'subscription_update') {
            const activeSlot = await tx.articleCreditGrant.findFirst({
              where: {
                accountId: clientSiteId,
                source: 'PLAN',
                periodStart: { lte: new Date() },
                expiresAt: { gt: new Date() },
              },
              orderBy: { periodStart: 'asc' },
              select: { periodStart: true, periodEnd: true },
            })
            if (activeSlot?.periodStart && activeSlot.periodEnd) {
              periodStart = activeSlot.periodStart
              periodEnd = activeSlot.periodEnd
            }
          }
          const changed = await tx.clientSite.updateMany({
            where: {
              id: clientSiteId,
              billingProvider: 'STRIPE',
              billingAccountId: null,
              deletedAt: null,
              // Invoice events can precede Checkout; never replace another subscription or customer.
              OR: [
                { stripeSubscriptionId: subscriptionId },
                {
                  stripeSubscriptionId: null,
                  OR: [{ stripeCustomerId: null }, { stripeCustomerId: customerId }],
                },
              ],
            },
            data: {
              plan: derivedPlan,
              paidTeamSeats: subscriptionSeats(subscription, derivedPlan),
              stripeSubscriptionId: subscriptionId,
              stripeCustomerId: customerId,
              stripePriceId: price?.id,
              lastPaidAt: new Date(),
              lastInvoicedAt: new Date(),
              ...(annual ? { billingPlan: 'ANNUAL' } : { billingPlan: 'MONTHLY' }),
            },
          })
          if (changed.count) {
            first = await recordFirstPayment(tx, clientSiteId, subscriptionId)
            await tx.clientSite.updateMany({
              where: { id: clientSiteId, OR: [{ paidThrough: null }, { paidThrough: { lt: invoicePeriodEnd } }] },
              data: { paidThrough: invoicePeriodEnd },
            })
            await syncPlanFeatures(tx, clientSiteId)
            await grantPlanArticleCredits(tx, {
              clientSiteId,
              plan: derivedPlan,
              idempotencyKey: `stripe:invoice:${invoice.id}`,
              reason: `${derivedPlan} included articles`,
              periodStart,
              periodEnd,
            })
            if (price)
              await creditInvoiceAiBudget(tx, {
                clientSiteId,
                invoice,
                price,
                periodStart,
                periodEnd,
                servicePeriodEnd: invoicePeriodEnd,
                recurringBaseCents,
              })
          }
          return first
        })
        if (firstPaid) {
          void reportMetaSubscribe({ clientSiteId }, paidValue(invoice.amount_paid, invoice.currency))
          // A trial whose first charge failed pays from `past_due` or `unpaid`, which `updated` does not see as a start.
          reportCrmSubscription(
            'subscription_started',
            { clientSiteId, plan: derivedPlan, subscription, stripeEvent },
            event,
          )
        }
        return { received: true }
      },
    )
  }

  return { received: true }
})
