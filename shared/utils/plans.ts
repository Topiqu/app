export const AI_CAPABLE_PLANS = ['STARTER', 'PRO', 'PREMIUM', 'CUSTOM'] as const

export const hasAiPlan = (plan?: string | null): boolean => (AI_CAPABLE_PLANS as readonly string[]).includes(plan ?? '')

/**
 * Search Console, Shopify, publishing without review (`autoRelease`, SPREAD batches) and industry news; the server
 * gates them with the same list (`getAllowedFeatures`, `shopifyEligible`).
 */
export const hasProPlan = (plan?: string | null): boolean => ['PRO', 'PREMIUM', 'CUSTOM'].includes(plan ?? '')

// Names as sold on the pricing page; the BASIC enum is marketed as Free.
const PLAN_NAMES: Record<string, string> = {
  BASIC: 'Free',
  STARTER: 'Starter',
  PRO: 'Pro',
  PREMIUM: 'Premium',
  CUSTOM: 'Custom',
}

export const planName = (plan?: string | null) => (plan ? (PLAN_NAMES[plan] ?? plan) : '')

/**
 * A paid plan provisioned by hand has no Stripe invoice, and only a permanent contract funds its
 * monthly AI budget without one (`aiAllowance.ts::fund`). A later subscription overwrites it.
 */
export const manualBillingPlan = (plan?: string | null) =>
  plan === 'STARTER' || plan === 'PRO' || plan === 'PREMIUM' ? ('PERMANENT' as const) : undefined

const UPGRADE_TARGETS = ['STARTER', 'PRO', 'PREMIUM'] as const
export type UpgradeTarget = (typeof UPGRADE_TARGETS)[number]

const UPGRADE_LADDER: Record<string, UpgradeTarget> = {
  BASIC: 'STARTER',
  STARTER: 'PRO',
  PRO: 'PREMIUM',
}

export const getUpgradeTarget = (plan?: string | null, hasActiveSubscription?: boolean): UpgradeTarget | null => {
  if (hasActiveSubscription) return null
  return UPGRADE_LADDER[plan ?? ''] ?? null
}

/** Every plan above the current one, cheapest first; the first entry is `getUpgradeTarget`. */
export const getUpgradeTargets = (plan?: string | null, hasActiveSubscription?: boolean): UpgradeTarget[] => {
  const next = getUpgradeTarget(plan, hasActiveSubscription)
  return next ? UPGRADE_TARGETS.slice(UPGRADE_TARGETS.indexOf(next)) : []
}

/** The `admin.upgrade.*` message group that pitches a plan. */
export const upgradeCopyKey = (plan?: string | null) =>
  plan === 'STARTER' ? 'toStarter' : plan === 'PREMIUM' ? 'toPremium' : 'toPro'

export const isPaidPlan = (plan?: string | null): boolean => !!plan && plan !== 'BASIC'
