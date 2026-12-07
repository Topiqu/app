// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/concurrency'), 'mapLimit')
  await stubNitroImports(import('../../../server/utils/backlinks/page'), 'fetchPage')
  await stubNitroImports(import('../../../server/utils/keywords/dataforseo'), 'dataForSeo')
  await stubNitroImports(import('../../../server/utils/backlinks/match'), 'resellerPages')
  await stubNitroImports(import('../../../server/utils/backlinks/suppliers'), 'otherSiteResults')
}

const dataForSeo = vi.fn()
vi.mock('../../../server/utils/keywords/dataforseo', () => ({ dataForSeo, hasDataForSeo: () => true }))
const fetchPage = vi.fn()
vi.mock('../../../server/utils/backlinks/page', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/backlinks/page')>()),
  fetchPage,
}))
const resellerPages = vi.fn()
vi.mock('../../../server/utils/backlinks/match', () => ({ resellerPages, mentionsBusiness: vi.fn() }))

await stubImports()

const { findResellers } = await import('../../../server/utils/backlinks/resellers')

const site = {
  id: 's1',
  name: 'Oplatkárna',
  domain: 'oplatkarna.topiqu.com',
  language: 'cs' as const,
  focus: 'oplatky',
  keywordMarket: null,
  ownBrands: ['OPLAART'],
}
const owned = ['oplatkarna.topiqu.com', 'oplatkarna.cz']
const organic = (url: string, title = `Titulek ${url}`) => ({ type: 'organic', url, title, description: 'Popis' })
const ok = (text: string, links: unknown[] = []) => ({ status: 'ok', title: 'Stránka', text, links, contactUrl: null })

beforeEach(() => {
  dataForSeo.mockResolvedValue({
    cost: 0.002,
    result: {
      items: [
        organic('https://oplatkarna.cz/oplaart'),
        organic('https://www.facebook.com/oplaart'),
        organic('https://hracky-shop.cz/oplaart-omalovanky'),
        organic('https://heureka.cz/oplaart'),
      ],
    },
  })
  resellerPages.mockImplementation(async (_site, brands: { brand: string; results: { url: string }[] }[]) =>
    brands.flatMap(({ brand, results }) =>
      results.filter((result) => result.url.includes('hracky-shop')).map((result) => ({ ...result, brand })),
    ),
  )
})
afterEach(() => vi.clearAllMocks())

describe('findResellers', () => {
  it('searches nothing without own brands', async () => {
    expect(await findResellers({ ...site, ownBrands: [] }, owned)).toEqual({
      found: [],
      opportunities: [],
      costUsd: 0,
      searched: 0,
    })
    expect(dataForSeo).not.toHaveBeenCalled()
  })

  it('shows the model only other sites, never the tenant’s own or a social network', async () => {
    fetchPage.mockResolvedValue({ status: 'failed' })
    await findResellers(site, owned)
    expect(dataForSeo).toHaveBeenCalledWith(
      '/serp/google/organic/live/advanced',
      expect.objectContaining({ keyword: 'OPLAART' }),
      's1',
    )
    const [, brands] = resellerPages.mock.calls[0]!
    expect(brands[0].results.map((result: { url: string }) => result.url)).toEqual([
      'https://hracky-shop.cz/oplaart-omalovanky',
      'https://heureka.cz/oplaart',
    ])
  })

  it('turns a shop naming the brand without a link into an opportunity and a linking one into a backlink', async () => {
    fetchPage.mockResolvedValueOnce(ok('Omalovánky OPLAART skladem.'))
    const result = await findResellers(site, owned)
    expect(result.opportunities).toEqual([
      expect.objectContaining({
        sourceUrl: 'https://hracky-shop.cz/oplaart-omalovanky',
        sourceDomain: 'hracky-shop.cz',
        evidence: { brand: 'OPLAART' },
      }),
    ])

    const link = { href: 'https://oplatkarna.cz/', rel: [], anchor: 'Oplatkárna' }
    fetchPage.mockResolvedValueOnce(ok('Výrobce: Oplatkárna', [link]))
    expect((await findResellers(site, owned)).found).toEqual([
      { sourceUrl: 'https://hracky-shop.cz/oplaart-omalovanky', sourceDomain: 'hracky-shop.cz', link },
    ])
  })

  it('skips a shop that no longer names the brand', async () => {
    fetchPage.mockResolvedValue(ok('Vyprodáno.'))
    expect((await findResellers(site, owned)).opportunities).toEqual([])
  })
})

beforeEach(stubImports)
