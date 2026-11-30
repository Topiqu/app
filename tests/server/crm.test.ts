// @vitest-environment node
import type Stripe from 'stripe'

import { join, resolve } from 'node:path'
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  cancellationChange,
  changesSubscriptionTerms,
  crmSubscriptionTerms,
  reportCrmCardlessTrial,
  reportCrmFirstArticle,
  reportCrmFirstShopifyArticle,
  reportCrmSubscription,
  reportCrmSubscriptionEnd,
  sendCrmEvent,
  stripeCrmEventId,
} from '../../server/utils/crm'

const fetch = vi.hoisted(() => vi.fn())
mockNuxtImport('$fetch', () => fetch)
const warn = vi.fn()
const db = {
  article: { findFirst: vi.fn() },
  clientSite: { findUnique: vi.fn() },
  shopifyPublication: { findUnique: vi.fn(), findFirst: vi.fn() },
}
const publishedAt = new Date('2026-11-20T10:00:00Z')
const site = {
  name: 'Owner Blog',
  domain: 'owner.topiqu.com',
  websiteUrl: null as string | null,
  firstPaidAt: new Date('2026-10-01T00:00:00Z') as Date | null,
  stripeSubscriptionId: 'sub_1' as string | null,
  tenantMemberships: [{ user: { email: 'owner@example.test', username: 'Jana Owner' } }],
}

