import { z } from 'zod'

const bodySchema = z.object({ reason: z.string().trim().max(255).nullable().optional() })

export default defineEventHandler(async (event) => {
  const { translate: t } = await useServerI18n(event)
  const user = await getSessionUser(event)
  const db = await getEnhancedPrisma(user)

  if (!user) throw createError({ statusCode: 401, message: t('common.errors.unauthorized')! })

  const commentId = getRouterParam(event, 'id')
  if (!commentId) throw createError({ statusCode: 400, message: t('common.errors.commentIdRequired')! })

  const comment = await db.comment.findUnique({
    where: { id: commentId },
    select: {
      id: true,
      userId: true,
      content: true,
      articleId: true,
      user: { select: { id: true, language: true, email: true, username: true, allowEmail: true, deletedAt: true } },
      article: { select: { clientSiteId: true } },
    },
  })

  if (!comment) throw createError({ statusCode: 404, message: t('common.errors.commentNotFound')! })

  // The policy hides an article the caller cannot read, so `article` is null on another blog's draft.
  const tenantId = comment.article?.clientSiteId
  const isOwner = comment.userId === user.id
  const isAdmin = user.role === 'admin' && tenantId !== undefined && user.clientSiteId === tenantId

  if (!isOwner && !isAdmin) throw createError({ statusCode: 403, message: t('common.errors.forbidden')! })
  if (!isOwner) await requireTenantScope(event, 'CONTENT_MODERATE', tenantId)

  const { reason } = await readValidatedBody(event, (input) => {
    const parsed = bodySchema.safeParse(input)
    if (!parsed.success) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
    return parsed.data
  })
  const deleteReason = reason?.trim() || t('common.user.violateRules')!

  await db.comment.update({
    where: { id: commentId },
    data: { deletedAt: new Date() },
  })

  if (comment.user.email && isAdmin && !isOwner && comment.user.allowEmail && !comment.user.deletedAt) {
    try {
      await sendEmail({
        event,
        to: comment.user.email,
        template: 'deleteComment',
        data: {
          userName: comment.user.username,
          commentContent: comment.content.slice(0, 50) + (comment.content.length > 50 ? '...' : ''),
          deleteReason,
          logoUrl: 'https://cdn.topiqu.com/app-logo.png',
          unsubscribeUrl: unsubscribeUrl(comment.user),
        },
      })
    } catch (error) {
      await reportCaughtError('Comment deletion email failed after persistence', error, {
        commentId,
        clientSiteId: tenantId,
      })
    }
  }

  return { message: t('common.messages.successGeneral')! }
})
