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
} from '../../helpers/routeHarness'

// The routes use the system client on purpose (the policy would open a draft to every tenant admin),
// so their own `where` is the only isolation and has to hold against real rows.
describe.skipIf(!databaseEnabled)('recovery drafts on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let writer: string
  let colleague: string

  const draft = (userId: string, clientSiteId = tenant) =>
    db.articleDraft.create({ data: { userId, clientSiteId, title: 'Kept', content: '<p>Kept</p>' } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('server/utils/mediaLibrary', 'shared/zod/enums/Language.schema')
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant({ plan: 'CUSTOM' })
    writer = await fixtures.user()
    colleague = await fixtures.user()
    await fixtures.member(tenant, writer, 'MEMBER', ['ARTICLE_WRITE'])
    await fixtures.member(tenant, colleague, 'OWNER')
    await fixtures.member(otherTenant, writer, 'OWNER')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('overwrites neither a colleague’s draft nor the writer’s own draft on another blog', async () => {
    for (const target of [await draft(colleague), await draft(writer, otherTenant)]) {
      await expect(
        callRoute('articles/draft/index.post.ts', {
          user: await fixtures.signIn(writer, tenant),
          body: { id: target.id, title: 'Overwritten' },
        }),
      ).rejects.toMatchObject({ statusCode: 404 })
      expect(await db.articleDraft.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ title: 'Kept' })
    }
  })

  it('lists only the writer’s drafts on the active blog', async () => {
    const own = await draft(writer)
    await draft(colleague)
    await draft(writer, otherTenant)
    const drafts = await callRoute<{ id: string; userId: string; clientSiteId: string }[]>(
      'articles/draft/index.get.ts',
      { user: await fixtures.signIn(writer, tenant) },
    )
    expect(drafts.map(({ id }) => id)).toContain(own.id)
    expect(drafts.every((row) => row.userId === writer && row.clientSiteId === tenant)).toBe(true)
  })

  it('refuses deleting a colleague’s draft', async () => {
    const target = await draft(colleague)
    await expect(
      callRoute('articles/draft/index.delete.ts', {
        method: 'DELETE',
        user: await fixtures.signIn(writer, tenant),
        body: { id: target.id },
      }),
    ).rejects.toMatchObject({ statusCode: 403 })
    expect(await db.articleDraft.findUnique({ where: { id: target.id } })).not.toBeNull()
  })

  it('exports no PDF of a colleague’s article without ARTICLE_WRITE_OTHERS, nor of another blog’s', async () => {
    const article = async (clientSiteId: string, userId: string) => {
      const id = randomUUID()
      await db.article.create({
        data: { id, clientSiteId, userId, language: 'en', slug: id, title: 'T', content: '<p>B</p>' },
      })
      return id
    }
    vi.stubGlobal('consumeRateLimit', async () => true)
    const exportPdf = async (userId: string, clientSiteId: string, id: string) =>
      callRoute('articles/export-pdf.post.ts', {
        user: await fixtures.signIn(userId, clientSiteId),
        body: { ids: [id] },
      })
    await expect(exportPdf(writer, tenant, await article(tenant, colleague))).rejects.toMatchObject({ statusCode: 404 })
    await expect(exportPdf(colleague, tenant, await article(otherTenant, writer))).rejects.toMatchObject({
      statusCode: 404,
    })
  })
})
