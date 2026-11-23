// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../helpers/routeHarness'

const origin = { origin: 'http://app.topiqu.test' }

describe.skipIf(!databaseEnabled)('account and session access on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let member: string
  let stranger: string

  const session = (userId: string) =>
    db.session.create({ data: { userId, token: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('server/utils/authCookie', 'server/utils/authTransfer')
    vi.stubGlobal('consumeRateLimit', async () => true)
    vi.stubGlobal('reportCaughtError', async () => undefined)
    vi.stubGlobal('invalidateAuthor', async () => undefined)
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant({ plan: 'CUSTOM' })
    owner = await fixtures.user()
    member = await fixtures.user()
    stranger = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(tenant, member, 'MEMBER', ['TENANT_SETTINGS', 'ARTICLE_WRITE'])
    await fixtures.member(otherTenant, stranger, 'OWNER')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it.each([
    ['sessions/others.delete.ts', { method: 'DELETE', headers: origin }],
    ['sessions/[sessionId].delete.ts', { method: 'DELETE', headers: origin, params: { sessionId: randomUUID() } }],
    ['clients/[id]/index.delete.ts', { method: 'DELETE', params: { id: randomUUID() } }],
    ['users/[id]/index.get.ts', { params: { id: randomUUID() } }],
    ['users/[id]/index.delete.ts', { method: 'DELETE', params: { id: randomUUID() } }],
    ['users/export.get.ts', {}],
    ['notifications/read.post.ts', { body: {} }],
    ['notifications/poll.get.ts', {}],
    ['follows/followed.get.ts', {}],
    ['drafts/index.get.ts', {}],
    ['series/index.get.ts', {}],
    ['admin/operations.get.ts', {}],
  ] as const)('%s refuses an anonymous request', async (file, call) => {
    await expect(callRoute(file, call)).rejects.toMatchObject({ statusCode: 401 })
  })

  it.each([
    ['admin/operations.get.ts', {}],
    [
      'admin/webhook-deliveries/[id]/retry.post.ts',
      { headers: origin, params: { id: randomUUID() }, body: { confirmDuplicateRisk: true } },
    ],
  ] as const)('%s is for superadmins only', async (file, call) => {
    await expect(callRoute(file, { ...call, user: await fixtures.signIn(owner, tenant) })).rejects.toMatchObject({
      statusCode: 403,
    })
  })

  it('refuses a superadmin webhook retry sent from another origin', async () => {
    const admin = await fixtures.user({ role: 'superadmin' })
    await expect(
      callRoute('admin/webhook-deliveries/[id]/retry.post.ts', {
        headers: { origin: 'https://evil.example' },
        user: await fixtures.signIn(admin),
        params: { id: randomUUID() },
        body: { confirmDuplicateRisk: true },
      }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('shows another account’s profile to nobody but a superadmin', async () => {
    await expect(
      callRoute('users/[id]/index.get.ts', { user: await fixtures.signIn(member, tenant), params: { id: owner } }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('deactivates an account only for a superadmin, never their own', async () => {
    const admin = await fixtures.user({ role: 'superadmin' })
    const remove = async (actor: string, id: string) =>
      callRoute('users/[id]/index.delete.ts', { method: 'DELETE', user: await fixtures.signIn(actor), params: { id } })
    await expect(remove(owner, member)).rejects.toMatchObject({ statusCode: 403 })
    await expect(remove(member, member)).rejects.toMatchObject({ statusCode: 403 })
    await expect(remove(admin, admin)).rejects.toMatchObject({ statusCode: 403 })
    const live = await db.user.findMany({ where: { id: { in: [owner, member, admin] }, deletedAt: null } })
    expect(live).toHaveLength(3)
  })

  describe('sessions', () => {
    it('revokes no session of another account and answers 404 for it', async () => {
      const foreign = await session(stranger)
      await expect(
        callRoute('sessions/[sessionId].delete.ts', {
          method: 'DELETE',
          headers: origin,
          user: await fixtures.signIn(member, tenant),
          params: { sessionId: foreign.id },
        }),
      ).rejects.toMatchObject({ statusCode: 404 })
      expect(await db.session.findUnique({ where: { id: foreign.id } })).not.toBeNull()
    })

    it('signs out only the caller’s other devices', async () => {
      const user = await fixtures.signIn(member, tenant)
      const device = await session(member)
      const foreign = await session(stranger)
      await expect(
        callRoute('sessions/others.delete.ts', { method: 'DELETE', headers: origin, user }),
      ).resolves.toMatchObject({ success: true })
      expect(await db.session.findUnique({ where: { id: device.id } })).toBeNull()
      expect(await db.session.findUnique({ where: { id: user.sessionId } })).not.toBeNull()
      expect(await db.session.findUnique({ where: { id: foreign.id } })).not.toBeNull()
    })

    it('refuses a revocation sent from another origin', async () => {
      const device = await session(member)
      await expect(
        callRoute('sessions/others.delete.ts', {
          method: 'DELETE',
          headers: { origin: 'https://evil.example' },
          user: await fixtures.signIn(member, tenant),
        }),
      ).rejects.toMatchObject({ statusCode: 403 })
      expect(await db.session.findUnique({ where: { id: device.id } })).not.toBeNull()
    })
  })

  describe('blog deactivation', () => {
    const deactivate = async (actor: string, id: string, query?: Record<string, string>) =>
      callRoute('clients/[id]/index.delete.ts', {
        method: 'DELETE',
        user: await fixtures.signIn(actor, tenant),
        params: { id },
        query,
        body: { confirmation: (await db.clientSite.findUniqueOrThrow({ where: { id } })).domain },
      })
    const live = async (id: string) => (await db.clientSite.findUniqueOrThrow({ where: { id } })).deletedAt === null

    it('refuses a member who is not the owner and a tenant the caller does not belong to', async () => {
      await expect(deactivate(member, tenant)).rejects.toMatchObject({ statusCode: 403 })
      await expect(deactivate(owner, otherTenant)).rejects.toMatchObject({ statusCode: 403 })
      expect(await live(tenant)).toBe(true)
      expect(await live(otherTenant)).toBe(true)
    })

    it('does not let the owner turn deactivation into permanent deletion', async () => {
      await expect(deactivate(owner, tenant, { hard: 'true' })).rejects.toMatchObject({ statusCode: 403 })
      expect(await live(tenant)).toBe(true)
    })
  })
})
