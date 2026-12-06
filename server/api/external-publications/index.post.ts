import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { clientSiteId, db } = await requireKnowledgeAccess(event)
  await requireAiPlan(clientSiteId, 'Keyword plan requires an AI plan')
  await limitKnowledgeRequests(event, clientSiteId, 'publication-import', EXTERNAL_PUBLICATION_LIMIT)
  const input = await readValidatedBody(
    event,
    z.object({
      url: z.string().url().max(2048),
      language: z.enum(LANGUAGE_OPTIONS),
    }).parse,
  )
  let page
  try {
    page = await extractExternalPublication(input.url)
  } catch (error) {
    if ((error as { statusCode?: number })?.statusCode === 422) throw error
    throw await knowledgeExtractFailure(event, error)
  }
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ClientSite" WHERE id = ${clientSiteId} FOR UPDATE`
    return storeExternalPublication(tx, clientSiteId, input.language, page)
  })
})
