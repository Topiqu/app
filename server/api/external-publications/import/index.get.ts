import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { clientSiteId } = await requireKnowledgeAccess(event)
  const { clientSiteId: expected } = await getValidatedQuery(event, z.object({ clientSiteId: z.string().uuid() }).parse)
  if (expected !== clientSiteId) throw createError({ statusCode: 409, data: { code: 'INVALID_REQUEST' } })
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  return externalImportView(clientSiteId)
})
