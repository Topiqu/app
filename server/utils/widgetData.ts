// MET Norway and Nominatim refuse anonymous clients; both ask for an identifying User-Agent.
const USER_AGENT = 'Topiqu/1.0 (+https://topiqu.com)'
const fetchJson = <T>(url: string) => $fetch<T, string>(url, { timeout: 5000, headers: { 'user-agent': USER_AGENT } })

const isCrypto = (asset: string) => (CRYPTO as readonly string[]).includes(asset)
const positive = (value: number) => Number.isFinite(value) && value > 0
const DAY_MS = 86_400_000
const HISTORY_DAYS = 30

type Fixing = { date: string; rates: Record<string, number> }

// ECB reference rates (Frankfurter), oldest first: one fixing per working day, the last is the latest. One call
// covers every fiat pair for a quote currency.
const fiatSeries = (quote: string) =>
  cached(`widget:fx-series:${quote}`, 3600, async (): Promise<Fixing[]> => {
    const start = new Date(Date.now() - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10)
    const symbols = FIAT.filter((code) => code !== quote).join(',')
    const res = await fetchJson<{ rates: Record<string, Record<string, number>> }>(
      `https://api.frankfurter.dev/v1/${start}..?base=${quote}&symbols=${symbols}`,
    )
    return Object.entries(res.rates)
      .map(([date, rates]) => ({ date, rates }))
      .sort((a, b) => a.date.localeCompare(b.date))
  })

// Coinbase: the spot rate in every currency, and the EUR pair's 24-hour open for the change (none if that fails).
const cryptoSpot = (asset: string) =>
  cached(`widget:crypto-spot:${asset}`, 300, async () => {
    const [spot, stats] = await Promise.all([
      fetchJson<{ data: { rates: Record<string, string> } }>(
        `https://api.coinbase.com/v2/exchange-rates?currency=${asset}`,
      ),
      fetchJson<{ open: string; last: string }>(`https://api.exchange.coinbase.com/products/${asset}-EUR/stats`).catch(
        () => null,
      ),
    ])
    const change = stats ? Number(stats.last) / Number(stats.open) : NaN
    return { rates: spot.data.rates, change: positive(change) ? change : null, at: new Date().toISOString() }
  })

// Daily closes of the EUR pair on Coinbase Exchange, oldest first. Coinbase quotes no CZK and few other pairs.
const cryptoCloses = (asset: string) =>
  cached(`widget:crypto-history:${asset}`, 3600, async () => {
    const end = Date.now()
    const range = `start=${new Date(end - HISTORY_DAYS * DAY_MS).toISOString()}&end=${new Date(end).toISOString()}`
    const candles = await fetchJson<number[][]>(
      `https://api.exchange.coinbase.com/products/${asset}-EUR/candles?granularity=86400&${range}`,
    )
    // [time, low, high, open, close, volume], newest first.
    return candles
      .map(([time, , , , close]) => ({ date: new Date(time! * 1000).toISOString().slice(0, 10), close: close! }))
      .sort((a, b) => a.date.localeCompare(b.date))
  })

/** EUR closes in the quote currency at each day's ECB fixing; a weekend uses the Friday one. */
const closesIn = (closes: { date: string; close: number }[], quote: string, fixings: Fixing[] | null) => {
  if (quote === 'EUR') return closes.map(({ close }) => close)
  if (!fixings) return []
  return closes.flatMap(({ date, close }) => {
    const eur = fixings.findLast((fixing) => fixing.date <= date)?.rates.EUR
    return eur && positive(close / eur) ? [close / eur] : []
  })
}

const fiatQuote = (asset: string, fixings: Fixing[]): PriceQuote | null => {
  const history = fixings.map(({ rates }) => 1 / rates[asset]!).filter(positive)
  const value = history.at(-1)
  return value ? { asset, value, previous: history.at(-2) ?? null, history } : null
}

const cryptoQuote = async (asset: string, quote: string, fixings: Fixing[] | null) => {
  const spot = await cryptoSpot(asset)
  const value = Number(spot.rates[quote])
  if (!positive(value)) return null
  // Today's candle is still open; the shown spot value ends the line instead.
  const closes = await cryptoCloses(asset).catch(() => [])
  const history = [...closesIn(closes.slice(0, -1), quote, fixings), value]
  // The 24-hour change is the EUR pair's; ECB fixes once a day, so the conversion barely moves within it.
  return { quote: { asset, value, previous: spot.change ? value / spot.change : null, history }, at: spot.at }
}

