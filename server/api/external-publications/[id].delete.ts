import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { clientSiteId, db } = await requireKnowledgeAccess(event)
  const { id } = await getValidatedRouterParams(event, z.object({ id: z.string().uuid() }).parse)
  const result = await db.externalPublication.deleteMany({ where: { id, clientSiteId } })
  if (!result.count) throw createError({ statusCode: 404, data: { code: 'NOT_FOUND' } })
  return { success: true }
})
