import { isManagedDomain } from './domain'

/** BASIC has no description, no structured data, and `noindex` on tag/author pages. */
export const hasSeoPlan = (plan: string | null | undefined) => !!plan && plan !== 'BASIC'

// The customer's own site carries the indexable copy; this blog then stays out of search and feeds.
export const hasExternalContentHome = (site: { contentHome?: string | null } | null | undefined) =>
  site?.contentHome === 'EXTERNAL'

/** A free Topiqu subdomain stays out of search this long, and until it has this many live articles. */
export const SUBDOMAIN_TRUST_DAYS = 30
export const SUBDOMAIN_TRUST_ARTICLES = 3

export const searchTrustSelect = {
  id: true,
  domain: true,
  plan: true,
  trust: true,
  createdAt: true,
  firstPaidAt: true,
  billingAccountId: true,
  billingPlan: true,
} as const

export type SearchTrustSite = {
  domain?: string | null
  plan?: string | null
  trust?: string | null
  createdAt?: Date | string | null
  firstPaidAt?: Date | string | null
  billingAccountId?: string | null
  billingPlan?: string | null
  /** Live articles; only read when age alone cannot settle it (`searchTrustBasis` = `ARTICLES`). */
  publishedArticles?: number
}

// Spam lands on free subdomains, so they earn indexing by age plus content, or by payment; a trial
// is neither. A custom domain already required payment to connect. An operator's verdict wins.
export const searchTrustBasis = (site: SearchTrustSite, now = new Date()): 'TRUSTED' | 'UNTRUSTED' | 'ARTICLES' => {
  if (site.trust === 'SUSPENDED') return 'UNTRUSTED'
  if (site.trust === 'TRUSTED' || !site.domain || !isManagedDomain(site.domain)) return 'TRUSTED'
  if (site.firstPaidAt || site.billingAccountId || site.billingPlan === 'PERMANENT' || site.plan === 'CUSTOM')
    return 'TRUSTED'
  const createdAt = site.createdAt ? new Date(site.createdAt).getTime() : Number.NaN
  return now.getTime() - createdAt >= SUBDOMAIN_TRUST_DAYS * 86_400_000 ? 'ARTICLES' : 'UNTRUSTED'
}

export const isSearchTrusted = (site: SearchTrustSite, now = new Date()) => {
  const basis = searchTrustBasis(site, now)
  return basis === 'ARTICLES' ? (site.publishedArticles ?? 0) >= SUBDOMAIN_TRUST_ARTICLES : basis === 'TRUSTED'
}

/**
 * Robots for a blog search engines should skip, from the server's `searchTrusted` verdict (its inputs
 * stay private). Links on an untrusted blog pass nothing; an external home still points readers on.
 */
export const hiddenSiteRobots = (
  site: { contentHome?: string | null; searchTrusted?: boolean | null } | null | undefined,
) => (site?.searchTrusted === false ? 'noindex, nofollow' : hasExternalContentHome(site) ? 'noindex, follow' : null)

// Apply at every head owner: an empty page-level link list cannot remove a parent's links.
export const publicationSeoLinks = <T>(site: { contentHome?: string | null } | null | undefined, links: T[]): T[] =>
  hasExternalContentHome(site) ? [] : links

export const buildCanonicalOrigin = (protocol: string, host: string, keepProtocol = false) => {
  const scheme = keepProtocol && protocol ? protocol.replace(/:?$/, ':') : 'https:'
  return `${scheme}//${host.replace(/^www\./, '')}`
}

/** `useLocaleHead` builds its URLs on the static `i18n.baseUrl` (the platform); a blog serves its own origin. */
export const withOrigin = (href: string, origin: string) => {
  if (!href || !origin) return href
  try {
    const url = new URL(href, origin)
    return `${origin}${url.pathname}${url.search}${url.hash}`
  } catch {
    return href
  }
}

/** og:title only — the plain name stays in <title>. Drops the dash when the tenant has no tagline. */
export const brandTitle = (name?: string | null, tagline?: string | null) => [name, tagline].filter(Boolean).join(' — ')
