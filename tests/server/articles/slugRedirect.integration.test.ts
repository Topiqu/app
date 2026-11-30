// @vitest-environment node
import { randomUUID } from 'node:crypto'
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

describe.skipIf(!databaseEnabled)('slug redirects on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string

  const article = async (status: 'published' | 'draft') => {
    const slug = `${status}-${randomUUID()}`
    const { id } = await db.article.create({
      data: {
        clientSiteId: tenant,
        userId: owner,
        language: 'en',
        slug,
        title: 'Title',
        content: '<p>Body</p>',
        status,
        ...(status === 'published' ? { publishedAt: new Date() } : {}),
      },
    })
    return { id, slug }
  }
  const edit = async (id: string, body: Record<string, unknown>) => {
    const { editVersion } = await db.article.findUniqueOrThrow({ where: { id } })
    return callRoute('articles/[id]/index.patch.ts', {
      method: 'PATCH',
      user: await fixtures.signIn(owner, tenant),
      params: { id },
      body: { ...body, editVersion },
    })
  }
  const movedTo = (slug: string, clientSiteId = tenant) =>
    callRoute('articles/[id]/index.get.ts', { params: { id: slug }, query: { clientSiteId } }).then(
      () => 'found',
      (error) => error.data?.movedTo ?? null,
    )

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/databaseError',
      'server/utils/articleBlocks',
      'server/utils/articleLinks',
      'server/utils/articleModified',
      'server/utils/articlePolls',
      'server/utils/articleViewerAccess',
      'server/utils/anonSession',
      'server/utils/ensureAiAuthor',
      'server/utils/images/cdn',
      'server/utils/mediaLibrary',
      'server/utils/mediaRights',
      'server/utils/productCards',
      'server/utils/sanitize',
      'server/utils/articleWrite',
      'shared/utils/articleEditor',
      'shared/utils/articleRevision',
      'shared/utils/articleSlug',
      'shared/utils/routes',
      'shared/utils/seriesProgress',
    )
    for (const name of [
      'syncArticleTranslationQueue',
      'notifyArticlePublished',
      'invalidateFeed',
      'announceArticle',
      'reportCaughtError',
    ])
      vi.stubGlobal(name, async () => undefined)
    stubEventLog()
    vi.stubGlobal('articlePublicPaths', async () => [])
    tenant = await fixtures.tenant()
    otherTenant = await fixtures.tenant()
    owner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('sends a reader of a renamed article to its new slug, on its own blog only', async () => {
    const { id, slug } = await article('published')
    await edit(id, { slug: `renamed ${fixtures.tag}` })
    expect(await movedTo(slug)).toBe(`renamed-${fixtures.tag}`)
    expect(await movedTo(slug, otherTenant)).toBeNull()
  })

  it('does not reveal where an article went once readers can no longer see it', async () => {
    const { id, slug } = await article('published')
    await edit(id, { slug: `hidden-${fixtures.tag}` })
    await db.article.update({ where: { id }, data: { status: 'draft' } })
    expect(await movedTo(slug)).toBeNull()
  })

  it('keeps no redirect for a slug only the editor ever saw', async () => {
    const { id, slug } = await article('draft')
    await edit(id, { slug: `draft-renamed-${fixtures.tag}` })
    expect(await db.articleSlugRedirect.count({ where: { slug, clientSiteId: tenant } })).toBe(0)
  })
})
