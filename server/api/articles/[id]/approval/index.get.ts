import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const access = await requireTenantMember(event)
  const { user, membership } = access
  const { id } = await getValidatedRouterParams(event, z.object({ id: z.string().uuid() }).parse)
  const article = await prisma.article.findFirst({
    where: { id, clientSiteId: membership.clientSiteId, deletedAt: null },
    select: {
      id: true,
      title: true,
      excerpt: true,
      imageUrl: true,
      content: true,
      sources: true,
      answer: true,
      keyTakeaways: true,
      faq: true,
      slug: true,
      status: true,
      releaseAt: true,
      editVersion: true,
      userId: true,
      approvals: { select: approvalSelect, orderBy: { editVersion: 'desc' }, take: 1 },
    },
  })
  const notFound = () => createError({ statusCode: 404, data: { code: 'NOT_FOUND' } })
  if (!article) throw notFound()
  const canWrite =
    hasTenantScope(membership, 'ARTICLE_WRITE') &&
    (article.userId === user.id || hasTenantScope(membership, 'ARTICLE_WRITE_OTHERS'))
  const canReview = await canDecideArticleApproval(access)
  const approval = article.approvals[0] ?? null
  if (!canWrite && (!canReview || !approval)) throw notFound()
  const state = articleApprovalState(article, approval)
  // A reviewer-only client does not receive a newer, unsubmitted revision of the article.
  const canRead = canWrite || (canReview && state !== 'STALE' && state !== 'NONE')
  return {
    article: canRead
      ? {
          id: article.id,
          slug: article.slug,
          title: article.title,
          excerpt: article.excerpt,
          blocks: articleBlocks(sanitizeHtml(article.content)).blocks,
          imageUrl: article.imageUrl,
          answer: article.answer,
          keyTakeaways: article.keyTakeaways,
          faq: article.faq,
          sources: article.sources.filter((url) => /^https?:\/\//i.test(url)),
          editVersion: article.editVersion,
          status: article.status,
        }
      : null,
    state,
    request: approval
      ? {
          requestedAt: approval.requestedAt,
          decidedAt: approval.decidedAt,
          note: approval.note,
          editVersion: approval.editVersion,
        }
      : null,
    canEdit: canWrite,
    canRequest: canWrite && article.status === 'draft' && !article.releaseAt && (state === 'NONE' || state === 'STALE'),
    canDecide: canReview && state === 'PENDING' && approval?.requesterId !== user.id,
  }
})
