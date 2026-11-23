// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { createFixtures, databaseEnabled, routeEvent, stubServerRuntime, testDb } from '../helpers/routeHarness'
import { requireArticleAccess, requireTenantMember, requireTenantScope } from '../../server/utils/tenantMembership'

describe.skipIf(!databaseEnabled)('tenant guards on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let writer: string
  let colleagueArticle: string
  let ownArticle: string

  const as = async (userId: string, clientSiteId: string | null = tenant) =>
    routeEvent({ user: await fixtures.signIn(userId, clientSiteId) })
  const article = async (clientSiteId: string, userId: string) => {
    const id = randomUUID()
    await db.article.create({
      data: { id, clientSiteId, userId, language: 'en', slug: id, title: 'T', content: '<p>B</p>' },
    })
    return id
  }

  beforeAll(async () => {
    await stubServerRuntime()
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant({ plan: 'CUSTOM' })
    owner = await fixtures.user()
    writer = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(tenant, writer, 'MEMBER', ['ARTICLE_WRITE'])
    colleagueArticle = await article(tenant, owner)
    ownArticle = await article(tenant, writer)
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  describe('membership', () => {
    it('refuses a session opened before a downgrade took the member’s seat, but keeps the owner', async () => {
      const shrinking = await fixtures.tenant({ plan: 'CUSTOM' })
      const extra = await fixtures.user()
      await fixtures.member(shrinking, owner, 'OWNER')
      await fixtures.member(shrinking, extra, 'MEMBER', ['ARTICLE_WRITE'])
      const stale = await as(extra, shrinking)
      await db.clientSite.update({ where: { id: shrinking }, data: { plan: 'BASIC' } })
      await expect(requireTenantMember(stale)).rejects.toMatchObject({
        statusCode: 403,
        data: { code: 'TEAM_SEAT_LIMIT' },
      })
      await expect(requireTenantMember(await as(owner, shrinking))).resolves.toBeTruthy()
    })

    it('refuses a removed membership and a deactivated tenant', async () => {
      const closed = await fixtures.tenant({ plan: 'CUSTOM' })
      const removed = await fixtures.user()
      await fixtures.member(closed, owner, 'OWNER')
      await db.tenantMembership.create({
        data: {
          clientSiteId: tenant,
          userId: removed,
          role: 'MEMBER',
          scopes: ['ARTICLE_WRITE'],
          deletedAt: new Date(),
        },
      })
      await expect(requireTenantMember(await as(removed))).rejects.toMatchObject({ statusCode: 403 })

      await db.clientSite.update({ where: { id: closed }, data: { deletedAt: new Date() } })
      await expect(requireTenantMember(await as(owner, closed))).rejects.toMatchObject({ statusCode: 403 })
    })

    it('refuses a session without an active tenant and a tenant the user does not belong to', async () => {
      await expect(requireTenantMember(await as(writer, null))).rejects.toMatchObject({ statusCode: 403 })
      await expect(requireTenantMember(await as(writer), otherTenant)).rejects.toMatchObject({ statusCode: 403 })
    })

    it('gives a superadmin owner rights in any tenant', async () => {
      const admin = await fixtures.user({ role: 'superadmin' })
      await expect(requireTenantScope(await as(admin, null), 'BILLING_CHANGE', otherTenant)).resolves.toMatchObject({
        membership: { role: 'OWNER', clientSiteId: otherTenant },
      })
    })
  })

  describe('scope', () => {
    it('refuses a member without the scope and admits one holding it', async () => {
      await expect(requireTenantScope(await as(writer), 'TENANT_SETTINGS')).rejects.toMatchObject({
        statusCode: 403,
        message: 'Missing tenant scope: TENANT_SETTINGS',
      })
      await expect(requireTenantScope(await as(writer), 'ARTICLE_WRITE')).resolves.toMatchObject({
        membership: { userId: writer },
      })
    })

    it('admits the owner whatever scopes are stored', async () => {
      await expect(requireTenantScope(await as(owner), 'BILLING_CHANGE')).resolves.toBeTruthy()
    })
  })

  describe('article access', () => {
    it('answers 404 for an unknown article', async () => {
      await expect(requireArticleAccess(await as(writer), randomUUID())).rejects.toMatchObject({ statusCode: 404 })
    })

    it('checks membership in the article’s tenant, not the active one', async () => {
      const foreign = await article(otherTenant, writer)
      await expect(requireArticleAccess(await as(writer), foreign)).rejects.toMatchObject({ statusCode: 403 })
    })

    it('lets an author edit their own article but needs ARTICLE_WRITE_OTHERS for a colleague’s', async () => {
      await expect(requireArticleAccess(await as(writer), ownArticle)).resolves.toMatchObject({
        article: { userId: writer },
      })
      await expect(requireArticleAccess(await as(writer), colleagueArticle)).rejects.toMatchObject({
        statusCode: 403,
        message: 'Missing tenant scope: ARTICLE_WRITE_OTHERS',
      })
    })

    it('needs ARTICLE_WRITE even for one’s own article', async () => {
      const reviewer = await fixtures.user()
      await fixtures.member(tenant, reviewer, 'MEMBER', ['ARTICLE_WRITE_OTHERS'])
      await expect(requireArticleAccess(await as(reviewer), await article(tenant, reviewer))).rejects.toMatchObject({
        message: 'Missing tenant scope: ARTICLE_WRITE',
      })
    })
  })
})
