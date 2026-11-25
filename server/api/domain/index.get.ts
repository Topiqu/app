import { canConnectCustomDomain, domainBillingSelect } from '../../utils/domains/billing'

export default defineEventHandler(async (event) => {
  const { db, clientSiteId } = await requireDomainAccess(event)
  const site = await db.clientSite.findUnique({
    where: { id: clientSiteId },
    select: {
      ...domainBillingSelect,
      domain: true,
      pendingDomain: true,
      pendingDomainToken: true,
      domainVerificationToken: true,
    },
  })
  if (!site) throw createError({ statusCode: 404, message: 'Client site not found', data: { code: 'NOT_FOUND' } })
  const connections = await db.domainConnection.findMany({
    where: { clientSiteId, state: { not: 'DISCONNECTED' } },
    select: { ...domainConnectionPublicSelect, challenge: true },
    orderBy: { createdAt: 'desc' },
    take: 20,
  })

  return {
    domain: site.domain,
    connections: connections.map(({ challenge, ...connection }) => ({
      ...connection,
      dns: domainDnsRecords(connection.host, challenge),
    })),
    currentVerification: site.domainVerificationToken
      ? domainDnsRecords(site.domain, site.domainVerificationToken)
      : null,
    canUseCustomDomain: site.plan !== 'BASIC',
    canConnectCustomDomain: await canConnectCustomDomain(site),
    pending:
      site.pendingDomain && site.pendingDomainToken
        ? domainDnsRecords(site.pendingDomain, site.pendingDomainToken)
        : null,
  }
})
