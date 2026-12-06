import { z } from 'zod'

const evidence = z.object({
  sourceId: z.string().uuid(),
  version: z.number().int().positive(),
  asOf: z.iso.datetime().nullable(),
  product: z
    .object({
      id: z.string().uuid(),
      price: z
        .string()
        .regex(/^\d{1,12}(?:\.\d{1,2})?$/)
        .nullable(),
      currency: z.string().length(3).nullable(),
      availability: z.enum(['IN_STOCK', 'PREORDER', 'BACKORDER', 'OUT_OF_STOCK']).nullable(),
    })
    .nullable(),
})

export default defineEventHandler(async (event) => {
  const { user, clientSiteId, db } = await requireKnowledgeAccess(event)
  await requireTenantScope(event, 'AI_USE', clientSiteId)
  const allowed = await consumeRateLimit(`fact-check-freshness:${clientSiteId}:${user.id}`, 60, 60 * 60)
  if (!allowed) throw createError({ statusCode: 429 })
  const { sources } = await readValidatedBody(
    event,
    z.object({
      sources: z.array(evidence).max(8),
    }).parse,
  )
  const [current, products] = await Promise.all([
    db.knowledgeSource.findMany({
      where: {
        id: { in: sources.map((source) => source.sourceId) },
        clientSiteId,
        deletedAt: null,
        useInArticles: true,
        AND: [
          { OR: [{ status: 'INDEXED' }, { kind: { in: ['FEED', 'SHOPIFY'] } }] },
          { OR: [{ kind: { not: 'SHOPIFY' } }, { shopifyConnection: { status: 'CONNECTED', deletedAt: null } }] },
        ],
      },
      select: { id: true, version: true, validAsOf: true, fetchedAt: true, indexedAt: true },
    }),
    db.knowledgeProduct.findMany({
      where: { id: { in: sources.flatMap((s) => (s.product ? [s.product.id] : [])) }, clientSiteId },
      select: { id: true, sourceId: true, price: true, currency: true, availability: true },
    }),
  ])
  return sources.map((snapshot) => {
    const source = current.find((row) => row.id === snapshot.sourceId)
    const product =
      snapshot.product && products.find((row) => row.id === snapshot.product?.id && row.sourceId === snapshot.sourceId)
    const asOf = source && knowledgeAsOf(source)
    return {
      currentProduct:
        source && product
          ? {
              id: product.id,
              price: product.price === null ? null : String(product.price),
              currency: product.currency,
              availability: product.availability,
            }
          : null,
      changed:
        !source ||
        source.version !== snapshot.version ||
        (asOf ? new Date(asOf).toISOString() : null) !== snapshot.asOf ||
        Boolean(
          snapshot.product &&
          (!product ||
            (product.price === null ? null : Number(product.price)) !==
              (snapshot.product.price === null ? null : Number(snapshot.product.price)) ||
            product.currency !== snapshot.product.currency ||
            product.availability !== snapshot.product.availability),
        ),
    }
  })
})
