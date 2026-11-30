import type { H3Event } from 'h3'

import { z } from 'zod'
import { DbNull } from '@zenstackhq/orm'
import { ArticleStatus } from '~~/generated/zenstack/models'

import { reportCrmFirstArticle } from './crm'

/** Series are publicly readable, so the foreign key alone would accept another blog's series. */
const assertTenantSeries = async (
  db: { articleSeries: { count: (args: any) => Promise<number> } },
  clientSiteId: string,
  articleSeriesId: unknown,
) => {
  if (
    typeof articleSeriesId !== 'string' ||
    !(await db.articleSeries.count({ where: { id: articleSeriesId, clientSiteId, deletedAt: null } }))
  )
    throw createError({ statusCode: 400, message: 'Unknown article series', data: { code: 'SERIES_UNKNOWN' } })
}

/** The editor's create. `POST /api/v1/articles` calls it too, as the API key's member. */
export const createArticle = async (event: H3Event, body: Record<string, any>) => {
  const { translate: t } = await useServerI18n(event)
  const { user } = await requireTenantScope(event, 'ARTICLE_WRITE')

  const db = await getEnhancedPrisma(user)
  if (typeof body.title !== 'string' || !body.title.trim())
    throw createError({ statusCode: 400, message: t('common.messages.articleTitleRequired')! })
  if (typeof body.content !== 'string') body.content = ''
  if ((body.status === 'published' || body.releaseAt) && !hasArticleBody(sanitizeHtml(body.content)))
    throw createError({ statusCode: 400, message: t('articles.editor.contentRequired')! })
  if (!body.content.trim()) body.content = '<p></p>'
  const mediaRightsReview = body.mediaRightsReview
  delete body.mediaRightsReview
  body.slug = articleSlug(String(body.slug || body.title || ''))
  if (!body.slug) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  if (
    (body.status === 'published' || body.releaseAt) &&
    !hasTenantScope((await requireTenantMember(event)).membership, 'ARTICLE_PUBLISH')
  )
    throw missingScope('ARTICLE_PUBLISH')

  if (body.releaseAt && new Date(body.releaseAt).getTime() > Date.now()) body.status = 'draft'
  else if (body.status === 'published') body.releaseAt = null

  const coverMedia = await assertTenantMedia(user.clientSiteId!, body.coverMediaId)
  if (!isCoverImageUrl(body.imageUrl, coverMedia))
    throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })

  const requiresPublicationReview = body.status === 'published' || Boolean(body.releaseAt)
  const site = await prisma.clientSite.findUnique({
    where: { id: user.clientSiteId! },
    select: { language: true, publishToWeb: true },
  })
  if (requiresPublicationReview && site?.publishToWeb === false)
    throw createError({ statusCode: 403, message: t('common.errors.publicationChannelDisabled')! })
  const mediaReport = requiresPublicationReview
    ? await requireMediaRightsReview(
        prisma,
        user.clientSiteId!,
        { imageUrl: body.imageUrl, coverMediaId: body.coverMediaId, content: body.content },
        mediaRightsReview,
      )
    : null

  let seriesOrder = 0
  if (body.articleSeriesId) {
    await assertTenantSeries(db, user.clientSiteId!, body.articleSeriesId)
    const lastArticle = await db.article.findFirst({
      where: { articleSeriesId: body.articleSeriesId, clientSiteId: user.clientSiteId },
      orderBy: { seriesOrder: 'desc' },
      select: { seriesOrder: true },
    })
    seriesOrder = (lastArticle?.seriesOrder ?? 0) + 1
  }

  const contentWithIds = stampHeadingIds(await applyMediaAttributions(user.clientSiteId!, body.content))
  const mediaCoverCredit = await coverCreditFromMedia(user.clientSiteId!, body.coverMediaId)
  if (mediaCoverCredit) body.imageCredit = JSON.parse(JSON.stringify(mediaCoverCredit))

  // A full manual generation is written by the configured AI author just like a scheduled one.
  // The signed-in member remains the actor in the audit log; `userId` here is public authorship.
  const aiAuthor = body.aiInvolvement === 'FULL' ? await ensureAiAuthor(user.clientSiteId!) : null

  if (
    body.tags !== undefined &&
    (!Array.isArray(body.tags) || !body.tags.every((id: unknown) => typeof id === 'string'))
  )
    throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  const requestedTagIds = [...new Set((body.tags ?? []) as string[])]
  const validTags = requestedTagIds.length
    ? await db.tag.findMany({
        where: { id: { in: requestedTagIds }, clientSiteId: user.clientSiteId },
        select: { id: true },
      })
    : []
  if (body.aiInvolvement !== 'FULL' && validTags.length !== requestedTagIds.length)
    throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  // Generated tag suggestions are untrusted. An invalid or stale ID must not block the article.
  const tagsRelation = validTags.length
    ? { create: validTags.map(({ id }) => ({ tag: { connect: { id } } })) }
    : undefined

  const parsedLanguage = LanguageSchema.safeParse(body.language ?? site?.language ?? 'en')
  if (!parsedLanguage.success) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  const language = parsedLanguage.data
  const { article, contentWithPolls, eventIds } = await db
    .$transaction(async (tx) => {
      const created = await tx.article.create({
        data: {
          slug: body.slug,
          language,
          title: body.title,
          excerpt: body.excerpt,
          content: sanitizeHtml(contentWithIds),
          imageUrl: body.imageUrl,
          // ZenStack's CREATE policy parser treats a JSON object with `kind` (CoverCredit)
          // as a Kysely operation node. Write the credit through UPDATE in this transaction.
          imageCredit: DbNull,
          status: body.status,
          publishedAt: body.status === 'published' ? new Date() : null,
          aiInvolvement: body.aiInvolvement,
          readingTime: body.readingTime,
          totalWords: body.totalWords,
          savedAmount: body.savedAmount,
          savedTimeMinutes: body.savedTimeMinutes,
          releaseAt: body.releaseAt,
          allowedComments: body.allowedComments,
          sources: body.sources,
          answer: body.answer,
          keyTakeaways: body.keyTakeaways,
          faq: body.faq,
          format: body.format,
          structureVariant: body.structureVariant,
          prompt: body.prompt,
          seriesOrder,
          clientSiteId: user.clientSiteId,
          userId: aiAuthor?.id ?? user.id,
          coverMediaId: body.coverMediaId,
          articleSeriesId: body.articleSeriesId,
          tags: tagsRelation,
        },
      })
      const article =
        body.imageCredit != null
          ? await tx.article.update({ where: { id: created.id }, data: { imageCredit: body.imageCredit } })
          : created
      const contentWithPolls = await syncArticlePolls(
        tx as unknown as Parameters<typeof syncArticlePolls>[0],
        article.id,
        article.content,
      )
      if (contentWithPolls !== article.content)
        await tx.article.update({ where: { id: article.id }, data: { content: sanitizeHtml(contentWithPolls) } })
      // Last statement, so the event commits with the article and the feed's transaction ordering holds.
      const type = article.status === 'published' ? 'ARTICLE_PUBLISHED' : article.releaseAt ? 'ARTICLE_SCHEDULED' : null
      const eventIds = type ? [await recordEvent(tx, articleEvent(type, article))] : []
      return { article, contentWithPolls, eventIds }
    })
    .catch((error) => {
      if (isUniqueViolation(error)) throw createError({ statusCode: 409, message: t('articles.editor.slugConflict')! })
      throw error
    })
  await syncArticleMediaUsages(prisma, {
    clientSiteId: user.clientSiteId!,
    articleId: article.id,
    language,
    imageUrl: article.imageUrl,
    coverMediaId: article.coverMediaId,
    content: contentWithPolls,
  })

  if (article.status === 'published') {
    await syncArticleTranslationQueue(db, article.id, user.clientSiteId)
    await invalidateFeed(user.clientSiteId)
    void announceArticle(article.id, user.clientSiteId!)
    reportCrmFirstArticle({ id: article.id, clientSiteId: user.clientSiteId! }, event)
  }
  await fanOutEvents(eventIds)

  if (mediaReport) {
    await createMediaRightsSnapshot(prisma, {
      articleId: article.id,
      clientSiteId: user.clientSiteId!,
      language,
      report: mediaReport,
      confirmedById: user.id,
    })
  }

  try {
    await logAction({
      action: 'ARTICLE_CREATED',
      userId: user.id,
      clientSiteId: user.clientSiteId,
      ip: getIp(event),
      metadata: { articleId: article.id, title: article.title },
    })
  } catch (error) {
    await reportCaughtError('Article creation audit failed after persistence', error, {
      articleId: article.id,
      clientSiteId: user.clientSiteId,
    })
  }

  return article
}

