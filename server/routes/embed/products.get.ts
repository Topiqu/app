import { z } from 'zod'
import { LanguageSchema } from '~~/shared/siteSchemas'

const MAX_CARDS = 50

const QuerySchema = z.object({
  ids: z
    .string()
    .max(4000)
    .transform((value) => [...new Set(value.split(',').map((id) => id.trim()))].filter(Boolean).slice(0, MAX_CARDS)),
  lang: LanguageSchema.optional().catch(undefined),
})

/**
 * Today's facts for the product cards of an exported article, read by `public/embed/cards.js` on
 * someone else's site. Public by design: name, price and link are what the shop's own feed
 * publishes. A missing id is a product the card may no longer show.
 */
export default defineEventHandler(async (event) => {
  const tenant = await tenantByHost(event)
  const parsed = QuerySchema.safeParse(getQuery(event))
  if (!tenant || !parsed.success)
    throw createError({ statusCode: tenant ? 400 : 404, message: 'Not found', data: { code: 'NOT_FOUND' } })

  const language = parsed.data.lang ?? tenant.language
  const products = await liveProducts(prisma, tenant.id, parsed.data.ids)
  setResponseHeader(event, 'cache-control', 'public, max-age=300')
  return {
    products: Object.fromEntries(
      products.map((product) => [
        product.id,
        {
          name: product.name,
          url: product.url,
          price: productPriceLabel(product.price?.toString() ?? null, product.currency, language),
          image: product.cdnImageUrl,
        },
      ]),
    ),
  }
})
