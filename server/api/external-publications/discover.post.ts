import { z } from 'zod'

export default defineEventHandler(async (event) => {
  const { clientSiteId } = await requireKnowledgeAccess(event)
  await requireAiPlan(clientSiteId, 'Keyword plan requires an AI plan')
  await limitKnowledgeRequests(event, clientSiteId, 'publication-discovery', 10)
  const { url } = await readValidatedBody(event, z.object({ url: z.string().url().max(2048) }).parse)
  try {
    return { urls: await discoverSitemapPages(await assertCitableUrl(url)) }
  } catch (error) {
    throw await knowledgeExtractFailure(event, error)
  }
})
