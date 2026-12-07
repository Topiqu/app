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

describe.skipIf(!databaseEnabled)('blog settings PATCH on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let editor: string
  let member: string

  const patch = async (userId: string, body: Record<string, unknown>, id = tenant) =>
    callRoute('clients/[id]/index.patch.ts', {
      method: 'PATCH',
      user: await fixtures.signIn(userId, tenant),
      params: { id },
      body,
    })
  const site = () => db.clientSite.findUniqueOrThrow({ where: { id: tenant } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/databaseJson',
      'server/utils/auditChanges',
      'server/utils/databaseError',
      'server/utils/transaction',
      'shared/utils/domain',
      'server/utils/domainVerification',
      'server/utils/domains/fallback',
      'server/utils/domains/entitlement',
      'server/utils/planFeatures',
      'server/utils/ensureAiAuthor',
      'server/utils/generationSchedule',
      'server/utils/sanitize',
      'shared/databaseSchemas',
      'shared/utils/aiAuthor',
      'shared/utils/clientSiteFields',
      'shared/utils/controversyLevel',
      'shared/utils/publicationBranding',
      'shared/utils/publicationChannels',
      'shared/utils/publicationFooter',
      'shared/utils/releaseSchedule',
      'shared/utils/translationLanguages',
    )
    vi.stubGlobal('invalidateAuthor', async () => undefined)
    vi.stubGlobal('cancelTranslationLanguageSubscription', async () => undefined)
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant()
    owner = await fixtures.user()
    editor = await fixtures.user()
    member = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(tenant, editor, 'MEMBER', ['TENANT_SETTINGS'])
    await fixtures.member(tenant, member, 'MEMBER', ['ARTICLE_WRITE'])
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('refuses another tenant’s settings and a member without TENANT_SETTINGS', async () => {
    await expect(patch(owner, { name: 'Taken over' }, otherTenant)).rejects.toMatchObject({ statusCode: 403 })
    await expect(patch(member, { name: 'Renamed by a writer' })).rejects.toMatchObject({
      statusCode: 403,
      message: 'Missing tenant scope: TENANT_SETTINGS',
    })
    expect((await db.clientSite.findUniqueOrThrow({ where: { id: otherTenant } })).name).not.toBe('Taken over')
    expect((await site()).name).not.toBe('Renamed by a writer')
  })

  it('needs INTEGRATION_CONTROL for tracking fields and the owner to deactivate', async () => {
    await expect(patch(editor, { gtagId: 'G-STOLEN' })).rejects.toMatchObject({
      statusCode: 403,
      message: 'Missing tenant scope: INTEGRATION_CONTROL',
    })
    await expect(patch(editor, { deletedAt: true })).rejects.toMatchObject({ statusCode: 403 })
    expect(await site()).toMatchObject({ gtagId: null, deletedAt: null })
  })

  it('ignores plan and billing fields a tenant sends', async () => {
    await patch(owner, {
      name: `renamed-${fixtures.tag}`,
      plan: 'PREMIUM',
      billingPlan: 'PERMANENT',
      paidTeamSeats: 99,
      extraTranslationLanguages: 5,
    })
    expect(await site()).toMatchObject({
      name: `renamed-${fixtures.tag}`,
      plan: 'CUSTOM',
      paidTeamSeats: null,
      extraTranslationLanguages: 0,
    })
  })

  it('saves the AI author on Basic but refuses paid branding', async () => {
    await db.clientSite.update({ where: { id: tenant }, data: { plan: 'BASIC' } })
    try {
      await patch(owner, { aiUser: { username: `writer-${fixtures.tag}`, bio: 'Prepared' } })
      expect(
        await db.user.findFirst({ where: { clientSiteId: tenant, role: 'ai' }, select: { username: true, bio: true } }),
      ).toEqual({ username: `writer-${fixtures.tag}`, bio: 'Prepared' })
      await expect(patch(owner, { typographyPreset: 'CUSTOM' })).rejects.toMatchObject({ statusCode: 403 })
      expect((await site()).typographyPreset).not.toBe('CUSTOM')
    } finally {
      await db.clientSite.update({ where: { id: tenant }, data: { plan: 'CUSTOM' } })
    }
  })

  it('lets only Pro and above publish without review', async () => {
    await db.clientSite.update({ where: { id: tenant }, data: { plan: 'STARTER', autoRelease: false } })
    try {
      await expect(patch(owner, { autoRelease: true })).rejects.toMatchObject({
        statusCode: 403,
        data: { code: 'PLAN_UPGRADE_REQUIRED' },
      })
      expect((await site()).autoRelease).toBe(false)
      await db.clientSite.update({ where: { id: tenant }, data: { plan: 'PRO' } })
      await patch(owner, { autoRelease: true })
      expect((await site()).autoRelease).toBe(true)
    } finally {
      await db.clientSite.update({ where: { id: tenant }, data: { plan: 'CUSTOM', autoRelease: false } })
    }
  })

  it('leaves the AI author’s picture and name alone when the form sends them blank', async () => {
    await patch(owner, { aiUser: { username: `kept-${fixtures.tag}`, bio: 'Bio' } })
    const where = { clientSiteId: tenant, role: 'ai' as const }
    const { id } = await db.user.findFirstOrThrow({ where })
    await db.user.update({ where: { id }, data: { avatarUrl: 'https://cdn.example.test/avatars/kept.webp' } })

    await patch(owner, { aiUser: { username: '', bio: 'New bio', avatarUrl: '' } })
    expect(await db.user.findUniqueOrThrow({ where: { id }, select: { username: true, avatarUrl: true } })).toEqual({
      username: `kept-${fixtures.tag}`,
      avatarUrl: 'https://cdn.example.test/avatars/kept.webp',
    })
  })

  it('restarts the release slot when the rhythm changes', async () => {
    const stale = new Date('2030-01-01T08:00:00Z')
    await db.clientSite.update({ where: { id: tenant }, data: { generationFrequency: 'WEEKLY', nextReleaseAt: stale } })

    await patch(editor, { generationFrequency: 'DAILY' })
    const next = (await site()).nextReleaseAt!
    expect(next.getTime()).toBeGreaterThan(Date.now())
    expect(next.getTime()).toBeLessThan(stale.getTime())

    await patch(editor, { generationFrequency: 'NONE' })
    expect((await site()).nextReleaseAt).toBeNull()
  })
})
