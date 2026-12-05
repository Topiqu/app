import { describe, expect, it } from 'vitest'

import { briefWithVideo } from '../../server/utils/ai/researchEvidence'
import { apiGenerationHold, serializeApiGeneration } from '../../server/utils/apiGenerations'
import { formatKnowledgeBrief, pickProfileSource } from '../../server/utils/knowledge/retrieve'

const source = (title: string, url: string | null, createdAt = '2026-01-01') => ({
  title,
  sourceUrl: url,
  publicUrl: url,
  createdAt: new Date(createdAt),
})

describe('publisher profile', () => {
  it('finds the about page by its address first, then by its title', () => {
    const blog = source('Jak správně pečovat o motor', 'https://www.zahrada-dvorak.example/blog/2025/01/8-motor')
    const about = source('O nás', 'https://www.zahrada-dvorak.example/page/o-nas/83')
    const note = source('O nás', null)

    expect(pickProfileSource([blog, note, about])).toBe(about)
    expect(pickProfileSource([blog, note])).toBe(note)
    expect(pickProfileSource([source('Über uns | Firma', 'https://firma.de/ueber-uns')])?.title).toBe(
      'Über uns | Firma',
    )
    expect(pickProfileSource([source('À propos', 'https://site.fr/a-propos/')])?.title).toBe('À propos')
  })

  it('ignores pages that only mention the words', () => {
    expect(
      pickProfileSource([
        source('Napsali o nás', 'https://firma.cz/napsali-o-nas'),
        source('About our new mower range', 'https://shop.com/blog/about-our-mowers'),
        source('Robotické sekačky', 'https://firma.cz/blog/roboticke-sekacky'),
      ]),
    ).toBeNull()
  })

  it('prefers the shallowest, then the oldest about page', () => {
    const deep = source('About', 'https://shop.com/en/company/about', '2025-01-01')
    const shallow = source('About', 'https://shop.com/about', '2026-01-01')
    const older = source('About', 'https://shop.com/about-us', '2024-01-01')

    expect(pickProfileSource([deep, shallow])).toBe(shallow)
    expect(pickProfileSource([shallow, older])).toBe(older)
  })

  it('labels the profile in the brief so the writer uses it only where it helps', () => {
    const chunk = {
      id: 'c1',
      sourceId: 's1',
      version: 1,
      title: 'O nás',
      publicUrl: 'https://www.zahrada-dvorak.example/page/o-nas/83',
      sourceUrl: null,
      indexedAt: new Date('2026-12-04'),
      validAsOf: null,
      fetchedAt: new Date('2026-12-04'),
      content: 'Jen 100 m od naší výdejny sídlí náš partnerský servis Kolář.',
      similarity: 0,
      lexicalRank: null,
      score: 0,
      productId: null,
      price: null,
      currency: null,
      availability: null,
    }
    const brief = formatKnowledgeBrief([chunk], new Date('2026-12-05'), 'cs', [], [chunk])

    expect(brief).toContain('"O nás" · PUBLISHER PROFILE · ')
    expect(brief).toContain('partnerský servis Kolář')
  })
})

describe('held API generation', () => {
  const row = {
    id: 'g1',
    topic: 'Benzín v sekačce přes zimu',
    status: 'SUCCEEDED' as const,
    articleId: 'a1',
    error: null,
    createdAt: new Date('2026-12-04T15:09:00Z'),
    startedAt: new Date('2026-12-04T15:09:01Z'),
    finishedAt: new Date('2026-12-04T15:14:30Z'),
  }

  it('reports a succeeded request whose draft the check held, with the findings but no internal keys', () => {
    const hold = apiGenerationHold({
      reasons: ['review'],
      issues: [{ code: 'missing_specifics', note: 'Add the battery storage the assignment asks for.', key: 'k' }],
    })

    expect(serializeApiGeneration(row, hold)).toMatchObject({
      status: 'succeeded',
      hold: {
        reasons: ['review'],
        issues: [{ code: 'missing_specifics', note: 'Add the battery storage the assignment asks for.' }],
      },
    })
    expect(serializeApiGeneration(row).hold).toBeNull()
    expect(apiGenerationHold(null)).toBeNull()
  })
})

