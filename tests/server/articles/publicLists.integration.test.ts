// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

/** Public lists: a Redis entry is shared by every later visitor, and a viewer's own state must stay theirs. */
describe.skipIf(!databaseEnabled)('public article lists on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const store = new Map<string, string>()
  let tenant: string
  let name: string
  let owner: string
  let reader: string
  let liked: string

  const article = async (data: { status?: 'published' | 'draft'; articleSeriesId?: string; seriesOrder?: number }) => {
    const id = randomUUID()
    await db.article.create({
      data: {
        id,
        clientSiteId: tenant,
        userId: owner,
        language: 'en',
        slug: id,
        title: `Article ${id}`,
        content: '<p>Body</p>',
        status: 'published',
        publishedAt: new Date(),
        ...data,
      },
    })
    return id
  }

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/paginator',
      'server/utils/articleViewerAccess',
      'server/utils/articleBlocks',
      'server/utils/articleCard',
      'server/utils/articleLocale',
      'server/utils/anonSession',
      'shared/utils/articleBlocks',
      'shared/utils/language',
      'shared/utils/seriesProgress',
    )
    vi.stubGlobal('feedGen', async () => 1)
    vi.stubGlobal('getPagination', async () => ({ skip: 0, take: 20 }))
    vi.stubGlobal('cached', async (key: string, _ttl: number, load: () => Promise<unknown>) => {
      if (!store.has(key)) store.set(key, JSON.stringify(await load()))
      return JSON.parse(store.get(key)!)
    })
    tenant = await fixtures.tenant()
    name = (await db.clientSite.findUniqueOrThrow({ where: { id: tenant } })).name
    owner = await fixtures.user()
    reader = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    liked = await article({})
    await db.articleReaction.create({ data: { articleId: liked, userId: reader } })
  })

  beforeEach(() => store.clear())

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  const feed = async (user?: SessionUser) => {
    const { items } = await callRoute('articles/by-clientsite/[slug].ts', { user, params: { slug: name } })
    return items.find((item: { id: string }) => item.id === liked)?.likedByUser
  }

  it('keeps a signed-in reader’s like out of the shared feed entry', async () => {
    const user = await fixtures.signIn(reader)
    expect(await feed(user)).toBe(true)
    expect(await feed()).toBe(false)
    expect(await feed(user)).toBe(true)
    expect([...store.values()].join()).not.toContain('"likedByUser":true')
  })

  it('keeps a signed-in reader’s like and the article body out of the shared featured entry', async () => {
    const featured = async (user?: SessionUser) => {
      const { featured, recommended, topArticles } = await callRoute('articles/featured/[slug].ts', {
        user,
        params: { slug: name },
      })
      return [featured, ...recommended, ...topArticles].find((card: { id: string }) => card?.id === liked)
    }
    expect(await featured(await fixtures.signIn(reader))).toMatchObject({ likedByUser: true })
    expect(await featured()).toMatchObject({ likedByUser: false })
    expect(await featured()).not.toHaveProperty('content')
    expect([...store.values()].join()).not.toContain('<p>Body</p>')
  })

  it('reports only the viewer’s own like on an author page, and drafts only to their tenant', async () => {
    const { username } = await db.user.findUniqueOrThrow({ where: { id: owner } })
    const draft = await article({ status: 'draft' })
    const byAuthor = async (user?: SessionUser) =>
      (
        (await callRoute('articles/[id]/by-author.ts', { user, params: { id: username } })).articles as {
          article: { id: string; likedByUser: boolean }
        }[]
      ).map(({ article }) => article)
    const stranger = await fixtures.signIn(await fixtures.user())
    expect((await byAuthor(await fixtures.signIn(reader))).find((item) => item.id === liked)?.likedByUser).toBe(true)
    expect((await byAuthor(stranger)).find((item) => item.id === liked)?.likedByUser).toBe(false)

    const foreignTenant = await fixtures.tenant()
    const foreignAdmin = await fixtures.user()
    await fixtures.member(foreignTenant, foreignAdmin, 'OWNER')
    for (const viewer of [undefined, stranger, await fixtures.signIn(foreignAdmin, foreignTenant)])
      expect((await byAuthor(viewer)).map((item) => item.id)).not.toContain(draft)
    // by-author still reads the author's tenant from the legacy `User.clientSiteId`, not a membership.
    await db.user.update({ where: { id: owner }, data: { clientSiteId: tenant } })
    expect((await byAuthor(await fixtures.signIn(owner, tenant))).map((item) => item.id)).toContain(draft)
  })

  it('leaves banned readers and blogs with comments off out of the shared discussions', async () => {
    const banned = await fixtures.user()
    for (const userId of [reader, banned])
      await db.comment.create({ data: { articleId: liked, userId, content: `Comment by ${userId}` } })
    await db.userBan.create({ data: { userId: banned, clientSiteId: tenant, bannedById: owner } })
    const discussions = () => callRoute('comments/by-clientsite/[slug].get.ts', { params: { slug: name } })

    expect(JSON.stringify(await discussions())).toContain(`Comment by ${reader}`)
    expect(JSON.stringify(await discussions())).not.toContain(`Comment by ${banned}`)
    await db.clientSite.update({ where: { id: tenant }, data: { commentsEnabled: false } })
    try {
      expect(await discussions()).toEqual([])
    } finally {
      await db.clientSite.update({ where: { id: tenant }, data: { commentsEnabled: true } })
    }
  })

  it('builds the shared series shelf without an admin’s drafts', async () => {
    const series = await db.articleSeries.create({
      data: { clientSiteId: tenant, name: `series-${fixtures.tag}`, slug: `series-${fixtures.tag}` },
    })
    await article({ articleSeriesId: series.id, seriesOrder: 1 })
    await article({ articleSeriesId: series.id, seriesOrder: 2 })
    const draft = await article({ status: 'draft', articleSeriesId: series.id, seriesOrder: 3 })

    const asAdmin = await callRoute('series/by-clientsite/[slug].get.ts', {
      user: await fixtures.signIn(owner, tenant),
      params: { slug: name },
    })
    const anonymous = await callRoute('series/by-clientsite/[slug].get.ts', { params: { slug: name } })

    for (const shelf of [asAdmin, anonymous]) expect(shelf).toEqual([expect.objectContaining({ total: 2 })])
    expect([...store.values()].join()).not.toContain(draft)
  })
})
