import { z } from 'zod'
import { subDays } from 'date-fns'
import { visibilityPlan } from '~~/shared/utils/aiVisibility'

const querySchema = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) })
const ROWS = 20

/** What the content earned: clicks through to products, and whether AI assistants cite the site. */
export default defineEventHandler(async (event) => {
  const { key } = await requireApiKey(event, 'ANALYTICS')
  const user = await actAsApiKeyMember(event, key)
  await requireTenantScope(event, 'ANALYTICS_READ', key.clientSiteId)
  const { days } = await getValidatedQuery(event, querySchema.parse)
  const db = await getEnhancedPrisma(user)
  const clientSiteId = key.clientSiteId
  const since = subDays(new Date(), days)
  since.setUTCHours(0, 0, 0, 0)
  setResponseHeader(event, 'X-API-Version', '1')

  const [products, articles, prompts, latestRuns] = await Promise.all([
    db.$queryRaw<{ id: string; name: string; clicks: number }[]>`
      SELECT "productId" AS id, (array_agg("productName" ORDER BY "date" DESC))[1] AS name, SUM("count")::int AS clicks
      FROM "ProductClickDaily"
      WHERE "clientSiteId" = ${clientSiteId} AND "date" >= ${since}::date
      GROUP BY "productId" ORDER BY clicks DESC
    `,
    db.$queryRaw<{ id: string; title: string; clicks: number }[]>`
      SELECT a."id", a."title", SUM(c."count")::int AS clicks
      FROM "ProductClickDaily" c JOIN "Article" a ON a."id" = c."articleId"
      WHERE c."clientSiteId" = ${clientSiteId} AND c."date" >= ${since}::date AND a."deletedAt" IS NULL
      GROUP BY a."id", a."title" ORDER BY clicks DESC LIMIT ${ROWS}
    `,
    visibilityPlan(key.plan)
      ? db.aiVisibilityPrompt.findMany({
          where: { clientSiteId, active: true },
          select: { id: true, text: true, language: true, source: true, articleId: true, lastRunAt: true },
          orderBy: { createdAt: 'asc' },
        })
      : [],
    visibilityPlan(key.plan)
      ? db.aiVisibilityRun.findMany({
          where: { clientSiteId, status: 'SUCCEEDED', prompt: { active: true } },
          // DISTINCT ON needs the distinct columns to lead the ORDER BY.
          distinct: ['promptId', 'provider'],
          select: {
            promptId: true,
            provider: true,
            executedAt: true,
            brandMentioned: true,
            citations: { where: { owned: true }, select: { url: true }, orderBy: { position: 'asc' } },
          },
          orderBy: [{ promptId: 'asc' }, { provider: 'asc' }, { executedAt: 'desc' }],
        })
      : [],
  ])
  // As in the app: a removed provider key would otherwise pin its last answer to every question forever.
  const configured = new Set(
    visibilityProviderStatuses()
      .filter((provider) => provider.configured)
      .map((provider) => provider.provider),
  )

  return {
    data: {
      days,
      productClicks: {
        total: products.reduce((sum, product) => sum + product.clicks, 0),
        products: products.slice(0, ROWS),
        articles,
      },
      // Null on a plan without AI visibility monitoring.
      aiVisibility: visibilityPlan(key.plan) && {
        questions: prompts.map((prompt) => ({
          id: prompt.id,
          question: prompt.text,
          language: prompt.language,
          source: prompt.source,
          articleId: prompt.articleId,
          checkedAt: prompt.lastRunAt,
          answers: latestRuns
            .filter((run) => run.promptId === prompt.id && configured.has(run.provider))
            .map((run) => ({
              assistant: run.provider,
              checkedAt: run.executedAt,
              cited: run.citations.length > 0,
              citedUrls: run.citations.map((citation) => citation.url),
              brandMentioned: run.brandMentioned,
            })),
        })),
      },
    },
  }
})
