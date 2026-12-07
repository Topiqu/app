// @vitest-environment node
import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let plan: string
let body: unknown
let db: {
  clientSite: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> }
  knowledgeProduct: { groupBy: ReturnType<typeof vi.fn> }
}
const requireKnowledgeAccess = vi.fn()

beforeEach(() => {
  plan = 'PRO'
  body = { brands: [] }
  db = {
    clientSite: {
      findUnique: vi.fn().mockImplementation(async () => ({ plan, ownBrands: ['OPLAART'] })),
      update: vi.fn(),
    },
    knowledgeProduct: {
      groupBy: vi.fn().mockResolvedValue([
        { brand: 'Mini', _count: { brand: 3 } },
        { brand: ' ', _count: { brand: 9 } },
        { brand: 'OPLAART', _count: { brand: 12 } },
      ]),
    },
  }
  requireKnowledgeAccess.mockImplementation(async () => ({ clientSiteId: 'site1', db }))
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('requireKnowledgeAccess', requireKnowledgeAccess)
  vi.stubGlobal('readValidatedBody', async (_event: unknown, parse: (input: unknown) => unknown) => parse(body))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const getRoute = async () =>
  (await import('../../../server/api/knowledge/brands.get')).default as (event: unknown) => Promise<unknown>
const putRoute = async () =>
  (await import('../../../server/api/knowledge/brands.put')).default as (event: unknown) => Promise<unknown>

describe('own brands routes', () => {
  it('goes through the knowledge guard before reading anything', async () => {
    requireKnowledgeAccess.mockRejectedValue(createError({ statusCode: 403 }))
    await expect((await getRoute())({})).rejects.toMatchObject({ statusCode: 403 })
    await expect((await putRoute())({})).rejects.toMatchObject({ statusCode: 403 })
    expect(db.clientSite.findUnique).not.toHaveBeenCalled()
    expect(db.clientSite.update).not.toHaveBeenCalled()
  })

  it('lists the saved brands and the feed brands with the most products first', async () => {
    expect(await (await getRoute())({})).toEqual({
      allowed: true,
      brands: ['OPLAART'],
      suggestions: [
        { brand: 'OPLAART', products: 12 },
        { brand: 'Mini', products: 3 },
      ],
    })
    expect(db.knowledgeProduct.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clientSiteId: 'site1', brand: { not: null } } }),
    )
  })

  it('saves one spelling of each brand on Pro', async () => {
    body = { brands: [' OPLAART ', 'oplaart', 'Mini  Oplatky'] }
    expect(await (await putRoute())({})).toEqual({ brands: ['OPLAART', 'Mini Oplatky'] })
    expect(db.clientSite.update).toHaveBeenCalledWith({
      where: { id: 'site1' },
      data: { ownBrands: ['OPLAART', 'Mini Oplatky'] },
    })
  })

  it('refuses to save below Pro and says so in the overview', async () => {
    plan = 'STARTER'
    body = { brands: ['OPLAART'] }
    await expect((await putRoute())({})).rejects.toMatchObject({
      statusCode: 403,
      data: { code: 'PLAN_UPGRADE_REQUIRED' },
    })
    expect(db.clientSite.update).not.toHaveBeenCalled()
    expect(await (await getRoute())({})).toMatchObject({ allowed: false })
  })
})
