import { describe, expect, it } from 'vitest'

import type { FactCheckClaim } from '../../shared/types/articleFactCheck'

import { extractReadableSource, limitFactCheckSources } from '../../server/utils/factCheckSources'
import { factCheckCounts, normalizeFactCheckUrl, sortFactCheckClaims } from '../../shared/utils/articleFactCheck'

const claim = (overrides: Partial<FactCheckClaim> = {}): FactCheckClaim => ({
  id: 'claim',
  text: 'The product launched in 2026.',
  blockIndex: 0,
  verdict: 'supported',
  importance: 'medium',
  explanation: 'The source states the same date.',
  sourceMatches: [],
  ...overrides,
})

describe('article fact-check helpers', () => {
  it('normalizes URLs for deterministic duplicate detection', () => {
    expect(normalizeFactCheckUrl('https://EXAMPLE.com:443/report#results')).toBe('https://example.com/report')
  })

  it('counts problem verdicts without presenting unverifiable claims as errors', () => {
    const counts = factCheckCounts([
      claim(),
      claim({ verdict: 'partial' }),
      claim({ verdict: 'unsupported' }),
      claim({ verdict: 'contradicted' }),
      claim({ verdict: 'unverifiable' }),
    ])
    expect(counts).toMatchObject({ total: 5, supported: 1, problematic: 3, unverifiable: 1 })
  })

  it('prioritizes contradictions and important claims over supported ones', () => {
    const sorted = sortFactCheckClaims([
      claim({ id: 'supported', verdict: 'supported' }),
      claim({ id: 'low', verdict: 'unsupported', importance: 'low' }),
      claim({ id: 'critical', verdict: 'contradicted', importance: 'high' }),
    ])
    expect(sorted.map((item) => item.id)).toEqual(['critical', 'low', 'supported'])
  })

  it('shares the same source character budget across public and company material', () => {
    const sources = Array.from({ length: 18 }, (_, index) => ({
      index,
      url: index < 10 ? 'https://example.test/report' : '',
      status: 'ready' as const,
      content: 'a'.repeat(24_000),
    }))
    const limited = limitFactCheckSources(sources)
    expect(limited.reduce((total, source) => total + (source.content?.length ?? 0), 0)).toBeLessThanOrEqual(80_000)
    expect(limited).toHaveLength(18)
  })

  it('extracts readable article text and publication metadata from a source', () => {
    const source = extractReadableSource(`
      <html><head><title>Research report</title><meta property="article:published_time" content="2026-09-01"></head>
      <body><nav>Navigation that should be ignored</nav><article><h1>Research report</h1>
      <p>The measured system completed the task three times faster in the controlled benchmark.</p></article></body></html>
    `)
    expect(source.title).toBe('Research report')
    expect(source.publishedAt).toBe('2026-09-01')
    expect(source.content).toContain('three times faster')
    expect(source.content).not.toContain('Navigation')
  })

  it('keeps redline deletions and insertions distinguishable', () => {
    const source = extractReadableSource(`
      <html><body><main><p>Stavební dozor vyžaduje alespoň<del> 3 roky</del><ins> 5 let</ins> praxe při provádění staveb.</p>
      <p>Rušené ustanovení zní <s>původní text</s> a <strike>jiný text</strike>; prázdná značka<del> </del> zmizí.</p></main></body></html>
    `)
    expect(source.content).toContain('alespoň [deleted: 3 roky] [inserted: 5 let] praxe')
    expect(source.content).toContain('[deleted: původní text] a [deleted: jiný text];')
    expect(source.content).toContain('prázdná značka zmizí')
  })
})
