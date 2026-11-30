// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { stubEventLog } from '../../helpers/eventLog'
import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('article creation boundaries on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let writer: string
  let foreignOwner: string
  let publisher: string

  const create = async (body: Record<string, unknown>, userId = writer) =>
    callRoute('articles/index.post.ts', { user: await fixtures.signIn(userId, tenant), body })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/articleWrite',
      'server/utils/articleBlocks',
      'server/utils/articlePolls',
      'server/utils/mediaLibrary',
      'server/utils/mediaRights',
      'server/utils/sanitize',
      'server/utils/databaseError',
      'server/utils/transaction',
      'server/utils/ensureAiAuthor',
      'server/utils/images/cdn',
      'shared/utils/articleEditor',
      'shared/utils/articleSlug',
      'shared/siteSchemas',
    )
    for (const name of [
      'reportCaughtError',
      'syncArticleTranslationQueue',
      'notifyArticlePublished',
      'invalidateFeed',
      'announceArticle',
    ])
      vi.stubGlobal(name, async () => undefined)
    stubEventLog()
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant()
    writer = await fixtures.user()
    foreignOwner = await fixtures.user()
    await fixtures.member(tenant, writer, 'MEMBER', ['ARTICLE_WRITE'])
    await fixtures.member(otherTenant, foreignOwner, 'OWNER')
    publisher = await fixtures.user()
    await fixtures.member(tenant, publisher, 'MEMBER', ['ARTICLE_WRITE', 'ARTICLE_PUBLISH'])
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('files the article under the caller’s tenant and name, whatever the body claims', async () => {
    const created = await create({
      title: 'Mine',
      content: '<p>Body</p>',
      clientSiteId: otherTenant,
      userId: foreignOwner,
      editVersion: 99,
      views: 1000,
    })
    expect(await db.article.findUnique({ where: { id: created.id } })).toMatchObject({
      clientSiteId: tenant,
      userId: writer,
      editVersion: 0,
      views: 0,
      status: 'draft',
    })
  })

  it('refuses to publish or schedule without ARTICLE_PUBLISH', async () => {
    for (const body of [{ status: 'published' }, { releaseAt: new Date(Date.now() + 86_400_000).toISOString() }])
      await expect(create({ title: 'Publish me', content: '<p>Body</p>', ...body })).rejects.toMatchObject({
        statusCode: 403,
        message: 'Missing tenant scope: ARTICLE_PUBLISH',
      })
    expect(await db.article.count({ where: { clientSiteId: tenant, title: 'Publish me' } })).toBe(0)
  })

  it('refuses another tenant’s tag', async () => {
    const foreignTag = await db.tag.create({
      data: { clientSiteId: otherTenant, name: `foreign-${fixtures.tag}`, slug: `foreign-${fixtures.tag}` },
    })
    await expect(create({ title: 'Tagged', content: '<p>Body</p>', tags: [foreignTag.id] })).rejects.toMatchObject({
      statusCode: 400,
    })
    expect(await db.articleTag.count({ where: { tagId: foreignTag.id } })).toBe(0)
  })

  it('publishes now or schedules, never both', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString()
    const past = new Date(Date.now() - 86_400_000).toISOString()
    const row = async (releaseAt: string) => {
      const title = `Release ${releaseAt}`
      const { id } = await create({ title, content: '<p>Body</p>', status: 'published', releaseAt }, publisher)
      return db.article.findUniqueOrThrow({ where: { id }, select: { status: true, releaseAt: true } })
    }
    expect(await row(future)).toEqual({ status: 'draft', releaseAt: new Date(future) })
    expect(await row(past)).toEqual({ status: 'published', releaseAt: null })
  })

  it('files a fully generated article under the blog’s AI author', async () => {
    const created = await create({ title: 'Generated', content: '<p>Body</p>', aiInvolvement: 'FULL' })
    const { userId } = await db.article.findUniqueOrThrow({ where: { id: created.id } })
    expect(await db.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
      role: 'ai',
      clientSiteId: tenant,
    })
  })
})
