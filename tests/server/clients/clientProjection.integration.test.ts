// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { CLIENT_SITE_SECRET_FIELDS } from '../../../shared/utils/clientSiteFields'
import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('client site projection on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let otherOwner: string
  let domain: string

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/listQuery',
      'server/utils/billingAccount',
      'server/utils/articleCreditWallet',
      'shared/utils/clientSiteFields',
      'shared/utils/domain',
      'shared/utils/widgets',
      'shared/utils/trial',
      'shared/utils/seo',
      'server/utils/searchTrust',
      'server/utils/articleViewerAccess',
    )
    vi.stubGlobal('getPagination', async () => ({ skip: 0, take: 50 }))
    tenant = await fixtures.tenant({ plan: 'PRO' })
    otherTenant = await fixtures.tenant({ plan: 'PRO' })
    owner = await fixtures.user()
    otherOwner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(otherTenant, otherOwner, 'OWNER')
    await db.user.update({ where: { id: owner }, data: { clientSiteId: tenant } })
    const site = await db.clientSite.update({
      where: { id: tenant },
      data: {
        stripeCustomerId: 'cus_secret',
        stripeSubscriptionId: 'sub_secret',
        focus: 'Internal brief',
        monthlyPaymentCents: 4900,
      },
    })
    domain = site.domain
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  const secrets = (site: Record<string, unknown>) => CLIENT_SITE_SECRET_FIELDS.filter((field) => field in site)

  describe('without a session', () => {
    it('serves a publication by domain without any secret field', async () => {
      const site = await callRoute('clients/slug/[slug].ts', { params: { slug: domain } })
      expect(site).toMatchObject({ id: tenant })
      expect(secrets(site)).toEqual([])
      // Search trust is read from private fields; only the verdict goes out.
      expect(typeof site.searchTrusted).toBe('boolean')
      expect('createdAt' in site).toBe(false)
    })

    it('serves an author’s publication without any secret field', async () => {
      const site = await callRoute('clients/[id]/by-userid.get.ts', { params: { id: owner } })
      expect(site).toMatchObject({ id: tenant })
      expect(secrets(site)).toEqual([])
    })
  })

  describe('with a session', () => {
    it('lists every client site only for a superadmin', async () => {
      await expect(
        callRoute('clients/index.get.ts', { user: await fixtures.signIn(owner, tenant) }),
      ).rejects.toMatchObject({ statusCode: 403 })

      const admin = await fixtures.user({ role: 'superadmin' })
      const { data } = await callRoute('clients/index.get.ts', {
        user: await fixtures.signIn(admin),
        query: { name: fixtures.tag },
      })
      expect(data.map((site: { id: string }) => site.id)).toEqual(expect.arrayContaining([tenant, otherTenant]))
    })

    it('reports the status of the session’s tenant whatever the request names', async () => {
      const status = await callRoute('clients/status.get.ts', {
        user: await fixtures.signIn(owner, tenant),
        params: { id: otherTenant },
        query: { clientSiteId: otherTenant },
      })
      expect(status).toMatchObject({ id: tenant })
    })
  })
})
