import { createHash } from 'node:crypto'

export interface ShopifyArticleContent {
  id: string
  slug: string
  title: string
  excerpt: string | null
  content: string
  imageUrl: string | null
  imageCredit: unknown
  answer: string | null
  keyTakeaways: string[]
  faq: unknown
  sources: string[]
  tags: { tag: { name: string } }[]
}

export interface ShopifyArticlePayload {
  blogId: string
  title: string
  author: { name: string }
  handle: string
  body: string
  summary: string
  tags: string[]
  isPublished: boolean
  image?: { url: string; altText: string } | null
}

export const shopifyHandle = (slug: string, articleId: string) =>
  `${slug.replace(/[^a-z0-9-]/g, '').slice(0, 80) || 'article'}-${createHash('sha256').update(articleId).digest('hex').slice(0, 12)}`

/**
 * Shopify keeps no classes and no data attributes, so blocks travel as plain markup with inline
 * style (`portableArticleHtml`). Resolve the body with `resolvePortableContent` first.
 */
export const exportShopifyContent = (
  article: ShopifyArticleContent & { language: string },
  origin: string,
  { discloseAi }: { discloseAi: boolean },
) => portableArticleHtml(article, { profile: EXPORT_PROFILES.shopify, origin, discloseAi })
