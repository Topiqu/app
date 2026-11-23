// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { createFixtures, databaseEnabled, stubModules, stubServerRuntime, testDb } from '../../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('cron billing writes on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const cancelLanguages = vi.fn(async () => undefined)

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/databaseError',
      'server/utils/transaction',
      'shared/utils/domain',
      'server/utils/domainVerification',
      'server/utils/domains/fallback',
      'server/utils/domains/entitlement',
      'server/utils/planFeatures',
      'server/utils/billingAccount',
      'shared/utils/articleCredits',
      'server/utils/articleCreditWallet',
      'shared/utils/trial',
      'server/utils/generationSchedule',
      'server/utils/trialDowngrade',
    )
    vi.stubGlobal('cancelTranslationLanguageSubscription', cancelLanguages)
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('hands a generation slot to exactly one of two overlapping runs', async () => {
    const id = await fixtures.tenant()
    const slot = new Date('2026-11-23T08:00:00Z')
    const following = new Date('2026-11-24T08:00:00Z')
    await db.clientSite.update({ where: { id }, data: { nextReleaseAt: slot } })

    const claims = await Promise.all(Array.from({ length: 4 }, () => claimSlot(id, slot, following)))
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(await claimSlot(id, slot, following)).toBe(false)
    expect((await db.clientSite.findUniqueOrThrow({ where: { id } })).nextReleaseAt).toEqual(following)
  })

  it('downgrades an expired trial once and keeps the credit it already holds', async () => {
    const id = await fixtures.tenant({ plan: 'PREMIUM' })
    await db.clientSite.update({
      where: { id },
      data: { trialStartedAt: new Date(Date.now() - 15 * 86_400_000), trialEndsAt: new Date(Date.now() - 60_000) },
    })
    await creditArticleCredits({
      clientSiteId: id,
      amount: 7,
      source: 'PURCHASE',
      idempotencyKey: `trial-downgrade:${id}`,
      reason: 'Bought during the trial',
    })

    const runs = await Promise.all([downgradeExpiredTrial(id), downgradeExpiredTrial(id)])
    expect(runs.filter(Boolean)).toHaveLength(1)
    expect(cancelLanguages).toHaveBeenCalledTimes(1)
    expect((await db.clientSite.findUniqueOrThrow({ where: { id } })).plan).toBe('BASIC')
    expect((await db.articleCreditWallet.findUniqueOrThrow({ where: { id } })).balance).toBe(7)
  })

  it('leaves a trial Stripe already bills alone', async () => {
    const id = await fixtures.tenant({ plan: 'PREMIUM' })
    await db.clientSite.update({
      where: { id },
      data: {
        trialStartedAt: new Date(Date.now() - 15 * 86_400_000),
        trialEndsAt: new Date(Date.now() - 60_000),
        stripeSubscriptionId: `sub_${id}`,
      },
    })
    expect(await downgradeExpiredTrial(id)).toBe(false)
    expect((await db.clientSite.findUniqueOrThrow({ where: { id } })).plan).toBe('PREMIUM')
  })
})
