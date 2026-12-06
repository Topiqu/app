import { z } from 'zod'

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('request'), editVersion: z.number().int().nonnegative() }),
  z.object({ action: z.literal('approve'), editVersion: z.number().int().nonnegative() }),
  z.object({
    action: z.literal('return'),
    editVersion: z.number().int().nonnegative(),
    note: z.string().trim().min(1).max(2000),
  }),
])

export default defineEventHandler(async (event) => {
  const access = await requireTenantMember(event)
  const { user, membership } = access
  const { id } = await getValidatedRouterParams(event, z.object({ id: z.string().uuid() }).parse)
  const input = await readValidatedBody(event, bodySchema.parse)
  const conflict = () => createError({ statusCode: 409, data: { code: 'ARTICLE_EDIT_CONFLICT' } })
  if (input.action === 'request') await requireTenantScope(event, 'ARTICLE_WRITE')
  else if (!(await canDecideArticleApproval(access))) throw missingScope('ARTICLE_REVIEW')
  return prisma.$transaction(async (tx) => {
    // Same row lock as article writes: an edit and a decision cannot approve the wrong version.
    const [article] = await tx.$queryRaw<
      {
        editVersion: number
        userId: string
        status: string
        releaseAt: Date | null
      }[]
    >`SELECT "editVersion", "userId", status, "releaseAt" FROM "Article"
      WHERE id = ${id} AND "clientSiteId" = ${membership.clientSiteId} AND "deletedAt" IS NULL FOR UPDATE`
    if (!article) throw createError({ statusCode: 404, data: { code: 'NOT_FOUND' } })
    if (article.status !== 'draft' || article.releaseAt || article.editVersion !== input.editVersion) throw conflict()
    const where = { articleId_editVersion: { articleId: id, editVersion: input.editVersion } }
    const approval = await tx.articleApproval.findUnique({ where, select: { status: true, requesterId: true } })
    if (input.action === 'request') {
      if (article.userId !== user.id && !hasTenantScope(membership, 'ARTICLE_WRITE_OTHERS'))
        throw missingScope('ARTICLE_WRITE_OTHERS')
      if (approval) throw conflict()
      await tx.articleApproval.create({ data: { articleId: id, editVersion: input.editVersion, requesterId: user.id } })
    } else {
      if (!approval || approval.status !== 'PENDING' || approval.requesterId === user.id) throw conflict()
      await tx.articleApproval.update({
        where,
        data: {
          status: input.action === 'approve' ? 'APPROVED' : 'RETURNED',
          reviewerId: user.id,
          decidedAt: new Date(),
          note: input.action === 'return' ? input.note : null,
        },
      })
    }
    return { success: true }
  })
})
