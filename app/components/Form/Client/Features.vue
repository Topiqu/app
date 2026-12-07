<template>
  <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    <FormClientFeatureToggle
      v-for="code in codes"
      :key="code"
      :data-feature="code"
      :icon="FEATURE_CARDS[code].icon"
      :title="$t(FEATURE_CARDS[code].title)"
      :description="$t(FEATURE_CARDS[code].description)"
      :price="featurePrice(code)"
      :billingPlan
      :enabled="activeFeatures.includes(code)"
      :disabled="!allowed[code] || (code !== 'AI' && !activeFeatures.includes('AI')) || !catalogReady(code)"
      :loading="pending"
      @toggle="toggle(code)"
    />
  </div>
</template>

<script setup lang="ts">
import type { FeatureToggleRequest } from '~/composables/useClientFeatures'

type Code = FeatureToggleRequest['code']

const props = defineProps<{
  codes: Code[]
  activeFeatures: string[]
  /** Allowed by the plan and by the member's BILLING_CHANGE scope. */
  allowed: Record<Code, boolean>
  features: {
    code: string
    priceMonthly: number
    priceAnnual?: number | null
    annualBillingPrice?: number
    minimumBillingDays?: number
  }[]
  currency: string
  plan: string
  billingPlan: 'MONTHLY' | 'ANNUAL' | 'PERMANENT'
  pending?: boolean
}>()
const emit = defineEmits<{ 'toggle:feature': [FeatureToggleRequest] }>()

const FEATURE_CARDS: Record<Code, { icon: string; title: string; description: string }> = {
  AI: { icon: 'mdi:robot-outline', title: 'common.features.ai', description: 'common.features.aiDesc' },
  SENTIMENT: {
    icon: 'mdi:emoticon-happy-outline',
    title: 'common.features.sentiment',
    description: 'common.features.sentimentDesc',
  },
  ARTICLE_CRONS: {
    icon: 'mdi:clock-outline',
    title: 'common.features.articleCrons',
    description: 'common.features.articleCronsDesc',
  },
}

const { locale } = useI18n()
const rate = useCurrencyRate(() => props.currency)

const catalogReady = (code: string) =>
  props.plan !== 'CUSTOM' ||
  props.billingPlan === 'PERMANENT' ||
  props.features.some(
    (feature) => feature.code === code && (props.billingPlan !== 'ANNUAL' || feature.annualBillingPrice != null),
  )

const toggle = (code: Code) => {
  if (props.pending || !catalogReady(code)) return
  emit('toggle:feature', {
    code,
    enabled: !props.activeFeatures.includes(code),
    price: featurePrice(code),
    minimumBillingDays: props.features.find((feature) => feature.code === code)?.minimumBillingDays,
  })
}

const featurePrice = (code: string) => {
  if (props.plan !== 'CUSTOM' || props.billingPlan === 'PERMANENT') return null

  const feature = props.features.find((entry) => entry.code === code)
  const price = props.billingPlan === 'ANNUAL' ? feature?.annualBillingPrice : feature?.priceMonthly
  if (price == null) return '–'
  if (price === 0) return null

  return new Intl.NumberFormat(languageTag(locale.value), {
    style: 'currency',
    currency: props.currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: props.currency === 'CZK' ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(price * rate.value)
}
</script>
