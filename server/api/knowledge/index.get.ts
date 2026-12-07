export default defineEventHandler(async (event) => {
  const { clientSiteId, db } = await requireKnowledgeAccess(event)
  const [sources, limits, site] = await Promise.all([
    db.knowledgeSource.findMany({
      where: { clientSiteId, deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: KNOWLEDGE_SOURCE_VIEW,
    }),
    knowledgeLimits(clientSiteId),
    db.clientSite.findUnique({ where: { id: clientSiteId }, select: { knowledgeOnly: true } }),
  ])
  return {
    sources,
    limits: { ...limits, maxFileBytes: KNOWLEDGE_LIMITS.maxFileBytes },
    knowledgeOnly: site?.knowledgeOnly ?? false,
  }
})
