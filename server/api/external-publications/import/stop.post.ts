import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { clientSiteId } = await requireKnowledgeAccess(event)
  const body = await readValidatedBody(
    event,
    z.object({ clientSiteId: z.string().uuid(), id: z.string().uuid() }).parse,
  )
  if (body.clientSiteId !== clientSiteId) throw createError({ statusCode: 409, data: { code: 'INVALID_REQUEST' } })
  return stopExternalImport(clientSiteId, body.id)
})
