import type { SearchTrustSite } from '~~/shared/utils/seo'

import { hasExternalContentHome, isSearchTrusted, searchTrustBasis } from '~~/shared/utils/seo'

/** `isSearchTrusted`, counting live articles only for an aged free subdomain blog that needs them. */
export const resolveSearchTrust = async (site: SearchTrustSite & { id: string }, now = new Date()) => {
  if (searchTrustBasis(site, now) !== 'ARTICLES') return isSearchTrusted(site, now)
  const publishedArticles = await prisma.article.count({ where: { clientSiteId: site.id, ...publicArticleWhere(now) } })
  return isSearchTrusted({ ...site, publishedArticles }, now)
}

/** Sitemap, LLM and markdown copies are withheld for an external home or an untrusted blog. */
export const isOutOfSearch = async (site: SearchTrustSite & { id: string; contentHome?: string | null }) =>
  hasExternalContentHome(site) || !(await resolveSearchTrust(site))
