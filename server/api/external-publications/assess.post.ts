import { z } from 'zod'
import { aiAllowanceErrorCode } from '~~/shared/utils/aiAllowanceError'
import { throwAiAllowanceMessage } from '~~/server/utils/ai/allowanceError'

export default defineEventHandler(async (event) => {
  const { user, clientSiteId, db } = await requireKnowledgeAccess(event)
  const { clientSiteId: expected } = await readValidatedBody(event, z.object({ clientSiteId: z.string().uuid() }).parse)
  if (expected !== clientSiteId) throw createError({ statusCode: 409, data: { code: 'INVALID_REQUEST' } })
  await requireTenantScope(event, 'AI_USE', clientSiteId)
  await ensureMinAccountAge(event, user.id)
  await requireAiPlan(clientSiteId, 'Keyword plan requires an AI plan')
  const site = await db.clientSite.findUnique({
    where: { id: clientSiteId },
    select: {
      id: true,
      language: true,
      focus: true,
      audience: true,
      keywords: true,
      keywordMarket: true,
      domain: true,
    },
  })
  if (!site) throw createError({ statusCode: 404 })
  const profile = planProfile(site)
  const [publications, clusters] = await Promise.all([
    externalPublicationsFor(clientSiteId, site.language),
    db.keywordCluster.findMany({
      where: { clientSiteId, status: { in: ['OPEN', 'PINNED'] } },
      select: {
        keyword: true,
        volume: true,
        difficulty: true,
        intent: true,
        questions: true,
        aiOverview: true,
        opportunity: true,
      },
      orderBy: { score: 'desc' },
      take: 30,
    }),
  ])
  const candidates = clusters.flatMap(({ opportunity: raw, ...row }) => {
    const opportunity = keywordOpportunity(raw)
    return opportunity?.profile === profile ? [{ ...row, organic: opportunity.organic }] : []
  })
  if (!publications.length || !candidates.length) return { assessed: 0 }
  await limitKnowledgeRequests(event, clientSiteId, 'publication-assess', 3)
  try {
    const assessment = await withAiSpend(clientSiteId, () =>
      assessOpportunities(
        site,
        candidates,
        publications.map((row) => ({ title: row.title, excerpt: row.excerpt, external: true })),
      ),
    )
    const keywords = candidates.map((candidate) => candidate.keyword)
    await saveExternalCoverage(
      clientSiteId,
      publications,
      keywords,
      externalCoverageDecisions(publications, 0, keywords, assessment, profile, new Date()),
      profile,
    )
    return { assessed: candidates.length }
  } catch (error) {
    if (aiAllowanceErrorCode(error)) throwAiAllowanceMessage(error, (await useServerI18n(event)).translate)
    throw error
  }
})
