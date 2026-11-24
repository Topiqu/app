import { describe, expect, it, beforeEach } from 'vitest'

import type { KnowledgeCandidate } from '../../../server/utils/knowledge/retrieve'

import { stubNitroImports } from '../../helpers/nitroImports'

async function stubImports() {
  await stubNitroImports(import('../../../server/utils/ai/reasoning'), 'aiReasoning')
}

await stubImports()

const { filterResearchSources } = await import('../../../server/utils/ai/researchEvidence')
const {
  formatKnowledgeBrief,
  knowledgeLinkTargets,
  knowledgePages,
  knowledgeSearchTerms,
  knowledgeUsage,
  namedProducts,
  pickNamedProduct,
  properWords,
  shortlistKnowledge,
} = await import('../../../server/utils/knowledge/retrieve')

const candidate = (overrides: Partial<KnowledgeCandidate>): KnowledgeCandidate => ({
  id: 'chunk',
  sourceId: 'source',
  version: 1,
  title: 'Source',
  publicUrl: null,
  sourceUrl: null,
  indexedAt: new Date('2026-08-02T10:00:00Z'),
  validAsOf: null,
  fetchedAt: null,
  content: 'Content',
  similarity: 0.5,
  lexicalRank: null,
  score: 0.03,
  productId: null,
  price: null,
  currency: null,
  availability: null,
  ...overrides,
})

