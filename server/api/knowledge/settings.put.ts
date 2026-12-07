import { z } from 'zod'

const InputSchema = z.object({ knowledgeOnly: z.boolean() })

/** Whether articles are written only from the knowledge base, without web research (MAP.md, Knowledge). */
export default defineEventHandler(async (event) => {
  const { clientSiteId, db } = await requireKnowledgeAccess(event)
  await requireAiPlan(clientSiteId, 'Knowledge requires an AI plan')
  const { knowledgeOnly } = await readValidatedBody(event, InputSchema.parse)
  await db.clientSite.update({ where: { id: clientSiteId }, data: { knowledgeOnly } })
  return { knowledgeOnly }
})
