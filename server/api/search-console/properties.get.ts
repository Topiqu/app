export default defineEventHandler(async (event) => {
  const user = await requireUser(event, { role: ['admin', 'superadmin'], clientSite: true })
  if (user.role !== 'superadmin') await requireTenantScope(event, 'INTEGRATION_CONTROL', user.clientSiteId)
  if (!(await hasActiveFeature(prisma, user.clientSiteId!, 'SEARCH_CONSOLE')))
    throw createError({
      statusCode: 403,
      message: 'Search Console requires PRO',
      data: { code: 'PLAN_UPGRADE_REQUIRED' },
    })
  const connection = await prisma.searchConsoleConnection.findUnique({
    where: { clientSiteId: user.clientSiteId! },
    omit: { encryptedRefreshToken: false },
  })
  if (!connection)
    throw createError({
      statusCode: 404,
      message: 'Search Console is not connected',
      data: { code: 'SEARCH_CONSOLE_NOT_CONNECTED' },
    })
  const accessToken = await refreshSearchConsoleAccess(decryptSearchConsoleToken(connection.encryptedRefreshToken))
  return listSearchConsoleSites(accessToken)
})
