// @vitest-environment node
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

mockNuxtImport('useRuntimeConfig', () => () => ({ public: { cdnUrl: 'https://cdn.example.test' } }))

describe.skipIf(!databaseEnabled)('AI author avatar on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const putToCdn = vi.fn(async (key: string) => `https://cdn.example.test/${key}`)
  const moderateAvatar = vi.fn(async () => undefined)
  const deleteFromCdn = vi.fn(async () => undefined)
  let tenant: string
  let otherTenant: string
  let owner: string
  let editor: string
  let foreignOwner: string
  let aiAuthor: string
  let foreignAiAuthor: string

  const ai = async (clientSiteId: string) => {
    const id = await fixtures.user()
    await db.user.update({ where: { id }, data: { role: 'ai', clientSiteId } })
    return id
  }

  const upload = async (user: SessionUser | null, clientSiteId = tenant) =>
    callRoute('clients/[id]/ai-avatar.post.ts', { method: 'POST', user, params: { id: clientSiteId } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('server/utils/aiUser', 'server/utils/ensureAiAuthor')
    vi.stubGlobal('readMultipartFormData', async () => [{ name: 'file', data: Buffer.from('image') }])
    vi.stubGlobal('prepareAvatar', async () => Buffer.from('webp'))
    vi.stubGlobal('moderateAvatar', moderateAvatar)
    vi.stubGlobal('AVATAR_CONTENT_TYPE', 'image/webp')
    vi.stubGlobal('putToCdn', putToCdn)
    vi.stubGlobal('deleteFromCdn', deleteFromCdn)
    vi.stubGlobal('invalidateAuthor', async () => undefined)
    vi.stubGlobal('avatarKeyFromUrl', (url: string | null) => url?.replace('https://cdn.example.test/', '') ?? null)
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant()
    owner = await fixtures.user()
    editor = await fixtures.user()
    foreignOwner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(tenant, editor, 'MEMBER', ['ARTICLE_WRITE'])
    await fixtures.member(otherTenant, foreignOwner, 'OWNER')
    aiAuthor = await ai(tenant)
    foreignAiAuthor = await ai(otherTenant)
  })

  beforeEach(() => {
    putToCdn.mockClear()
    deleteFromCdn.mockClear()
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('refuses a reader before storing anything', async () => {
    await expect(upload(await fixtures.signIn(foreignOwner))).rejects.toMatchObject({ statusCode: 401 })
    expect(putToCdn).not.toHaveBeenCalled()
  })

  it('refuses another tenant’s admin before storing anything', async () => {
    await expect(upload(await fixtures.signIn(foreignOwner, otherTenant))).rejects.toMatchObject({
      statusCode: 403,
    })
    expect(putToCdn).not.toHaveBeenCalled()
  })

  it('refuses a member without TENANT_SETTINGS', async () => {
    await expect(upload(await fixtures.signIn(editor, tenant))).rejects.toMatchObject({ statusCode: 403 })
    expect(putToCdn).not.toHaveBeenCalled()
  })

  it('updates only the AI author of the tenant in the path, under its own key prefix', async () => {
    const { avatarUrl } = await upload(await fixtures.signIn(owner, tenant))

    expect(putToCdn).toHaveBeenCalledOnce()
    expect(putToCdn.mock.calls[0]![0]).toMatch(new RegExp(`^avatars/${aiAuthor}/[0-9a-f-]{36}\\.webp$`))
    expect(await db.user.findUnique({ where: { id: aiAuthor } })).toMatchObject({ avatarUrl })
    expect(await db.user.findUnique({ where: { id: foreignAiAuthor } })).toMatchObject({ avatarUrl: null })
  })

  it('stores nothing when moderation rejects the image', async () => {
    const before = await db.user.findUniqueOrThrow({ where: { id: aiAuthor }, select: { avatarUrl: true } })
    moderateAvatar.mockRejectedValueOnce(Object.assign(new Error('Rejected'), { statusCode: 422 }))
    await expect(upload(await fixtures.signIn(owner, tenant))).rejects.toMatchObject({ statusCode: 422 })
    expect(putToCdn).not.toHaveBeenCalled()
    expect(await db.user.findUniqueOrThrow({ where: { id: aiAuthor }, select: { avatarUrl: true } })).toEqual(before)
  })

  it('removes the replaced picture only under the author’s own prefix', async () => {
    const { avatarUrl: first } = await upload(await fixtures.signIn(owner, tenant))
    deleteFromCdn.mockClear()
    await upload(await fixtures.signIn(owner, tenant))
    expect(deleteFromCdn).toHaveBeenCalledWith(first.replace('https://cdn.example.test/', ''), `avatars/${aiAuthor}/`)
  })
})
