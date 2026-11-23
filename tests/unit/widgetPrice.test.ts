// @vitest-environment nuxt

import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'

import type { PriceData } from '../../shared/utils/widgets'

import Price from '../../app/components/Widget/Price.vue'

enableAutoUnmount(afterEach)

const data: PriceData = {
  quote: 'CZK',
  asOf: '2026-11-18T12:29:00Z',
  fixedOn: '2026-11-17',
  prices: [
    { asset: 'EUR', value: 24.39, previous: 24.1, history: [24, 24.1, 24.39] },
    { asset: 'HUF', value: 0.0668, previous: 0.0668, history: [0.0668] },
    { asset: 'BTC', value: 1428740, previous: 1500000, history: [] },
  ],
}

const mount = (assets: PriceData['prices'][number]['asset'][], given: PriceData | null = data) =>
  mountSuspended(Price, { props: { config: { assets, quote: 'CZK' } as never, data: given } })

describe('Widget/Price', () => {
  it('quotes a unit worth under 0.1 per 100 and names each currency', async () => {
    const rows = (await mount(['EUR', 'HUF', 'BTC'])).findAll('li')

    expect(rows[0]!.text()).toContain('Euro')
    expect(rows[1]!.text()).toContain('100 HUF')
    expect(rows[1]!.text()).toMatch(/6\.68/)
    expect(rows[2]!.text()).toContain('Bitcoin')
  })

  it('marks the change in words for screen readers and colour for the eye, flat as neither', async () => {
    const rows = (await mount(['EUR', 'HUF', 'BTC'])).findAll('li')

    expect(rows[0]!.find('.text-success').text()).toContain('▲ 1.2%')
    expect(rows[0]!.find('.sr-only').text()).toBe('+1.2% since the previous ECB rate')
    expect(rows[1]!.find('.text-muted [aria-hidden]').text()).toBe('– 0.0%')
    expect(rows[2]!.find('.text-error .sr-only').text()).toBe('-4.8% over 24 hours')
  })

  it('draws a line only from two points and labels where it went', async () => {
    const rows = (await mount(['EUR', 'HUF'])).findAll('li')

    expect(rows[0]!.find('svg').attributes('aria-label')).toMatch(/Over 30 days from CZK.?24\.00 to CZK.?24\.39/)
    expect(rows[1]!.find('svg').exists()).toBe(false)
  })

  it('dates each source by its own clock and keeps rows in place before data arrives', async () => {
    expect((await mount(['EUR', 'BTC'])).find('p.mt-3').text()).toMatch(/^Rates: ECB, 11\/17 · Crypto: Coinbase, /)

    const empty = await mount(['EUR', 'BTC'], null)
    expect(empty.findAll('li')).toHaveLength(2)
    expect(empty.find('p.mt-3').text()).toBe('Rates: ECB · Crypto: Coinbase')
  })
})
