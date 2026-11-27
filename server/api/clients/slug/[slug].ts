export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, 'slug')

  if (!slug) {
    throw createError({ statusCode: 400, message: 'Neplatný požadavek', data: { code: 'INVALID_REQUEST' } })
  }

  const clientSite = await prisma.clientSite.findFirst({
    where: {
      deletedAt: null,
      ...(process.env.NODE_ENV === 'production' ? { domain: slug } : { OR: [{ domain: slug }, { name: slug }] }),
    },
    select: { ...publicClientSiteSelect, ...searchTrustSelect },
  })

  if (!clientSite) {
    throw createError({ statusCode: 404, message: 'Blog nenalezen', data: { code: 'NOT_FOUND' } })
  }

  if (process.env.NODE_ENV === 'production' && !clientSite.domainVerified && !isManagedDomain(clientSite.domain)) {
    throw createError({ statusCode: 404, message: 'Blog nenalezen', data: { code: 'NOT_FOUND' } })
  }

  // The trust inputs are private; pages get only the verdict.
  const {
    createdAt: _createdAt,
    firstPaidAt: _firstPaidAt,
    billingAccountId: _billingAccountId,
    billingPlan: _billingPlan,
    ...site
  } = clientSite
  return {
    ...site,
    searchTrusted: isSearchTrusted(clientSite),
    widgets: publicWidgets(clientSite.widgets, clientSite),
  }
})
