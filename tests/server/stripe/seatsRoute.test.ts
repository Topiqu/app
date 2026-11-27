// @vitest-environment node
import type Stripe from 'stripe'

import { createError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { billingFingerprint, readSeatQuote, signSeatQuote } from '../../../server/utils/customBilling'
import { primaryPlanItem, subscriptionPlan, subscriptionSeats } from '../../../server/utils/stripeWebhook'

type Item = {
  id: string
  quantity: number
  price: { id: string; unit_amount: number; recurring: { interval: string } }
}
const planItem = (price: string, amount: number): Item => ({
  id: 'si_plan',
  quantity: 1,
  price: { id: price, unit_amount: amount, recurring: { interval: 'month' } },
})
const memberItem = (quantity: number): Item => ({
  id: 'si_member',
  quantity,
  price: { id: 'price_member', unit_amount: 2000, recurring: { interval: 'month' } },
})

let current: { id: string; status: string; metadata: object; items: { data: Item[] } }
const update = vi.fn()
const createPreview = vi.fn()
const written: Record<string, unknown>[] = []

const subscribe = (items: Item[]) => {
  current = { id: 'sub_1', status: 'active', metadata: {}, items: { data: items } }
}
// Applies Stripe's item semantics to the fixture so the route re-reads what it asked for.
const apply = (_id: string, params: Stripe.SubscriptionUpdateParams) => {
  const next: Item[] = []
  for (const change of params.items ?? []) {
    const existing = current.items.data.find((item) => item.id === change.id)
    if (change.deleted) continue
    if (existing) next.push({ ...existing, quantity: change.quantity ?? existing.quantity })
    else next.push(memberItem(change.quantity!))
  }
  current = { ...current, items: { data: next } }
}

const route = async (seats: number, quote?: string) => {
  const { default: handler } = await import('../../../server/api/stripe/seats.post')
  return (handler as (event: unknown) => Promise<Record<string, unknown>>)({ body: { seats, quote } })
}
const buy = async (seats: number) => {
  const offer = await route(seats)
  return { offer, result: await route(seats, offer.quote as string) }
}

beforeEach(() => {
  vi.resetModules()
  written.length = 0
  update.mockReset().mockImplementation(async (id, params) => apply(id, params))
  createPreview.mockReset().mockResolvedValue({ amount_due: 1200 })
  vi.stubEnv('AUTH_SECRET', 'synthetic-signing-secret-for-tests')
  vi.stubEnv('STRIPE_PRICE_PREMIUM', 'price_premium')
  vi.stubEnv('STRIPE_PRICE_PRO', 'price_pro')
  vi.stubEnv('STRIPE_PRICE_CUSTOM', 'price_custom')
  vi.stubEnv('STRIPE_PRICE_CUSTOM_MEMBER', 'price_member')
  const globals: Record<string, unknown> = {
    createError,
    defineEventHandler: (handler: unknown) => handler,
    readValidatedBody: async (event: { body: unknown }, parse: (body: unknown) => unknown) => parse(event.body),
    requireTenantScope: async () => ({ user: { id: 'owner' }, membership: { clientSiteId: 'blog-a' } }),
    consumeRateLimit: async () => true,
    assertBlogNotClosing: async () => undefined,
    withBillingLease: async (_id: string, run: (lease: string) => unknown) => run('lease'),
    renewBillingLease: async () => undefined,
    assertBillingLease: async () => undefined,
    rejectShopifyBilled: () => undefined,
    rejectAgencyBilled: () => undefined,
    getConfiguredMemberPrice: async () => ({ id: 'price_member', unit_amount: 2000 }),
    syncPlanFeatures: async () => undefined,
    logAction: async () => undefined,
    serializableTransaction: async (run: (tx: unknown) => unknown) =>
      run({
        clientSite: {
          updateMany: async ({ data }: { data: Record<string, unknown> }) => (written.push(data), { count: 1 }),
        },
      }),
    useStripe: () => ({
      subscriptions: { retrieve: async () => structuredClone(current), update },
      invoices: { createPreview },
    }),
    prisma: {
      clientSite: {
        findUniqueOrThrow: async () => ({
          plan: subscriptionPlan(current as unknown as Stripe.Subscription),
          paidTeamSeats: subscriptionSeats(
            current as unknown as Stripe.Subscription,
            subscriptionPlan(current as unknown as Stripe.Subscription),
          ),
          stripeSubscriptionId: 'sub_1',
          billingProvider: 'STRIPE',
          billingAccountId: null,
        }),
      },
      tenantMembership: { count: async () => 1 },
      tenantInvitation: { count: async () => 0 },
    },
    primaryPlanItem,
    subscriptionPlan,
    subscriptionSeats,
    billingFingerprint,
    readSeatQuote,
    signSeatQuote,
  }
  Object.entries(globals).forEach(([name, value]) => vi.stubGlobal(name, value))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('buying team seats', () => {
  it('adds a member line to Premium and keeps the plan, instead of converting to CUSTOM', async () => {
    subscribe([planItem('price_premium', 9900)])
    const { offer, result } = await buy(5)

    expect(offer).toMatchObject({ recurring: 9900 + 2 * 2000, decrease: false })
    expect(update.mock.calls[0]![1].items).toEqual([
      { id: 'si_plan', quantity: 1 },
      { price: 'price_member', quantity: 2 },
    ])
    expect(result).toMatchObject({ applied: true })
    expect(written).toEqual([{ paidTeamSeats: 5 }])
    expect(subscriptionPlan(current as unknown as Stripe.Subscription)).toBe('PREMIUM')
  })

  it('removes the member line when a plan goes back to the seats it includes', async () => {
    subscribe([planItem('price_pro', 4900), memberItem(2)])
    const { offer } = await buy(2)

    expect(offer).toMatchObject({ recurring: 4900, decrease: true })
    expect(createPreview).not.toHaveBeenCalled()
    expect(update.mock.calls[0]![1].items).toEqual([
      { id: 'si_plan', quantity: 1 },
      { id: 'si_member', deleted: true },
    ])
    expect(written).toEqual([{ paidTeamSeats: null }])
  })

  it('refuses fewer seats than the plan includes', async () => {
    subscribe([planItem('price_premium', 9900)])
    await expect(route(2)).rejects.toMatchObject({ statusCode: 400, data: { code: 'INVALID_SEATS' } })
  })

  it('rejects a quote made for another plan', async () => {
    subscribe([planItem('price_premium', 9900)])
    const offer = await route(4)
    current.items.data[0]!.price.id = 'price_pro'
    await expect(route(4, offer.quote as string)).rejects.toMatchObject({ data: { code: 'BILLING_QUOTE_STALE' } })
    expect(update).not.toHaveBeenCalled()
  })

  it('still resizes managed CUSTOM, whose base covers only the owner', async () => {
    subscribe([{ ...planItem('price_custom', 15900), id: 'si_base' }, memberItem(2)])
    const { offer } = await buy(4)

    expect(offer).toMatchObject({ recurring: 15900 + 3 * 2000 })
    expect(update.mock.calls[0]![1].items).toEqual([
      { id: 'si_base', quantity: 1 },
      { id: 'si_member', price: 'price_member', quantity: 3 },
    ])
    expect(written).toEqual([{ paidTeamSeats: 4 }])
  })
})
