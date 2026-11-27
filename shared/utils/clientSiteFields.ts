import type { ClientSite, SocialPlatform } from '~~/generated/zenstack/models'

import type { PublicWidget } from './widgets'

// A tenant changes `domain` only through the verified swap in `/api/domain/pending`.
// `extraTranslationLanguages` mirrors Stripe on PRO/PREMIUM; operators set it by hand on CUSTOM.
// `trust` is an operator's verdict: vouch for a blog's indexing, or take it down.
export const PRIVILEGED_CLIENT_SITE_FIELDS = ['plan', 'domain', 'extraTranslationLanguages', 'trust'] as const

export const TENANT_EDITABLE_CLIENT_SITE_FIELDS = [
  'name',
  'generationFrequency',
  'timeZone',
  'releaseHour',
  'releaseWindowStart',
  'releaseWindowEnd',
  'releaseDays',
  'intervalMinHours',
  'intervalMaxHours',
  'keywords',
  'audience',
  'language',
  'theme',
  'focus',
  'description',
  'tagline',
  'logoUrl',
  'faviconUrl',
  'typographyPreset',
  'accentColor',
  'brandGradient',
  'footerSettings',
  'autoRelease',
  'aiSeriesEnabled',
  'articleQuality',
  'gtagId',
  'allowGtag',
  'gamNetworkCode',
  'aiToneOfVoice',
  'aiControversyLevel',
  'translationMode',
  'translationLanguages',
  'translationSelection',
  'discloseAiContent',
  'commentsEnabled',
  'commentGifsEnabled',
  'publishToWeb',
  'publishToShopify',
  'publishToLinkedIn',
  'contentHome',
] as const

export const PUBLIC_CLIENT_SITE_FIELDS = [
  'id',
  'name',
  'domain',
  'domainVerified',
  'domainVerificationStatus',
  'domainLastCheckedAt',
  'domainVerificationError',
  'plan',
  'description',
  'tagline',
  'logoUrl',
  'faviconUrl',
  'typographyPreset',
  'accentColor',
  'brandGradient',
  'footerSettings',
  'headingFontUrl',
  'bodyFontUrl',
  'keywords',
  'language',
  'translationLanguages',
  'theme',
  'currency',
  'gtagId',
  'allowGtag',
  'allowShapes',
  'commentsEnabled',
  'commentGifsEnabled',
  'discloseAiContent',
  'gamNetworkCode',
  'contentHome',
] as const

export const CLIENT_SITE_SECRET_FIELDS = [
  'stripeCustomerId',
  'stripeSubscriptionId',
  'stripePriceId',
  'closingAt',
  'closingSubscriptionIds',
  'monthlyPayment',
  'annualPayment',
  'monthlyPaymentCents',
  'annualPaymentCents',
  'paidTeamSeats',
  'billingLeaseId',
  'billingLeaseUntil',
  'billingCheckoutId',
  'paidThrough',
  'aiBudgetMonthlyMicros',
  'aiBudgetDebtMicros',
  'seoBudgetDebtMicros',
  'billingAccountId',
  'monthlyUnitLimit',
  'agencyPlan',
  'billingPlan',
  'firstPaidAt',
  'nextBillingAt',
  'lastInvoicedAt',
  'lastPaidAt',
  'communityInsight',
  'focus',
  'audience',
  'aiToneOfVoice',
  'aiControversyLevel',
  'humanHourlyRateUsd',
  'articleQuality',
  'humanWordsPerHour',
] as const

export const pickFields = <T extends readonly string[]>(source: Record<string, unknown>, fields: T) =>
  Object.fromEntries(
    fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]),
  ) as Partial<Record<T[number], unknown>>

export const fieldMask = <T extends readonly string[]>(fields: T) =>
  Object.fromEntries(fields.map((field) => [field, true])) as { [K in T[number]]: true }

export const publicClientSiteSelect = {
  ...fieldMask(PUBLIC_CLIENT_SITE_FIELDS),
  // Feeds `Organization.sameAs`, on the payload the app already fetches.
  socials: { select: { platform: true, url: true } },
  widgets: {
    where: { active: true, deletedAt: null },
    select: { id: true, kind: true, slot: true, languages: true, config: true },
    orderBy: { position: 'asc' },
  },
} as const

export type PublicClientSiteField = (typeof PUBLIC_CLIENT_SITE_FIELDS)[number]

export type PublicClientSite = Pick<ClientSite, PublicClientSiteField> & {
  socials: { platform: SocialPlatform; url: string }[]
  widgets: PublicWidget[]
  /** `isSearchTrusted`, computed by `/api/clients/slug/[slug]` from private fields. */
  searchTrusted?: boolean
}