beforeEach(() => {
  vi.stubEnv('CRM_URL', 'https://crm.example.test/')
  vi.stubEnv('CRM_API_KEY', 'crm-secret-key')
  vi.stubGlobal('$fetch', fetch)
  vi.stubGlobal('logger', { warn })
  vi.stubGlobal('prisma', db)
  fetch.mockResolvedValue({ data: { leadId: 1, duplicate: false } })
  db.clientSite.findUnique.mockResolvedValue(site)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const sent = () => fetch.mock.calls.map(([, options]) => options.body)

const item = (price: string, cents: number, quantity = 1, interval = 'month') =>
  ({
    price: { id: price, unit_amount: cents, recurring: { interval } },
    quantity,
  }) as unknown as Stripe.SubscriptionItem

const subscription = (items: Stripe.SubscriptionItem[], extra: Partial<Stripe.Subscription> = {}) =>
  ({ id: 'sub_1', currency: 'usd', items: { data: items }, ...extra }) as Stripe.Subscription

describe('CRM client', () => {
  it.each([
    ['CRM_URL', ''],
    ['CRM_API_KEY', ''],
    ['CRM_URL', 'crm.example.test'],
  ])('is off while %s is %j', async (name, value) => {
    vi.stubEnv(name, value)
    await expect(
      sendCrmEvent({ eventId: 'article-first:site', type: 'article_published', email: 'a@b.test' }),
    ).resolves.toBe(false)
    reportCrmFirstArticle({ id: 'article', clientSiteId: 'site' })
    await flush()
    expect(fetch).not.toHaveBeenCalled()
    expect(db.article.findFirst).not.toHaveBeenCalled()
  })

  it('posts the event once with the bearer key and a short timeout', async () => {
    const event = { eventId: 'article-first:site', type: 'article_published', email: 'a@b.test' } as const
    await expect(sendCrmEvent(event)).resolves.toBe(true)
    expect(fetch).toHaveBeenCalledWith('https://crm.example.test/api/v1/events', {
      method: 'POST',
      headers: { Authorization: 'Bearer crm-secret-key' },
      body: event,
      timeout: 5000,
      retry: 0,
    })
  })

  it('never throws and logs a failure without the key or the payload', async () => {
    fetch.mockRejectedValueOnce(Object.assign(new Error('[POST] 401 Unauthorized'), { statusCode: 401 }))
    fetch.mockRejectedValueOnce(Object.assign(new Error('aborted'), { cause: { name: 'TimeoutError' } }))
    const event = { eventId: 'article-first:site', type: 'article_published', email: 'a@b.test' } as const
    await expect(sendCrmEvent(event)).resolves.toBe(false)
    await expect(sendCrmEvent(event)).resolves.toBe(false)
    expect(warn.mock.calls.map(([, context]) => context)).toEqual([
      { source: 'crm', type: 'article_published', eventId: 'article-first:site', status: 401, reason: undefined },
      {
        source: 'crm',
        type: 'article_published',
        eventId: 'article-first:site',
        status: undefined,
        reason: 'TimeoutError',
      },
    ])
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/crm-secret-key|a@b\.test/)
  })

  it('does not hold the caller and hands the send to waitUntil', async () => {
    let finish!: () => void
    fetch.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
    db.article.findFirst.mockResolvedValueOnce({
      title: 'First',
      slug: 'first',
      language: 'en',
      publishedAt,
      clientSite: { domain: 'owner.topiqu.com' },
    })
    db.article.findFirst.mockResolvedValueOnce(null)
    const waitUntil = vi.fn()
    expect(reportCrmFirstArticle({ id: 'article', clientSiteId: 'site' }, { waitUntil } as never)).toBeUndefined()
    expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise))
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    finish()
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined()
  })

  it('swallows a database failure in the background', async () => {
    db.article.findFirst.mockRejectedValueOnce(new Error('connection lost'))
    reportCrmFirstArticle({ id: 'article', clientSiteId: 'site' })
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith('crm:report failed', { source: 'crm', error: 'connection lost' }),
    )
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('first article', () => {
  const live = {
    title: 'First article',
    slug: 'first-article',
    language: 'en',
    publishedAt,
    clientSite: { domain: 'owner.topiqu.com' },
  }

  it('reports the tenant owner, the blog and the public article URL once per tenant', async () => {
    db.article.findFirst.mockResolvedValueOnce(live).mockResolvedValueOnce(null)
    reportCrmFirstArticle({ id: 'article-1', clientSiteId: 'site-1' })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(sent()[0]).toEqual({
      eventId: 'article-first:site-1',
      type: 'article_published',
      email: 'owner@example.test',
      name: 'Jana Owner',
      company: 'Owner Blog',
      website: 'https://owner.topiqu.com',
      occurredAt: publishedAt.toISOString(),
      data: { title: 'First article', url: 'https://owner.topiqu.com/en/articles/first-article' },
    })
    expect(sent()[0].eventId).toMatch(/^[A-Za-z0-9:._-]{8,128}$/)
    expect(db.clientSite.findUnique.mock.calls[0]![0].select.tenantMemberships.where).toEqual({
      role: 'OWNER',
      deletedAt: null,
      user: { deletedAt: null },
    })
  })

  it('prefers the company website the tenant gave over the blog address', async () => {
    db.clientSite.findUnique.mockResolvedValueOnce({ ...site, websiteUrl: 'https://owner.example.test' })
    db.article.findFirst.mockResolvedValueOnce(live).mockResolvedValueOnce(null)
    reportCrmFirstArticle({ id: 'article-1', clientSiteId: 'site-1' })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(sent()[0].website).toBe('https://owner.example.test')
  })

  it('stays silent when the tenant published before, counting deleted and unpublished articles', async () => {
    db.article.findFirst.mockResolvedValueOnce(live).mockResolvedValueOnce({ id: 'older' })
    reportCrmFirstArticle({ id: 'article-1', clientSiteId: 'site-1' })
    await vi.waitFor(() => expect(db.article.findFirst).toHaveBeenCalledTimes(2))
    await flush()
    expect(fetch).not.toHaveBeenCalled()
    const { where } = db.article.findFirst.mock.calls[1]![0]
    expect(where).toEqual({
      clientSiteId: 'site-1',
      id: { not: 'article-1' },
      OR: [
        { publishedAt: { lt: publishedAt } },
        { publishedAt, id: { lt: 'article-1' } },
        { publishedAt: null, status: 'published' },
      ],
    })
    expect(where).not.toHaveProperty('deletedAt')
  })

  it('ignores an article that is not live', async () => {
    db.article.findFirst.mockResolvedValueOnce(null)
    reportCrmFirstArticle({ id: 'article-1', clientSiteId: 'site-1' })
    await vi.waitFor(() => expect(db.article.findFirst).toHaveBeenCalledTimes(1))
    await flush()
    expect(db.article.findFirst.mock.calls[0]![0].where).toMatchObject({ status: 'published' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('skips a tenant without an active owner', async () => {
    db.clientSite.findUnique.mockResolvedValueOnce({ ...site, tenantMemberships: [] })
    db.article.findFirst.mockResolvedValueOnce(live).mockResolvedValueOnce(null)
    reportCrmFirstArticle({ id: 'article-1', clientSiteId: 'site-1' })
    await vi.waitFor(() => expect(db.clientSite.findUnique).toHaveBeenCalled())
    await flush()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['the blog has published', { id: 'blog-article' }, null],
    ['an earlier Shopify article is live', null, { id: 'publication-0' }],
  ])('reports a Shopify publication only for a first publication: not when %s', async (_, blog, shop) => {
    db.shopifyPublication.findUnique.mockResolvedValue({ createdAt: publishedAt, article: { title: 'Shop post' } })
    db.article.findFirst.mockResolvedValueOnce(blog)
    db.shopifyPublication.findFirst.mockResolvedValueOnce(shop)
    reportCrmFirstShopifyArticle({ id: 'publication-1', clientSiteId: 'site-1', url: 'https://shop.test/blogs/news/a' })
    await vi.waitFor(() => expect(db.shopifyPublication.findFirst).toHaveBeenCalled())
    await flush()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('reports the first Shopify publication with the storefront URL under the same event id', async () => {
    db.shopifyPublication.findUnique.mockResolvedValue({ createdAt: publishedAt, article: { title: 'Shop post' } })
    db.article.findFirst.mockResolvedValueOnce(null)
    db.shopifyPublication.findFirst.mockResolvedValueOnce(null)
    reportCrmFirstShopifyArticle({ id: 'publication-1', clientSiteId: 'site-1', url: 'https://shop.test/blogs/news/a' })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(sent()[0]).toMatchObject({
      eventId: 'article-first:site-1',
      type: 'article_published',
      data: { title: 'Shop post', url: 'https://shop.test/blogs/news/a' },
    })
  })

  // A new publish path that records the publish event but forgets the CRM would never tag the tenant.
  it('is reported wherever an article is published', () => {
    const root = resolve(process.cwd(), 'server')
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : []
      })
    const publishing = files(root).filter((path) => {
      const source = readFileSync(path, 'utf8')
      return !path.endsWith('apiEvents.ts') && /recordEvent\(/.test(source) && source.includes("'ARTICLE_PUBLISHED'")
    })
    expect(publishing.length).toBeGreaterThanOrEqual(3)
    for (const path of publishing) expect(readFileSync(path, 'utf8'), path).toContain('reportCrmFirstArticle(')
  })
})

describe('subscription events', () => {
  const stripeEvent = { id: 'evt_1', created: 1_790_000_000 }

  it('reads list price per interval across items and the CRM currency', () => {
    expect(crmSubscriptionTerms(subscription([item('price_pro', 2000), item('price_seat', 1000, 2)]), 'PRO')).toEqual({
      plan: 'PRO',
      interval: 'month',
      amount: 40,
      currency: 'USD',
    })
    expect(crmSubscriptionTerms(subscription([item('price_pro', 12345, 1, 'year')]), 'PRO')).toMatchObject({
      interval: 'year',
      amount: 123.45,
    })
  })

  it.each([
    ['a currency the CRM does not accept', subscription([item('price_pro', 2000)], { currency: 'gbp' })],
    ['a weekly interval', subscription([item('price_pro', 2000, 1, 'week')])],
    ['no items', subscription([])],
  ])('cannot express %s', (_, value) => {
    expect(crmSubscriptionTerms(value, 'PRO')).toBeNull()
  })

  it('sees a plan, interval or seat change but not a renewal', () => {
    const current = subscription([item('price_premium', 3000), item('price_seat', 1000, 2)])
    const renewal = { items: { data: [item('price_seat', 1000, 2), item('price_premium', 3000)] } }
    expect(changesSubscriptionTerms(renewal as Partial<Stripe.Subscription>, current)).toBe(false)
    expect(changesSubscriptionTerms(undefined, current)).toBe(false)
    expect(changesSubscriptionTerms({ status: 'trialing' }, current)).toBe(false)
    for (const before of [
      [item('price_pro', 2000), item('price_seat', 1000, 2)],
      [item('price_premium_annual', 30000), item('price_seat', 1000, 2)],
      [item('price_premium', 3000), item('price_seat', 1000, 1)],
      [item('price_premium', 3000)],
    ])
      expect(changesSubscriptionTerms({ items: { data: before } } as Partial<Stripe.Subscription>, current)).toBe(true)
  })

  it('keys a start and an end by the subscription and a change by the Stripe event', () => {
    expect(stripeCrmEventId('subscription_started', 'evt_checkout', 'sub_1')).toBe('stripe:sub_1:started')
    expect(stripeCrmEventId('subscription_started', 'evt_trial_end', 'sub_1')).toBe('stripe:sub_1:started')
    expect(stripeCrmEventId('subscription_cancelled', 'evt_updated', 'sub_1')).toBe('stripe:sub_1:cancelled')
    expect(stripeCrmEventId('subscription_cancelled', 'evt_deleted', 'sub_1')).toBe('stripe:sub_1:cancelled')
    expect(stripeCrmEventId('trial_started', 'evt_checkout', 'sub_1')).toBe('stripe:sub_1:trial')
    expect(stripeCrmEventId('trial_started', 'evt_async_payment', 'sub_1')).toBe('stripe:sub_1:trial')
    expect(stripeCrmEventId('trial_ended', 'evt_updated', 'sub_1')).toBe('stripe:sub_1:trial-ended')
    expect(stripeCrmEventId('trial_ended', 'evt_deleted', 'sub_1')).toBe('stripe:sub_1:trial-ended')
    expect(stripeCrmEventId('subscription_changed', 'evt_1', 'sub_1')).toBe('stripe:evt_1')
    // One `updated` can change the plan and schedule the end; the CRM would drop the second under a shared id.
    expect(stripeCrmEventId('subscription_cancel_scheduled', 'evt_1', 'sub_1')).toBe('stripe:evt_1:cancel-scheduled')
    expect(stripeCrmEventId('subscription_cancel_reverted', 'evt_2', 'sub_1')).toBe('stripe:evt_2:cancel-reverted')
    for (const id of [
      'stripe:sub_1PZf3aRaX8092tXv:started',
      'stripe:sub_1PZf3aRaX8092tXv:trial-ended',
      'stripe:evt_1PZf3aRaX8092tXvAbCdEf',
      'stripe:evt_1PZf3aRaX8092tXvAbCdEf:cancel-scheduled',
    ])
      expect(id).toMatch(/^[A-Za-z0-9:._-]{8,128}$/)
  })

  it.each([
    ['cancel_at_period_end turned on', { cancel_at_period_end: false }, { cancel_at_period_end: true }],
    ['a cancel_at date set', { cancel_at: null }, { cancel_at: 1_792_000_000 }],
  ])('sees a scheduled end when %s', (_, previous, now) => {
    const value = subscription([], now)
    expect(cancellationChange(previous, value, value)).toBe('subscription_cancel_scheduled')
  })

  it('sees a revert only of an end that was scheduled', () => {
    const kept = subscription([], { cancel_at_period_end: false, cancel_at: null })
    expect(cancellationChange({ cancel_at_period_end: true, cancel_at: 1_792_000_000 }, kept, kept)).toBe(
      'subscription_cancel_reverted',
    )
    expect(cancellationChange({ cancel_at: null }, kept, kept)).toBeNull()
  })

  it('ignores a moved end date, an unrelated update and a retry a later change overtook', () => {
    const scheduled = subscription([], { cancel_at: 1_793_000_000 })
    const kept = subscription([], { cancel_at_period_end: false, cancel_at: null })
    expect(cancellationChange({ cancel_at: 1_792_000_000 }, scheduled, scheduled)).toBeNull()
    expect(cancellationChange({ cancel_at_period_end: true, cancel_at: null }, scheduled, scheduled)).toBeNull()
    expect(cancellationChange({ metadata: {} }, scheduled, scheduled)).toBeNull()
    expect(cancellationChange(undefined, scheduled, scheduled)).toBeNull()
    expect(cancellationChange({ cancel_at: null }, scheduled, kept)).toBeNull()
    expect(cancellationChange({ cancel_at: 1_792_000_000 }, kept, scheduled)).toBeNull()
  })

  it('reports the subscription terms for the tenant owner', async () => {
    const value = subscription([item('price_premium', 3000)])
    reportCrmSubscription('subscription_started', {
      clientSiteId: 'site-1',
      plan: 'PREMIUM',
      subscription: value,
      stripeEvent,
    })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(sent()[0]).toEqual({
      eventId: 'stripe:sub_1:started',
      type: 'subscription_started',
      email: 'owner@example.test',
      name: 'Jana Owner',
      company: 'Owner Blog',
      website: 'https://owner.topiqu.com',
      occurredAt: new Date(stripeEvent.created * 1000).toISOString(),
      data: { plan: 'PREMIUM', interval: 'month', amount: 30, currency: 'USD' },
    })
  })

  it('reports a trial with its terms and its end, and with the plan alone when the terms do not fit', async () => {
    const trial = subscription([item('price_pro', 2000)], { status: 'trialing', trial_end: 1_791_000_000 })
    reportCrmSubscription('trial_started', { clientSiteId: 'site-1', plan: 'PRO', subscription: trial, stripeEvent })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(sent()[0]).toEqual({
      eventId: 'stripe:sub_1:trial',
      type: 'trial_started',
      email: 'owner@example.test',
      name: 'Jana Owner',
      company: 'Owner Blog',
      website: 'https://owner.topiqu.com',
      occurredAt: new Date(stripeEvent.created * 1000).toISOString(),
      data: {
        plan: 'PRO',
        interval: 'month',
        amount: 20,
        currency: 'USD',
        endsAt: new Date(1_791_000_000 * 1000).toISOString(),
      },
    })

    reportCrmSubscription('trial_started', {
      clientSiteId: 'site-1',
      plan: 'PRO',
      subscription: { ...trial, currency: 'gbp' },
      stripeEvent,
    })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(sent()[1].data).toEqual({ plan: 'PRO', endsAt: new Date(1_791_000_000 * 1000).toISOString() })
    expect(warn).not.toHaveBeenCalled()
  })

  describe('end', () => {
    const end = (status: Stripe.Subscription.Status, extra: Partial<Stripe.Subscription> = {}) =>
      reportCrmSubscriptionEnd({
        clientSiteId: 'site-1',
        plan: 'PREMIUM',
        subscription: subscription([item('price_premium', 3000)], { status, ...extra }),
        stripeEvent,
      })

    it('dates the cancellation of a paying subscription by its end', async () => {
      end('canceled', { ended_at: 1_791_000_000, trial_end: 1_780_000_000 })
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      expect(sent()[0]).toMatchObject({
        eventId: 'stripe:sub_1:cancelled',
        type: 'subscription_cancelled',
        occurredAt: new Date(1_791_000_000 * 1000).toISOString(),
        data: { plan: 'PREMIUM', interval: 'month', amount: 30, currency: 'USD' },
      })
    })

    it.each(['unpaid', 'paused'] as const)('keeps a paying %s subscription, which can recover', async (status) => {
      end(status)
      await vi.waitFor(() => expect(db.clientSite.findUnique).toHaveBeenCalled())
      await flush()
      expect(fetch).not.toHaveBeenCalled()
    })

    it.each(['canceled', 'paused', 'unpaid', 'incomplete_expired'] as const)(
      'reports a trial that never paid and is %s as ended',
      async (status) => {
        db.clientSite.findUnique.mockResolvedValueOnce({ ...site, firstPaidAt: null })
        end(status, { trial_end: 1_790_500_000, ended_at: status === 'canceled' ? 1_790_400_000 : null })
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
        expect(sent()[0]).toEqual({
          eventId: 'stripe:sub_1:trial-ended',
          type: 'trial_ended',
          email: 'owner@example.test',
          name: 'Jana Owner',
          company: 'Owner Blog',
          website: 'https://owner.topiqu.com',
          occurredAt: new Date((status === 'canceled' ? 1_790_400_000 : stripeEvent.created) * 1000).toISOString(),
          data: { plan: 'PREMIUM' },
        })
      },
    )

    it('stays silent for an unpaid subscription that had no trial', async () => {
      db.clientSite.findUnique.mockResolvedValueOnce({ ...site, firstPaidAt: null })
      end('canceled', { trial_end: null })
      await vi.waitFor(() => expect(db.clientSite.findUnique).toHaveBeenCalled())
      await flush()
      expect(fetch).not.toHaveBeenCalled()
    })
  })

  describe('scheduled cancellation', () => {
    const cancellation = (
      type: 'subscription_cancel_scheduled' | 'subscription_cancel_reverted',
      extra: Partial<Stripe.Subscription>,
    ) =>
      reportCrmSubscription(type, {
        clientSiteId: 'site-1',
        plan: 'PREMIUM',
        subscription: subscription([item('price_premium', 3000)], { status: 'active', ...extra }),
        stripeEvent,
      })

    it('reports when a paying subscription will end, from cancel_at or the period end', async () => {
      cancellation('subscription_cancel_scheduled', { cancel_at_period_end: true, cancel_at: 1_792_000_000 })
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      expect(sent()[0]).toEqual({
        eventId: 'stripe:evt_1:cancel-scheduled',
        type: 'subscription_cancel_scheduled',
        email: 'owner@example.test',
        name: 'Jana Owner',
        company: 'Owner Blog',
        website: 'https://owner.topiqu.com',
        occurredAt: new Date(stripeEvent.created * 1000).toISOString(),
        data: { plan: 'PREMIUM', endsAt: new Date(1_792_000_000 * 1000).toISOString() },
      })

      reportCrmSubscription('subscription_cancel_scheduled', {
        clientSiteId: 'site-1',
        plan: 'PREMIUM',
        subscription: subscription(
          [{ ...item('price_premium', 3000), current_period_end: 1_793_000_000 } as Stripe.SubscriptionItem],
          { cancel_at_period_end: true, cancel_at: null },
        ),
        stripeEvent,
      })
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
      expect(sent()[1].data).toEqual({ plan: 'PREMIUM', endsAt: new Date(1_793_000_000 * 1000).toISOString() })
    })

    it('reports a revert with the plan', async () => {
      cancellation('subscription_cancel_reverted', { cancel_at_period_end: false, cancel_at: null })
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      expect(sent()[0]).toMatchObject({
        eventId: 'stripe:evt_1:cancel-reverted',
        type: 'subscription_cancel_reverted',
        data: { plan: 'PREMIUM' },
      })
    })

    it.each([
      ['a subscription that never paid', { firstPaidAt: null }],
      ['a subscription the tenant is not on', { stripeSubscriptionId: 'sub_other' }],
    ])('stays silent for %s', async (_, change) => {
      db.clientSite.findUnique.mockResolvedValue({ ...site, ...change })
      cancellation('subscription_cancel_scheduled', { cancel_at_period_end: true, cancel_at: 1_792_000_000 })
      cancellation('subscription_cancel_reverted', { cancel_at_period_end: false, cancel_at: null })
      await vi.waitFor(() => expect(db.clientSite.findUnique).toHaveBeenCalledTimes(2))
      await flush()
      expect(fetch).not.toHaveBeenCalled()
    })
  })

  it('logs instead of sending terms the CRM cannot read', async () => {
    const value = subscription([item('price_premium', 3000)], { currency: 'gbp' })
    reportCrmSubscription('subscription_changed', {
      clientSiteId: 'site-1',
      plan: 'PREMIUM',
      subscription: value,
      stripeEvent,
    })
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith('crm:subscription terms unsupported', {
        source: 'crm',
        type: 'subscription_changed',
        subscriptionId: 'sub_1',
      }),
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(db.clientSite.findUnique).not.toHaveBeenCalled()
  })
})

describe('card-less trial', () => {
  const endsAt = new Date('2026-12-14T09:00:00Z')

  it('reports the start with its end and the lapse, keyed by tenant', async () => {
    db.clientSite.findUnique.mockResolvedValue({ ...site, firstPaidAt: null, stripeSubscriptionId: null })
    reportCrmCardlessTrial('trial_started', { clientSiteId: 'site-1', endsAt })
    reportCrmCardlessTrial('trial_ended', { clientSiteId: 'site-1' })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    expect(sent()).toEqual(
      expect.arrayContaining([
        {
          eventId: 'trial:site-1:started',
          type: 'trial_started',
          email: 'owner@example.test',
          name: 'Jana Owner',
          company: 'Owner Blog',
          website: 'https://owner.topiqu.com',
          data: { plan: 'PREMIUM', endsAt: endsAt.toISOString() },
        },
        expect.objectContaining({ eventId: 'trial:site-1:ended', type: 'trial_ended', data: { plan: 'PREMIUM' } }),
      ]),
    )
  })

  it('stays silent once the tenant has paid', async () => {
    reportCrmCardlessTrial('trial_ended', { clientSiteId: 'site-1' })
    await vi.waitFor(() => expect(db.clientSite.findUnique).toHaveBeenCalled())
    await flush()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('is reported where a card-less trial starts and lapses', () => {
    const root = resolve(__dirname, '../..')
    const checkout = readFileSync(join(root, 'server/api/onboarding/checkout.post.ts'), 'utf8')
    const expiry = readFileSync(join(root, 'server/tasks/trial-expiry.ts'), 'utf8')
    expect(checkout).toMatch(/if \(trial\) reportCrmCardlessTrial\('trial_started'/)
    expect(expiry).toMatch(/reportCrmCardlessTrial\('trial_ended'/)
  })
})
