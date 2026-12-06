// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const db = {
  clientSite: { findUnique: vi.fn() },
  keywordCluster: { findMany: vi.fn(async () => []), aggregate: vi.fn(async () => ({ _count: 0, _sum: {} })) },
}
const features = new Set<string>()
let handler: typeof import('../../server/api/keyword-plan/index.get').default

beforeAll(async () => {
  vi.stubGlobal('defineEventHandler', (run: unknown) => run)
  vi.stubGlobal('requireDb', async () => ({ user: { clientSiteId: 'site', role: 'admin' }, db }))
  vi.stubGlobal('requireTenantScope', async () => undefined)
  vi.stubGlobal('prisma', {})
  vi.stubGlobal('hasActiveFeature', async (_db: unknown, _id: string, code: string) => features.has(code))
  vi.stubGlobal('planProfile', () => 'profile')
  vi.stubGlobal('keywordMarketFor', () => 'cz')
  vi.stubGlobal('keywordMarketsFor', () => ['cz'])
  vi.stubGlobal('keywordOpportunity', () => null)
  vi.stubGlobal('rankHistoryFor', () => [])
  vi.stubGlobal('externalPublicationsFor', async () => [])
  vi.stubGlobal('coveredByExternalPublication', () => null)
  handler = (await import('../../server/api/keyword-plan/index.get')).default
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
  features.clear()
  features.add('AI').add('ARTICLE_CRONS')
})

const enabled = async (generationFrequency: string) => {
  db.clientSite.findUnique.mockResolvedValue({ language: 'cs', keywords: [], generationFrequency })
  return ((await (handler as (event: unknown) => Promise<{ enabled: boolean }>)({})) as { enabled: boolean }).enabled
}

describe('topic plan availability', () => {
  // A trial has the feature from signup but generates nothing until the tenant picks a rhythm.
  it('stays off while scheduled generation is off, even with the feature granted', async () => {
    expect(await enabled('NONE')).toBe(false)
    expect(await enabled('DAILY')).toBe(true)
  })

  it('stays off without the scheduled generation feature', async () => {
    features.delete('ARTICLE_CRONS')
    expect(await enabled('DAILY')).toBe(false)
  })
})
