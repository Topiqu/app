import type { H3Event } from 'h3'
import type { Language } from '~~/generated/zenstack/models'

import { z } from 'zod'
import { createHash } from 'node:crypto'
import { faqEntriesSchema } from '~~/shared/utils/articleFaq'

/** Lists stay light: the body and the summary, takeaways and FAQ that go with it come with the detail. */
export const externalArticleSummaryV1Select = {
  ...externalArticleSelect,
  content: false,
  answer: false,
  keyTakeaways: false,
  faq: false,
  imageCredit: false,
  sources: false,
  allowedComments: false,
} as const

export const externalArticleDetailV1Select = externalArticleSelect

type ExternalArticleV1 = {
  createdAt: Date
  updatedAt: Date | null
  publishedAt: Date | null
  tags: { tag: unknown }[]
  translations: ({ translatedAt: Date | null } & Record<string, unknown>)[]
} & Record<string, unknown>

export const serializeExternalArticleV1 = <T extends ExternalArticleV1>(
  article: T,
  primaryLanguage: string,
  domain?: string,
) => {
  const { tags, translations, createdAt, updatedAt, publishedAt, ...rest } = article
  const language = ('language' in rest ? rest.language : primaryLanguage) as string

  return {
    ...rest,
    language,
    ...(domain && typeof rest.slug === 'string' ? { url: externalArticleUrl(domain, language, rest.slug) } : {}),
    createdAt: createdAt.toISOString(),
    updatedAt: (updatedAt ?? createdAt).toISOString(),
    publishedAt: publishedAt?.toISOString() ?? null,
    tags: tags.map(({ tag }) => tag),
    availableTranslations: translations.map(({ translatedAt, ...translation }) => ({
      ...translation,
      translatedAt: translatedAt?.toISOString() ?? null,
    })),
  }
}

/** Any status: a key that can write must be able to read back its drafts. */
export const externalOwnedArticleV1Select = {
  ...externalArticleDetailV1Select,
  status: true,
  editVersion: true,
  releaseAt: true,
} as const

type ArticleV1Site = PortableSite & { domain: string }

const notFound = (message: string) => createError({ statusCode: 404, message, data: { code: 'NOT_FOUND' } })

/** A translation of the article: published ones for any key, every status for a key that can write. */
const loadTranslationV1 = async (
  db: Pick<DatabaseClient, 'articleTranslation'>,
  clientSiteId: string,
  articleId: string,
  language: string,
  owned: boolean,
) => {
  const translation = await db.articleTranslation.findFirst({
    where: { articleId, clientSiteId, language: language as Language, ...(owned ? {} : { status: 'PUBLISHED' }) },
    select: externalTranslationSelect,
  })
  if (!translation) throw notFound('Translation not found')
  return translation
}

/**
 * Any status, for a key that can write; `view.language` reads a translation of it. Without `view` (the answer to
 * a write) the body is the stored one.
 */
export const loadOwnedArticleV1 = async (
  clientSiteId: string,
  id: string,
  view: { site: ArticleV1Site; format?: ExternalFormat; language?: string },
  db: Pick<DatabaseClient, 'article' | 'articleTranslation'> = prisma,
) => {
  const article = await db.article.findFirst({
    where: { id, clientSiteId, deletedAt: null },
    select: externalOwnedArticleV1Select,
  })
  if (!article) return null
  const { status, editVersion, releaseAt, ...source } = article
  const translation =
    view.language && view.language !== source.language
      ? await loadTranslationV1(db, clientSiteId, id, view.language, true)
      : null
  const rest = translation ? localizeExternalArticle(source, translation) : source
  const content = view.format ? await externalArticleContent(rest, view.site, view.format) : rest.content
  return {
    ...serializeExternalArticleV1(withRevision({ ...rest, content }), rest.language, view.site.domain),
    status,
    editVersion,
    releaseAt: releaseAt?.toISOString() ?? null,
    ...(translation ? { translationStatus: translation.status } : {}),
  }
}

/** A published article, or its published translation with `language`. */
export const loadPublishedArticleV1 = async (
  clientSiteId: string,
  id: string,
  view: { site: ArticleV1Site; format: ExternalFormat; language?: string },
) => {
  const article = await prisma.article.findFirst({
    where: { id, clientSiteId, ...publicArticleWhere() },
    select: externalArticleDetailV1Select,
  })
  if (!article) throw notFound('Article not found')
  const localized =
    view.language && view.language !== article.language
      ? localizeExternalArticle(article, await loadTranslationV1(prisma, clientSiteId, id, view.language, false))
      : article
  return serializeExternalArticleV1(
    await presentExternalArticle(localized, view.site, view.format),
    localized.language,
    view.site.domain,
  )
}

