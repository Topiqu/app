import { z } from 'zod'

const InputSchema = z.object({
  article: z.string().trim().min(1).max(100),
  product: z.string().trim().min(1).max(100),
})

/**
 * A card click on a copy of the article outside the blog. `sendBeacon` posts text, so the body is
 * parsed here; the answer is empty because the page that sent it is already leaving.
 */
export default defineEventHandler(async (event) => {
  const tenant = await tenantByHost(event)
  const raw = await readRawBody(event).catch(() => null)
  let body: unknown = null
  try {
    body = JSON.parse(raw || 'null')
  } catch {
    /* Rejected below. */
  }
  const parsed = InputSchema.safeParse(body)
  if (!tenant || !parsed.success)
    throw createError({ statusCode: tenant ? 400 : 404, message: 'Not found', data: { code: 'NOT_FOUND' } })

  try {
    await recordProductClick(event, {
      articleId: parsed.data.article,
      productId: parsed.data.product,
      embeddedOn: tenant.id,
    })
  } catch (error) {
    await logger.error('product click persistence failed', {
      source: 'product-click',
      clientSiteId: tenant.id,
      articleId: parsed.data.article,
      error: error instanceof Error ? error.message : String(error),
    })
  }
  return sendNoContent(event)
})
