const MAX_RESULTS = 10
const MAX_PAGES = 15
const CONCURRENCY = 4

/**
 * Shops selling the business's own brands: one Google search per brand and one model call to keep the shops, then
 * the page itself decides. A shop that links already is a backlink, one that names the brand without a link is an
 * opportunity.
 */
export const findResellers = async (site: MatchSite & { keywordMarket?: string | null }, owned: string[]) => {
  const brands = site.ownBrands ?? []
  if (!brands.length) return { found: [], opportunities: [], costUsd: 0, searched: 0 }
  const market = keywordLocation(site.language, site.keywordMarket)
  const serps = await Promise.allSettled(
    brands.map((brand) =>
      dataForSeo<{ items: SerpItem[] | null }>(
        '/serp/google/organic/live/advanced',
        {
          keyword: brand,
          location_code: market.serpLocationCode,
          language_code: market.languageCode,
          depth: 20,
        },
        site.id,
      ),
    ),
  )
  if (serps.every((outcome) => outcome.status === 'rejected')) throw (serps[0] as PromiseRejectedResult).reason
  let costUsd = 0
  const searched = serps.flatMap((outcome, index) => {
    if (outcome.status !== 'fulfilled') return []
    costUsd += outcome.value.cost
    const results = otherSiteResults(outcome.value.result?.items, owned, MAX_RESULTS)
    return results.length ? [{ brand: brands[index]!, results }] : []
  })

  // A shop selling two of the brands is one page to read.
  const picks = [
    ...new Map((await resellerPages(site, searched)).map((pick) => [normalizeCitationUrl(pick.url), pick])),
  ].flatMap(([sourceUrl, pick]) => (sourceUrl ? [{ ...pick, sourceUrl }] : []))
  const found: FoundBacklink[] = []
  const opportunities: FoundOpportunity[] = []
  await mapLimit(picks.slice(0, MAX_PAGES), CONCURRENCY, async (pick) => {
    const page = await fetchPage(pick.sourceUrl, owned)
    if (page.status !== 'ok') return
    const sourceDomain = toHostname(new URL(pick.sourceUrl).hostname)
    if (page.links.length) {
      found.push({ sourceUrl: pick.sourceUrl, sourceDomain, link: page.links[0]! })
      return
    }
    if (!mentionsTerm(page.text, pick.brand)) return
    opportunities.push({
      sourceUrl: pick.sourceUrl,
      sourceDomain,
      title: pick.title || page.title,
      contactUrl: page.contactUrl,
      evidence: { brand: pick.brand },
    })
  })
  return { found, opportunities, costUsd, searched: searched.length }
}
