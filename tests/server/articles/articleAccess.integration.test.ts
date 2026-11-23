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

describe.skipIf(!databaseEnabled)('article detail access on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let foreignOwner: string
  let published: string
  let draft: string

  const article = async (status: 'published' | 'draft') => {
    const id = randomUUID()
    await db.article.create({
      data: {
        id,
        clientSiteId: tenant,
        userId: owner,
        language: 'en',
        slug: `${status}-${id}`,
        title: 'Title',
        content: '<p>Body</p>',
        prompt: 'Internal prompt',
        status,
        ...(status === 'published' ? { publishedAt: new Date() } : {}),
      },
    })
    return `${status}-${id}`
  }

  const read = async (slug: string, user?: SessionUser | null) =>
    callRoute('articles/[id]/index.get.ts', { user, params: { id: slug }, query: { clientSiteId: tenant } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'server/utils/anonSession',
      'server/utils/articleBlocks',
      'server/utils/articleLinks',
      'server/utils/articleViewerAccess',
      'server/utils/productCards',
      'shared/utils/seriesProgress',
    )
    tenant = await fixtures.tenant()
    otherTenant = await fixtures.tenant()
    owner = await fixtures.user()
    foreignOwner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(otherTenant, foreignOwner, 'OWNER')
    published = await article('published')
    draft = await article('draft')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('shows another tenant’s admin a published article as a public reader sees it', async () => {
    const result = await read(published, await fixtures.signIn(foreignOwner, otherTenant))
    expect(result).toMatchObject({ slug: published })
    expect(result).not.toHaveProperty('prompt')
  })

  it('hides a draft from another tenant’s admin and from readers with the same 404', async () => {
    await expect(read(draft, await fixtures.signIn(foreignOwner, otherTenant))).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(read(draft)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('gives the tenant’s own admin the draft and its internals', async () => {
    expect(await read(draft, await fixtures.signIn(owner, tenant))).toMatchObject({
      slug: draft,
      prompt: 'Internal prompt',
    })
  })

  it('keeps superadmin access across tenants', async () => {
    const admin = await fixtures.user({ role: 'superadmin' })
    expect(await read(draft, await fixtures.signIn(admin))).toMatchObject({ prompt: 'Internal prompt' })
  })
})
