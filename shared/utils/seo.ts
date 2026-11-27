import { isManagedDomain } from './domain'

/** BASIC has no description, no structured data, and `noindex` on tag/author pages. */
export const hasSeoPlan = (plan: string | null | undefined) => !!plan && plan !== 'BASIC'

// The customer's own site carries the indexable copy; this blog then stays out of search and feeds.
export const hasExternalContentHome = (site: { contentHome?: string | null } | null | undefined) =>
  site?.contentHome === 'EXTERNAL'

/** How long a blog on a free Topiqu subdomain stays out of search unless someone pays for it. */
export const SUBDOMAIN_TRUST_DAYS = 30

export const searchTrustSelect = {
  domain: true,
  plan: true,
  createdAt: true,
  firstPaidAt: true,
  billingAccountId: true,
  billingPlan: true,
} as const

type SearchTrustSite = {
  domain?: string | null
  plan?: string | null
  createdAt?: Date | string | null
  firstPaidAt?: Date | string | null
  billingAccountId?: string | null
  billingPlan?: string | null
}

// Spam lands on free subdomains, so they earn indexing by age or payment; a trial is neither.
// A custom domain already required payment to connect.
export const isSearchTrusted = (site: SearchTrustSite | null | undefined, now = new Date()) => {
  if (!site?.domain || !isManagedDomain(site.domain)) return true
  if (site.firstPaidAt || site.billingAccountId || site.billingPlan === 'PERMANENT' || site.plan === 'CUSTOM')
    return true
  const createdAt = site.createdAt ? new Date(site.createdAt).getTime() : Number.NaN
  return now.getTime() - createdAt >= SUBDOMAIN_TRUST_DAYS * 86_400_000
}

/** For server code, which has the trust inputs at hand. */
export const isOutOfSearch = (site: (SearchTrustSite & { contentHome?: string | null }) | null | undefined) =>
  hasExternalContentHome(site) || !isSearchTrusted(site)

/** Pages read the server's verdict (`searchTrusted`), because its inputs stay private. */
export const isHiddenFromSearch = (
  site: { contentHome?: string | null; searchTrusted?: boolean | null } | null | undefined,
) => hasExternalContentHome(site) || site?.searchTrusted === false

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
