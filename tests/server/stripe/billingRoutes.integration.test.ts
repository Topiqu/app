// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('blog billing routes on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const useStripe = vi.fn(() => {
    throw new Error('Stripe must not be reached')
  })
  const origin = 'http://app.topiqu.test'
  const routes = [
    ['subscribe', { plan: 'PRO', origin }],
    ['portal', { origin }],
    ['seats', { seats: 5 }],
    ['translation-languages', { quantity: 1, origin }],
    ['checkout', { pack: 'small', origin }],
  ] as const
  let closing: string
  let open: string
  let foreign: string
  let owner: string
  let openOwner: string
  let member: string

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('shared/utils/language', 'server/utils/billingOrigin', 'server/utils/accountDeletion')
    vi.stubGlobal('consumeRateLimit', async () => true)
    vi.stubGlobal('useStripe', useStripe)
    closing = await fixtures.tenant({ plan: 'CUSTOM' })
    open = await fixtures.tenant({ plan: 'PRO' })
    foreign = await fixtures.tenant({ plan: 'PRO' })
    owner = await fixtures.user()
    openOwner = await fixtures.user()
    member = await fixtures.user()
    await db.clientSite.update({ where: { id: closing }, data: { closingAt: new Date() } })
    await db.clientSite.update({ where: { id: foreign }, data: { stripeCustomerId: `cus_${fixtures.tag}` } })
    await fixtures.member(closing, owner, 'OWNER')
    await fixtures.member(closing, member, 'MEMBER', ['ARTICLE_WRITE'])
    await fixtures.member(open, openOwner, 'OWNER')
  })

  beforeEach(() => {
    useStripe.mockClear()
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it.each(routes)('%s refuses a closing blog before reaching Stripe', async (route, body) => {
    await expect(
      callRoute(`stripe/${route}.post.ts`, { user: await fixtures.signIn(owner, closing), body }),
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(useStripe).not.toHaveBeenCalled()
  })

  it.each(routes)('%s needs BILLING_CHANGE', async (route, body) => {
    await expect(
      callRoute(`stripe/${route}.post.ts`, { user: await fixtures.signIn(member, closing), body }),
    ).rejects.toMatchObject({ statusCode: 403, message: 'Missing tenant scope: BILLING_CHANGE' })
  })

  it('opens the portal of the caller’s blog, not the one the body names', async () => {
    await expect(
      callRoute('stripe/portal.post.ts', {
        user: await fixtures.signIn(openOwner, open),
        body: { origin, clientSiteId: foreign },
      }),
    ).rejects.toMatchObject({ statusCode: 400, message: 'No active subscription' })
    expect(useStripe).not.toHaveBeenCalled()
  })
})
