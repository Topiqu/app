import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CRYPTO, FIAT } from '../../shared/utils/widgets'

const load = async (responses: Record<string, unknown>) => {
  vi.resetModules()
  vi.unstubAllGlobals()
  // Keys are URL fragments; an Error value is a failing provider.
  const fetch = vi.fn(async (url: string) => {
    const hit = Object.entries(responses).find(([fragment]) => url.includes(fragment))
    if (!hit) throw new Error(`unexpected ${url}`)
    if (hit[1] instanceof Error) throw hit[1]
    return hit[1]
  })
  vi.stubGlobal('$fetch', fetch)
  vi.stubGlobal('cached', (_key: string, _ttl: number, fn: () => unknown) => fn())
  vi.stubGlobal('CRYPTO', CRYPTO)
  vi.stubGlobal('FIAT', FIAT)
  return { ...(await import('../../server/utils/widgetData')), fetch }
}

describe('widgetQuotes', () => {
  beforeEach(() => vi.unstubAllGlobals())

  const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000

  it('prices each asset with its previous value and a line, converting crypto at the day’s ECB fixing', async () => {
    const { widgetQuotes } = await load({
      'api.frankfurter.dev/v1/': {
        rates: { '2026-11-16': { EUR: 0.5 }, '2026-11-13': { EUR: 0.25 } },
      },
      'exchange-rates?currency=BTC': { data: { rates: { CZK: '1500000' } } },
      'products/BTC-EUR/stats': { open: '100', last: '125' },
      // Newest first; today's candle is still open.
      'products/BTC-EUR/candles': [
        [day('2026-11-17'), 0, 0, 0, 999, 0],
        [day('2026-11-15'), 0, 0, 0, 1000, 0],
        [day('2026-11-13'), 0, 0, 0, 900, 0],
      ],
    })
    const data = await widgetQuotes({ assets: ['EUR', 'BTC'], quote: 'CZK' })

    expect(data.prices).toEqual([
      { asset: 'EUR', value: 2, previous: 4, history: [4, 2] },
      // Sunday the 15th uses Friday's fixing; the spot value ends the line.
      { asset: 'BTC', value: 1500000, previous: 1200000, history: [3600, 4000, 1500000] },
    ])
    expect(data.fixedOn).toBe('2026-11-16')
    expect(data.asOf).toEqual(expect.any(String))
  })

  it('asks ECB nothing for crypto in EUR and keeps a coin whose change and line failed', async () => {
    const { widgetQuotes, fetch } = await load({
      'exchange-rates?currency=ETH': { data: { rates: { EUR: '3000' } } },
      'products/ETH-EUR/': new Error('down'),
    })
    const data = await widgetQuotes({ assets: ['ETH'], quote: 'EUR' })

    expect(data.prices).toEqual([{ asset: 'ETH', value: 3000, previous: null, history: [3000] }])
    expect(data.fixedOn).toBeNull()
    expect(fetch.mock.calls.some(([url]) => url.includes('frankfurter'))).toBe(false)
  })

  it('leaves out an asset whose provider fails instead of showing zero', async () => {
    const { widgetQuotes } = await load({ 'api.frankfurter.dev/v1/': { rates: { '2026-11-16': { USD: 1.25 } } } })
    const data = await widgetQuotes({ assets: ['USD', 'ETH'], quote: 'EUR' })
    expect(data.prices).toEqual([{ asset: 'USD', value: 0.8, previous: null, history: [0.8] }])
    expect(data.asOf).toBeNull()
  })
})

describe('widgetForecast', () => {
  const point = (time: string, temp: number, symbol?: string) => ({
    time,
    data: {
      instant: { details: { air_temperature: temp } },
      next_1_hours: symbol ? { summary: { symbol_code: symbol } } : undefined,
      next_6_hours: { summary: { symbol_code: symbol ?? 'cloudy' } },
    },
  })

  it('reduces the series to now plus daily min and max, rounding the coordinates it asks for', async () => {
    const { widgetForecast, fetch } = await load({
      'https://api.met.no/': {
        properties: {
          timeseries: [
            point('2026-10-08T10:00:00Z', 12, 'rain'),
            point('2026-10-08T11:00:00Z', 15, 'partlycloudy_day'),
            point('2026-10-09T06:00:00Z', 4),
            point('2026-10-09T12:00:00Z', 9, 'clearsky_day'),
          ],
        },
      },
    })
    const forecast = await widgetForecast({ place: { name: 'Brno', lat: 49.195061, lon: 16.606836 }, days: 2 })

    expect(fetch.mock.calls[0]?.[0]).toContain('lat=49.1951&lon=16.6068')
    expect(forecast.current).toEqual({ temp: 12, symbol: 'rain' })
    expect(forecast.days).toEqual([
      { date: '2026-10-08', min: 12, max: 15, symbol: 'partlycloudy_day' },
      { date: '2026-10-09', min: 4, max: 9, symbol: 'clearsky_day' },
    ])
  })

  it('splits days at the place’s local midnight, not at UTC midnight', async () => {
    const { widgetForecast } = await load({
      'https://api.met.no/': {
        properties: {
          timeseries: [
            point('2026-10-08T18:00:00Z', 20, 'clearsky_day'),
            point('2026-10-09T06:00:00Z', 14, 'rain'),
            point('2026-10-09T12:00:00Z', 22, 'cloudy'),
          ],
        },
      },
    })
    // Honolulu is ten to eleven hours behind UTC: 06:00Z on the 9th is still the evening of the 8th there.
    const forecast = await widgetForecast({ place: { name: 'Honolulu', lat: 21.3, lon: -157.86 }, days: 2 })

    expect(forecast.days).toEqual([
      { date: '2026-10-08', min: 14, max: 20, symbol: 'clearsky_day' },
      { date: '2026-10-09', min: 22, max: 22, symbol: 'cloudy' },
    ])
  })
})
