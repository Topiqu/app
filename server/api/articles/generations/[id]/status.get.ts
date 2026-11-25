export default defineEventHandler(async (event) => {
  const { user } = await requireTenantScope(event, 'ARTICLE_WRITE')
  const id = getRouterParam(event, 'id')
  if (!id)
    throw createError({ statusCode: 400, message: 'Missing generation session id', data: { code: 'INVALID_REQUEST' } })
  const session = await prisma.articleGenerationSession.findFirst({
    where: { id, userId: user.id, clientSiteId: user.clientSiteId! },
    select: { status: true, recoverableSnapshot: true },
  })
  if (!session)
    throw createError({ statusCode: 404, message: 'Generation session not found', data: { code: 'NOT_FOUND' } })
  return session
})
