const SUGGESTIONS = 20

/** The tenant's own brands, and the brands in its product feed to pick them from. */
export default defineEventHandler(async (event) => {
  const { clientSiteId, db } = await requireKnowledgeAccess(event)
  const [site, rows] = await Promise.all([
    db.clientSite.findUnique({ where: { id: clientSiteId }, select: { plan: true, ownBrands: true } }),
    db.knowledgeProduct.groupBy({
      by: ['brand'],
      where: { clientSiteId, brand: { not: null } },
      _count: { brand: true },
    }),
  ])
  return {
    allowed: backlinkAllowance(site?.plan).kinds.includes('RESELLER'),
    brands: site?.ownBrands ?? [],
    suggestions: rows
      .flatMap((row) => (row.brand?.trim() ? [{ brand: row.brand.trim(), products: row._count.brand }] : []))
      .sort((a, b) => b.products - a.products || a.brand.localeCompare(b.brand))
      .slice(0, SUGGESTIONS),
  }
})
