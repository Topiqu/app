import type { H3Event } from 'h3'

/** The editor's delete. `DELETE /api/v1/articles/:id` calls it too, as the API key's member. */
export const deleteArticle = async (event: H3Event, id: string | undefined) => {
  const { translate: t } = await useServerI18n(event)
  const { user, membership } = await requireTenantScope(event, 'ARTICLE_WRITE')
  if (!id) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })

  const db = await getEnhancedPrisma(user)
  const article = await db.article.findUnique({ where: { id }, select: { userId: true, status: true } })
  if (!article) throw createError({ statusCode: 404, message: t('common.errors.articleNotFound')! })
  if (article.userId !== user.id && !hasTenantScope(membership, 'ARTICLE_WRITE_OTHERS'))
    throw createError({ statusCode: 403, message: t('common.errors.articleEditForbidden')! })
  // Deleting a live article takes it off the site, which is a publishing decision.
  if (article.status === 'published' && !hasTenantScope(membership, 'ARTICLE_PUBLISH'))
    throw missingScope('ARTICLE_PUBLISH')
  // Read first: translations cascade away with the article.
  const removedPaths = await articlePublicPaths(id, user.clientSiteId!)
  const { deleted, eventIds } = await db.$transaction(async (tx) => {
    const deleted = await tx.article.delete({ where: { id } })
    // A deleted row is gone by delivery time, so the event carries the identity the receiver needs. A draft that
    // was scheduled or held was announced too, so its end is; an unpublished slug is nobody's business.
    const announced = deleted.status === 'published' || !!deleted.releaseAt || !!deleted.releaseHold
    const identity = deleted.status === 'published' ? deleted : { ...deleted, slug: null }
    const eventIds = announced ? [await recordEvent(tx, articleEvent('ARTICLE_DELETED', identity))] : []
    return { deleted, eventIds }
  })
  try {
    await logAction({
      action: 'ARTICLE_DELETED',
      userId: user.id,
      clientSiteId: deleted.clientSiteId,
      ip: getIp(event),
      metadata: { articleId: id, title: deleted.title, status: deleted.status },
    })
  } catch (error) {
    await reportCaughtError('Article deletion audit logging failed', error, {
      articleId: id,
      clientSiteId: deleted.clientSiteId,
    }).catch(() => undefined)
  }
  if (deleted.status === 'published') {
    await invalidateFeed(deleted.clientSiteId)
  }
  await fanOutEvents(eventIds)
  void announceArticle(deleted.id, deleted.clientSiteId, removedPaths)
  return { success: true }
}
