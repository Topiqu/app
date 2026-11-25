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
    select: publicClientSiteSelect,
  })

  if (!clientSite) {
    throw createError({ statusCode: 404, message: 'Blog nenalezen', data: { code: 'NOT_FOUND' } })
  }

  if (process.env.NODE_ENV === 'production' && !clientSite.domainVerified && !isManagedDomain(clientSite.domain)) {
    throw createError({ statusCode: 404, message: 'Blog nenalezen', data: { code: 'NOT_FOUND' } })
  }

  return { ...clientSite, widgets: publicWidgets(clientSite.widgets, clientSite) }
})