describe('verified YouTube video', () => {
  it('hands the writer its title, so the caption can say what the video shows', () => {
    const brief = briefWithVideo('Research.', {
      status: 'found',
      url: 'https://www.youtube.com/watch?v=h6SHg15E7ws',
      title: 'Winterize with a fuel stabilizer | Ask The Mower Guy',
    })

    expect(brief).toContain('https://www.youtube.com/watch?v=h6SHg15E7ws')
    expect(brief).toContain('Its title on YouTube: "Winterize with a fuel stabilizer | Ask The Mower Guy"')
    expect(briefWithVideo('Research.', { status: 'found', url: 'https://youtu.be/x', title: null })).not.toContain(
      'Its title',
    )
  })
})

describe('product overview', () => {
  it("reads a feed entry's attributes from the lines between its name and its description", async () => {
    const { productAttributes } = await import('../../server/utils/knowledge/retrieve')
    const text =
      'Smoked Peppers 185 ml\nBrand: Example\nCategory: Sauces › Hot\nHeat: 5/5\nVolume: 185 ml\nA smoky sauce. Note: very hot.'
    expect(productAttributes(text)).toBe('Heat: 5/5; Volume: 185 ml')
    expect(productAttributes('Name only')).toBe('')
  })

  it('lists each product on one line with its offer, attributes and page', async () => {
    const { formatProductOverview } = await import('../../server/utils/knowledge/retrieve')
    const overview = formatProductOverview(
      [
        {
          id: 'p1',
          name: 'Smoked Peppers',
          url: 'https://shop.example/smoked-peppers',
          price: '199.00',
          currency: 'CZK',
          availability: 'IN_STOCK',
          text: 'Smoked Peppers\nHeat: 5/5\nA smoky sauce.',
        },
      ],
      'cs',
    )
    expect(overview.split('\n')[0]).toMatch(/^PRODUCT OVERVIEW · /)
    expect(overview.split('\n')[1]).toBe(
      `- "Smoked Peppers" · from ${new Intl.NumberFormat('cs', { style: 'currency', currency: 'CZK' }).format(199)} · in stock · Heat: 5/5 · citable: https://shop.example/smoked-peppers`,
    )
    expect(formatProductOverview([])).toBe('')
  })
})

describe('product attributes the overview shows', () => {
  const sauce = (name: string, heat: string, content: string) => ({
    text: [name, 'Brand: My-Chilli', `Heat: ${heat}`, `Content: ${content}`, 'Maker: My-Chilli', 'A sauce.'].join('\n'),
  })
  const products = [
    sauce('BBQ', '2/5', '185 ml'),
    sauce('Ketchup', '3/5', '240 g'),
    { text: 'Gift box\nPieces: 3\nA set of three.' },
  ]

  it('offers the gate the attributes at least two products carry with different values', async () => {
    const { overviewAttributeKeys } = await import('../../server/utils/knowledge/retrieve')
    // "Maker" is the same everywhere and "Pieces" sits on one product: neither helps choose.
    expect(overviewAttributeKeys(products)).toEqual(['Heat', 'Content'])
    expect(overviewAttributeKeys(products.slice(0, 1))).toEqual([])
  })

  it('narrows a product line to the chosen attributes and shows them all when none was chosen', async () => {
    const { productAttributes } = await import('../../server/utils/knowledge/retrieve')
    expect(productAttributes(products[1]!.text, new Set(['heat']))).toBe('Heat: 3/5')
    expect(productAttributes(products[2]!.text, new Set(['heat']))).toBe('')
    expect(productAttributes(products[1]!.text, new Set())).toBe('Heat: 3/5; Content: 240 g; Maker: My-Chilli')
  })
})
