import type { H3Event } from 'h3'

import { randomUUID } from 'node:crypto'

const REPEAT_SECONDS = 30 * 60

/**
 * Counts a click from a published article's product card. Both ids come from the caller, so the
 * article must carry that card and the product must be its tenant's. One address counts once per
 * card in half an hour; on the blog the reader's analytics consent decides, a copy elsewhere has
 * no cookie of ours to ask.
 */
export const recordProductClick = async (
  event: H3Event,
  { articleId, productId, embeddedOn }: { articleId: string; productId: string; embeddedOn?: string },
) => {
  const article = await prisma.article.findFirst({
    where: {
      id: articleId,
      status: 'published',
      deletedAt: null,
      content: { contains: productId },
      clientSite: { deletedAt: null },
      ...(embeddedOn ? { clientSiteId: embeddedOn } : {}),
    },
    select: {
      id: true,
      clientSiteId: true,
      clientSite: { select: { id: true, plan: true, allowGtag: true, gtagId: true, gamNetworkCode: true } },
    },
  })
  if (!article) return false
  if (!embeddedOn && !articleAnalyticsAllowed(event, article.clientSite)) return false

  const product = await prisma.knowledgeProduct.findFirst({
    where: { id: productId, clientSiteId: article.clientSiteId },
    select: { name: true },
  })
  if (!product) return false
  if (!(await consumeRateLimit(`product-click:${ipKey(event)}:${articleId}:${productId}`, 1, REPEAT_SECONDS)))
    return false

  const date = new Date()
  date.setUTCHours(0, 0, 0, 0)
  await prisma.$executeRaw`
    INSERT INTO "ProductClickDaily" ("id", "createdAt", "clientSiteId", "articleId", "productId", "productName", "date", "embedded", "count")
    VALUES (${randomUUID()}, NOW(), ${article.clientSiteId}, ${article.id}, ${productId}, ${product.name}, ${date}::date, ${!!embeddedOn}, 1)
    ON CONFLICT ("articleId", "productId", "date", "embedded")
    DO UPDATE SET "count" = "ProductClickDaily"."count" + 1, "productName" = EXCLUDED."productName", "updatedAt" = NOW()
  `
  return true
}
