// @vitest-environment node
import sharp from 'sharp'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../helpers/routeHarness'

mockNuxtImport('useRuntimeConfig', () => () => ({ public: { cdnUrl: 'https://cdn.example.test' } }))

describe.skipIf(!databaseEnabled)('custom emoji boundaries on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const putToCdn = vi.fn(async () => 'https://cdn.example.test/uploads/emoji-x.webp')
  const deleteFromCdn = vi.fn(async () => undefined)
  const readMultipartFormData = vi.fn()
  const analyzeImage = vi.fn(async () => ({ tags: [] as string[] }))
  const create = async (shortcode: string) => {
    readMultipartFormData.mockResolvedValueOnce([
      { name: 'shortcode', data: Buffer.from(shortcode) },
      { name: 'file', filename: 'party.png', type: 'image/png', data: Buffer.from('png') },
    ])
    return callRoute('emojis/index.post.ts', { method: 'POST', user: await fixtures.signIn(owner, tenant) })
  }
  let tenant: string
  let otherTenant: string
  let owner: string
  let editor: string

  const emoji = (clientSiteId: string, shortcode: string) =>
    db.emoji.create({
      data: { clientSiteId, shortcode, imageUrl: `https://cdn.example.test/uploads/emoji-${crypto.randomUUID()}.webp` },
    })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('server/utils/emojiImage', 'server/utils/databaseError', 'shared/utils/emoji')
    const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#f00' } })
      .png()
      .toBuffer()
    vi.stubGlobal('prepareEmojiImage', async () => png)
    vi.stubGlobal('analyzeImage', analyzeImage)
    vi.stubGlobal('reportCaughtError', async () => undefined)
    vi.stubGlobal('readMultipartFormData', readMultipartFormData)
    vi.stubGlobal('putToCdn', putToCdn)
    vi.stubGlobal('deleteFromCdn', deleteFromCdn)
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant()
    owner = await fixtures.user()
    editor = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(tenant, editor, 'MEMBER', ['ARTICLE_WRITE', 'CONTENT_MODERATE'])
  })

  beforeEach(() => {
    putToCdn.mockClear()
    deleteFromCdn.mockClear()
    readMultipartFormData.mockClear()
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('refuses a member without TENANT_SETTINGS before reading the upload', async () => {
    await expect(
      callRoute('emojis/index.post.ts', { method: 'POST', user: await fixtures.signIn(editor, tenant) }),
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(readMultipartFormData).not.toHaveBeenCalled()
    expect(putToCdn).not.toHaveBeenCalled()
  })

  it('answers 404 for another tenant’s emoji and keeps its image', async () => {
    const foreign = await emoji(otherTenant, `foreign_${fixtures.tag}`)
    await expect(
      callRoute('emojis/[id]/index.delete.ts', {
        method: 'DELETE',
        user: await fixtures.signIn(owner, tenant),
        params: { id: foreign.id },
      }),
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(await db.emoji.findUnique({ where: { id: foreign.id } })).not.toBeNull()
    expect(deleteFromCdn).not.toHaveBeenCalled()
  })

  it('deletes the tenant’s emoji with its reactions and only its own image', async () => {
    const own = await emoji(tenant, `own_${fixtures.tag}`)
    const article = await db.article.create({
      data: { clientSiteId: tenant, userId: owner, language: 'en', slug: own.id, title: 'T', content: '<p>B</p>' },
    })
    const comment = await db.comment.create({ data: { articleId: article.id, userId: owner, content: 'Comment' } })
    await db.emojiReaction.create({ data: { emojiId: own.id, commentId: comment.id, userId: owner } })

    expect(
      await callRoute('emojis/[id]/index.delete.ts', {
        method: 'DELETE',
        user: await fixtures.signIn(owner, tenant),
        params: { id: own.id },
      }),
    ).toEqual({ success: true, deletedReactions: 1 })
    expect(deleteFromCdn).toHaveBeenCalledWith(new URL(own.imageUrl).pathname.slice(1), 'uploads/')
  })

  it('refuses a taken shortcode before storing an image', async () => {
    await emoji(tenant, `party_${fixtures.tag}`)
    await expect(create(`:PARTY_${fixtures.tag.toUpperCase()}:`)).rejects.toMatchObject({ statusCode: 409 })
    expect(putToCdn).not.toHaveBeenCalled()
  })

  it('removes its stored image when a parallel upload takes the shortcode first', async () => {
    const shortcode = `race_${fixtures.tag}`
    analyzeImage.mockImplementationOnce(async () => {
      await emoji(tenant, shortcode)
      return { tags: [] }
    })
    await expect(create(shortcode)).rejects.toMatchObject({ statusCode: 409 })
    expect(deleteFromCdn).toHaveBeenCalledWith(putToCdn.mock.calls[0]![0], 'uploads/')
    expect(await db.emoji.count({ where: { clientSiteId: tenant, shortcode } })).toBe(1)
  })
})
