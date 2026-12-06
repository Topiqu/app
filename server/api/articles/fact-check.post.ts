import { z } from 'zod'
import { aiAllowanceErrorCode } from '~~/shared/utils/aiAllowanceError'
import { throwAiAllowanceMessage } from '~~/server/utils/ai/allowanceError'

export default defineEventHandler(async (event) => {
  const { translate: t } = await useServerI18n(event)
  const user = await requireUser(event, { minRole: 'admin', clientSite: true })
  const { membership } = await requireTenantScope(event, 'AI_USE', user.clientSiteId)
  await ensureMinAccountAge(event, user.id)
  await requireAiPlan(user.clientSiteId, t('common.errors.featureNotInPlan')!)
  if (!useRuntimeConfig().anthropic.apiKey)
    throw createError({
      statusCode: 503,
      message: 'AI service is not configured',
      data: { code: 'AI_NOT_CONFIGURED' },
    })

  const allowed = await consumeRateLimit(`fact-check:${user.clientSiteId}:${user.id}`, 10, 10 * 60)
  if (!allowed)
    throw createError({ statusCode: 429, message: t('common.errors.tooManyRequests') || 'Too many requests' })

  const { revision, ...submitted } = await readValidatedBody(
    event,
    z.object({
      title: z.string().trim().max(255),
      excerpt: z.string().max(1_000).nullable(),
      content: z.string().min(1).max(FACT_CHECK_LIMITS.maxArticleCharacters),
      sources: z.array(z.string().max(2_048)).max(FACT_CHECK_LIMITS.maxSources),
      language: z.enum(LANGUAGE_OPTIONS),
      revision: z.object({ articleId: z.string().uuid(), editVersion: z.number().int().nonnegative() }).optional(),
    }).parse,
  )
  const savedInput = revision ? await savedFactCheckInput(event, revision, submitted) : null
  const input = savedInput ?? submitted
  const sources = input.sources.map((source) => source.trim()).filter(Boolean)
  const inspected = await inspectFactCheckSources(sources)

  let checked: Awaited<ReturnType<typeof runArticleFactCheck>>
  try {
    checked = await withAiSpend(user.clientSiteId, async () => {
      // Knowledge can contain private business data. Only members who can access its management
      // view may receive its evidence excerpts. Other editors retain the public-source check.
      const knowledge = hasTenantScope(membership, 'TENANT_SETTINGS')
        ? await retrieveKnowledge(
            user.clientSiteId,
            [input.title, input.excerpt, htmlToText(input.content).slice(0, 1500)].filter(Boolean).join('\n'),
            {
              track: false,
              language: input.language,
              includeEvidence: true,
            },
          )
        : null
      const combined = limitFactCheckSources([
        ...inspected,
        ...(knowledge?.evidence ?? []).map((source, index) => ({ ...source, index: sources.length + index })),
      ])
      const checked = await runArticleFactCheck({ ...input, sources }, combined)
      return {
        ...checked,
        usage: { ...checked.usage, totalTokens: (checked.usage.totalTokens ?? 0) + (knowledge?.tokens ?? 0) },
      }
    })
  } catch (error) {
    if (aiAllowanceErrorCode(error)) throwAiAllowanceMessage(error, t)
    console.error('Article fact-check provider failed', error)
    throw createError({ statusCode: 503, message: 'AI service is temporarily unavailable' })
  }
  const { result, usage } = checked
  await recordAiUsage(
    user.clientSiteId,
    usage.totalTokens ?? 0,
    'ARTICLE_FACT_CHECK',
    { claimCount: result.counts.total, sourceCount: sources.length, usage },
    event,
    user.id,
  )
  const saved =
    revision && savedInput
      ? await saveFactCheckReport(user.clientSiteId, revision, result).catch(async (error: unknown) => {
          await reportCaughtError('Fact-check evidence could not be saved', error, {
            clientSiteId: user.clientSiteId,
            articleId: revision.articleId,
          })
          return null
        })
      : null
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  return { ...result, saved }
})
