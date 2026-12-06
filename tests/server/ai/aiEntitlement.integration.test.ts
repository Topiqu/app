// @vitest-environment node
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

mockNuxtImport('useRuntimeConfig', () => () => ({ anthropic: { apiKey: 'test-key' } }))

describe.skipIf(!databaseEnabled)('AI route entitlement on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const runFactCheck = vi.fn(async () => ({ result: { counts: { total: 2 } }, usage: { totalTokens: 321 } }))
  const recordAiUsage = vi.fn()
  let paid: string
  let basic: string
  let writer: string
  let basicOwner: string

  const body = { title: 'Claims', excerpt: null, content: '<p>Water boils at 100 °C.</p>', sources: [], language: 'en' }
  const factCheck = async (userId: string, tenant: string) =>
    callRoute('articles/fact-check.post.ts', { user: await fixtures.signIn(userId, tenant), body })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('server/utils/requireAiPlan', 'shared/utils/articleFactCheck', 'shared/utils/language')
    vi.stubGlobal('ensureMinAccountAge', async () => undefined)
    vi.stubGlobal('consumeRateLimit', async () => true)
    vi.stubGlobal('inspectFactCheckSources', async () => [])
    vi.stubGlobal('limitFactCheckSources', (sources: unknown[]) => sources)
    vi.stubGlobal('withAiSpend', (_tenant: string, run: () => unknown) => run())
    vi.stubGlobal('runArticleFactCheck', runFactCheck)
    vi.stubGlobal('recordAiUsage', recordAiUsage)
    paid = await fixtures.tenant({ plan: 'CUSTOM' })
    basic = await fixtures.tenant({ plan: 'BASIC' })
    writer = await fixtures.user()
    basicOwner = await fixtures.user()
    const owner = await fixtures.user()
    await fixtures.member(paid, owner, 'OWNER')
    await fixtures.member(paid, writer, 'MEMBER', ['ARTICLE_WRITE'])
    await fixtures.member(basic, basicOwner, 'OWNER')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('needs AI_USE and a plan with AI before calling the provider', async () => {
    await expect(factCheck(writer, paid)).rejects.toMatchObject({
      statusCode: 403,
      message: 'Missing tenant scope: AI_USE',
    })
    await expect(factCheck(basicOwner, basic)).rejects.toMatchObject({
      statusCode: 403,
      message: 'common.errors.featureNotInPlan',
    })
    expect(runFactCheck).not.toHaveBeenCalled()
    expect(recordAiUsage).not.toHaveBeenCalled()
  })

  it('logs the provider usage under the caller’s blog', async () => {
    await db.tenantMembership.updateMany({
      where: { clientSiteId: paid, userId: writer },
      data: { scopes: ['ARTICLE_WRITE', 'AI_USE'] },
    })
    await factCheck(writer, paid)
    expect(recordAiUsage).toHaveBeenCalledWith(
      paid,
      321,
      'ARTICLE_FACT_CHECK',
      expect.anything(),
      expect.anything(),
      writer,
    )
  })
})
