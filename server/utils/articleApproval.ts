import type { TenantAccess } from './tenantMembership'

/** Client decisions must come from a direct blog membership, not an agency's projected seat. */
export const canDecideArticleApproval = async ({ user, membership }: TenantAccess) =>
  hasTenantScope(membership, 'ARTICLE_REVIEW') &&
  Boolean(
    await prisma.tenantMembership.findFirst({
      where: { userId: user.id, clientSiteId: membership.clientSiteId, deletedAt: null, billingAccountId: null },
      select: { id: true },
    }),
  )

export const approvalSelect = {
  editVersion: true,
  status: true,
  requesterId: true,
  requestedAt: true,
  decidedAt: true,
  note: true,
} as const

export const articleApprovalState = (
  article: { editVersion: number; status: string },
  approval: { editVersion: number; status: string } | null,
) =>
  !approval
    ? 'NONE'
    : article.status !== 'draft' || article.editVersion !== approval.editVersion
      ? 'STALE'
      : approval.status
