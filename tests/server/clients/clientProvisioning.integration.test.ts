// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('hand-provisioned blogs on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const owners: string[] = []

  const provision = async (plan: 'BASIC' | 'PRO' | 'PREMIUM', user?: SessionUser) => {
    const name = `prov-${fixtures.tag}-${plan.toLowerCase()}`
    const created = await callRoute('clients/index.post.ts', {
      user: user ?? (await fixtures.signIn(await fixtures.user({ role: 'superadmin' }))),
      body: { name, email: `${name}@example.test`, domain: `${name}.topiqu.test`, plan },
    })
    fixtures.adoptTenant(created.clientSite.id)
    owners.push(created.user.id)
    return created
  }

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'shared/utils/domain',
      'server/utils/databaseError',
      'server/utils/domainVerification',
      'server/utils/domains/fallback',
      'server/utils/domains/entitlement',
      'server/utils/planFeatures',
      'server/utils/billingAccount',
      'shared/utils/articleCredits',
      'server/utils/articleCreditWallet',
      'server/utils/ensureAiAuthor',
      'server/utils/userLog',
    )
    vi.stubGlobal('reportCaughtError', async () => undefined)
    vi.stubGlobal('invalidateAuthor', async () => undefined)
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await db.user.deleteMany({ where: { id: { in: owners } } })
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('gives a paid hand-provisioned plan a permanent contract and its owner every scope', async () => {
    for (const plan of ['PRO', 'PREMIUM'] as const) {
      const { clientSite, user } = await provision(plan)
      expect(await db.clientSite.findUniqueOrThrow({ where: { id: clientSite.id } })).toMatchObject({
        plan,
        billingPlan: 'PERMANENT',
      })
      expect(
        await db.tenantMembership.findFirstOrThrow({ where: { clientSiteId: clientSite.id, userId: user.id } }),
      ).toMatchObject({ role: 'OWNER', scopes: expect.arrayContaining(['MEMBER_CONTROL', 'TENANT_SETTINGS']) })
    }
    const basic = await provision('BASIC')
    expect((await db.clientSite.findUniqueOrThrow({ where: { id: basic.clientSite.id } })).billingPlan).not.toBe(
      'PERMANENT',
    )
  })

  it('is for superadmins only', async () => {
    const admin = await fixtures.user()
    const tenant = await fixtures.tenant()
    await fixtures.member(tenant, admin, 'OWNER')
    await expect(provision('PREMIUM', await fixtures.signIn(admin, tenant))).rejects.toMatchObject({ statusCode: 401 })
  })
})
