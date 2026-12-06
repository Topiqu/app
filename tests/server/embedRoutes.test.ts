// @vitest-environment node
import { createError } from 'h3'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const tenant = vi.fn()
const liveProducts = vi.fn()
const recordProductClick = vi.fn()
const setResponseHeader = vi.fn()
let query: Record<string, string> = {}
let body: string | null = null
let products: typeof import('../../server/routes/embed/products.get').default
let click: typeof import('../../server/routes/embed/click.post').default

beforeAll(async () => {
  vi.stubGlobal('defineEventHandler', (run: unknown) => run)
  products = (await import('../../server/routes/embed/products.get')).default
  click = (await import('../../server/routes/embed/click.post')).default
})
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('tenantByHost', tenant)
  vi.stubGlobal('getQuery', () => query)
  vi.stubGlobal('readRawBody', async () => body)
  vi.stubGlobal('prisma', {})
  vi.stubGlobal('liveProducts', liveProducts)
  vi.stubGlobal('productPriceLabel', (price: string | null, _currency: string | null, language: string) =>
    price ? `${language}:${price}` : null,
  )
  vi.stubGlobal('setResponseHeader', setResponseHeader)
  vi.stubGlobal('recordProductClick', recordProductClick)
  vi.stubGlobal('sendNoContent', () => null)
  vi.stubGlobal('logger', { error: vi.fn() })
  tenant.mockResolvedValue({ id: 'site-1', language: 'cs' })
  liveProducts.mockResolvedValue([
    {
      id: 'p1',
      name: 'Rýč Pro',
      url: 'https://shop.test/ryc-pro',
      price: { toString: () => '399.00' },
      currency: 'CZK',
      cdnImageUrl: null,
    },
  ])
})
afterEach(() => vi.unstubAllGlobals())

describe('GET /embed/products', () => {
  it("answers only from the catalog of the blog the host names, in the card's language", async () => {
    query = { ids: 'p1, p1,p2', lang: 'de' }
    expect(await products({} as never)).toEqual({
      products: { p1: { name: 'Rýč Pro', url: 'https://shop.test/ryc-pro', price: 'de:399.00', image: null } },
    })
    expect(liveProducts).toHaveBeenCalledWith({}, 'site-1', ['p1', 'p2'])
    expect(setResponseHeader).toHaveBeenCalledWith({}, 'cache-control', 'public, max-age=300')
  })

  it("falls back to the blog's language and caps one answer at 50 products", async () => {
    query = { ids: Array.from({ length: 60 }, (_, index) => `p${index}`).join(','), lang: 'xx' }
    const answer = await products({} as never)
    expect(liveProducts.mock.calls[0]![2]).toHaveLength(50)
    expect(answer.products.p1!.price).toBe('cs:399.00')
  })

  it('is not found on a host that serves no blog', async () => {
    tenant.mockResolvedValue(null)
    query = { ids: 'p1' }
    await expect(products({} as never)).rejects.toMatchObject({ statusCode: 404 })
    expect(liveProducts).not.toHaveBeenCalled()
  })
})

describe('POST /embed/click', () => {
  it('counts the click for the blog the host names, whatever blog the body means', async () => {
    body = JSON.stringify({ article: 'article-1', product: 'p1' })
    await click({} as never)
    expect(recordProductClick).toHaveBeenCalledWith(
      {},
      { articleId: 'article-1', productId: 'p1', embeddedOn: 'site-1' },
    )
  })

  it('rejects a body that is not the two ids', async () => {
    body = 'not json'
    await expect(click({} as never)).rejects.toMatchObject({ statusCode: 400 })
    expect(recordProductClick).not.toHaveBeenCalled()
  })

  it('stays silent when the counter fails: the reader is already leaving', async () => {
    body = JSON.stringify({ article: 'article-1', product: 'p1' })
    recordProductClick.mockRejectedValue(new Error('down'))
    await expect(click({} as never)).resolves.toBeNull()
  })
})
