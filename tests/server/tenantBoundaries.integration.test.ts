// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { invitationToken, invitationTokenHash } from '../../server/utils/tenantInvitation'
import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../helpers/routeHarness'

mockNuxtImport('useRuntimeConfig', () => () => ({ public: { baseDomain: 'topiqu.test' } }))

describe.skipIf(!databaseEnabled)('tenant boundaries on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let member: string
  let writer: string
  let outsider: string
  let ownArticle: string
  let ownerArticle: string
  const logAction = vi.fn(async (_entry: { action: string }) => undefined)
  const logged = (action: string) => logAction.mock.calls.some(([entry]) => entry.action === action)

  const article = async (clientSiteId: string, userId: string) => {
    const id = randomUUID()
    await db.article.create({
      data: { id, clientSiteId, userId, language: 'en', slug: id, title: 'Title', content: '<p>Body</p>' },
    })
    return id
  }

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/planFeatures',
      'server/utils/listQuery',
      'server/utils/billingAccount',
      'server/utils/articleCreditWallet',
      'shared/utils/translationLanguages',
      'server/utils/apiKeys',
      'server/utils/tenantInvitation',
      'server/utils/domainVerification',
      'server/utils/ensureAiAuthor',
      'server/utils/databaseError',
      'shared/utils/domain',
      'shared/zod/enums/Language.schema',
      'shared/zod/enums/Theme.schema',
    )
    vi.stubGlobal('logAction', logAction)
    vi.stubGlobal('consumeRateLimit', async () => true)
    vi.stubGlobal('getPagination', async () => ({ skip: 0, take: 50 }))
    // CUSTOM without a seat count has no seat limit, so every member here stays active.
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant({ plan: 'PREMIUM' })
    owner = await fixtures.user()
    member = await fixtures.user()
    writer = await fixtures.user()
    outsider = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(tenant, member)
    await fixtures.member(tenant, writer, 'MEMBER', ['ARTICLE_WRITE'])
    await fixtures.member(otherTenant, outsider, 'OWNER')
    ownArticle = await article(tenant, writer)
    ownerArticle = await article(tenant, owner)
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  describe('memberships', () => {
    it('allows one active owner per tenant', async () => {
      await expect(fixtures.member(tenant, member, 'OWNER')).rejects.toThrow()
      const second = await fixtures.user()
      await expect(fixtures.member(tenant, second, 'OWNER')).rejects.toThrow()
    })

    it('keeps one membership per user and tenant', async () => {
      await expect(fixtures.member(tenant, writer, 'MEMBER')).rejects.toThrow()
    })

    it('turns a session into a reader once its membership is gone, and forgets the tenant', async () => {
      const leaving = await fixtures.user()
      const membership = await fixtures.member(tenant, leaving, 'MEMBER', ['ARTICLE_WRITE'])
      expect(await fixtures.signIn(leaving, tenant)).toMatchObject({ role: 'admin', clientSiteId: tenant })

      await db.tenantMembership.update({ where: { id: membership.id }, data: { deletedAt: new Date() } })
      const session = await fixtures.signIn(leaving, tenant)
      expect(session).toMatchObject({ role: 'reader', clientSiteId: '', scopes: [] })
      expect(await db.session.findUnique({ where: { id: session.sessionId } })).toMatchObject({ clientSiteId: null })
    })

    it('ends the removed member’s sessions on that tenant', async () => {
      vi.stubGlobal('sendEmail', async () => undefined)
      const removed = await fixtures.user()
      const membership = await fixtures.member(tenant, removed, 'MEMBER', ['ARTICLE_WRITE'])
      const session = await fixtures.signIn(removed, tenant)

      await callRoute('tenant/members/[id].delete.ts', {
        method: 'DELETE',
        user: await fixtures.signIn(owner, tenant),
        params: { id: membership.id },
      })

      expect(await db.session.findUnique({ where: { id: session.sessionId } })).toMatchObject({ clientSiteId: null })
      expect(await db.tenantMembership.findUnique({ where: { id: membership.id } })).toBeNull()
      expect(logged('TENANT_MEMBER_REMOVED')).toBe(true)
    })

    it('refuses member removal without MEMBER_CONTROL', async () => {
      const target = await db.tenantMembership.findFirstOrThrow({ where: { clientSiteId: tenant, userId: writer } })
      await expect(
        callRoute('tenant/members/[id].delete.ts', {
          method: 'DELETE',
          user: await fixtures.signIn(member, tenant),
          params: { id: target.id },
        }),
      ).rejects.toMatchObject({ statusCode: 403 })
    })
  })

  describe('active tenant', () => {
    it('stores the selected tenant on the session, not on the user', async () => {
      const both = await fixtures.user()
      await fixtures.member(tenant, both, 'MEMBER')
      await fixtures.member(otherTenant, both, 'MEMBER')
      const user = await fixtures.signIn(both, tenant)

      await callRoute('tenant/active.post.ts', { user, body: { clientSiteId: otherTenant } })

      expect(await db.session.findUnique({ where: { id: user.sessionId } })).toMatchObject({
        clientSiteId: otherTenant,
      })
      expect(await db.user.findUnique({ where: { id: both } })).toMatchObject({ clientSiteId: null })
      expect(logged('ACTIVE_TENANT_CHANGED')).toBe(true)
    })

    it('refuses a tenant the user is not a member of', async () => {
      await expect(
        callRoute('tenant/active.post.ts', {
          user: await fixtures.signIn(member, tenant),
          body: { clientSiteId: otherTenant },
        }),
      ).rejects.toMatchObject({ statusCode: 403 })
    })
  })

  describe('invitations', () => {
    const invite = async (email: string, data: { revokedAt?: Date; expiresAt?: Date } = {}, clientSiteId = tenant) => {
      const token = invitationToken()
      const invitation = await db.tenantInvitation.create({
        data: {
          clientSiteId,
          email,
          tokenHash: invitationTokenHash(token),
          scopes: ['ARTICLE_WRITE'],
          invitedById: owner,
          expiresAt: new Date(Date.now() + 86_400_000),
          ...data,
        },
      })
      return { token, id: invitation.id }
    }

    it('refuses an invitation accepted from another account and leaves it usable', async () => {
      const invited = await fixtures.user()
      const { email } = await db.user.findUniqueOrThrow({ where: { id: invited } })
      const { token, id } = await invite(email)
      const wrong = await fixtures.user()

      await expect(
        callRoute('invitations/[token].post.ts', {
          user: await fixtures.signIn(wrong),
          params: { token },
          body: { action: 'accept' },
        }),
      ).rejects.toMatchObject({ statusCode: 403, data: { code: 'INVITATION_EMAIL_MISMATCH' } })
      expect(await db.tenantMembership.findFirst({ where: { clientSiteId: tenant, userId: wrong } })).toBeNull()
      expect(await db.tenantInvitation.findUnique({ where: { id } })).toMatchObject({ acceptedAt: null })
    })

    it('makes the invited account a member with exactly the invited scopes', async () => {
      const invited = await fixtures.user()
      const { email } = await db.user.findUniqueOrThrow({ where: { id: invited } })
      const { token } = await invite(email)
      const user = await fixtures.signIn(invited)

      await callRoute('invitations/[token].post.ts', { user, params: { token }, body: { action: 'accept' } })

      expect(await db.tenantMembership.findFirst({ where: { clientSiteId: tenant, userId: invited } })).toMatchObject({
        role: 'MEMBER',
        scopes: ['ARTICLE_WRITE'],
      })
      expect(logged('TENANT_INVITATION_ACCEPTED')).toBe(true)
      await expect(
        callRoute('invitations/[token].post.ts', { user, params: { token }, body: { action: 'accept' } }),
      ).rejects.toMatchObject({ statusCode: 409 })
    })

    it('does not consume an invitation once the blog has no seat left', async () => {
      const basic = await fixtures.tenant({ plan: 'BASIC' })
      await fixtures.member(basic, owner, 'OWNER')
      const invited = await fixtures.user()
      const { email } = await db.user.findUniqueOrThrow({ where: { id: invited } })
      const { token, id } = await invite(email, {}, basic)

      await expect(
        callRoute('invitations/[token].post.ts', {
          user: await fixtures.signIn(invited),
          params: { token },
          body: { action: 'accept' },
        }),
      ).rejects.toMatchObject({ statusCode: 403, data: { code: 'TEAM_SEAT_LIMIT' } })
      expect(await db.tenantMembership.findFirst({ where: { clientSiteId: basic, userId: invited } })).toBeNull()
      expect(await db.tenantInvitation.findUnique({ where: { id } })).toMatchObject({ acceptedAt: null })
    })

    it.each([
      ['revoked', { revokedAt: new Date() }, 'INVITATION_REVOKED'],
      ['expired', { expiresAt: new Date(Date.now() - 1000) }, 'INVITATION_EXPIRED'],
    ])('refuses a %s invitation', async (_state, data, code) => {
      const invited = await fixtures.user()
      const { email } = await db.user.findUniqueOrThrow({ where: { id: invited } })
      const { token } = await invite(email, data)
      await expect(
        callRoute('invitations/[token].post.ts', {
          user: await fixtures.signIn(invited),
          params: { token },
          body: { action: 'accept' },
        }),
      ).rejects.toMatchObject({ statusCode: 410, data: { code } })
      expect(await db.tenantMembership.findFirst({ where: { clientSiteId: tenant, userId: invited } })).toBeNull()
    })
  })

  describe('self-service blogs', () => {
    it('creates a Basic blog owned by the caller whatever plan the request names', async () => {
      const founder = await fixtures.user()
      const user = await fixtures.signIn(founder)
      const site = await callRoute('tenant/index.post.ts', {
        user,
        body: {
          name: `new-${fixtures.tag}`,
          subdomain: `new-${fixtures.tag}`,
          language: 'en',
          selectedPlan: 'PREMIUM',
        },
      })
      fixtures.adoptTenant(site.id)

      expect(await db.clientSite.findUnique({ where: { id: site.id } })).toMatchObject({ plan: 'BASIC' })
      expect(await db.tenantMembership.findFirst({ where: { clientSiteId: site.id, userId: founder } })).toMatchObject({
        role: 'OWNER',
      })
      expect(await db.session.findUnique({ where: { id: user.sessionId } })).toMatchObject({ clientSiteId: site.id })
      expect(logged('TENANT_CREATED')).toBe(true)
    })
  })

  describe('scope guards', () => {
    it.each([
      ['api-keys/index.get.ts', 'API_KEY_CONTROL', {}],
      ['api-keys/index.post.ts', 'API_KEY_CONTROL', { body: { name: 'CI', scopes: ['READ'] } }],
      ['api-keys/[id].delete.ts', 'API_KEY_CONTROL', { method: 'DELETE', params: { id: randomUUID() } }],
      ['tags/index.get.ts', 'ARTICLE_WRITE', {}],
      ['stats/dashboard.ts', 'ANALYTICS_READ', {}],
      ['bans/[id]/index.post.ts', 'CONTENT_MODERATE', { params: { id: randomUUID() }, body: { reason: 'Spam' } }],
    ])('%s needs %s', async (file, scope, call) => {
      await expect(callRoute(file, { ...call, user: await fixtures.signIn(member, tenant) })).rejects.toMatchObject({
        statusCode: 403,
        message: `Missing tenant scope: ${scope}`,
      })
    })

    it('lets the owner list API keys without exposing their hashes', async () => {
      await db.apiKey.create({
        data: {
          clientSiteId: tenant,
          createdById: owner,
          name: 'CI',
          hash: randomUUID(),
          prefix: 'tpq_test',
          scopes: ['READ'],
        },
      })
      const { keys } = await callRoute('api-keys/index.get.ts', { user: await fixtures.signIn(owner, tenant) })
      expect(keys).toHaveLength(1)
      expect(keys[0]).not.toHaveProperty('hash')
    })

    it('rejects a request without a session', async () => {
      await expect(callRoute('api-keys/index.get.ts')).rejects.toMatchObject({ statusCode: 401 })
    })
  })

  describe('tenant settings projection', () => {
    it('returns billing, integration and AI fields only behind their scopes', async () => {
      const limited = await callRoute('clients/[id]/index.get.ts', {
        user: await fixtures.signIn(member, tenant),
        params: { id: tenant },
      })
      expect(limited).toMatchObject({ id: tenant, canDeactivate: false })
      for (const field of ['stripeCustomerId', 'gtagId', 'socials', 'focus', 'articleWallet'])
        expect(limited).not.toHaveProperty(field)

      const full = await callRoute('clients/[id]/index.get.ts', {
        user: await fixtures.signIn(owner, tenant),
        params: { id: tenant },
      })
      for (const field of ['stripeCustomerId', 'gtagId', 'socials', 'focus', 'articleWallet'])
        expect(full).toHaveProperty(field)
      expect(full).toMatchObject({ canDeactivate: true })
    })

    it('refuses another tenant’s settings', async () => {
      await expect(
        callRoute('clients/[id]/index.get.ts', {
          user: await fixtures.signIn(outsider, otherTenant),
          params: { id: tenant },
        }),
      ).rejects.toMatchObject({ statusCode: 403 })
    })
  })

  describe('articles of other authors', () => {
    it('lists only the writer’s own articles without ARTICLE_WRITE_OTHERS', async () => {
      const { data } = await callRoute('articles/search.ts', { user: await fixtures.signIn(writer, tenant) })
      const ids = data.map((row: { id: string }) => row.id)
      expect(ids).toContain(ownArticle)
      expect(ids).not.toContain(ownerArticle)
    })

    it('lists every author’s articles for the owner', async () => {
      const { data } = await callRoute('articles/search.ts', { user: await fixtures.signIn(owner, tenant) })
      expect(data.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining([ownArticle, ownerArticle]))
    })

    it('refuses tagging someone else’s article without ARTICLE_WRITE_OTHERS', async () => {
      const tag = await db.tag.create({
        data: { clientSiteId: tenant, name: `tag-${fixtures.tag}`, slug: fixtures.tag },
      })
      await expect(
        callRoute('articles/[id]/tags/index.post.ts', {
          user: await fixtures.signIn(writer, tenant),
          params: { id: ownerArticle },
          body: { tagId: tag.id },
        }),
      ).rejects.toMatchObject({ statusCode: 403, message: 'Missing tenant scope: ARTICLE_WRITE_OTHERS' })
      expect(await db.articleTag.count({ where: { articleId: ownerArticle } })).toBe(0)
    })

    it('refuses editing a translation of someone else’s article without ARTICLE_WRITE_OTHERS', async () => {
      const translation = await db.articleTranslation.create({
        data: { articleId: ownerArticle, clientSiteId: tenant, language: 'de', title: 'Titel', status: 'READY' },
      })
      await expect(
        callRoute('translations/[id]/index.patch.ts', {
          method: 'PATCH',
          user: await fixtures.signIn(writer, tenant),
          params: { id: translation.id },
          body: { title: 'Taken over', expectedUpdatedAt: null },
        }),
      ).rejects.toMatchObject({ statusCode: 403, message: 'Missing tenant scope: ARTICLE_WRITE_OTHERS' })
      expect(await db.articleTranslation.findUnique({ where: { id: translation.id } })).toMatchObject({
        title: 'Titel',
      })
    })
  })

  describe('moderation', () => {
    it('refuses deleting another reader’s comment without CONTENT_MODERATE', async () => {
      const reader = await fixtures.user()
      const comment = await db.comment.create({
        data: { articleId: ownArticle, userId: reader, content: 'A reader comment' },
      })
      await expect(
        callRoute('comments/[id]/index.delete.ts', {
          method: 'DELETE',
          user: await fixtures.signIn(writer, tenant),
          params: { id: comment.id },
          body: {},
        }),
      ).rejects.toMatchObject({ statusCode: 403 })
      expect(await db.comment.findUnique({ where: { id: comment.id } })).toMatchObject({ deletedAt: null })
    })
  })
})