/** The editor's update. `PATCH /api/v1/articles/:id` calls it too, as the API key's member. */
export const updateArticle = async (
  event: H3Event,
  id: string | undefined,
  input: unknown,
): Promise<{ success: true; editVersion: number }> => {
  const { translate: t } = await useServerI18n(event)
  const { user, membership } = await requireTenantScope(event, 'ARTICLE_WRITE')

  if (!id) throw createError({ statusCode: 400, message: t('common.errors.missing')! })

  const db = await getEnhancedPrisma(user)
  const { expectedVersion, tagIds, ...rawBody } = z
    .object({
      expectedVersion: z.number().int().nonnegative().optional(),
      tagIds: z
        .array(z.string().uuid())
        .max(100)
        .transform((ids) => [...new Set(ids)])
        .optional(),
    })
    .passthrough()
    .parse(input)
  delete rawBody.editVersion
  if ((requiresArticleVersion(rawBody) || tagIds !== undefined) && expectedVersion === undefined)
    throw createError({
      statusCode: 428,
      message: t('articles.editor.history.versionRequired')!,
      data: { code: 'ARTICLE_VERSION_REQUIRED' },
    })
  const mediaRightsReview =
    rawBody.mediaRightsReview === undefined
      ? undefined
      : z.object({ fingerprint: z.string(), acknowledged: z.literal(true) }).parse(rawBody.mediaRightsReview)
  delete rawBody.mediaRightsReview
  // Server-owned: the autopilot writes it, publication clears it.
  delete rawBody.releaseHold
  if (typeof rawBody.title === 'string' && !rawBody.title.trim())
    throw createError({ statusCode: 400, message: t('common.messages.articleTitleRequired')! })
  if (typeof rawBody.content === 'string' && !rawBody.content.trim()) rawBody.content = '<p></p>'
  if (rawBody.imageCredit === null) rawBody.imageCredit = DbNull
  const body = parseBody(ArticleUpdateSchema, rawBody)

  const currentDate = new Date()
  const maxDate = new Date(currentDate.getFullYear() + 100, 11, 31, 23, 59)

  const previousArticle = await db.article.findUnique({
    where: { id },
    select: {
      slug: true,
      editVersion: true,
      status: true,
      publishedAt: true,
      aiInvolvement: true,
      releaseAt: true,
      articleSeriesId: true,
      seriesOrder: true,
      userId: true,
      imageUrl: true,
      coverMediaId: true,
      content: true,
      title: true,
      excerpt: true,
      answer: true,
      keyTakeaways: true,
      faq: true,
      language: true,
      clientSite: { select: { publishToWeb: true } },
    },
  })

  if (!previousArticle) throw createError({ statusCode: 404, message: t('common.errors.articleNotFound')! })
  const retainsCover =
    (body.coverMediaId === undefined || body.coverMediaId === previousArticle.coverMediaId) &&
    (body.imageUrl === undefined || body.imageUrl === previousArticle.imageUrl)
  if (!retainsCover) {
    const coverMedia =
      body.coverMediaId === undefined ? null : await assertTenantMedia(user.clientSiteId!, body.coverMediaId)
    if (!isCoverImageUrl(body.imageUrl, coverMedia))
      throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  }
  const conflict = () =>
    createError({
      statusCode: 409,
      message: t('articles.editor.history.conflict')!,
      data: { code: 'ARTICLE_EDIT_CONFLICT' },
    })
  if (expectedVersion !== undefined && expectedVersion !== previousArticle.editVersion) throw conflict()
  if (body.language !== undefined && body.language !== previousArticle.language)
    throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  delete body.language
  if (body.slug !== undefined) {
    body.slug = articleSlug(body.slug)
    if (!body.slug) throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
  }
  const previousSlug = body.slug !== undefined && body.slug !== previousArticle.slug ? previousArticle.slug : null
  if (previousArticle.userId !== user.id && !hasTenantScope(membership, 'ARTICLE_WRITE_OTHERS'))
    throw createError({ statusCode: 403, message: t('common.errors.articleEditForbidden')! })
  if (previousArticle.status === ArticleStatus.published) {
    if (body.status !== undefined && body.status !== ArticleStatus.published) body.releaseAt = null
    else delete body.releaseAt
  }
  // Whatever readers see is a publishing decision: going live, scheduling, and any change to a live article.
  const affectsLiveArticle =
    previousArticle.status === ArticleStatus.published || body.status === ArticleStatus.published || body.releaseAt
  if (affectsLiveArticle && !hasTenantScope(membership, 'ARTICLE_PUBLISH')) throw missingScope('ARTICLE_PUBLISH')
  if ((body.status === ArticleStatus.published || body.releaseAt) && previousArticle.clientSite?.publishToWeb === false)
    throw createError({ statusCode: 403, message: t('common.errors.publicationChannelDisabled')! })

  const requiresPublicationReview =
    body.status === ArticleStatus.published ||
    Boolean(body.releaseAt) ||
    (body.status === undefined && previousArticle.status === ArticleStatus.published)
  if (requiresPublicationReview && !hasArticleBody(sanitizeHtml(body.content ?? previousArticle.content)))
    throw createError({ statusCode: 400, message: t('articles.editor.contentRequired')! })
  const mediaReport = requiresPublicationReview
    ? await requireMediaRightsReview(
        prisma,
        user.clientSiteId!,
        {
          imageUrl: body.imageUrl === undefined ? previousArticle.imageUrl : body.imageUrl,
          coverMediaId: body.coverMediaId === undefined ? previousArticle.coverMediaId : body.coverMediaId,
          content: body.content === undefined ? previousArticle.content : body.content,
        },
        mediaRightsReview,
        { articleId: id, language: previousArticle.language },
      )
    : null

  if (body.releaseAt) {
    const releaseDate = new Date(body.releaseAt)
    const isUnchanged =
      previousArticle.releaseAt && new Date(previousArticle.releaseAt).getTime() === releaseDate.getTime()

    if (!isUnchanged && (isNaN(releaseDate.getTime()) || releaseDate < currentDate || releaseDate > maxDate)) {
      throw createError({ statusCode: 400, message: t('common.errors.invalidReleaseDate')! })
    }
  }

  if (body.releaseAt && new Date(body.releaseAt).getTime() > currentDate.getTime()) body.status = ArticleStatus.draft
  else if (body.status === ArticleStatus.published) body.releaseAt = null

  let newSeriesOrder = previousArticle.seriesOrder
  if (body.articleSeriesId !== undefined) {
    if (body.articleSeriesId === null) {
      newSeriesOrder = 0
    } else if (body.articleSeriesId !== previousArticle.articleSeriesId) {
      await assertTenantSeries(db, user.clientSiteId!, body.articleSeriesId)
      const lastArticle = await db.article.findFirst({
        where: {
          articleSeriesId: body.articleSeriesId,
          clientSiteId: user.clientSiteId,
        },
        orderBy: { seriesOrder: 'desc' },
        select: { seriesOrder: true },
      })
      newSeriesOrder = (lastArticle?.seriesOrder ?? 0) + 1
    }
  }

  const attributedContent = body.content ? await applyMediaAttributions(user.clientSiteId!, body.content) : body.content
  const content = attributedContent ? stampHeadingIds(attributedContent) : attributedContent
  if (body.coverMediaId !== undefined) {
    const mediaCoverCredit = await coverCreditFromMedia(user.clientSiteId!, body.coverMediaId)
    if (mediaCoverCredit) body.imageCredit = JSON.parse(JSON.stringify(mediaCoverCredit))
  }

  const data: any = {
    ...body,
    seriesOrder: newSeriesOrder,
  }
  if ('releaseAt' in body) {
    data.releaseAt = body.releaseAt ? new Date(body.releaseAt) : null
  }
  if (body.content) data.content = sanitizeHtml(content || '')
  if (previousArticle.status !== ArticleStatus.published && body.status === ArticleStatus.published) {
    data.publishedAt = previousArticle.publishedAt ?? currentDate
  }
  if (previousArticle.aiInvolvement === 'FULL' && data.content && data.content !== previousArticle.content) {
    data.aiInvolvement = 'ASSIST'
  }
  if (body.status === ArticleStatus.published || body.releaseAt) data.releaseHold = DbNull
  // Server-owned: edits before the first publication are not modifications any reader saw.
  delete data.contentUpdatedAt
  const textChanged = changesReaderText(previousArticle, data)
  if (previousArticle.publishedAt && textChanged) data.contentUpdatedAt = currentDate

  // Compare reader text before replacing JSON null with ZenStack's database-null sentinel.
  if (data.faq === null) data.faq = DbNull

  let tagsChanged = false
  const { article, eventIds } = await db
    .$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<
        { editVersion: number }[]
      >`SELECT "editVersion" FROM "Article" WHERE id = ${id} AND "clientSiteId" = ${user.clientSiteId} FOR UPDATE`
      if (!locked || locked.editVersion !== (expectedVersion ?? previousArticle.editVersion)) throw conflict()
      await tx.$queryRaw`SELECT set_config('topiqu.actor_id', ${user.id}, true), set_config('topiqu.actor_name', ${user.name}, true)`
      if (tagIds !== undefined) {
        const validTags = await tx.tag.count({ where: { id: { in: tagIds }, clientSiteId: user.clientSiteId! } })
        if (validTags !== tagIds.length)
          throw createError({ statusCode: 400, message: t('common.errors.invalidRequest')! })
        const existing = await tx.articleTag.findMany({ where: { articleId: id }, select: { tagId: true } })
        if (existing.length !== tagIds.length || existing.some((tag) => !tagIds.includes(tag.tagId))) {
          tagsChanged = true
          await tx.$queryRaw`SELECT set_config('topiqu.tags_changed_article_id', ${id}, true)`
        }
      }
      if (typeof data.content === 'string') {
        data.content = sanitizeHtml(
          await syncArticlePolls(tx as unknown as Parameters<typeof syncArticlePolls>[0], id, data.content),
        )
      }
      const updated = await tx.article.update({ where: { id }, data })
      if (tagIds !== undefined) {
        await tx.articleTag.deleteMany({ where: { articleId: id, tagId: { notIn: tagIds } } })
        if (tagIds.length)
          await tx.articleTag.createMany({
            data: tagIds.map((tagId) => ({ articleId: id, tagId })),
            skipDuplicates: true,
          })
      }
      // Only an address readers could have seen needs to keep working. A live article always wins
      // the lookup, so a stale redirect is harmless until the slug is freed again; then it is re-aimed.
      if (previousSlug && previousArticle.publishedAt)
        await tx.articleSlugRedirect.upsert({
          where: { slug_clientSiteId: { slug: previousSlug, clientSiteId: updated.clientSiteId } },
          create: { slug: previousSlug, articleId: updated.id, clientSiteId: updated.clientSiteId },
          update: { articleId: updated.id },
        })
      const type = articleUpdateEvent(previousArticle, updated)
      const eventIds = type
        ? [
            await recordEvent(
              tx,
              articleEvent(
                type,
                updated,
                type === 'ARTICLE_UPDATED'
                  ? {
                      changes: articleChanges(previousArticle, data, {
                        textChanged,
                        slugChanged: !!previousSlug,
                        tagsChanged,
                      }),
                    }
                  : {},
              ),
            ),
          ]
        : []
      return { article: updated, eventIds }
    })
    .catch((error) => {
      if (isUniqueViolation(error)) throw createError({ statusCode: 409, message: t('articles.editor.slugConflict')! })
      throw error
    })

  const usageArticle = await prisma.article.findFirst({
    where: { id: article.id, clientSiteId: user.clientSiteId! },
    select: { imageUrl: true, coverMediaId: true, content: true, language: true },
  })
  if (usageArticle)
    await syncArticleMediaUsages(prisma, {
      clientSiteId: user.clientSiteId!,
      articleId: article.id,
      language: usageArticle.language,
      imageUrl: usageArticle.imageUrl,
      coverMediaId: usageArticle.coverMediaId,
      content: usageArticle.content,
    })

  if (article.status === ArticleStatus.published) {
    await syncArticleTranslationQueue(db, article.id, user.clientSiteId, { contentChanged: 'content' in data })
  }

  if (mediaReport) {
    await createMediaRightsSnapshot(prisma, {
      articleId: article.id,
      clientSiteId: user.clientSiteId!,
      language: article.language,
      report: mediaReport,
      confirmedById: user.id,
    })
  }

  // Covers publishing, unpublishing and edits to an already-live article. A
  // draft-only edit is not in any listing, so it must not flush the tenant's cache.
  if (article.status === ArticleStatus.published || previousArticle.status === ArticleStatus.published) {
    await invalidateFeed(user.clientSiteId)
  }

  await logAction({
    action: 'ARTICLE_UPDATE',
    userId: user.id,
    clientSiteId: user.clientSiteId,
    ip: getIp(event),
    metadata: {
      articleId: id,
      updatedFields: Object.keys(data),
      previousStatus: previousArticle.status,
      status: article.status,
      previousReleaseAt: previousArticle.releaseAt?.toISOString() ?? null,
      releaseAt: article.releaseAt?.toISOString() ?? null,
    },
  })

  if (article.status === ArticleStatus.published && previousArticle?.status === ArticleStatus.draft) {
    await db.$transaction((tx) => notifyArticlePublished(tx, article))
  }

  const wasPublished = previousArticle.status === ArticleStatus.published
  const isPublished = article.status === ArticleStatus.published
  // After the translation queue: a payload loaded now lists only the translations still published.
  await fanOutEvents(eventIds)
  if (isPublished && !wasPublished) reportCrmFirstArticle(article, event)

  // Tag or cover edits change nothing an engine indexes, so they are not announced.
  if ((wasPublished || isPublished) && (wasPublished !== isPublished || textChanged || previousSlug)) {
    const removedPaths = [
      ...(previousSlug && previousArticle.publishedAt ? [articlePath(article.language, previousSlug)] : []),
      ...(isPublished ? [] : await articlePublicPaths(article.id, article.clientSiteId)),
    ]
    void announceArticle(article.id, article.clientSiteId, removedPaths)
  }

  return { success: true, editVersion: article.editVersion }
}
