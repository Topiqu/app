import type { Language } from '../utils/language'

export type FactCheckVerdict = 'supported' | 'partial' | 'unsupported' | 'contradicted' | 'unverifiable'
export type FactCheckImportance = 'high' | 'medium' | 'low'
export type FactCheckSourceStatus = 'ready' | 'duplicate' | 'invalid' | 'unreachable' | 'unsupported-content'

export interface ArticleFactCheckInput {
  title: string
  excerpt: string | null
  content: string
  sources: string[]
  language: Language
}

export interface FactCheckKnowledgeEvidence {
  sourceId: string
  version: number
  asOf: string | null
  product: {
    id: string
    price: string | null
    currency: string | null
    availability: 'IN_STOCK' | 'PREORDER' | 'BACKORDER' | 'OUT_OF_STOCK' | null
  } | null
}

export interface FactCheckKnowledgeFreshness {
  changed: boolean
  currentProduct: FactCheckKnowledgeEvidence['product']
}

export interface FactCheckSource {
  index: number
  url: string
  status: FactCheckSourceStatus
  title?: string
  publishedAt?: string
  knowledge?: FactCheckKnowledgeEvidence
  duplicateOf?: number
  detail?: 'invalid-url' | 'private-host' | 'http-error' | 'timeout' | 'too-large' | 'not-readable'
}

export interface FactCheckSourceMatch {
  sourceIndex: number
  support: 'full' | 'partial' | 'contradiction' | 'context'
  evidence: string
}

export interface FactCheckClaim {
  id: string
  text: string
  blockIndex: number
  verdict: FactCheckVerdict
  importance: FactCheckImportance
  explanation: string
  sourceMatches: FactCheckSourceMatch[]
}

export interface FactCheckRevision {
  articleId: string
  editVersion: number
}

export interface FactCheckHistoryEntry {
  id: string
  editVersion: number
  analyzedAt: string
}

export interface ArticleFactCheckHistory {
  entries: FactCheckHistoryEntry[]
  report: ArticleFactCheckResult | null
}

export interface ArticleFactCheckResult {
  analyzedAt: string
  saved?: FactCheckHistoryEntry | null
  claims: FactCheckClaim[]
  sources: FactCheckSource[]
  counts: Record<FactCheckVerdict, number> & { total: number; problematic: number }
}