describe('knowledge retrieval', () => {
  it('keeps words and drops tsquery syntax, leaving accent folding to the database', () => {
    expect(knowledgeSearchTerms('Topiqu vs. Jasper: ceník & "schvalování"; a | b')).toEqual([
      'topiqu',
      'jasper',
      'ceník',
      'schvalování',
    ])
    expect(knowledgeSearchTerms('Straße złoty ΑΘΗΝΑ')).toEqual(['straße', 'złoty', 'αθηνα'])
  })

  it('drops weak matches and caps each source at three excerpts', () => {
    const shortlist = shortlistKnowledge([
      ...Array.from({ length: 5 }, (_, index) => candidate({ id: `a${index}`, sourceId: 'a' })),
      candidate({ id: 'b0', sourceId: 'b' }),
      candidate({ id: 'weak', sourceId: 'c', similarity: 0.1 }),
    ])
    expect(shortlist.map((chunk) => chunk.id)).toEqual(['a0', 'a1', 'a2', 'b0'])
  })

  it('keeps a top full-text hit the vector branch scores as unrelated', () => {
    const shortlist = shortlistKnowledge([
      candidate({ id: 'code', sourceId: 'a', similarity: 0.08, lexicalRank: 1 }),
      candidate({ id: 'deep', sourceId: 'b', similarity: 0.08, lexicalRank: 6 }),
      candidate({ id: 'noise', sourceId: 'c', similarity: 0.08 }),
    ])
    expect(shortlist.map((chunk) => chunk.id)).toEqual(['code'])
  })

  it('never gives an internal entry a URL, so it cannot pass the citation allowlist', () => {
    const internal = candidate({
      id: 'i',
      sourceId: 'internal',
      title: 'Sales deck',
      content: 'See https://intranet.acme.test/deck',
    })
    const citable = candidate({
      id: 'p',
      sourceId: 'public',
      title: 'Docs',
      publicUrl: 'https://docs.acme.test/pricing',
    })
    const brief = formatKnowledgeBrief([internal, citable], new Date('2026-09-24'))

    expect(brief).toContain('[K1] "Sales deck" · as of 2026-08-02 · internal — never cite or link')
    expect(brief).toContain('[K2] "Docs" · as of 2026-08-02 · citable: https://docs.acme.test/pricing')

    // The allowlist is the web brief plus public URLs only, never the knowledge text itself.
    const allowlist = ['Fact. https://news.test/jasper', citable.publicUrl].join('\n')
    expect(
      filterResearchSources(
        ['https://intranet.acme.test/deck', 'https://docs.acme.test/pricing', 'https://news.test/jasper'],
        allowlist,
      ),
    ).toEqual(['https://docs.acme.test/pricing', 'https://news.test/jasper'])
  })

  it('dates entries by validity and marks stale ones deterministically', () => {
    const now = new Date('2026-09-24')
    const old = candidate({
      title: 'Old price list',
      validAsOf: new Date('2025-01-15'),
      indexedAt: new Date('2026-09-01'),
    })
    const page = candidate({ title: 'Live page', fetchedAt: new Date('2026-09-20'), indexedAt: new Date('2024-01-01') })
    const brief = formatKnowledgeBrief([old, page], now)

    expect(brief).toContain('"Old price list" · as of 2025-01-15 · STALE (older than 12 months)')
    expect(brief).toContain('"Live page" · as of 2026-09-20 · internal')
  })

  it('caps a feed per product, not per feed', () => {
    const shortlist = shortlistKnowledge(
      Array.from({ length: 5 }, (_, index) => candidate({ id: `p${index}`, sourceId: 'feed', productId: `${index}` })),
    )
    expect(shortlist).toHaveLength(5)
  })

  it('gives a product its current price in the article language and its own page as the citation', () => {
    const product = candidate({
      title: 'Shop',
      productId: 'knife',
      publicUrl: 'https://shop.test/knife',
      fetchedAt: new Date('2026-09-30'),
      price: '1299.00',
      currency: 'CZK',
      availability: 'BACKORDER',
    })
    const price = new Intl.NumberFormat('cs', { style: 'currency', currency: 'CZK' }).format(1299)

    expect(formatKnowledgeBrief([product], new Date('2026-09-30'), 'cs')).toContain(
      `"Shop" · as of 2026-09-30 · product · from ${price} · available to order · citable: https://shop.test/knife`,
    )
    expect(formatKnowledgeBrief([{ ...product, price: null }], new Date('2026-09-30'), 'cs')).toContain(
      '· product · available to order · citable:',
    )
  })

  it('offers each citable page once as a link target, a product under its own name', () => {
    expect(
      knowledgeLinkTargets([
        candidate({ id: '1', title: 'Pricing', publicUrl: 'https://firma.test/cenik' }),
        candidate({ id: '2', title: 'Pricing', publicUrl: 'https://firma.test/cenik' }),
        candidate({ id: '3', title: 'Internal notes' }),
        candidate({
          id: '4',
          title: 'Shop feed',
          productId: 'p',
          productName: 'Rýč',
          publicUrl: 'https://firma.test/ryc',
        }),
      ]),
    ).toEqual([
      { url: 'https://firma.test/cenik', title: 'Pricing', productId: null },
      { url: 'https://firma.test/ryc', title: 'Rýč', productId: 'p' },
    ])
  })

  it('lists the page behind every entry for photos, internal ones included, notes never', () => {
    expect(
      knowledgePages([
        candidate({ id: '1', title: 'Buteo', sourceUrl: 'https://shop.test/buteo' }),
        candidate({ id: '2', title: 'Buteo', sourceUrl: 'https://shop.test/buteo' }),
        candidate({
          id: '3',
          title: 'Ceník',
          publicUrl: 'https://shop.test/cenik-public',
          sourceUrl: 'https://shop.test/cenik',
        }),
        candidate({ id: '4', title: 'Internal notes' }),
        candidate({
          id: '5',
          title: 'Shop feed',
          productId: 'p',
          productName: 'Cubo',
          publicUrl: 'https://shop.test/cubo',
          sourceUrl: 'https://shop.test/feed.xml',
        }),
      ]),
    ).toEqual([
      { url: 'https://shop.test/buteo', title: 'Buteo', productId: null },
      { url: 'https://shop.test/cenik', title: 'Ceník', productId: null },
      { url: 'https://shop.test/cubo', title: 'Cubo', productId: 'p' },
    ])
  })

  it('reads the capitalised words of an assignment as possible product names, never a sentence opener', () => {
    expect(
      properWords(
        'Napiš článek pro blog BeWooden o motýlcích Dolor, Corra a Choco. Ženich má oblek: Oba chtějí ladit.\n1. Stejné dřevo: pro ženicha motýlek Dolor.',
      ),
    ).toEqual(['BeWooden', 'Dolor', 'Corra', 'Choco'])
  })

  describe('a product the assignment names', () => {
    const product = (name: string) => ({ name, brand: 'BeWooden' })
    const bowTie = product('Dřevěný motýlek Dolor, pánský')
    const braces = product('Kožené šle Dolor Suspenders BeWooden s dřevěnými detaily')
    const topic = 'Jak sladit dřevěné motýlky Dolor a Corra k modrému obleku'

    it('is the one sharing most of its other name words with the topic, declined forms included', () => {
      expect(pickNamedProduct('Dolor', [braces, bowTie], topic)).toBe(bowTie)
    })

    it('is nothing when only the name matches, or when the name is another word', () => {
      expect(pickNamedProduct('Dolor', [braces, bowTie], 'Porovnej Dolor a Corra.')).toBeNull()
      expect(pickNamedProduct('Dolo', [bowTie], topic)).toBeNull()
    })

    it('prefers the plain product to a longer-named variant, and names nothing on a full tie', () => {
      const kids = product('Dřevěný dětský motýlek Little Dolor')
      expect(pickNamedProduct('Dolor', [kids, bowTie], topic)).toBe(bowTie)
      expect(pickNamedProduct('Dolor', [bowTie, product('Dřevěný motýlek Dolor, dámský')], topic)).toBeNull()
    })

    it('does not count the brand as a shared word', () => {
      const bracelet = product('Náramek BeWooden Corra Bracelet')
      expect(pickNamedProduct('Corra', [bracelet], 'Blog BeWooden: motýlek Corra')).toBeNull()
    })
  })

  it('groups used chunks by source for the generation audit', () => {
    expect(
      knowledgeUsage([
        candidate({ id: '1', sourceId: 'a', version: 2 }),
        candidate({ id: '2', sourceId: 'b' }),
        candidate({ id: '3', sourceId: 'a', version: 2 }),
      ]),
    ).toEqual([
      { sourceId: 'a', title: 'Source', version: 2, chunkIds: ['1', '3'] },
      { sourceId: 'b', title: 'Source', version: 1, chunkIds: ['2'] },
    ])
  })

  it('pins the product the topic names, not a similarly named variant', () => {
    const product = (id: string, productName: string) => candidate({ id, productId: id, productName })
    const idro = product('idro', 'Kalor Ilaria 24 idro - Krbová kamna na pelety s výměníkem')
    const auto = product('auto', 'Kalor Ilaria 24 DD Idro AUTO - Peletová kamna s výměníkem')
    const olga = product('olga', 'LINCAR OLGA 501 L Krbová kamna na pelety s rozvodem horkého vzduchu')
    const olgaXl = product('olga-xl', 'LINCAR OLGA 501 XL Krbová kamna na pelety')
    const page = candidate({ id: 'page', title: 'Kalor Ilaria 24 idro' })
    const topic = 'Porovnejte LINCAR OLGA 501 L s modelem Kalor Ilaria 24 idro.'

    expect(namedProducts([auto, idro, olgaXl, olga, page], topic).map(({ id }) => id)).toEqual(['idro', 'olga'])
    expect(namedProducts([auto, idro], 'Peletová kamna Kalor Ilaria')).toEqual([])
    expect(formatKnowledgeBrief([auto, idro], new Date('2026-08-03T10:00:00Z'), 'cs', [idro])).toMatch(
      /\[K2\] "Source" · NAMED IN THE BRIEF · as of/,
    )
  })
})

beforeEach(stubImports)
