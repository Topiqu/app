// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { asUser, callRoute, createFixtures, databaseEnabled, stubServerRuntime, testDb } from '../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('article series boundaries on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let foreignOwner: string

  const article = async (clientSiteId: string, userId: string) => {
    const id = randomUUID()
    await db.article.create({
      data: { id, clientSiteId, userId, language: 'en', slug: id, title: `pick-${id}`, content: '<p>Body</p>' },
    })
    return id
  }
  const pickable = async (userId: string) =>
    (await callRoute('series/articles.get.ts', { user: await fixtures.signIn(userId, tenant) })).data.map(
      ({ id }: { id: string }) => id,
    )

  const series = async (clientSiteId: string) => {
    const slug = `series-${randomUUID()}`
    return db.articleSeries.create({ data: { clientSiteId, name: slug, slug } })
  }

  beforeAll(async () => {
    await stubServerRuntime()
    vi.stubGlobal('getPagination', async () => ({ skip: 0, take: 100 }))
    vi.stubGlobal('invalidateFeed', async () => undefined)
    // CUSTOM without a seat count keeps every member below active.
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant()
    owner = await fixtures.user()
    foreignOwner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(otherTenant, foreignOwner, 'OWNER')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('answers 404 for another tenant’s series and leaves it and its articles alone', async () => {
    const foreign = await series(otherTenant)
    const article = await db.article.create({
      data: {
        clientSiteId: otherTenant,
        userId: foreignOwner,
        language: 'en',
        slug: foreign.slug,
        title: 'In a series',
        content: '<p>Body</p>',
        articleSeriesId: foreign.id,
        seriesOrder: 1,
      },
    })

    await expect(
      callRoute('series/[id].delete.ts', {
        method: 'DELETE',
        user: await fixtures.signIn(owner, tenant),
        params: { id: foreign.id },
      }),
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(await db.articleSeries.findUnique({ where: { id: foreign.id } })).not.toBeNull()
    expect(await db.article.findUnique({ where: { id: article.id } })).toMatchObject({ articleSeriesId: foreign.id })
  })

  it('detaches the tenant’s articles before deleting its series', async () => {
    const own = await series(tenant)
    const article = await db.article.create({
      data: {
        clientSiteId: tenant,
        userId: owner,
        language: 'en',
        slug: own.slug,
        title: 'In a series',
        content: '<p>Body</p>',
        articleSeriesId: own.id,
        seriesOrder: 2,
      },
    })

    await callRoute('series/[id].delete.ts', {
      method: 'DELETE',
      user: await fixtures.signIn(owner, tenant),
      params: { id: own.id },
    })
    expect(await db.articleSeries.findUnique({ where: { id: own.id } })).toBeNull()
    expect(await db.article.findUnique({ where: { id: article.id } })).toMatchObject({
      articleSeriesId: null,
      seriesOrder: 0,
    })
  })

  it('lets a superadmin manage any tenant’s series, but not another tenant’s admin', async () => {
    const target = await series(tenant)
    const foreignAdmin = asUser(await fixtures.signIn(foreignOwner, otherTenant))
    await expect(
      foreignAdmin.articleSeries.update({ where: { id: target.id }, data: { name: 'Taken over' } }),
    ).rejects.toThrow()

    const superadmin = asUser(await fixtures.signIn(await fixtures.user({ role: 'superadmin' })))
    await superadmin.articleSeries.update({ where: { id: target.id }, data: { name: 'Fixed by support' } })
    expect(await db.articleSeries.findUnique({ where: { id: target.id } })).toMatchObject({ name: 'Fixed by support' })
  })

  describe('article picker and creation', () => {
    let writer: string
    let editor: string
    let ownArticle: string
    let colleagueArticle: string
    let foreignArticle: string

    beforeAll(async () => {
      writer = await fixtures.user()
      editor = await fixtures.user()
      await fixtures.member(tenant, writer, 'MEMBER', ['ARTICLE_WRITE'])
      await fixtures.member(tenant, editor, 'MEMBER', ['ARTICLE_WRITE', 'ARTICLE_WRITE_OTHERS'])
      ownArticle = await article(tenant, writer)
      colleagueArticle = await article(tenant, owner)
      foreignArticle = await article(otherTenant, foreignOwner)
    })

    it('offers a writer only their own articles and an editor the whole blog, never another one', async () => {
      const mine = await pickable(writer)
      expect(mine).toContain(ownArticle)
      expect(mine).not.toContain(colleagueArticle)
      const all = await pickable(editor)
      expect(all).toEqual(expect.arrayContaining([ownArticle, colleagueArticle]))
      expect([...mine, ...all]).not.toContain(foreignArticle)
    })

    it.each([
      ['another blog’s article', () => editor, () => foreignArticle],
      ['a colleague’s article without ARTICLE_WRITE_OTHERS', () => writer, () => colleagueArticle],
    ])('creates nothing from %s', async (_, actor, target) => {
      const name = `series-${randomUUID()}`
      await expect(
        callRoute('series/index.post.ts', {
          user: await fixtures.signIn(actor(), tenant),
          body: { name, articleIds: [ownArticle, target()] },
        }),
      ).rejects.toMatchObject({ statusCode: 409, message: 'series.articlesUnavailable' })
      expect(await db.articleSeries.count({ where: { name } })).toBe(0)
      const untouched = await db.article.findMany({ where: { id: { in: [ownArticle, target()] } } })
      expect(untouched.map(({ articleSeriesId }) => articleSeriesId)).toEqual([null, null])
    })
  })
})
