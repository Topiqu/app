import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubNitroImports } from '../../helpers/nitroImports'

const report = vi.hoisted(() => vi.fn())
const reportEnd = vi.hoisted(() => vi.fn())
vi.mock('../../../server/utils/crm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/crm')>()),
  reportCrmSubscription: report,
  reportCrmSubscriptionEnd: reportEnd,
}))

const premium = { id: 'price_premium', unit_amount: 3000, currency: 'usd', recurring: { interval: 'month' } }
const pro = { id: 'price_pro', unit_amount: 2000, currency: 'usd', recurring: { interval: 'month' } }
const subscription = (status: string, price = premium, extra: Record<string, unknown> = {}) => ({
  id: 'sub_1',
  status,
  currency: 'usd',
  customer: 'cus_1',
  metadata: { clientSiteId: 'site_1', plan: 'PREMIUM' },
  items: { data: [{ price, quantity: 1 }] },
  ...extra,
})

let bound = 1
// `recordFirstPayment` is the only write gated on `firstPaidAt: null`.
let paidBefore = false
const updateMany = vi.fn()

beforeEach(async () => {
  vi.resetModules()
  bound = 1
  paidBefore = false
  updateMany.mockReset().mockImplementation(async ({ where }: { where: { firstPaidAt?: null } }) => ({
    count: where.firstPaidAt === null && paidBefore ? 0 : bound,
  }))
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_crm_fixture')
  vi.stubEnv('STRIPE_PRICE_PREMIUM', 'price_premium')
  vi.stubEnv('STRIPE_PRICE_PRO', 'price_pro')
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('createError', createError)
  vi.stubGlobal('readRawBody', async () => 'signed fixture')
  vi.stubGlobal('getHeader', () => 'fixture signature')
  vi.stubGlobal('handleAgencyStripeEvent', async () => false)
  vi.stubGlobal('withBillingLease', (_id: string, work: (leaseId: string) => Promise<unknown>) => work('lease'))
  vi.stubGlobal('assertBillingLease', vi.fn())
  vi.stubGlobal('serializableTransaction', (work: (tx: unknown) => unknown) => work({ clientSite: { updateMany } }))
  vi.stubGlobal('syncPlanFeatures', vi.fn())
  vi.stubGlobal('syncTranslationLanguageSubscription', vi.fn())
  vi.stubGlobal('cancelTranslationLanguageSubscription', vi.fn())
  vi.stubGlobal('grantPlanArticleCredits', vi.fn())
  vi.stubGlobal('creditInvoiceAiBudget', vi.fn())
  await stubNitroImports(
    import('../../../server/utils/stripeWebhook'),
    'extractSubscriptionId',
    'marksFirstPayment',
    'primaryPlanItem',
    'revokesPlan',
    'subscriptionPlan',
    'subscriptionSeats',
  )
  await stubNitroImports(
    import('../../../server/utils/translationLanguageBilling'),
    'isTranslationLanguageSubscription',
  )
  await stubNitroImports(import('../../../shared/utils/articleCredits'), 'nextArticleCreditMonth')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  report.mockReset()
  reportEnd.mockReset()
})

const deliver = async (stripeEvent: Record<string, unknown>, current?: unknown) => {
  const event = { id: 'evt_1', created: 1_790_000_000, ...stripeEvent }
  vi.stubGlobal('useStripe', () => ({
    webhooks: { constructEventAsync: async () => event },
    subscriptions: { retrieve: async () => current },
  }))
  const { default: route } = await import('../../../server/api/stripe/webhook')
  const h3 = { waitUntil: vi.fn() }
  await route(h3 as never)
  return { event, h3 }
}

const checkout = (status: string) =>
  deliver(
    {
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_1',
          mode: 'subscription',
          subscription: 'sub_1',
          customer: 'cus_1',
          client_reference_id: 'site_1',
          metadata: {},
        },
      },
    },
    subscription(status),
  )

const updated = (previous: Record<string, unknown>, current: ReturnType<typeof subscription>, type?: string) =>
  deliver(
    {
      type: type ?? 'customer.subscription.updated',
      data: { object: current, previous_attributes: previous },
    },
    current,
  )

const invoicePaid = (current: ReturnType<typeof subscription>) =>
  deliver(
    {
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_1',
          billing_reason: 'subscription_cycle',
          amount_paid: 3000,
          currency: 'usd',
          parent: { subscription_details: { subscription: 'sub_1', metadata: { clientSiteId: 'site_1' } } },
          lines: { data: [{ period: { start: 1_790_000_000, end: 1_792_600_000 } }] },
        },
      },
    },
    current,
  )

