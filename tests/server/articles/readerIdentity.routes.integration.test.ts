// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { pepperIp } from '../../../server/utils/ip'
import {
  callRoute,
  createFixtures,
  databaseEnabled,
  routeEvent,
  stubModules,
  stubServerRuntime,
  testDb,
} from '../../helpers/routeHarness'

describe.skipIf(!databaseEnabled)('anonymous reader identity on PostgreSQL', () => {
  const db = testDb!
  const fixtures = createFixtures(db)
  const consumeRateLimit = vi.fn(async () => true)
  let article: string
  const visitorIp = '198.51.100.7'

  const like = (cookie?: string, body?: unknown) =>
    routeEvent({
      method: 'POST',
      params: { id: article },
      body,
      headers: { 'x-forwarded-for': visitorIp, ...(cookie ? { cookie: `anon_session=${cookie}` } : {}) },
    })

  const issuedCookie = (event: ReturnType<typeof routeEvent>) =>
    String(event.node.res.getHeader('set-cookie') ?? '').match(/anon_session=([^;]+)/)?.[1]

  beforeAll(async () => {
    await stubServerRuntime()
    await stubModules('server/utils/anonSession', 'server/utils/articleViewerAccess', 'server/utils/ip')
    vi.stubGlobal('consumeRateLimit', consumeRateLimit)
    const tenant = await fixtures.tenant()
    const author = await fixtures.user()
    article = randomUUID()
    await db.article.create({
      data: {
        id: article,
        clientSiteId: tenant,
        userId: author,
        language: 'en',
        slug: article,
        title: 'Published',
        content: '<p>Body</p>',
        status: 'published',
        publishedAt: new Date(),
      },
    })
  })

  afterAll(async () => {
    vi.unstubAllGlobals()
    await fixtures.cleanup()
    await db.$disconnect()
  })

  it('likes under a server-issued identity and ignores one the body names', async () => {
    const event = like(undefined, { visitorId: 'chosen-by-client' })
    expect(await callRoute('articles/[id]/reaction.post.ts', event)).toMatchObject({ liked: true })

    const cookie = issuedCookie(event)
    expect(cookie).toMatch(/^[0-9a-f-]{36}$/)
    expect(String(event.node.res.getHeader('set-cookie'))).toMatch(/HttpOnly/i)
    expect(String(event.node.res.getHeader('set-cookie'))).toMatch(/SameSite=Lax/i)
    expect(await db.articleReaction.findMany({ where: { articleId: article }, select: { sessionId: true } })).toEqual([
      { sessionId: cookie },
    ])
  })

  it('meters anonymous likes by a peppered IP, never the address itself', async () => {
    consumeRateLimit.mockClear()
    await callRoute('articles/[id]/reaction.post.ts', like(randomUUID()))
    const keys = consumeRateLimit.mock.calls.map(([key]) => String(key))
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.every((key) => key.includes(pepperIp(visitorIp)) && !key.includes(visitorIp))).toBe(true)
  })

  it('stores no anonymous like once the visitor’s IP budget is spent', async () => {
    consumeRateLimit.mockResolvedValueOnce(false)
    const before = await db.articleReaction.count({ where: { articleId: article } })
    await expect(callRoute('articles/[id]/reaction.post.ts', like(randomUUID()))).rejects.toMatchObject({
      statusCode: 429,
    })
    expect(await db.articleReaction.count({ where: { articleId: article } })).toBe(before)
  })

  it('reads poll results without issuing an identity', async () => {
    const poll = await db.poll.create({ data: { articleId: article, question: 'Which one?' } })
    const event = routeEvent({ params: { id: article }, query: { pollId: poll.id } })
    await callRoute('articles/[id]/vote.ts', event)
    expect(event.node.res.getHeader('set-cookie')).toBeUndefined()
  })
})
