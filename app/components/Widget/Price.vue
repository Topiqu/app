<template>
  <section
    class="@container rounded-(--topiqu-surface-radius) border border-default bg-default p-5"
    :aria-label="$t('widgets.price.label')"
  >
    <!-- One row per rate, as on an exchange board; a wide slot splits the rows into two columns. -->
    <!-- @2xl measures the widget, not the viewport: the same slot can be wide on a page and narrow in the editor. -->
    <ul class="grid gap-x-8 @2xl:grid-cols-2">
      <!-- Fixed row height: values load client-side, so nothing may shift when they arrive. -->
      <li
        v-for="row in rows"
        :key="row.asset"
        class="flex h-14 min-w-0 items-center gap-3 border-t border-default first:border-t-0 @2xl:nth-2:border-t-0"
      >
        <span
          class="grid size-8 shrink-0 place-items-center rounded-full border border-default font-semibold text-toned"
          :class="row.symbol.length > 1 ? 'text-[0.625rem]' : 'text-sm'"
          aria-hidden="true"
        >
          {{ row.symbol }}
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-semibold text-highlighted">{{ row.code }}</span>
          <span class="block truncate text-xs text-muted">{{ row.name }}</span>
        </span>
        <svg
          v-if="row.line"
          class="hidden h-6 w-16 shrink-0 overflow-visible text-muted @xs:block"
          viewBox="0 0 64 24"
          preserveAspectRatio="none"
          role="img"
          :aria-label="row.trend"
        >
          <polyline
            :points="row.line"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <span v-else class="hidden h-6 w-16 shrink-0 @xs:block" />
        <span class="shrink-0 text-right tabular-nums">
          <span class="block font-semibold text-highlighted">{{ row.value }}</span>
          <span class="block h-4 text-xs" :class="row.change?.color" :title="row.change?.period">
            <template v-if="row.change">
              <span aria-hidden="true">{{ row.change.mark }} {{ row.change.text }}</span>
              <span class="sr-only">{{ row.change.signed }} {{ row.change.period }}</span>
            </template>
          </span>
        </span>
      </li>
    </ul>
    <p class="mt-3 text-xs text-muted">{{ source }}</p>
  </section>
</template>

<script setup lang="ts">
import type { PriceConfig, PriceData, PriceQuote } from '~~/shared/utils/widgets'

// The editor's preview has no saved `id` and passes `data` itself.
const { id, config, data: given } = defineProps<{ id?: string; config: PriceConfig; data?: PriceData | null }>()
const { locale, t } = useI18n()

// Client-only: live values must not freeze into the SSR HTML; the fixed row height keeps CLS at zero.
const { data: fetched } = useLazyFetch<PriceData>(`/api/widgets/${id}/data`, {
  server: false,
  key: `widget-data-${id}`,
  immediate: !!id,
})
const data = computed(() => given ?? fetched.value)

// A fixed table: `Intl` narrow symbols leave some as codes (CHF), and the badge renders on the server too.
const SYMBOLS: Record<string, string> = {
  EUR: '€',
  USD: '$',
  GBP: '£',
  PLN: 'zł',
  CZK: 'Kč',
  CHF: 'Fr',
  HUF: 'Ft',
  SEK: 'kr',
  NOK: 'kr',
  DKK: 'kr',
  JPY: '¥',
  CAD: '$',
  AUD: '$',
  BTC: '₿',
  ETH: 'Ξ',
  SOL: '◎',
}
const COINS: Record<string, string> = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana' }

const isCrypto = (asset: string) => (CRYPTO as readonly string[]).includes(asset)

const name = (asset: string) => {
  if (COINS[asset]) return COINS[asset]
  const label = new Intl.DisplayNames(locale.value, { type: 'currency' }).of(asset) ?? asset
  return label.charAt(0).toLocaleUpperCase(locale.value) + label.slice(1)
}

// Currency formats join groups with no-break spaces, so a long value cannot wrap.
const money = (value: number) =>
  new Intl.NumberFormat(locale.value, {
    style: 'currency',
    currency: config.quote,
    maximumFractionDigits: value >= 1000 ? 0 : value >= 1 ? 2 : 4,
  }).format(value)

const percent = (ratio: number, signDisplay: 'never' | 'exceptZero') =>
  new Intl.NumberFormat(locale.value, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay,
  }).format(ratio)

const change = (quote: PriceQuote) => {
  if (!quote.previous) return null
  const ratio = quote.value / quote.previous - 1
  const flat = Math.abs(ratio) < 0.0005
  return {
    mark: flat ? '–' : ratio > 0 ? '▲' : '▼',
    text: percent(ratio, 'never'),
    signed: percent(ratio, 'exceptZero'),
    color: flat ? 'text-muted' : ratio > 0 ? 'text-success' : 'text-error',
    period: isCrypto(quote.asset) ? t('widgets.price.change24h') : t('widgets.price.changeFixing'),
  }
}

// The line spans its own range, so it shows the shape of the month, not its size against other rows.
const line = (history: number[]) => {
  if (history.length < 2) return null
  const min = Math.min(...history)
  const span = Math.max(...history) - min
  return history
    .map((value, index) => {
      const x = (index / (history.length - 1)) * 64
      const y = span ? 22 - ((value - min) / span) * 20 : 12
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

const rows = computed(() =>
  config.assets.map((asset) => {
    const quote = data.value?.prices.find((price) => price.asset === asset)
    // Like the ČNB list: a unit worth under 0.1 is quoted per 100 (100 HUF = 6.68 CZK, not 0.0668).
    const unit = quote && quote.value < 0.1 ? 100 : 1
    const scaled = (value: number) => money(value * unit)
    return {
      asset,
      code: unit > 1 ? `${unit} ${asset}` : asset,
      symbol: SYMBOLS[asset] ?? asset,
      name: name(asset),
      value: quote ? scaled(quote.value) : '—',
      change: quote ? change(quote) : null,
      line: quote ? line(quote.history) : null,
      trend:
        quote && quote.history.length > 1
          ? t('widgets.price.trend', { from: scaled(quote.history[0]!), to: scaled(quote.value) })
          : '',
    }
  }),
)

// ECB fixes once a working day and Coinbase is fetched every few minutes, so each source carries its own time.
const source = computed(() => {
  const parts: string[] = []
  if (config.assets.some((asset) => !isCrypto(asset))) {
    const fixedOn = data.value?.fixedOn
    const date =
      fixedOn &&
      new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(
        new Date(fixedOn),
      )
    parts.push(date ? t('widgets.price.ecbOn', { date }) : t('widgets.price.ecb'))
  }
  if (config.assets.some(isCrypto)) {
    const asOf = data.value?.asOf
    const time =
      asOf && new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }).format(new Date(asOf))
    parts.push(time ? t('widgets.price.coinbaseAt', { time }) : t('widgets.price.coinbase'))
  }
  return parts.join(' · ')
})
</script>
