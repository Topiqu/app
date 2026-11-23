// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { ApiKeyScope } from '../../generated/zenstack/models'

import { createApiKeySecret } from '../../server/utils/apiKeys'
import { requireApiGenerationAccess } from '../../server/utils/apiGenerations'
import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('API key access on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let article: string
  let foreignArticle: string

  const mint = async (scopes: ApiKeyScope[], createdById = owner, clientSiteId = tenant) => {
    const { key, hash, prefix } = createApiKeySecret()
    const row = await db.apiKey.create({ data: { clientSiteId, createdById, name: 'CI', hash, prefix, scopes } })
    return { key, id: row.id }
  }
  const draft = async (clientSiteId: string, userId: string) => {
    const id = randomUUID()
    await db.article.create({
      data: { id, clientSiteId, userId, language: 'en', slug: id, title: 'Original', content: '<p>B</p>' },
    })
    return id
  }
  const read = (key: string, id: string) =>
    callRoute('v1/articles/[id].get.ts', { headers: { 'x-api-key': key }, params: { id } })
  const edit = (key: string, id: string) =>
    callRoute('v1/articles/[id].patch.ts', {
      method: 'PATCH',
      headers: { 'x-api-key': key },
      params: { id },
      body: { title: 'Changed through the API' },
    })
  const title = async (id: string) => (await db.article.findUniqueOrThrow({ where: { id } })).title

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/apiKeys',
      'server/utils/externalApi',
      'server/utils/externalApiV1',
      'server/utils/articleViewerAccess',
      'server/utils/articleWrite',
      'server/utils/databaseError',
    )
    vi.stubGlobal('consumeRateLimit', async () => true)
    vi.stubGlobal('reportCaughtError', async () => undefined)
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant({ plan: 'CUSTOM' })
    owner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    article = await draft(tenant, owner)
    foreignArticle = await draft(otherTenant, owner)
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('refuses a missing, revoked or closed-blog key', async () => {
    await expect(read('', article)).rejects.toMatchObject({ statusCode: 401 })
    const revoked = await mint(['READ', 'WRITE'])
    await db.apiKey.update({ where: { id: revoked.id }, data: { revokedAt: new Date() } })
    await expect(read(revoked.key, article)).rejects.toMatchObject({ statusCode: 401 })

    const closed = await fixtures.tenant({ plan: 'CUSTOM' })
    await fixtures.member(closed, owner, 'OWNER')
    const orphan = await mint(['READ'], owner, closed)
    await db.clientSite.update({ where: { id: closed }, data: { deletedAt: new Date() } })
    await expect(read(orphan.key, article)).rejects.toMatchObject({ statusCode: 401 })
  })

  it('reads and writes only its own blog’s articles', async () => {
    const { key } = await mint(['READ', 'WRITE'])
    await expect(read(key, foreignArticle)).rejects.toMatchObject({ statusCode: 404 })
    await expect(edit(key, foreignArticle)).rejects.toMatchObject({ statusCode: 404 })
    expect(await title(foreignArticle)).toBe('Original')
  })

  it('refuses a write with a read-only key', async () => {
    const { key } = await mint(['READ'])
    await expect(edit(key, article)).rejects.toMatchObject({ statusCode: 403 })
    expect(await title(article)).toBe('Original')
  })

  it('stops reading drafts and writing once its creator leaves the blog or loses ARTICLE_WRITE', async () => {
    const creator = await fixtures.user()
    const membership = await fixtures.member(tenant, creator, 'MEMBER', ['ARTICLE_WRITE', 'ARTICLE_WRITE_OTHERS'])
    const { key } = await mint(['READ', 'WRITE'], creator)

    await db.tenantMembership.update({ where: { id: membership.id }, data: { scopes: [] } })
    await expect(edit(key, article)).rejects.toMatchObject({ statusCode: 403 })
    await expect(read(key, article)).rejects.toMatchObject({ statusCode: 403 })
    await db.tenantMembership.update({ where: { id: membership.id }, data: { deletedAt: new Date() } })
    await expect(edit(key, article)).rejects.toMatchObject({ statusCode: 403 })
    expect(await title(article)).toBe('Original')
  })

  describe('queued generation', () => {
    it('runs for a live key whose creator may still generate', async () => {
      const { id } = await mint(['READ', 'GENERATE'])
      await expect(requireApiGenerationAccess(id, tenant)).resolves.toBeUndefined()
    })

    it('stops for a revoked key, a key of another blog, a narrowed key or a narrowed creator', async () => {
      const revoked = await mint(['GENERATE'])
      await db.apiKey.update({ where: { id: revoked.id }, data: { revokedAt: new Date() } })
      await expect(requireApiGenerationAccess(revoked.id, tenant)).rejects.toMatchObject({ statusCode: 403 })

      const live = await mint(['GENERATE'])
      await expect(requireApiGenerationAccess(live.id, otherTenant)).rejects.toMatchObject({ statusCode: 403 })

      const readOnly = await mint(['READ'])
      await expect(requireApiGenerationAccess(readOnly.id, tenant)).rejects.toMatchObject({ statusCode: 403 })

      const writer = await fixtures.user()
      await fixtures.member(tenant, writer, 'MEMBER', ['ARTICLE_WRITE'])
      const narrowed = await mint(['GENERATE'], writer)
      await expect(requireApiGenerationAccess(narrowed.id, tenant)).rejects.toMatchObject({ statusCode: 403 })
    })
  })
})
