import type {
  ArticleFactCheckInput,
  ArticleFactCheckResult,
  FactCheckClaim,
  FactCheckVerdict,
} from '../types/articleFactCheck'

export const FACT_CHECK_LIMITS = {
  maxArticleCharacters: 60_000,
  maxSources: 10,
  maxSourceBytes: 600_000,
  maxSourceCharacters: 24_000,
  maxTotalSourceCharacters: 80_000,
  maxClaims: 40,
} as const

export const normalizeFactCheckUrl = (value: string) => {
  const url = new URL(value.trim())
  url.hash = ''
  url.hostname = url.hostname.toLowerCase()
  if ((url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80'))
    url.port = ''
  return url.toString()
}

export const factCheckCounts = (claims: FactCheckClaim[]): ArticleFactCheckResult['counts'] => {
  const counts: Record<FactCheckVerdict, number> = {
    supported: 0,
    partial: 0,
    unsupported: 0,
    contradicted: 0,
    unverifiable: 0,
  }
  claims.forEach((claim) => counts[claim.verdict]++)
  return {
    ...counts,
    total: claims.length,
    problematic: counts.partial + counts.unsupported + counts.contradicted,
  }
}

const importanceOrder = { high: 0, medium: 1, low: 2 } as const
const verdictOrder: Record<FactCheckVerdict, number> = {
  contradicted: 0,
  unsupported: 1,
  partial: 2,
  unverifiable: 3,
  supported: 4,
}

export const sortFactCheckClaims = (claims: FactCheckClaim[]) =>
  [...claims].sort(
    (a, b) =>
      verdictOrder[a.verdict] - verdictOrder[b.verdict] ||
      importanceOrder[a.importance] - importanceOrder[b.importance] ||
      a.blockIndex - b.blockIndex,
  )

/** Identity of the material the reviewer actually reads; not an editor/UI state hash. */
export const articleFactCheckSnapshot = (input: ArticleFactCheckInput) =>
  JSON.stringify({
    title: input.title.trim(),
    excerpt: input.excerpt?.trim() ?? '',
    content: input.content,
    sources: input.sources.map((source) => source.trim()).filter(Boolean),
    language: input.language,
  })