/**
 * One unit of each asset in the quote currency, its value a day earlier and a 30-day line. Fiat follows the ECB
 * fixing (`fixedOn`), crypto Coinbase (`asOf`, when it was fetched). An asset whose provider fails is left out.
 */
export const widgetQuotes = async ({ assets, quote }: PriceConfig): Promise<PriceData> => {
  const hasFiat = assets.some((asset) => !isCrypto(asset))
  const fixings = hasFiat || quote !== 'EUR' ? await fiatSeries(quote).catch(() => null) : null
  const results = await Promise.all(
    assets.map(async (asset) => {
      try {
        if (!isCrypto(asset)) return fixings ? { quote: fiatQuote(asset, fixings), at: null } : null
        return await cryptoQuote(asset, quote, fixings)
      } catch {
        return null
      }
    }),
  )
  const fetched = results.map((result) => result?.at).filter((at) => typeof at === 'string')
  return {
    quote,
    prices: results.map((result) => result?.quote).filter((price) => price != null),
    asOf: fetched.sort()[0] ?? null,
    fixedOn: hasFiat ? (fixings?.at(-1)?.date ?? null) : null,
  }
}

type MetSeries = {
  time: string
  data: {
    instant: { details: { air_temperature: number } }
    next_1_hours?: { summary: { symbol_code: string } }
    next_6_hours?: { summary: { symbol_code: string } }
  }
}

/**
 * MET Norway forecast reduced to now plus daily min/max. Days follow the place's mean solar time: no timezone
 * database, and a day boundary is off by an hour or two at most (DST, political zones).
 */
export const widgetForecast = ({ place, days }: WeatherConfig): Promise<WeatherData> => {
  // MET asks for at most four decimals; it also makes nearby widgets share one cache entry.
  const lat = place.lat.toFixed(4)
  const lon = place.lon.toFixed(4)
  const offset = Math.round(place.lon / 15) * 3_600_000
  return cached(`widget:weather:${lat},${lon}:${days}`, 1800, async () => {
    const res = await fetchJson<{ properties: { timeseries: MetSeries[] } }>(
      `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`,
    )
    const series = res.properties.timeseries
    const now = series[0]
    const byDay = new Map<string, { min: number; max: number; symbol: string | null; noonGap: number }>()
    for (const point of series) {
      const local = new Date(Date.parse(point.time) + offset)
      const date = local.toISOString().slice(0, 10)
      const temp = point.data.instant.details.air_temperature
      const day = byDay.get(date) ?? { min: temp, max: temp, symbol: null, noonGap: Infinity }
      day.min = Math.min(day.min, temp)
      day.max = Math.max(day.max, temp)
      // The six-hour summary nearest local noon is the one a reader reads as "the day's weather"; later
      // MET steps are six hours apart, so noon itself is often missing.
      const symbol = point.data.next_6_hours?.summary.symbol_code
      const noonGap = Math.abs(local.getUTCHours() - 12)
      if (symbol && noonGap < day.noonGap) Object.assign(day, { symbol, noonGap })
      byDay.set(date, day)
    }
    return {
      current: now
        ? {
            temp: now.data.instant.details.air_temperature,
            symbol: now.data.next_1_hours?.summary.symbol_code ?? now.data.next_6_hours?.summary.symbol_code ?? null,
          }
        : null,
      days: [...byDay.entries()].slice(0, days).map(([date, { min, max, symbol }]) => ({ date, min, max, symbol })),
    }
  })
}

/** Place search for the weather editor; results are cached, and the route rate-limits per tenant. */
export const searchPlaces = (query: string, locale: string) =>
  cached(`widget:places:${locale}:${query.toLowerCase()}`, 86_400, async () => {
    const params = new URLSearchParams({ q: query, format: 'jsonv2', limit: '5', 'accept-language': locale })
    const res = await fetchJson<{ name: string; display_name: string; lat: string; lon: string }[]>(
      `https://nominatim.openstreetmap.org/search?${params}`,
    )
    return res.map((place) => ({
      name: place.name || place.display_name.split(',')[0]!,
      label: place.display_name,
      lat: Number(place.lat),
      lon: Number(place.lon),
    }))
  })
