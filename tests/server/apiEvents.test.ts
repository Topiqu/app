import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { apiGenerationHold } from '../../server/utils/apiGenerations'
import {
  expandEventSelectors,
  parseEventSelectors,
  webhookEventCode,
  webhookEventType,
  webhookReceives,
  webhookEventGroup,
  ALL_EVENTS_GROUP,
} from '../../shared/utils/webhooks'

const db = {
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  $transaction: vi.fn(),
  webhook: { findMany: vi.fn() },
  apiEvent: { updateMany: vi.fn(), findMany: vi.fn() },
  webhookDelivery: { createMany: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  article: { findFirst: vi.fn() },
}
const deliverDueWebhooks = vi.fn()
const reportCaughtError = vi.fn()

const stub = () => {
  vi.stubGlobal('prisma', db)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('deliverDueWebhooks', deliverDueWebhooks)
  vi.stubGlobal('reportCaughtError', reportCaughtError)
  vi.stubGlobal('externalArticleSelect', { id: true })
  vi.stubGlobal('externalTranslationSelect', { id: true })
  vi.stubGlobal('withRevision', (article: object) => ({ ...article, revision: 'rev1' }))
  vi.stubGlobal(
    'externalArticleUrl',
    (domain: string, language: string, slug: string) => `https://${domain}/${language}/${slug}`,
  )
  vi.stubGlobal('API_GENERATION_VIEW', { id: true })
  vi.stubGlobal('serializeApiGeneration', (row: object) => row)
  vi.stubGlobal('apiGenerationHold', apiGenerationHold)
  for (const [name, value] of Object.entries({
    webhookEventType,
    webhookEventGroup,
    webhookReceives,
    ALL_EVENTS_GROUP,
  }))
    vi.stubGlobal(name, value)
}
stub()

const events = await import('../../server/utils/apiEvents')

const stored = (overrides: Record<string, unknown> = {}) => ({
  id: 'evt_1',
  clientSiteId: 's1',
  type: 'ARTICLE_PUBLISHED',
  subjectId: 'a1',
  data: { article: { id: 'a1', slug: 'prvni', language: 'cs', status: 'published' } },
  createdAt: new Date('2026-11-29T10:00:00Z'),
  ...overrides,
})

beforeEach(() => {
  stub()
  db.$transaction.mockImplementation((work: (tx: typeof db) => unknown) => work(db))
  db.apiEvent.updateMany.mockResolvedValue({ count: 1 })
  db.webhook.findMany.mockResolvedValue([{ id: 'w1' }])
  deliverDueWebhooks.mockResolvedValue({})
  reportCaughtError.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('event selectors', () => {
  it('splits concrete types from whole families and refuses unknown names', () => {
    expect(parseEventSelectors(['article.published', 'translation.*', 'article.published'])).toEqual({
      events: ['ARTICLE_PUBLISHED'],
      groups: ['translation'],
    })
    expect(parseEventSelectors(['*'])).toEqual({ events: [], groups: ['*'] })
    expect(parseEventSelectors(['article.exploded'])).toBeNull()
    expect(parseEventSelectors(['billing.*'])).toBeNull()
    expect(webhookEventCode('credits.low')).toBe('CREDITS_LOW')
  })

  it('lets a family receive events added after the subscription', () => {
    const family = { events: [], eventGroups: ['translation'] }
    expect(webhookReceives(family, 'TRANSLATION_UNPUBLISHED')).toBe(true)
    expect(webhookReceives(family, 'ARTICLE_PUBLISHED')).toBe(false)
    expect(webhookReceives({ events: [], eventGroups: ['*'] }, 'CREDITS_LOW')).toBe(true)
    expect(expandEventSelectors({ events: ['COMMENT_CREATED'], groups: ['generation'] })).toEqual([
      'COMMENT_CREATED',
      'GENERATION_SUCCEEDED',
      'GENERATION_FAILED',
    ])
  })
})

describe('what an edit means to a receiver', () => {
  const at = new Date('2026-12-01T08:00:00Z')

  it('maps status transitions and new schedules', () => {
    const draft = { status: 'draft', releaseAt: null }
    const live = { status: 'published', releaseAt: null }
    expect(events.articleUpdateEvent(draft, live)).toBe('ARTICLE_PUBLISHED')
    expect(events.articleUpdateEvent(live, live)).toBe('ARTICLE_UPDATED')
    expect(events.articleUpdateEvent(live, draft)).toBe('ARTICLE_UNPUBLISHED')
    expect(events.articleUpdateEvent(draft, { status: 'draft', releaseAt: at })).toBe('ARTICLE_SCHEDULED')
    // Re-saving a scheduled draft does not schedule it again.
    expect(events.articleUpdateEvent({ status: 'draft', releaseAt: at }, { status: 'draft', releaseAt: at })).toBeNull()
    expect(events.articleUpdateEvent(draft, draft)).toBeNull()
  })

  it('lists what changed and falls back to other', () => {
    const previous = { imageUrl: 'a.webp', coverMediaId: 'm1', articleSeriesId: null, seriesOrder: 0 }
    const flags = { textChanged: false, slugChanged: false, tagsChanged: false }
    expect(events.articleChanges(previous, { imageUrl: 'a.webp', seriesOrder: 0 }, flags)).toEqual(['other'])
    expect(
      events.articleChanges(
        previous,
        { coverMediaId: 'm2', articleSeriesId: 'x' },
        { textChanged: true, slugChanged: true, tagsChanged: true },
      ),
    ).toEqual(['content', 'slug', 'media', 'tags', 'series'])
  })

  it('tells translation publication apart from an edit of a live one', () => {
    expect(events.translationChangeEvent('READY', 'PUBLISHED')).toBe('TRANSLATION_PUBLISHED')
    expect(events.translationChangeEvent('PUBLISHED', 'PUBLISHED')).toBe('TRANSLATION_UPDATED')
    expect(events.translationChangeEvent('PUBLISHED', 'READY')).toBe('TRANSLATION_UNPUBLISHED')
    expect(events.translationChangeEvent('PUBLISHED', null)).toBe('TRANSLATION_UNPUBLISHED')
    expect(events.translationChangeEvent('PENDING', 'READY')).toBeNull()
  })
})

describe('recordEvent', () => {
  it('inserts a thin row with a public evt_ id', async () => {
    const id = await events.recordEvent(
      db,
      events.articleEvent('ARTICLE_DELETED', {
        id: 'a1',
        clientSiteId: 's1',
        slug: 'x',
        language: 'cs',
        status: 'published',
      }),
    )
    expect(id).toMatch(/^evt_[\w-]{20}$/)
    const values = db.$executeRaw.mock.calls[0]!.slice(1)
    expect(values.slice(0, 4)).toEqual([id, 's1', 'ARTICLE_DELETED', 'a1'])
    expect(JSON.parse(values[4] as string)).toEqual({
      article: { id: 'a1', slug: 'x', language: 'cs', status: 'published' },
    })
  })
})

describe('fanOutEvent', () => {
  it('subscribes paid endpoints by event or family and freezes the envelope', async () => {
    db.$queryRaw.mockResolvedValueOnce([
      stored({ type: 'ARTICLE_UPDATED', data: { article: { id: 'a1' }, changes: ['content'] } }),
    ])
    db.article.findFirst.mockResolvedValue({
      id: 'a1',
      slug: 'prvni',
      language: 'cs',
      tags: [{ tag: { id: 't1', name: 'Tag', slug: 'tag' } }],
      translations: [],
      clientSite: { domain: 'blog.example.cz', language: 'cs' },
    })
    await events.fanOutEvent('evt_1')

    expect(db.webhook.findMany.mock.calls[0]![0].where).toMatchObject({
      clientSiteId: 's1',
      active: true,
      clientSite: { plan: { not: 'BASIC' } },
      OR: [{ events: { has: 'ARTICLE_UPDATED' } }, { eventGroups: { hasSome: ['article', '*'] } }],
    })
    const row = db.webhookDelivery.createMany.mock.calls[0]![0].data[0]
    expect(row).toMatchObject({ webhookId: 'w1', clientSiteId: 's1', event: 'ARTICLE_UPDATED', eventId: 'evt_1' })
    expect(row.payload).toMatchObject({
      id: 'evt_1',
      type: 'article.updated',
      apiVersion: 1,
      createdAt: '2026-11-29T10:00:00.000Z',
      data: {
        article: { id: 'a1', url: 'https://blog.example.cz/cs/prvni', revision: 'rev1', tags: [{ slug: 'tag' }] },
        changes: ['content'],
      },
    })
    expect(deliverDueWebhooks).toHaveBeenCalled()
  })

  it('sends the stored identity of a deleted article, since the row is gone', async () => {
    db.$queryRaw.mockResolvedValueOnce([stored({ type: 'ARTICLE_DELETED' })])
    await events.fanOutEvent('evt_1')
    expect(db.article.findFirst).not.toHaveBeenCalled()
    expect(db.webhookDelivery.createMany.mock.calls[0]![0].data[0].payload.data).toEqual({
      article: { id: 'a1', slug: 'prvni', language: 'cs', status: 'published' },
    })
  })

  it('marks the event fanned out but sends nothing without a subscriber', async () => {
    db.$queryRaw.mockResolvedValueOnce([stored()])
    db.webhook.findMany.mockResolvedValue([])
    await events.fanOutEvent('evt_1')
    expect(db.apiEvent.updateMany).toHaveBeenCalledWith({
      where: { id: 'evt_1', fannedOutAt: null },
      data: { fannedOutAt: expect.any(Date) },
    })
    expect(db.webhookDelivery.createMany).not.toHaveBeenCalled()
  })

  it('leaves the deliveries to whoever claimed the event first', async () => {
    db.$queryRaw.mockResolvedValueOnce([stored({ type: 'ARTICLE_DELETED' })])
    db.apiEvent.updateMany.mockResolvedValue({ count: 0 })
    await events.fanOutEvent('evt_1')
    expect(db.webhookDelivery.createMany).not.toHaveBeenCalled()
  })

  it('tells a receiver why a draft was held, without internal keys', async () => {
    db.$queryRaw.mockResolvedValueOnce([stored({ type: 'ARTICLE_HELD' })])
    db.article.findFirst.mockResolvedValue({
      id: 'a1',
      status: 'draft',
      releaseAt: null,
      releaseHold: {
        reasons: ['review', 'media'],
        issues: [{ code: 'invented_detail', note: 'Remove "7 million"; no source.', key: 'k1' }],
      },
    })
    await events.fanOutEvent('evt_1')
    expect(db.webhookDelivery.createMany.mock.calls[0]![0].data[0].payload.data).toEqual({
      article: { id: 'a1', status: 'draft', releaseAt: null },
      hold: {
        reasons: ['review', 'media'],
        issues: [{ code: 'invented_detail', note: 'Remove "7 million"; no source.' }],
      },
    })
  })

  it('skips a published event whose article was unpublished before the fan-out', async () => {
    db.$queryRaw.mockResolvedValueOnce([stored()])
    db.article.findFirst.mockResolvedValue(null)
    await events.fanOutEvent('evt_1')
    expect(db.webhookDelivery.createMany).not.toHaveBeenCalled()
    expect(db.apiEvent.updateMany).toHaveBeenCalled()
  })
})

describe('emitEvent', () => {
  it('never fails the write that caused it', async () => {
    db.$executeRaw.mockRejectedValue(new Error('db down'))
    await expect(
      events.emitEvent({ type: 'CREDITS_LOW', clientSiteId: 's1', data: { credits: { available: 0 } } }),
    ).resolves.toBeUndefined()
    expect(reportCaughtError).toHaveBeenCalled()
  })
})

describe('readEvents', () => {
  const types = ['ARTICLE_PUBLISHED'] as const

  it('answers 410 for a cursor it does not keep, and for an event id passed as one', async () => {
    db.$queryRaw.mockResolvedValueOnce([])
    const gone = events.encodeEventCursor({ xid: '5', seq: '1' })
    await expect(events.readEvents('s1', { after: gone, types, limit: 10 })).rejects.toMatchObject({
      statusCode: 410,
      data: { code: 'CURSOR_EXPIRED' },
    })
    await expect(events.readEvents('s1', { after: 'evt_7', types, limit: 10 })).rejects.toMatchObject({
      statusCode: 410,
    })
  })

  it('pages after the cursor position and keeps it when nothing is new', async () => {
    const after = events.encodeEventCursor({ xid: '901', seq: '7' })
    db.$queryRaw.mockResolvedValueOnce([{ seq: '7' }]).mockResolvedValueOnce([
      { ...stored({ id: 'evt_8' }), xid: '902', seq: '8' },
      { ...stored({ id: 'evt_9' }), xid: '902', seq: '9' },
    ])
    const page = await events.readEvents('s1', { after, types, limit: 1 })
    expect(page).toMatchObject({
      next: events.encodeEventCursor({ xid: '902', seq: '8' }),
      hasMore: true,
      data: [{ id: 'evt_8', type: 'article.published' }],
    })
    expect(page.data[0]).not.toHaveProperty('xid')
    expect(db.$queryRaw.mock.calls[0]!.slice(1)).toEqual(['7', '901', 's1'])
    expect(db.$queryRaw.mock.calls[1]!.slice(1)).toEqual(['s1', '901', '901', '7', ['ARTICLE_PUBLISHED'], 2])

    db.$queryRaw.mockResolvedValueOnce([{ seq: '7' }]).mockResolvedValueOnce([])
    await expect(events.readEvents('s1', { after, types, limit: 10 })).resolves.toEqual({
      data: [],
      next: after,
      hasMore: false,
    })
  })

  it('reads back only cursors it wrote', () => {
    const cursor = events.encodeEventCursor({ xid: '123', seq: '45' })
    expect(cursor).toMatch(/^cur_[\w-]+$/)
    expect(events.decodeEventCursor(cursor)).toEqual({ xid: '123', seq: '45' })
    expect(events.decodeEventCursor('evt_abc')).toBeNull()
    expect(events.decodeEventCursor(`cur_${Buffer.from('1.2.3').toString('base64url')}`)).toBeNull()
    expect(events.decodeEventCursor(`cur_${Buffer.from('1;x.2').toString('base64url')}`)).toBeNull()
  })
})

describe('fanOutStrandedEvents', () => {
  it('gives up an event that kept failing for a day, so it cannot hold back the rest', async () => {
    const now = new Date('2026-11-30T12:00:00Z')
    db.apiEvent.updateMany.mockResolvedValueOnce({ count: 2 })
    db.apiEvent.findMany.mockResolvedValueOnce([])
    await events.fanOutStrandedEvents(now)
    expect(db.apiEvent.updateMany).toHaveBeenCalledWith({
      where: { fannedOutAt: null, createdAt: { lt: new Date('2026-11-29T12:00:00Z') } },
      data: { fannedOutAt: now },
    })
    expect(reportCaughtError).toHaveBeenCalledWith('Events abandoned without webhook deliveries', expect.any(Error), {
      count: 2,
    })
  })
})

describe('replayMissedEvents', () => {
  it('sends what the endpoint subscribes to and has not received yet', async () => {
    db.webhookDelivery.findFirst.mockResolvedValue({ createdAt: new Date('2026-11-28T00:00:00Z') })
    db.apiEvent.findMany.mockResolvedValue([
      stored({ id: 'evt_a', type: 'ARTICLE_DELETED' }),
      stored({ id: 'evt_b', type: 'ARTICLE_UNPUBLISHED' }),
      stored({ id: 'evt_c', type: 'CREDITS_LOW', subjectId: null, data: { credits: { available: 0 } } }),
    ])
    db.webhookDelivery.findMany.mockResolvedValue([{ eventId: 'evt_a' }])
    const result = await events.replayMissedEvents(
      {
        id: 'w1',
        clientSiteId: 's1',
        events: ['ARTICLE_DELETED'],
        eventGroups: ['article'],
        createdAt: new Date('2026-11-01T00:00:00Z'),
      },
      new Date('2026-11-29T12:00:00Z'),
    )
    expect(result).toEqual({ replayed: 1, truncated: false })
    expect(db.webhookDelivery.create.mock.calls[0]![0].data).toMatchObject({
      webhookId: 'w1',
      eventId: 'evt_b',
      payload: { id: 'evt_b', type: 'article.unpublished' },
    })
    expect(db.apiEvent.findMany.mock.calls[0]![0].where.createdAt).toEqual({ gt: new Date('2026-11-28T00:00:00Z') })
  })

  it('never reaches back before the endpoint existed', async () => {
    db.webhookDelivery.findFirst.mockResolvedValue(null)
    db.apiEvent.findMany.mockResolvedValue([])
    db.webhookDelivery.findMany.mockResolvedValue([])
    const createdAt = new Date('2026-11-29T08:00:00Z')
    await events.replayMissedEvents(
      { id: 'w1', clientSiteId: 's1', events: [], eventGroups: ['*'], createdAt },
      new Date('2026-11-29T12:00:00Z'),
    )
    expect(db.apiEvent.findMany.mock.calls[0]![0].where.createdAt).toEqual({ gt: createdAt })
  })
})
