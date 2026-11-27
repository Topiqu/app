import type Stripe from 'stripe'
import type { SubscribablePlan } from '~~/shared/types/planPricing'

import { INCLUDED_TEAM_SEATS } from '~~/shared/utils/teamSeats'
import { CUSTOM_MIN_SEATS, CUSTOM_MAX_SEATS } from '~~/shared/utils/billingCatalog'

export const isSubscribablePlan = (value: unknown): value is SubscribablePlan =>
  value === 'STARTER' || value === 'PRO' || value === 'PREMIUM' || value === 'CUSTOM'

// The Customer Portal changes the subscription's price without touching `metadata.plan`,
// so the price ID is the only trustworthy source of the current plan.
export const planFromPriceId = (priceId: string | null | undefined): SubscribablePlan | null => {
  if (!priceId) return null
  if (priceId === process.env.STRIPE_PRICE_CUSTOM || priceId === process.env.STRIPE_PRICE_CUSTOM_ANNUAL) return 'CUSTOM'
  if (priceId === process.env.STRIPE_PRICE_STARTER || priceId === process.env.STRIPE_PRICE_STARTER_ANNUAL)
    return 'STARTER'
  if (priceId === process.env.STRIPE_PRICE_PRO || priceId === process.env.STRIPE_PRICE_PRO_ANNUAL) return 'PRO'
  if (priceId === process.env.STRIPE_PRICE_PREMIUM || priceId === process.env.STRIPE_PRICE_PREMIUM_ANNUAL)
    return 'PREMIUM'
  // Retired offers stay recognizable for existing customers, but are never offered at checkout.
  if (process.env.STRIPE_LEGACY_PRICE_PRO_IDS?.split(',').some((id) => id.trim() === priceId)) return 'PRO'
  if (process.env.STRIPE_LEGACY_PRICE_PREMIUM_IDS?.split(',').some((id) => id.trim() === priceId)) return 'PREMIUM'
  return null
}

// A checkout that opens a trial still moves the plan — that is what the trial sells — but no money
// has changed hands, and `firstPaidAt` is the paid marker every trial predicate reads. Stamping it
// here would end the trial on the day it started.
export const marksFirstPayment = (
  status: Stripe.Subscription.Status | undefined,
  plan: SubscribablePlan | null,
): boolean => !!plan && status !== 'trialing'

// `past_due` is deliberately absent — that is the dunning grace period, expected to recover.
// `unpaid`/`incomplete_expired` are terminal but only ever arrive on `subscription.updated`,
// never as a `deleted`, so an account set to mark unpaid rather than cancel would otherwise
// leave the tenant on PREMIUM forever, generating articles against an unpaid invoice.
const REVOKING_STATUSES: Stripe.Subscription.Status[] = ['canceled', 'unpaid', 'incomplete_expired', 'paused']

export const revokesPlan = (status: Stripe.Subscription.Status): boolean => REVOKING_STATUSES.includes(status)

// Stripe API 2025-03-31.basil removed `invoice.subscription`.
// The subscription reference now lives on `invoice.parent.subscription_details.subscription`.
export const extractSubscriptionId = (invoice: Stripe.Invoice): string | null => {
  const ref = invoice.parent?.subscription_details?.subscription
  if (!ref) return null
  return typeof ref === 'string' ? ref : ref.id
}

/** Multi-item subscriptions are ordered by Stripe, never by our plan hierarchy. */
export const primaryPlanItem = (subscription: Stripe.Subscription) =>
  subscription.items.data.find((item) => planFromPriceId(item.price.id)) ?? subscription.items.data[0]

const memberItem = (subscription: Stripe.Subscription, base: Stripe.SubscriptionItem) => {
  const memberId =
    base.price.recurring?.interval === 'year'
      ? process.env.STRIPE_PRICE_CUSTOM_MEMBER_ANNUAL
      : process.env.STRIPE_PRICE_CUSTOM_MEMBER
  return memberId ? subscription.items.data.find((item) => item.price.id === memberId) : undefined
}

export const managedCustomSeats = (subscription: Stripe.Subscription): number | null => {
  const base = primaryPlanItem(subscription)
  if (!base || planFromPriceId(base.price.id) !== 'CUSTOM' || base.quantity !== 1) return null
  const members = memberItem(subscription, base)
  const seats = 1 + (members?.quantity ?? 0)
  return members &&
    subscription.items.data.length === 2 &&
    Number.isSafeInteger(seats) &&
    seats >= CUSTOM_MIN_SEATS &&
    seats <= CUSTOM_MAX_SEATS
    ? seats
    : null
}

/**
 * The `paidTeamSeats` a subscription buys. A self-serve plan adds its member line to the seats it
 * includes; without one (or with any other extra line) its own limit applies, so this is null.
 */
export const subscriptionSeats = (subscription: Stripe.Subscription, plan: string | null): number | null => {
  if (plan === 'CUSTOM') return managedCustomSeats(subscription)
  if (plan !== 'STARTER' && plan !== 'PRO' && plan !== 'PREMIUM') return null
  const base = primaryPlanItem(subscription)
  const members = base && memberItem(subscription, base)
  if (!members?.quantity || subscription.items.data.length !== 2) return null
  const seats = INCLUDED_TEAM_SEATS[plan] + members.quantity
  return Number.isSafeInteger(seats) && seats <= CUSTOM_MAX_SEATS ? seats : null
}

export const subscriptionPlan = (
  subscription: Stripe.Subscription,
  metadataPlan: unknown = subscription.metadata?.plan,
): SubscribablePlan | null => {
  const plan =
    planFromPriceId(primaryPlanItem(subscription)?.price.id) ??
    (isSubscribablePlan(metadataPlan) && metadataPlan !== 'CUSTOM' ? metadataPlan : null)
  return plan === 'CUSTOM' && managedCustomSeats(subscription) === null ? null : plan
}
