import type { H3Event } from 'h3'

import { createHash } from 'node:crypto'

export const externalArticleSelect = {
  id: true,
  title: true,
  slug: true,
  language: true,
  excerpt: true,
  content: true,
  imageUrl: true,
  imageCredit: true,
  aiInvolvement: true,
  answer: true,
  keyTakeaways: true,
  faq: true,
  readingTime: true,
  totalWords: true,
  sources: true,
  allowedComments: true,
  createdAt: true,
  updatedAt: true,
  contentUpdatedAt: true,
  publishedAt: true,
  articleSeries: { select: { id: true, name: true, slug: true } },
  tags: { select: { tag: { select: { id: true, name: true, slug: true } } } },
  user: { select: { id: true, username: true, avatarUrl: true } },
  translations: {
    where: { status: 'PUBLISHED' as const },
    select: { id: true, language: true, slug: true, title: true, excerpt: true, translatedAt: true },
    orderBy: { language: 'asc' as const },
  },
} as const

export const parseExternalTagFilter = (value: unknown): string[] => {
  if (typeof value !== 'string') return []
  return [
    ...new Set(
      value
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ]
}

export const externalArticleWhere = (clientSiteId: string, tags: string[], now = new Date()) => ({
  ...publicArticleWhere(now),
  clientSiteId,
  ...(tags.length
    ? {
        AND: tags.map((slug) => ({
          tags: { some: { tag: { slug } } },
        })),
      }
    : {}),
})

export const flattenExternalArticle = <
  T extends {
    tags: { tag: unknown }[]
    translations: unknown[]
  },
>(
  article: T,
  primaryLanguage: string,
) => {
  const { tags, translations, ...rest } = article
  return {
    ...rest,
    language: 'language' in rest ? rest.language : primaryLanguage,
    tags: tags.map(({ tag }) => tag),
    availableTranslations: translations,
  }
}

/**
 * `stored` (default) is the body as saved, Topiqu block markup included. `html` works on any
 * website (inline styles, static polls, absolute links), `markdown` is the same as Markdown and
 * `wordpress` is what the Topiqu Sync plugin stores. All but `stored` carry the summary, FAQ,
 * sources and cover credit in the body.
 */
export const EXTERNAL_FORMATS = ['stored', 'html', 'markdown', 'wordpress'] as const
export type ExternalFormat = (typeof EXTERNAL_FORMATS)[number]

export const parseExternalFormat = (value: unknown): ExternalFormat => {
  if (value === undefined || value === '') return 'stored'
  if (EXTERNAL_FORMATS.includes(value as ExternalFormat)) return value as ExternalFormat
  throw createError({
    statusCode: 400,
    message: `Unsupported format; use one of: ${EXTERNAL_FORMATS.join(', ')}`,
    data: { code: 'INVALID_REQUEST' },
  })
}

/** The body in the requested format. `site` must be the article's own publication. */
export const externalArticleContent = (article: PortableArticle, site: PortableSite, format: ExternalFormat) =>
  format === 'stored'
    ? article.content
    : format === 'markdown'
      ? exportArticleMarkdown(prisma, article, site)
      : exportArticleHtml(prisma, article, site, format)

/**
 * Normalizes `faq` and adds `revision`, a hash of everything else in the response except
 * `updatedAt`: that one also moves when the article is only read (view counts), so a consumer
 * keyed on it re-imports unchanged articles. The hash moves with the text, the cover, tags, a
 * linked article's new slug or a product's new price alike.
 */
export const withRevision = <T extends { faq: unknown; updatedAt: Date | null }>(article: T) => {
  const presented = { ...article, faq: readFaq(article.faq) }
  const { updatedAt: _updatedAt, ...stable } = presented
  return { ...presented, revision: createHash('sha256').update(JSON.stringify(stable)).digest('hex') }
}

export const presentExternalArticle = async <T extends PortableArticle & { updatedAt: Date | null }>(
  article: T,
  site: PortableSite,
  format: ExternalFormat,
) => withRevision({ ...article, content: await externalArticleContent(article, site, format) })

/** Read routes: any live key with the READ scope. */
export const requireExternalClient = async (event: H3Event) => (await requireApiKey(event, 'READ')).site
