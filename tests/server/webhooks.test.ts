import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../helpers/nitroImports'
import { webhookEventType, webhookUrlError } from '../../shared/utils/webhooks'

async function stubImports() {
  await stubNitroImports(import('../../server/utils/images/publicFetch'), 'postPublicUrl')
}

const postPublicUrl = vi.fn()
vi.mock('../../server/utils/images/publicFetch', () => ({ postPublicUrl }))

await stubImports()

const { activePreviousSecret, deliverDueWebhooks, signWebhook, webhookRetryAt, WEBHOOK_DISABLE_AFTER } =
  await import('../../server/utils/webhooks')

const db = {
  webhook: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  webhookDelivery: {
    updateMany: vi.fn(),
    findMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    update: vi.fn(),
    createMany: vi.fn(),
  },
}

beforeEach(() => {
  vi.stubGlobal('prisma', db)
  db.webhookDelivery.updateMany.mockResolvedValue({ count: 1 })
  db.webhookDelivery.findMany.mockResolvedValue([{ id: 'd1' }])
  db.webhookDelivery.findUniqueOrThrow.mockResolvedValue({
    attempts: 1,
    payload: { type: 'article.published' },
    webhookId: 'w1',
    eventId: 'evt_1',
  })
  db.webhook.findUnique.mockResolvedValue({ url: 'https://hooks.example.org/a', secret: 'whsec_x', active: true })
  db.webhook.updateMany.mockResolvedValue({ count: 0 })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const respond = (status: number) => postPublicUrl.mockResolvedValue(new Response(null, { status }))
const deliveryUpdate = () => db.webhookDelivery.update.mock.calls.at(-1)![0].data

describe('webhook wire format', () => {
  it('signs the timestamp together with the body', () => {
    const expected = createHmac('sha256', 'whsec_x').update('1700000000.{"a":1}').digest('hex')
    expect(signWebhook('whsec_x', 1700000000, '{"a":1}')).toBe(`t=1700000000,v1=${expected}`)
  })

  it('adds a second v1 with the previous secret during a rotation overlap', () => {
    const header = signWebhook('whsec_new', 1700000000, '{}', 'whsec_old')
    const old = createHmac('sha256', 'whsec_old').update('1700000000.{}').digest('hex')
    expect(header.split(',')).toHaveLength(3)
    expect(header.endsWith(`,v1=${old}`)).toBe(true)
  })

  it('keeps the previous secret only until its overlap ends', () => {
    const now = new Date('2026-11-29T12:00:00Z')
    const webhook = { previousSecret: 'whsec_old', previousSecretExpiresAt: new Date('2026-11-30T12:00:00Z') }
    expect(activePreviousSecret(webhook, now)).toBe('whsec_old')
    expect(activePreviousSecret(webhook, new Date('2026-11-30T12:00:01Z'))).toBeNull()
    expect(activePreviousSecret({ previousSecret: null, previousSecretExpiresAt: null }, now)).toBeNull()
  })

  it('names events the way receivers switch on them', () => {
    expect(webhookEventType('ARTICLE_PUBLISHED')).toBe('article.published')
    expect(webhookEventType('ARTICLE_UNPUBLISHED')).toBe('article.unpublished')
  })

  it('accepts only public-looking HTTPS endpoints', () => {
    expect(webhookUrlError('https://hooks.zapier.com/hooks/catch/1/abc')).toBeNull()
    expect(webhookUrlError('http://hooks.zapier.com/x')).toBe('https')
    expect(webhookUrlError('https://user:pass@example.org/x')).toBe('invalid')
    expect(webhookUrlError('https://example.org:8443/x')).toBe('invalid')
    expect(webhookUrlError('https://169.254.169.254/latest')).toBe('host')
    expect(webhookUrlError('https://[::1]/x')).toBe('host')
    expect(webhookUrlError('https://localhost/x')).toBe('host')
    expect(webhookUrlError('https://service.internal/x')).toBe('host')
    expect(webhookUrlError('not a url')).toBe('invalid')
  })
})

describe('webhookRetryAt', () => {
  it('backs off and gives up after the last retry', () => {
    const now = new Date('2026-10-04T10:00:00Z')
    expect(webhookRetryAt(1, now)).toEqual(new Date('2026-10-04T10:01:00Z'))
    expect(webhookRetryAt(5, now)).toEqual(new Date('2026-10-04T22:00:00Z'))
    expect(webhookRetryAt(6, now)).toBeNull()
  })
})

describe('deliverDueWebhooks', () => {
  it('marks a 2xx delivery succeeded and clears the failure streak', async () => {
    respond(204)
    await expect(deliverDueWebhooks()).resolves.toMatchObject({ due: 1, delivered: 1, failed: 0 })

    const [url, body, headers] = postPublicUrl.mock.calls[0]!
    expect(url).toBe('https://hooks.example.org/a')
    expect(body).toBe('{"type":"article.published"}')
    expect(headers).toMatchObject({
      'Topiqu-Delivery': 'd1',
      'Topiqu-Event': 'article.published',
      'Topiqu-Event-Id': 'evt_1',
    })
    expect(headers['Topiqu-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)
    expect(deliveryUpdate()).toMatchObject({ status: 'SUCCEEDED', lastStatusCode: 204, lastError: null })
    expect(db.webhook.update.mock.calls[0]![0].data.failureStreak).toBe(0)
  })

  it('signs with both secrets while a rotation overlaps', async () => {
    respond(200)
    db.webhook.findUnique.mockResolvedValue({
      url: 'https://hooks.example.org/a',
      secret: 'whsec_new',
      previousSecret: 'whsec_old',
      previousSecretExpiresAt: new Date(Date.now() + 60_000),
      active: true,
    })
    await deliverDueWebhooks()
    expect(postPublicUrl.mock.calls[0]![2]['Topiqu-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64},v1=[0-9a-f]{64}$/)
  })

  it('schedules a retry for a failed attempt that has retries left', async () => {
    respond(500)
    await deliverDueWebhooks()
    expect(deliveryUpdate()).toMatchObject({ status: 'PENDING', lastStatusCode: 500, lastError: 'HTTP 500' })
    expect(db.webhook.update.mock.calls[0]![0].data.failureStreak).toEqual({ increment: 1 })
    expect(db.webhook.updateMany.mock.calls[0]![0].where.failureStreak).toEqual({ gte: WEBHOOK_DISABLE_AFTER })
  })

  it('fails a delivery for good after the last retry and records transport errors', async () => {
    db.webhookDelivery.findUniqueOrThrow.mockResolvedValue({ attempts: 6, payload: { type: 'ping' }, webhookId: 'w1' })
    postPublicUrl.mockRejectedValue(new Error('host resolved to a non-public address'))
    await deliverDueWebhooks()
    expect(deliveryUpdate()).toMatchObject({ status: 'FAILED', lastStatusCode: null })
    expect(deliveryUpdate().lastError).toContain('non-public')
  })

  it('skips a delivery another worker already claimed', async () => {
    db.webhookDelivery.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 0 })
    await expect(deliverDueWebhooks()).resolves.toMatchObject({ delivered: 0, failed: 0 })
    expect(postPublicUrl).not.toHaveBeenCalled()
  })

  it('does not send to a paused endpoint', async () => {
    db.webhook.findUnique.mockResolvedValue({ url: 'https://hooks.example.org/a', secret: 's', active: false })
    await deliverDueWebhooks()
    expect(postPublicUrl).not.toHaveBeenCalled()
    expect(deliveryUpdate()).toMatchObject({ status: 'FAILED', lastError: 'Endpoint disabled' })
  })
})

beforeEach(stubImports)
