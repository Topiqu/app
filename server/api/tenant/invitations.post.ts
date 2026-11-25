import { z } from 'zod'

const bodySchema = z.object({ email: z.email(), scopes: z.array(z.enum(TENANT_SCOPES)).max(TENANT_SCOPES.length) })

export default defineEventHandler(async (event) => {
  const { user, membership } = await requireTenantScope(event, 'MEMBER_CONTROL')
  const body = await readValidatedBody(event, bodySchema.parse)
  if (membership.role !== 'OWNER' && body.scopes.some((scope) => !membership.scopes.includes(scope)))
    throw createError({
      statusCode: 403,
      message: 'You cannot grant a permission you do not have',
      data: { code: 'PERMISSION_NOT_HELD' },
    })
  const email = invitationEmail(body.email)
  const token = invitationToken()
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  await prisma.$transaction(async (tx) => {
    await requireTeamSeatCapacity(tx, membership.clientSiteId, { email })
    const existingUser = await tx.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
      select: { id: true },
    })
    if (
      existingUser &&
      (await tx.tenantMembership.findUnique({
        where: {
          clientSiteId_userId: { clientSiteId: membership.clientSiteId, userId: existingUser.id },
          deletedAt: null,
        },
      }))
    )
      throw createError({ statusCode: 409, message: 'User is already a member', data: { code: 'ALREADY_MEMBER' } })
    await tx.tenantInvitation.updateMany({
      where: { clientSiteId: membership.clientSiteId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    })
    await tx.tenantInvitation.create({
      data: {
        clientSiteId: membership.clientSiteId,
        email,
        scopes: [...new Set(body.scopes)],
        tokenHash: invitationTokenHash(token),
        invitedById: user.id,
        expiresAt,
      },
    })
  })
  await logAction({
    action: 'TENANT_INVITATION_CREATED',
    userId: user.id,
    clientSiteId: membership.clientSiteId,
    ip: getIp(event),
    metadata: { email, scopes: body.scopes, expiresAt: expiresAt.toISOString() },
  })
  const tenant = await getTenantInvitationProfile(membership.clientSiteId)
  await sendEmail({
    event,
    to: email,
    template: 'tenantInvitation',
    data: {
      tenantName: tenant.name,
      inviterName: user.name,
      invitationUrl: invitationUrl(event, token, tenant.language),
      tenantLogoUrl: tenant.logoUrl ?? '',
      tenantDescription: tenant.description || tenant.focus || tenant.domain,
      followerCount: tenant.followerCount.toLocaleString(tenant.language),
      tenantDomain: tenant.domain,
      scopeCount: String(body.scopes.length),
      expirationDays: '7',
    },
    lang: tenant.language,
  })
  return { expiresAt }
})
