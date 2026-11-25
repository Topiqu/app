import { z } from 'zod'
const bodySchema = z.object({ scopes: z.array(z.enum(TENANT_SCOPES)).max(TENANT_SCOPES.length) })
export default defineEventHandler(async (event) => {
  const { user, membership } = await requireTenantScope(event, 'MEMBER_CONTROL')
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, bodySchema.parse)
  const target = await prisma.tenantMembership.findFirst({
    where: { id, clientSiteId: membership.clientSiteId, deletedAt: null },
  })
  if (!target) throw createError({ statusCode: 404, message: 'Member not found', data: { code: 'NOT_FOUND' } })
  if (target.role === 'OWNER')
    throw createError({
      statusCode: 403,
      message: 'Owner permissions cannot be changed',
      data: { code: 'OWNER_PERMISSIONS' },
    })
  // The agency sync would overwrite the scopes; they are managed from /admin/agency.
  if (target.billingAccountId)
    throw createError({ statusCode: 409, message: 'Managed by the agency', data: { code: 'AGENCY_MEMBERSHIP' } })
  if (target.id === membership.id && !body.scopes.includes('MEMBER_CONTROL'))
    throw createError({
      statusCode: 400,
      message: 'You cannot remove your own member control permission',
      data: { code: 'OWN_MEMBER_CONTROL' },
    })
  const scopes = [...new Set(body.scopes)]
  const addedScopes = scopes.filter((scope) => !target.scopes.includes(scope))
  const removedScopes = target.scopes.filter((scope) => !scopes.includes(scope))
  if (!addedScopes.length && !removedScopes.length) return { id: target.id, scopes: target.scopes }
  // Member control hands out only what its holder has; otherwise it is a path to every other scope.
  if (membership.role !== 'OWNER' && addedScopes.some((scope) => !membership.scopes.includes(scope)))
    throw createError({
      statusCode: 403,
      message: 'You cannot grant a permission you do not have',
      data: { code: 'PERMISSION_NOT_HELD' },
    })
  const updated = await prisma.tenantMembership.update({
    where: { id },
    data: { scopes },
    select: { id: true, scopes: true },
  })
  await logAction({
    action: 'TENANT_MEMBER_SCOPES_CHANGED',
    userId: user.id,
    clientSiteId: membership.clientSiteId,
    ip: getIp(event),
    metadata: {
      membershipId: id,
      targetUserId: target.userId,
      previousScopes: target.scopes,
      scopes: updated.scopes,
      addedScopes,
      removedScopes,
    },
  })
  return updated
})
