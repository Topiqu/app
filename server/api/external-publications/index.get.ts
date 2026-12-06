export default defineEventHandler(async (event) => {
  const { clientSiteId, db } = await requireKnowledgeAccess(event)
  const site = await db.clientSite.findUnique({
    where: { id: clientSiteId },
    select: {
      id: true,
      language: true,
      focus: true,
      audience: true,
      keywords: true,
      keywordMarket: true,
      domain: true,
    },
  })
  const profile = site ? planProfile(site) : null
  const publications = await db.externalPublication.findMany({
    where: { clientSiteId },
    select: { id: true, url: true, title: true, language: true, fetchedAt: true, coverage: true },
    orderBy: { fetchedAt: 'desc' },
    take: EXTERNAL_PUBLICATION_LIMIT,
  })
  return publications.map(({ coverage, ...publication }) => ({
    ...publication,
    coverage: readExternalCoverage(coverage).filter(
      (entry) => entry.profile === profile && publication.language === site?.language,
    ),
  }))
})