describe('Stripe → CRM lifecycle', () => {
  it('reports a trial checkout as a trial start, with the H3 event for waitUntil', async () => {
    const { event, h3 } = await checkout('trialing')
    expect(report).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith(
      'trial_started',
      { clientSiteId: 'site_1', plan: 'PREMIUM', subscription: subscription('trialing'), stripeEvent: event },
      h3,
    )
  })

  it('reports a paid checkout as a start, with the H3 event for waitUntil', async () => {
    const { event, h3 } = await checkout('active')
    expect(report).toHaveBeenCalledWith(
      'subscription_started',
      { clientSiteId: 'site_1', plan: 'PREMIUM', subscription: subscription('active'), stripeEvent: event },
      h3,
    )
  })

  it.each(['active', 'trialing'])(
    'does not report a %s checkout the tenant did not take as its plan',
    async (status) => {
      bound = 0
      await checkout(status)
      expect(report).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['trial end', { status: 'trialing' }, undefined],
    ['resume after a trial without a card', {}, 'customer.subscription.resumed'],
  ])('reports the %s as the start', async (_, previous, type) => {
    await updated(previous, subscription('active'), type)
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]![0]).toBe('subscription_started')
  })

  it('reports the first payment after a failed trial charge as the start, and no later invoice', async () => {
    await invoicePaid(subscription('active', premium, { trial_end: 1_789_000_000 }))
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]![0]).toBe('subscription_started')
    expect(report.mock.calls[0]![1]).toMatchObject({ clientSiteId: 'site_1', plan: 'PREMIUM' })

    report.mockReset()
    paidBefore = true
    await invoicePaid(subscription('active', premium, { trial_end: 1_789_000_000 }))
    expect(report).not.toHaveBeenCalled()
  })

  it('reports a portal plan change, never a renewal or a change during the trial', async () => {
    const renewal = { items: { data: [{ price: premium, quantity: 1, current_period_end: 1 }] } }
    await updated(renewal, subscription('active'))
    await updated({ items: { data: [{ price: pro, quantity: 1 }] } }, subscription('trialing'))
    expect(report).not.toHaveBeenCalled()

    await updated({ items: { data: [{ price: pro, quantity: 1 }] } }, subscription('active'))
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0]![0]).toBe('subscription_changed')
    expect(report.mock.calls[0]![1]).toMatchObject({ plan: 'PREMIUM', clientSiteId: 'site_1' })
  })

  describe('scheduled cancellation', () => {
    const scheduled = (status = 'active') =>
      subscription(status, premium, { cancel_at_period_end: true, cancel_at: 1_792_000_000 })
    const kept = (status = 'active') => subscription(status, premium, { cancel_at_period_end: false, cancel_at: null })
    const unscheduled = { cancel_at_period_end: false, cancel_at: null }

    // Whether the subscription paid and is still the tenant's is settled in `reportCrmSubscription`.
    it.each(['active', 'past_due', 'trialing'])('reports an end scheduled on a %s subscription', async (status) => {
      const { event, h3 } = await updated(unscheduled, scheduled(status))
      expect(report).toHaveBeenCalledTimes(1)
      expect(report).toHaveBeenCalledWith(
        'subscription_cancel_scheduled',
        { clientSiteId: 'site_1', plan: 'PREMIUM', subscription: scheduled(status), stripeEvent: event },
        h3,
      )
    })

    it('reports a revert of a scheduled end', async () => {
      await updated({ cancel_at_period_end: true, cancel_at: 1_792_000_000 }, kept())
      expect(report).toHaveBeenCalledTimes(1)
      expect(report.mock.calls[0]![0]).toBe('subscription_cancel_reverted')
    })

    it('reports a plan change and a scheduled end from one update as two events', async () => {
      await updated({ ...unscheduled, items: { data: [{ price: pro, quantity: 1 }] } }, scheduled())
      expect(report.mock.calls.map(([type]) => type).sort()).toEqual([
        'subscription_cancel_scheduled',
        'subscription_changed',
      ])
    })

    it('ignores a retry that a later revert overtook', async () => {
      await deliver(
        {
          type: 'customer.subscription.updated',
          data: { object: scheduled(), previous_attributes: unscheduled },
        },
        kept(),
      )
      expect(report).not.toHaveBeenCalled()
    })

    it('leaves the paused and resumed events to `updated`, which carries the same change', async () => {
      await updated(unscheduled, scheduled(), 'customer.subscription.resumed')
      expect(report.mock.calls.map(([type]) => type)).toEqual(['subscription_started'])
    })

    it('hands the end itself to the end report, not to a cancellation', async () => {
      await updated({ status: 'active' }, subscription('canceled', premium, { cancel_at_period_end: true }))
      expect(report).not.toHaveBeenCalled()
      expect(reportEnd).toHaveBeenCalledTimes(1)
    })
  })

  it.each(['canceled', 'unpaid', 'paused', 'incomplete_expired'])(
    'hands a revoked %s subscription to the end report, which tells a lapsed trial from a lost customer',
    async (status) => {
      const current = subscription(status, premium, { trial_end: 1_789_000_000 })
      const { event, h3 } = await updated({ status: 'trialing' }, current)
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ plan: 'BASIC' }) }),
      )
      expect(report).not.toHaveBeenCalled()
      expect(reportEnd).toHaveBeenCalledWith(
        { clientSiteId: 'site_1', plan: 'PREMIUM', subscription: current, stripeEvent: event },
        h3,
      )
    },
  )

  it('reports the end of the subscription once, from whichever handler revokes it', async () => {
    const ended = subscription('canceled', premium, { ended_at: 1_791_000_000 })
    await deliver({ type: 'customer.subscription.deleted', data: { object: ended } })
    expect(reportEnd).toHaveBeenCalledTimes(1)
    expect(reportEnd.mock.calls[0]![0]).toMatchObject({ clientSiteId: 'site_1', plan: 'PREMIUM', subscription: ended })

    // `updated → canceled` processed first already cleared the subscription, so `deleted` finds nothing.
    reportEnd.mockReset()
    await updated({ status: 'active' }, ended)
    expect(reportEnd).toHaveBeenCalledTimes(1)
    bound = 0
    await deliver({ type: 'customer.subscription.deleted', data: { object: ended } })
    expect(reportEnd).toHaveBeenCalledTimes(1)
    expect(report).not.toHaveBeenCalled()
  })
})