/**
 * A strong ETag over the response: `revision` covers the article in this format and language; the suffix covers
 * what it leaves out (the address, and the status fields a key that can write also sees). A match answers 304.
 */
export const conditionalArticleResponse = <
  T extends { revision: string; url?: string; status?: string; editVersion?: number; translationStatus?: string },
>(
  event: H3Event,
  data: T,
) => {
  const rest = [data.url, data.status, data.editVersion, data.translationStatus].map((value) => value ?? '').join('|')
  const etag = `"${data.revision}-${createHash('sha256').update(rest).digest('base64url').slice(0, 16)}"`
  setResponseHeader(event, 'ETag', etag)
  const match = getHeader(event, 'if-none-match')
  if (match && match.split(',').some((value) => value.trim().replace(/^W\//, '') === etag)) {
    setResponseStatus(event, 304)
    return null
  }
  return { data }
}

/** `coverMediaId` picks a cover from the site's media library: the URL and credit come from the asset. */
export const coverFromMedia = async (clientSiteId: string, coverMediaId: string | null | undefined) => {
  if (coverMediaId === undefined) return {}
  if (coverMediaId === null) return { coverMediaId: null, imageUrl: null, imageCredit: null }
  const asset = await assertTenantMedia(clientSiteId, coverMediaId)
  return { coverMediaId, imageUrl: asset!.deliveryUrl || asset!.url }
}

const mediaRightsReview = z.object({ fingerprint: z.string().min(1).max(200), acknowledged: z.literal(true) })
const tagSlugs = z.array(z.string().trim().min(1).max(64)).max(30)
const articleFields = {
  title: z.string().trim().min(1).max(255),
  content: z.string().max(500_000),
  excerpt: z.string().max(1000).nullable(),
  slug: z.string().trim().min(1).max(100),
  tags: tagSlugs,
  status: z.enum(['draft', 'published']),
  releaseAt: z.iso.datetime({ offset: true }).nullable(),
  allowedComments: z.boolean(),
  coverMediaId: z.string().trim().min(1).max(64).nullable(),
  mediaRightsReview,
  // The parts around the body, with the limits the editor and translations keep. null or [] removes one.
  answer: z.string().trim().max(600).nullable(),
  keyTakeaways: z.array(z.string().trim().min(1).max(1000)).max(20),
  faq: faqEntriesSchema.nullable(),
  // Rendered as links under the article, so only http(s).
  sources: z.array(z.url({ protocol: /^https?$/ }).max(2048)).max(30),
}

export const apiArticleCreateSchema = z
  .object({
    ...articleFields,
    content: articleFields.content.default(''),
    status: articleFields.status.default('draft'),
    language: z.enum(LANGUAGE_OPTIONS),
  })
  .partial({
    excerpt: true,
    slug: true,
    tags: true,
    releaseAt: true,
    allowedComments: true,
    coverMediaId: true,
    mediaRightsReview: true,
    answer: true,
    keyTakeaways: true,
    faq: true,
    sources: true,
  })
  .partial({ language: true })
  .strict()

export const apiArticleUpdateSchema = z
  .object({ ...articleFields, expectedVersion: z.number().int().nonnegative() })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).some((key) => key !== 'expectedVersion' && key !== 'mediaRightsReview'), {
    message: 'Nothing to update',
  })

export const apiGenerationSchema = z
  .object({ topic: z.string().trim().min(3).max(500), instructions: z.string().trim().max(2000).optional() })
  .strict()

/** Publishing, unpublishing and scheduling need the PUBLISH scope; creating or editing a draft only WRITE. */
export const requiresPublishScope = (body: { status?: string; releaseAt?: string | null }, update: boolean) =>
  update
    ? body.status !== undefined || body.releaseAt !== undefined
    : body.status === 'published' || Boolean(body.releaseAt)

export const requirePublishScope = (key: AuthenticatedApiKey) => {
  if (!key.scopes.includes('PUBLISH'))
    throw createError({ statusCode: 403, message: 'API key lacks the PUBLISH scope' })
}

export const resolveTagSlugs = async (clientSiteId: string, slugs: string[] | undefined) => {
  if (!slugs) return undefined
  const unique = [...new Set(slugs)]
  const tags = await prisma.tag.findMany({
    where: { clientSiteId, slug: { in: unique } },
    select: { id: true, slug: true },
  })
  const missing = unique.filter((slug) => !tags.some((tag) => tag.slug === slug))
  if (missing.length) throw createError({ statusCode: 400, message: `Unknown tags: ${missing.join(', ')}` })
  return tags.map((tag) => tag.id)
}
