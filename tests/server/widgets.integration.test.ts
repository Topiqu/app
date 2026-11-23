// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('widget set on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string

  const bar = (id?: string, text = 'Hi') => ({
    id,
    kind: 'ANNOUNCEMENT',
    slot: 'BAR',
    active: false,
    languages: [],
    config: { text },
  })
  const cta = (assetId: string) => ({
    kind: 'CTA',
    slot: 'ARTICLE_END',
    active: true,
    languages: [],
    config: {
      title: 'Hi',
      button: { url: '/', label: 'Go' },
      image: { assetId, url: 'https://evil.example/x.png', alt: '' },
    },
  })
  const save = async (widgets: unknown[]) =>
    callRoute('widgets/index.put.ts', { method: 'PUT', user: await fixtures.signIn(owner, tenant), body: { widgets } })
  const asset = (clientSiteId: string) =>
    db.mediaAsset.create({ data: { clientSiteId, url: 'https://cdn.topiqu.test/own.png', defaultAltText: 'Team' } })

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('shared/utils/widgets', 'server/utils/siteWidgets')
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant({ plan: 'CUSTOM' })
    owner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('treats another blog’s widget id as a new widget and leaves that widget alone', async () => {
    const foreign = await db.siteWidget.create({
      data: { clientSiteId: otherTenant, kind: 'ANNOUNCEMENT', slot: 'BAR', config: { text: 'Theirs' } },
    })
    await save([bar(foreign.id, 'Mine')])

    expect(await db.siteWidget.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({
      clientSiteId: otherTenant,
      config: { text: 'Theirs' },
      deletedAt: null,
    })
    const own = await db.siteWidget.findMany({ where: { clientSiteId: tenant, deletedAt: null } })
    expect(own).toHaveLength(1)
    expect(own[0]!.config).toMatchObject({ text: 'Mine' })
  })

  it('soft-deletes only the blog’s own widgets that the set leaves out', async () => {
    const foreign = await db.siteWidget.create({
      data: { clientSiteId: otherTenant, kind: 'ANNOUNCEMENT', slot: 'BAR', config: { text: 'Theirs' } },
    })
    await save([])
    expect(await db.siteWidget.count({ where: { clientSiteId: tenant, deletedAt: null } })).toBe(0)
    expect(await db.siteWidget.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ deletedAt: null })
  })

  it('takes a CTA picture from the blog’s own media and refuses another blog’s', async () => {
    const own = await asset(tenant)
    await save([cta(own.id)])
    const [saved] = await db.siteWidget.findMany({ where: { clientSiteId: tenant, deletedAt: null, kind: 'CTA' } })
    expect(saved!.config).toMatchObject({ image: { assetId: own.id, url: own.url, alt: 'Team' } })

    const foreign = await asset(otherTenant)
    await expect(save([cta(foreign.id)])).rejects.toMatchObject({ statusCode: 400 })
    expect(await db.siteWidget.count({ where: { clientSiteId: tenant, deletedAt: null, kind: 'CTA' } })).toBe(1)
  })
})
