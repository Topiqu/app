// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { recordProductClick } from '../../server/utils/productClicks'

const db = {
  article: { findFirst: vi.fn() },
  knowledgeProduct: { findFirst: vi.fn() },
  $executeRaw: vi.fn(),
}
const consent = vi.fn()
const rateLimit = vi.fn()
const event = {} as never
const click = { articleId: 'article-1', productId: 'product-1' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('prisma', db)
  vi.stubGlobal('articleAnalyticsAllowed', consent)
  vi.stubGlobal('consumeRateLimit', rateLimit)
  vi.stubGlobal('ipKey', () => 'ip')
  db.article.findFirst.mockResolvedValue({ id: 'article-1', clientSiteId: 'site-1', clientSite: { id: 'site-1' } })
  db.knowledgeProduct.findFirst.mockResolvedValue({ name: 'Rýč Pro' })
  consent.mockReturnValue(true)
  rateLimit.mockResolvedValue(true)
})
afterEach(() => vi.unstubAllGlobals())

describe('recordProductClick', () => {
  it('counts a click on a card the published article carries', async () => {
    expect(await recordProductClick(event, click)).toBe(true)
    expect(db.article.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'article-1', status: 'published', content: { contains: 'product-1' } }),
      }),
    )
    expect(db.knowledgeProduct.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'product-1', clientSiteId: 'site-1' } }),
    )
    expect(rateLimit).toHaveBeenCalledWith('product-click:ip:article-1:product-1', 1, 1800)
    expect(db.$executeRaw).toHaveBeenCalledTimes(1)
  })

  it('counts nothing on the blog without analytics consent', async () => {
    consent.mockReturnValue(false)
    expect(await recordProductClick(event, click)).toBe(false)
    expect(db.$executeRaw).not.toHaveBeenCalled()
  })

  it('counts a copy on another site without a consent cookie, only for the host that served it', async () => {
    consent.mockReturnValue(false)
    expect(await recordProductClick(event, { ...click, embeddedOn: 'site-1' })).toBe(true)
    expect(db.article.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ clientSiteId: 'site-1' }) }),
    )
    expect(consent).not.toHaveBeenCalled()
  })

  it('ignores an article that is not published or does not carry the card', async () => {
    db.article.findFirst.mockResolvedValue(null)
    expect(await recordProductClick(event, click)).toBe(false)
    expect(db.knowledgeProduct.findFirst).not.toHaveBeenCalled()
  })

  it("ignores another tenant's product", async () => {
    db.knowledgeProduct.findFirst.mockResolvedValue(null)
    expect(await recordProductClick(event, click)).toBe(false)
    expect(rateLimit).not.toHaveBeenCalled()
  })

  it('counts one address once per card in half an hour', async () => {
    rateLimit.mockResolvedValue(false)
    expect(await recordProductClick(event, click)).toBe(false)
    expect(db.$executeRaw).not.toHaveBeenCalled()
  })
})
