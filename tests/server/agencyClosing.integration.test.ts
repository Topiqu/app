// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('closing agency billing routes on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const useStripe = vi.fn(() => {
    throw new Error('Stripe must not be reached')
  })
  const accounts: string[] = []
  let owner: string
  let member: string

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'shared/utils/language',
      'server/utils/billingOrigin',
      'server/utils/accountDeletion',
      'server/utils/agency',
    )
    vi.stubGlobal('consumeRateLimit', async () => true)
    vi.stubGlobal('useStripe', useStripe)
    owner = await fixtures.user()
    member = await fixtures.user()
    const account = await db.billingAccount.create({
      data: {
        kind: 'AGENCY',
        name: `agency-${fixtures.tag}`,
        status: 'ACTIVE',
        blogSlots: 3,
        premiumSlots: 0,
        unitBlocks: 4,
        stripeSubscriptionId: `sub_${fixtures.tag}`,
        closingAt: new Date(),
      },
    })
    accounts.push(account.id)
    await db.billingAccountMember.create({ data: { accountId: account.id, userId: owner, role: 'OWNER' } })
    await db.billingAccountMember.create({ data: { accountId: account.id, userId: member, role: 'MEMBER' } })
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await db.billingAccountMember.deleteMany({ where: { accountId: { in: accounts } } })
    await db.billingAccount.deleteMany({ where: { id: { in: accounts } } })
    await fixtures.cleanup()
    await db.$disconnect()
  })

  const quantities = { blogs: 3, premium: 0, blocks: 4 }

  it.each([
    ['checkout.post.ts', { ...quantities, origin: 'http://app.topiqu.test' }],
    ['plan.post.ts', quantities],
  ])('freezes %s while the agency closes, before reaching Stripe', async (route, body) => {
    await expect(callRoute(`agency/${route}`, { user: await fixtures.signIn(owner), body })).rejects.toMatchObject({
      statusCode: 409,
      data: { code: 'AGENCY_CLOSING' },
    })
    expect(useStripe).not.toHaveBeenCalled()
  })

  it('leaves agency billing to its owner', async () => {
    await expect(
      callRoute('agency/plan.post.ts', { user: await fixtures.signIn(member), body: quantities }),
    ).rejects.toMatchObject({ statusCode: 403 })
    await expect(
      callRoute('agency/plan.post.ts', { user: await fixtures.signIn(await fixtures.user()), body: quantities }),
    ).rejects.toMatchObject({ statusCode: 404, data: { code: 'NO_AGENCY' } })
  })
})
