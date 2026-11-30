import { z } from 'zod'

const bodySchema = z
  .object({
    language: z.enum(LANGUAGE_OPTIONS),
    /** Publish the finished translation next to a published article; needs the PUBLISH scope. */
    publish: z.boolean().default(false),
    /** Translate again over an existing translation, discarding manual edits to it. */
    replace: z.boolean().default(false),
  })
  .strict()

/**
 * Queues an AI translation and answers 202 at once. It draws on the plan's translation allowance like the
 * editor; with `publish` the finished translation goes live and `translation.published` follows.
 */
export default defineEventHandler(async (event) => {
  const { key } = await requireApiKey(event, 'GENERATE')
  const id = getRouterParam(event, 'id')
  const input = await readValidatedBody(event, bodySchema.parse)
  if (input.publish) requirePublishScope(key)
  const user = await actAsApiKeyMember(event, key)
  await requireTenantScope(event, 'AI_USE', key.clientSiteId)
  await requireTenantScope(event, 'ARTICLE_WRITE', key.clientSiteId)
  setResponseHeader(event, 'X-API-Version', '1')
  if (!id) throw createError({ statusCode: 404, message: 'Article not found', data: { code: 'NOT_FOUND' } })
  const { translate: t } = await useServerI18n(event)

  return withIdempotency(event, key, { id, ...input }, async () => {
    await requireArticleAccess(event, id)
    // `replace` is the caller's explicit intent, so it overwrites whatever version is stored now.
    const existing = input.replace
      ? await prisma.articleTranslation.findFirst({
          where: { articleId: id, clientSiteId: key.clientSiteId, language: input.language },
          select: { updatedAt: true },
        })
      : null
    const { translation } = await requestArticleTranslation(event, {
      user: { ...user, clientSiteId: key.clientSiteId },
      t,
      id,
      body: {
        language: input.language,
        replace: Boolean(existing),
        expectedUpdatedAt: existing ? (existing.updatedAt?.toISOString() ?? null) : undefined,
        background: true,
        publish: input.publish,
      },
    })
    await logApiAction(event, key, 'API_TRANSLATION_REQUESTED', {
      articleId: id,
      translationId: translation.id,
      language: input.language,
    })
    setResponseStatus(event, 202)
    setResponseHeader(event, 'Location', `/api/v1/articles/${id}?language=${input.language}`)
    return {
      data: {
        id: translation.id,
        articleId: id,
        language: translation.language,
        status: translation.status.toLowerCase(),
      },
    }
  })
})
