// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { ApiKeyScope } from '../../generated/zenstack/models'

import { WEBHOOK_EVENTS } from '../../shared/utils/webhooks'
import { createApiKeySecret } from '../../server/utils/apiKeys'
import {
  callRoute,
  createFixtures,
  databaseEnabled,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../helpers/routeHarness'

const eventually = async <T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (done(value) || Date.now() > deadline) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

describe.skipIf(!databaseEnabled)('API event log on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  let tenant: string
  let otherTenant: string
  let owner: string
  let events: typeof import('../../server/utils/apiEvents')
  const sent: { url: string; body: string; headers: Record<string, string> }[] = []

  const mint = async (scopes: ApiKeyScope[], clientSiteId = tenant) => {
    const { key, hash, prefix } = createApiKeySecret()
    await db.apiKey.create({ data: { clientSiteId, createdById: owner, name: 'CI', hash, prefix, scopes } })
    return key
  }
  const credits = (clientSiteId: string) => ({
    type: 'CREDITS_LOW' as const,
    clientSiteId,
    data: { credits: { available: 0, articleCost: 1, quality: 'STANDARD' } },
  })
  const feed = (clientSiteId: string, options: { after?: string; types?: string[]; limit?: number } = {}) =>
    events.readEvents(clientSiteId, { limit: 100, types: WEBHOOK_EVENTS, ...options } as Parameters<
      typeof events.readEvents
    >[1])
  const cursorOf = async (id: string) => {
    const [row] = await db.$queryRaw<{ xid: string; seq: string }[]>`
      SELECT "xid"::text AS "xid", "seq"::text AS "seq" FROM "ApiEvent" WHERE "id" = ${id}
    `
    return events.encodeEventCursor(row!)
  }

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules(
      'shared/utils/webhooks',
      'shared/utils/routes',
      'server/utils/apiKeys',
      'server/utils/externalApi',
      'server/utils/externalApiV1',
      'server/utils/articleViewerAccess',
      'server/utils/apiGenerations',
      'server/utils/webhooks',
      'server/utils/webhookInput',
      'server/utils/webhookManagement',
      'server/utils/databaseJson',
      'server/utils/databaseError',
      'server/utils/apiEvents',
    )
    vi.stubGlobal('consumeRateLimit', async () => true)
    vi.stubGlobal('reportCaughtError', async () => undefined)
    vi.stubGlobal('assertPublicHttpsUrl', async () => undefined)
    vi.stubGlobal('postPublicUrl', async (url: string, body: string, headers: Record<string, string>) => {
      sent.push({ url, body, headers })
      return new Response(null, { status: 204 })
    })
    events = await import('../../server/utils/apiEvents')
    tenant = await fixtures.tenant({ plan: 'CUSTOM' })
    otherTenant = await fixtures.tenant({ plan: 'CUSTOM' })
    owner = await fixtures.user()
    await fixtures.member(tenant, owner, 'OWNER')
    await fixtures.member(otherTenant, owner, 'OWNER')
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('never lets a cursor pass a transaction that commits after a later one', async () => {
    const site = await fixtures.tenant({ plan: 'CUSTOM' })
    let release!: () => void
    let inserted!: () => void
    const insertedEarly = new Promise<void>((resolve) => (inserted = resolve))
    const held = new Promise<void>((resolve) => (release = resolve))

    // The first writer takes the lower sequence value and is still running when the second commits.
    const first = db.$transaction(async (tx) => {
      const id = await events.recordEvent(tx, credits(site))
      inserted()
      await held
      return id
    })
    await insertedEarly
    const second = await events.recordEvent(db, credits(site))

    const whileRunning = await feed(site)
    expect(whileRunning.data.map(({ id }) => id)).not.toContain(second)

    release()
    const early = await first
    const page = await eventually(
      () => feed(site),
      (value) => value.data.length === 2,
    )
    expect(page.data.map(({ id }) => id)).toEqual([early, second])
  })

  it('pages by cursor, filters by type and stays inside the key’s tenant', async () => {
    const site = await fixtures.tenant({ plan: 'CUSTOM' })
    const article = (type: 'ARTICLE_PUBLISHED' | 'ARTICLE_DELETED') =>
      events.articleEvent(type, {
        id: randomUUID(),
        clientSiteId: site,
        slug: 's',
        language: 'cs',
        status: 'published',
      })
    const ids = [
      await events.recordEvent(db, article('ARTICLE_PUBLISHED')),
      await events.recordEvent(db, credits(site)),
      await events.recordEvent(db, article('ARTICLE_DELETED')),
    ]
    const foreign = await events.recordEvent(db, credits(otherTenant))

    const all = await eventually(
      () => feed(site),
      (value) => value.data.length === 3,
    )
    expect(all).toMatchObject({ next: await cursorOf(ids[2]!), hasMore: false })
    expect(all.data[0]).toMatchObject({ id: ids[0], type: 'article.published', apiVersion: 1 })

    const first = await feed(site, { limit: 1 })
    expect(first.data.map(({ id }) => id)).toEqual([ids[0]])
    const page = await feed(site, { after: first.next!, limit: 1 })
    expect(page).toMatchObject({ hasMore: true, data: [{ id: ids[1], type: 'credits.low' }] })
    expect((await feed(site, { types: ['ARTICLE_DELETED'] })).data.map(({ id }) => id)).toEqual([ids[2]])
    await expect(feed(site, { after: await cursorOf(foreign) })).rejects.toMatchObject({ statusCode: 410 })
  })

  it('serves each key only the events its scopes read elsewhere', async () => {
    const generate = await mint(['READ', 'GENERATE'])
    const read = await mint(['READ'])
    const id = await events.recordEvent(db, credits(tenant))
    const response = await eventually(
      () => callRoute('v1/events.get.ts', { headers: { 'x-api-key': generate }, query: { types: 'credits.*' } }),
      (value: { data: { id: string }[] }) => value.data.some((event) => event.id === id),
    )
    expect(response.data.at(-1)).toMatchObject({ id, type: 'credits.low' })

    // A plugin's READ key sees published content, never the balance, drafts or generations.
    const visible = await callRoute('v1/events.get.ts', { headers: { 'x-api-key': read }, query: { types: '*' } })
    expect(visible.data.map((event: { id: string }) => event.id)).not.toContain(id)
    await expect(
      callRoute('v1/events.get.ts', { headers: { 'x-api-key': read }, query: { types: 'credits.low' } }),
    ).rejects.toMatchObject({ statusCode: 403 })
    await expect(
      callRoute('v1/events.get.ts', { headers: { 'x-api-key': read }, query: { types: 'billing.*' } }),
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('prunes old events but keeps each blog’s newest, so a caught-up cursor stays valid', async () => {
    const site = await fixtures.tenant({ plan: 'CUSTOM' })
    const older = await events.recordEvent(db, credits(site))
    const newest = await events.recordEvent(db, credits(site))
    await db.$executeRaw`UPDATE "ApiEvent" SET "createdAt" = now() - interval '100 days' WHERE "clientSiteId" = ${site}`
    await events.pruneEvents()
    const kept = await db.apiEvent.findMany({ where: { clientSiteId: site }, select: { id: true } })
    expect(kept.map(({ id }) => id)).toEqual([newest])
    expect(kept.map(({ id }) => id)).not.toContain(older)
    await expect(feed(site, { after: await cursorOf(newest) })).resolves.toMatchObject({ data: [] })
  })

  it('fans an event out once to every subscribed endpoint, signed and with its id', async () => {
    const key = await mint(['READ', 'WEBHOOKS'])
    const created = await callRoute('v1/webhooks.post.ts', {
      headers: { 'x-api-key': key },
      body: { url: 'https://hooks.example.org/topiqu', events: ['credits.*'] },
    })
    expect(created.data).toMatchObject({ events: ['credits.*'], active: true })
    expect(created.data.secret).toMatch(/^whsec_/)
    const listed = await callRoute('v1/webhooks.get.ts', { headers: { 'x-api-key': key } })
    expect(listed.data.map(({ id }: { id: string }) => id)).toContain(created.data.id)

    sent.length = 0
    const id = await events.recordEvent(db, credits(tenant))
    await Promise.all([events.fanOutEvent(id), events.fanOutEvent(id)])
    const deliveries = await db.webhookDelivery.findMany({ where: { eventId: id } })
    expect(deliveries).toHaveLength(1)
    await eventually(
      async () => sent.length,
      (count) => count > 0,
    )
    const request = sent.find(({ headers }) => headers['Topiqu-Event-Id'] === id)!
    expect(JSON.parse(request.body)).toMatchObject({ id, type: 'credits.low', apiVersion: 1 })
    expect(request.headers['Topiqu-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)

    await callRoute('v1/webhooks/[id].delete.ts', {
      method: 'DELETE',
      headers: { 'x-api-key': key },
      params: { id: created.data.id },
    })
    expect(await db.webhook.count({ where: { id: created.data.id } })).toBe(0)
  })

  it('keeps the signing secret out of the stored idempotent response', async () => {
    const key = await mint(['READ', 'WEBHOOKS'])
    const request = {
      headers: { 'x-api-key': key, 'idempotency-key': randomUUID() },
      body: { url: 'https://hooks.example.org/idempotent', events: ['article.*'] },
    }
    const created = await callRoute('v1/webhooks.post.ts', request)
    expect(created.data.secret).toMatch(/^whsec_/)
    const replayed = await callRoute('v1/webhooks.post.ts', request)
    expect(replayed.data).toMatchObject({ id: created.data.id })
    expect(replayed.data).not.toHaveProperty('secret')
    const stored = await db.apiIdempotencyKey.findMany({ where: { key: request.headers['idempotency-key'] } })
    expect(JSON.stringify(stored)).not.toContain(created.data.secret)
    await callRoute('v1/webhooks/[id].delete.ts', {
      method: 'DELETE',
      headers: { 'x-api-key': key },
      params: { id: created.data.id },
    })
  })

  it('refuses webhook management without the WEBHOOKS scope', async () => {
    const key = await mint(['READ', 'WRITE'])
    await expect(callRoute('v1/webhooks.get.ts', { headers: { 'x-api-key': key } })).rejects.toMatchObject({
      statusCode: 403,
    })
  })

  it('replays what a re-enabled endpoint missed, without resending what it received', async () => {
    const site = await fixtures.tenant({ plan: 'CUSTOM' })
    const webhook = await db.webhook.create({
      data: { clientSiteId: site, url: 'https://hooks.example.org/replay', events: ['CREDITS_LOW'], secret: 'whsec_t' },
    })
    const delivered = await events.recordEvent(db, credits(site))
    await db.webhookDelivery.create({
      data: {
        webhookId: webhook.id,
        clientSiteId: site,
        event: 'CREDITS_LOW',
        eventId: delivered,
        payload: {},
        status: 'SUCCEEDED',
      },
    })
    const missed = await events.recordEvent(db, credits(site))
    // Older than the last success: already covered by the delivery history before it.
    const result = await events.replayMissedEvents({ ...webhook, eventGroups: [] })
    expect(result.replayed).toBe(1)
    const replayed = await db.webhookDelivery.findMany({ where: { webhookId: webhook.id, eventId: missed } })
    expect(replayed).toHaveLength(1)
    expect(await events.replayMissedEvents({ ...webhook, eventGroups: [] })).toMatchObject({ replayed: 0 })
  })

  it('replays once for concurrent re-enables and never to a new URL', async () => {
    const { updateWebhook } = await import('../../server/utils/webhookManagement')
    const site = await fixtures.tenant({ plan: 'CUSTOM' })
    const webhook = await db.webhook.create({
      data: {
        clientSiteId: site,
        url: 'https://hooks.example.org/paused',
        events: ['CREDITS_LOW'],
        secret: 'whsec_t',
        active: false,
      },
    })
    await events.recordEvent(db, credits(site))
    const results = await Promise.all([
      updateWebhook(db, site, webhook.id, { active: true }),
      updateWebhook(db, site, webhook.id, { active: true }),
    ])
    expect(results.filter(({ replay }) => replay).map(({ replay }) => replay!.replayed)).toEqual([1])

    await db.webhook.update({ where: { id: webhook.id }, data: { active: false } })
    await events.recordEvent(db, credits(site))
    const moved = await updateWebhook(db, site, webhook.id, { active: true, url: 'https://hooks.example.org/other' })
    expect(moved.replay).toBeNull()
  })
})
