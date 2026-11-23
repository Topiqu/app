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

describe.skipIf(!databaseEnabled)('media library boundaries on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let reader: string
  let foreignAsset: string

  const asset = async (clientSiteId: string, data: { archivedAt?: Date; purgedAt?: Date } = {}) => {
    const id = randomUUID()
    await db.mediaAsset.create({
      data: {
        id,
        clientSiteId,
        url: `https://cdn.example.test/uploads/${clientSiteId}/${id}.webp`,
        storageKey: `uploads/${clientSiteId}/${id}.webp`,
        ...data,
      },
    })
    return id
  }

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('server/utils/mediaLibrary')
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant()
    owner = await fixtures.user()
    reader = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(tenant, reader, 'MEMBER', ['ANALYTICS_READ'])
    foreignAsset = await asset(otherTenant)
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('lists only the active tenant’s assets and never a purged one', async () => {
    const own = await asset(tenant)
    const purged = await asset(tenant, { purgedAt: new Date() })
    const { items } = await callRoute('media/index.get.ts', { user: await fixtures.signIn(owner, tenant) })
    const ids = items.map((item: { id: string }) => item.id)
    expect(ids).toContain(own)
    expect(ids).not.toContain(purged)
    expect(ids).not.toContain(foreignAsset)
  })

  it.each([
    ['media/[id]/index.get.ts', 'GET'],
    ['media/[id]/archive.post.ts', 'POST'],
    ['media/[id]/restore.post.ts', 'POST'],
    ['media/[id]/index.delete.ts', 'DELETE'],
  ])('answers 404 for another tenant’s asset on %s', async (file, method) => {
    await expect(
      callRoute(file, { method, user: await fixtures.signIn(owner, tenant), params: { id: foreignAsset } }),
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(await db.mediaAsset.findUnique({ where: { id: foreignAsset } })).toMatchObject({
      archivedAt: null,
      purgeAfter: null,
    })
  })

  it('needs ARTICLE_WRITE', async () => {
    await expect(
      callRoute('media/index.get.ts', { user: await fixtures.signIn(reader, tenant) }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('refuses to schedule deletion while an article still shows the asset', async () => {
    const used = await asset(tenant, { archivedAt: new Date() })
    const { url } = await db.mediaAsset.findUniqueOrThrow({ where: { id: used } })
    await db.article.create({
      data: {
        clientSiteId: tenant,
        userId: owner,
        language: 'en',
        slug: used,
        title: 'Uses the image',
        content: `<p><img src="${url}" alt=""></p>`,
      },
    })
    await expect(
      callRoute('media/[id]/index.delete.ts', {
        method: 'DELETE',
        user: await fixtures.signIn(owner, tenant),
        params: { id: used },
      }),
    ).rejects.toMatchObject({ statusCode: 409, data: { code: 'MEDIA_IN_USE' } })
    expect(await db.mediaAsset.findUnique({ where: { id: used } })).toMatchObject({ purgeAfter: null })
  })

  it('schedules an unused archived asset for deletion after a grace period', async () => {
    const unused = await asset(tenant, { archivedAt: new Date() })
    const { purgeAfter } = await callRoute('media/[id]/index.delete.ts', {
      method: 'DELETE',
      user: await fixtures.signIn(owner, tenant),
      params: { id: unused },
    })
    expect(new Date(purgeAfter).getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000)
  })
})
