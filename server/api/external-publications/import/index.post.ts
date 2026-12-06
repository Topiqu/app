import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { clientSiteId } = await requireKnowledgeAccess(event)
  const body = await readValidatedBody(
    event,
    z.object({
      clientSiteId: z.string().uuid(),
      language: z.enum(LANGUAGE_OPTIONS),
      urls: z.array(z.string().url().max(2048)).min(1).max(EXTERNAL_PUBLICATION_LIMIT),
    }).parse,
  )
  if (body.clientSiteId !== clientSiteId) throw createError({ statusCode: 409, data: { code: 'INVALID_REQUEST' } })
  const { urls, invalid } = parseExternalPublicationUrls(body.urls.join('\n'))
  if (invalid.length || !urls.length) throw createError({ statusCode: 400, data: { code: 'INVALID_REQUEST' } })
  await requireAiPlan(clientSiteId, 'Keyword plan requires an AI plan')
  await limitKnowledgeRequests(event, clientSiteId, 'publication-bulk', 5)
  const job = await enqueueExternalImport(clientSiteId, body.language, urls)
  kickExternalImport(job.id)
  return job
})
