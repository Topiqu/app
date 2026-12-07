import { z } from 'zod'

const InputSchema = z.object({ productId: z.string().trim().min(1).max(100) })

export default defineEventHandler(async (event) => {
  const articleId = getRouterParam(event, 'id')
  const parsed = InputSchema.safeParse(await readBody(event).catch(() => ({})))
  if (!articleId || !parsed.success)
    throw createError({ statusCode: 400, message: 'Invalid request', data: { code: 'INVALID_REQUEST' } })

  if (!articleAnalyticsAllowed(event)) return { counted: false }
  try {
    return { counted: await recordProductClick(event, { articleId, productId: parsed.data.productId }) }
  } catch (error) {
    await logger.error('product click persistence failed', {
      source: 'product-click',
      articleId,
      error: error instanceof Error ? error.message : String(error),
    })
    return { counted: false }
  }
})
