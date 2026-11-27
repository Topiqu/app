<template>
  <div class="space-y-4">
    <div
      class="rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900"
    >
      <div class="text-xs uppercase text-neutral-600 dark:text-neutral-300 mb-2">
        {{ $t('common.preferences.currentPlan') }}
      </div>
      <div class="flex items-center gap-2">
        <UIcon name="mdi:check-circle" class="size-7 text-emerald-500" />
        <div>
          <div class="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
            {{ planName(client?.plan) }}
          </div>
          <div class="text-sm text-neutral-500 dark:text-neutral-400">
            {{ billingPlanText }}
          </div>
        </div>
      </div>
      <div class="mt-3 text-sm text-neutral-600 dark:text-neutral-400">
        {{ validityText }}
      </div>
    </div>

    <section
      v-if="shopifyBilled"
      class="flex flex-col gap-3 rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900 sm:flex-row sm:items-center sm:justify-between"
      aria-labelledby="billing-shopify-title"
    >
      <div class="min-w-0">
        <h2 id="billing-shopify-title" class="flex items-center gap-2 font-semibold text-highlighted">
          <UIcon name="mdi:shopify" class="size-5" />
          {{ $t('common.preferences.billing.shopify.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">{{ $t('common.preferences.billing.shopify.description') }}</p>
      </div>
      <UButton
        v-if="shopifyPricingUrl"
        color="neutral"
        variant="soft"
        trailingIcon="mdi:open-in-new"
        :to="shopifyPricingUrl"
        target="_blank"
        rel="noopener noreferrer"
      >
        {{ $t('common.preferences.billing.shopify.manage') }}
      </UButton>
    </section>

    <section
      v-if="agencyBilled"
      class="flex flex-col gap-3 rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900 sm:flex-row sm:items-center sm:justify-between"
      aria-labelledby="billing-agency-title"
    >
      <div class="min-w-0">
        <h2 id="billing-agency-title" class="flex items-center gap-2 font-semibold text-highlighted">
          <UIcon name="mdi:domain" class="size-5" />
          {{ $t('agency.billingNotice.title') }}
        </h2>
        <p class="mt-1 text-sm text-muted">{{ $t('agency.billingNotice.description') }}</p>
      </div>
      <UButton color="neutral" variant="soft" icon="mdi:domain" :to="localePath({ name: 'admin-agency' })">
        {{ $t('agency.billingNotice.manage') }}
      </UButton>
    </section>

    <div
      v-if="!agencyBilled && client?.billingPlan !== 'PERMANENT' && client?.nextBillingAt"
      class="rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900"
    >
      <div class="flex items-center gap-2 text-xs uppercase text-neutral-600 dark:text-neutral-300 mb-2">
        <UIcon name="mdi:calendar-clock" class="size-4" />
        {{ $t('common.preferences.nextPayment') }}
      </div>
      <div class="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
        {{ nextBillingDate }}
      </div>
      <div class="text-sm text-neutral-500 dark:text-neutral-400">
        {{ nextBillingAmountText }}
      </div>
    </div>

    <div
      v-if="client?.billingPlan === 'ANNUAL'"
      class="rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900"
    >
      <div class="flex items-center gap-2 text-xs uppercase text-emerald-600 dark:text-emerald-400 mb-2">
        <UIcon name="mdi:currency-usd-off" class="size-4" />
        {{ $t('common.preferences.savingsTitle') }}
      </div>
      <div class="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
        {{ formatSavings }}
      </div>
    </div>

    <div v-if="monthlyUsd > 0" class="grid gap-4 sm:grid-cols-2">
      <div
        class="rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900"
      >
        <div class="text-neutral-600 dark:text-neutral-300 text-xs uppercase tracking-wider mb-1">
          {{ $t('common.preferences.monthlyTitle') }}
        </div>
        <div class="text-4xl font-bold text-neutral-900 dark:text-neutral-100 tracking-tight">
          {{ formatPrice('monthly') }}
        </div>
        <div class="text-neutral-500 dark:text-neutral-400 text-xs mt-1">/{{ $t('common.preferences.monthly') }}</div>
      </div>

      <div
        class="relative rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900"
      >
        <div class="text-neutral-600 dark:text-neutral-300 text-xs uppercase tracking-wider mb-1">
          {{ $t('common.preferences.annuallyTitle') }}
        </div>
        <div class="text-4xl font-bold text-neutral-900 dark:text-neutral-100 tracking-tight">
          {{ formatPrice('annual') }}
        </div>
        <div class="text-neutral-500 dark:text-neutral-400 text-xs mt-1">/{{ $t('common.preferences.annually') }}</div>
        <div v-if="client?.billingPlan === 'ANNUAL'" class="absolute -top-3 -right-3">
          <div
            class="flex items-center gap-1 bg-emerald-500 text-white text-xs font-bold px-3.5 py-1.5 rounded-full shadow-lg"
          >
            <UIcon name="mdi:tag-outline" class="size-4" />
            -20 %
          </div>
        </div>
      </div>
    </div>

    <div
      v-if="client && client.billingPlan !== 'PERMANENT'"
      class="space-y-5 rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white p-5 dark:border-neutral-700 dark:bg-neutral-900"
    >
      <div class="space-y-2">
        <div class="flex items-center justify-between text-sm">
          <span class="font-medium text-neutral-700 dark:text-neutral-200">
            {{ $t('common.preferences.billing.tokenBalance') }}
          </span>
          <span class="tabular-nums text-neutral-500 dark:text-neutral-400">
            {{ (client.articlesRemaining ?? 0).toLocaleString(locale) }}
          </span>
        </div>
        <p class="text-xs text-muted">{{ $t('common.wallet.explanation') }}</p>
        <p v-if="client.plan !== 'BASIC'" class="text-xs font-medium">
          <ULink :to="localePath({ name: 'admin-credits' })">{{ $t('articleBatch.billingLink') }}</ULink>
        </p>
      </div>

      <div v-if="stripeOffers && client.plan !== 'BASIC'" class="space-y-3">
        <h3 class="text-lg font-semibold tracking-tight text-highlighted">
          {{ $t('common.translationLanguages.dialogTitle') }}
        </h3>
        <FormClientTranslationLanguagesPurchase
          :plan="client.plan"
          :limit="client.translationLanguageLimit ?? 0"
          :extra="client.extraTranslationLanguages ?? 0"
          :canBuy="Boolean(client.canBuyTranslationLanguages)"
          :currency="client.currency ?? 'EUR'"
          @purchased="emit('refresh')"
        />
      </div>

      <div v-if="stripeOffers" class="space-y-4">
        <div>
          <h3 class="text-lg font-semibold tracking-tight text-highlighted">
            {{ $t('common.articlePacks.title') }}
          </h3>
        </div>
        <div
          class="divide-y divide-default overflow-hidden rounded-[var(--topiqu-surface-radius)] border border-default bg-default"
        >
          <article
            v-for="pack in articlePacks"
            :key="pack.id"
            class="relative flex min-h-24 flex-col justify-center gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
            :class="
              pack.featured
                ? 'bg-primary/8 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary'
                : ''
            "
          >
            <div class="min-w-0">
              <div class="flex items-baseline gap-2">
                <strong class="text-3xl font-bold leading-none tracking-tight tabular-nums text-highlighted">
                  {{ pack.articles.toLocaleString(locale) }}
                </strong>
                <span class="text-sm font-medium text-toned">{{
                  $t('common.articlePacks.articles', pack.articles)
                }}</span>
              </div>
              <p v-if="pack.featured" class="mt-1.5 text-xs font-semibold text-primary">
                {{ $t('common.articlePacks.bestValue') }}
              </p>
            </div>

            <div class="flex shrink-0 items-center justify-between gap-4 sm:justify-end">
              <div class="text-left sm:text-right">
                <strong class="block text-xl font-bold leading-tight tabular-nums text-highlighted">
                  {{ pack.price }}
                </strong>
                <span class="block text-xs text-muted">{{ $t('common.articlePacks.taxExclusive') }}</span>
              </div>
              <UButton
                :color="pack.featured ? 'primary' : 'neutral'"
                :variant="pack.featured ? 'solid' : 'soft'"
                icon="mdi:cart-outline"
                :loading="pendingAction === 'pack-' + pack.id"
                :disabled="pendingAction !== null"
                :aria-label="$t('common.articlePacks.buyPack', { count: pack.articles })"
                @click="buyArticles(pack.id)"
              >
                {{ $t('common.articlePacks.buy') }}
              </UButton>
            </div>
          </article>
        </div>
      </div>

      <div v-if="hasSubscription" class="flex pt-1">
        <UButton color="neutral" variant="soft" :loading="pendingAction === 'portal'" @click="openPortal">
          <UIcon name="mdi:receipt-text-outline" class="mr-1.5 size-4" />
          {{ $t('common.preferences.billing.manage') }}
        </UButton>
      </div>
    </div>

    <FormClientAiUsage
      v-if="client && client.plan !== 'BASIC'"
      :key="client.id"
      :clientSiteId="client.id"
      :canBuy="stripeOffers"
    />
    <FormClientCustomSeats
      v-if="
        stripeOffers &&
        client?.stripeSubscriptionId &&
        client.plan !== 'BASIC' &&
        (client.plan !== 'CUSTOM' || client.paidTeamSeats != null)
      "
      :plan="client.plan"
      :paidSeats="client.paidTeamSeats ?? null"
      @changed="emit('refresh')"
    />

    <section
      v-if="upgradeTarget"
      class="overflow-hidden rounded-(--topiqu-surface-radius) bg-gradient-to-br from-primary-50 via-white to-emerald-50 p-5 ring ring-primary-200 dark:from-primary-950/50 dark:via-neutral-900 dark:to-emerald-950/30 dark:ring-primary-800 sm:p-6"
    >
      <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <div class="min-w-0">
          <UBadge color="primary" variant="soft" icon="mdi:rocket-launch">
            {{ $t('common.preferences.billing.recommended') }}
          </UBadge>
          <h2 class="mt-3 text-xl font-bold text-highlighted sm:text-2xl">
            {{ $t(`admin.upgrade.${upsellKey}.title`) }}
          </h2>
          <p class="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            {{ $t(`admin.upgrade.${upsellKey}.description`) }}
          </p>
          <ul class="mt-4 grid gap-x-6 gap-y-2 text-sm text-toned sm:grid-cols-2">
            <li v-for="feature in upsellFeatures" :key="feature" class="flex items-start gap-2">
              <span class="mt-0.5 shrink-0 text-emerald-500">
                <UIcon name="mdi:check-circle" size="18" />
              </span>
              <span>{{ feature }}</span>
            </li>
          </ul>
        </div>

        <div
          class="min-w-[15rem] rounded-(--topiqu-surface-radius) bg-default/85 p-4 ring ring-default backdrop-blur-sm"
        >
          <div v-if="upgradeTargets.length > 1" class="mb-2 flex items-center gap-1 rounded-full bg-elevated p-1">
            <UButton
              v-for="plan in upgradeTargets"
              :key="plan"
              type="button"
              size="sm"
              :color="upgradeTarget === plan ? 'primary' : 'neutral'"
              :variant="upgradeTarget === plan ? 'solid' : 'ghost'"
              :ui="{ base: 'flex-1 justify-center rounded-full' }"
              :aria-pressed="upgradeTarget === plan"
              @click="selectedTarget = plan"
            >
              {{ planName(plan) }}
            </UButton>
          </div>
          <div class="flex items-center gap-1 rounded-full bg-elevated p-1">
            <UButton
              type="button"
              size="sm"
              :color="checkoutInterval === 'month' ? 'primary' : 'neutral'"
              :variant="checkoutInterval === 'month' ? 'solid' : 'ghost'"
              :ui="{ base: 'flex-1 rounded-full' }"
              :aria-pressed="checkoutInterval === 'month'"
              @click="checkoutInterval = 'month'"
            >
              {{ $t('common.preferences.billing.intervalMonthly') }}
            </UButton>
            <UButton
              type="button"
              size="sm"
              :color="checkoutInterval === 'year' ? 'primary' : 'neutral'"
              :variant="checkoutInterval === 'year' ? 'solid' : 'ghost'"
              :ui="{ base: 'flex-1 rounded-full' }"
              :aria-pressed="checkoutInterval === 'year'"
              @click="checkoutInterval = 'year'"
            >
              {{ $t('common.preferences.billing.intervalAnnual') }}
              <span class="text-[10px] font-bold">−20 %</span>
            </UButton>
          </div>

          <div class="mt-4 min-h-14">
            <template v-if="selectedPlanPrice">
              <div class="flex items-end gap-1">
                <strong class="text-3xl font-bold tracking-tight text-highlighted">{{ formattedPlanPrice }}</strong>
                <span class="pb-1 text-sm text-muted">/{{ selectedPricePeriod }}</span>
              </div>
              <p v-if="checkoutInterval === 'year'" class="mt-1 text-xs text-muted">
                {{ $t('common.preferences.billing.annualEquivalent', { price: formattedMonthlyEquivalent }) }}
              </p>
            </template>
            <p v-else class="text-sm text-muted">{{ $t('common.preferences.billing.priceUnavailable') }}</p>
          </div>

          <UButton
            class="mt-4"
            icon="mdi:arrow-up-circle-outline"
            :loading="pendingAction === 'upgrade'"
            @click="upgrade"
          >
            {{ $t('common.preferences.billing.upgrade', { plan: planName(upgradeTarget) }) }}
          </UButton>
          <p class="mt-3 text-xs leading-relaxed text-muted">{{ $t('common.preferences.billing.checkoutHint') }}</p>
        </div>
      </div>
    </section>

    <section
      v-if="hasSubscription"
      class="overflow-hidden rounded-(--topiqu-surface-radius) border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-900"
      aria-labelledby="billing-invoices-title"
    >
      <div
        class="flex flex-col gap-3 border-b border-neutral-200 p-5 dark:border-neutral-700 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <h2 id="billing-invoices-title" class="font-semibold text-neutral-900 dark:text-neutral-100">
            {{ $t('common.preferences.billing.invoicesTitle') }}
          </h2>
          <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            {{ $t('common.preferences.billing.invoicesDescription') }}
          </p>
        </div>
        <UButton color="neutral" variant="soft" size="sm" :loading="pendingAction === 'portal'" @click="openPortal">
          <UIcon name="mdi:cog-outline" class="mr-1.5 size-4" />
          {{ $t('common.preferences.billing.openPortal') }}
        </UButton>
      </div>

      <div v-if="invoiceStatus === 'pending'" class="space-y-3 p-5" role="status">
        <USkeleton v-for="index in 3" :key="index" class="h-11 w-full" />
        <span class="sr-only">{{ $t('common.preferences.billing.invoicesLoading') }}</span>
      </div>

      <div v-else-if="invoiceError" class="p-5 text-sm text-neutral-600 dark:text-neutral-300">
        <p>{{ $t('common.preferences.billing.invoicesFailed') }}</p>
        <UButton class="mt-3" color="neutral" variant="soft" size="sm" @click="refreshInvoices()">
          {{ $t('common.preferences.billing.retry') }}
        </UButton>
      </div>

      <div v-else-if="!invoices?.length" class="p-5 text-sm text-neutral-500 dark:text-neutral-400">
        {{ $t('common.preferences.billing.invoicesEmpty') }}
      </div>

      <ul v-else class="divide-y divide-neutral-200 dark:divide-neutral-700">
        <li v-for="invoice in invoices" :key="invoice.id" class="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-medium text-neutral-900 dark:text-neutral-100">
                {{ invoice.number ?? $t('common.preferences.billing.invoice') }}
              </span>
              <span class="rounded-full px-2 py-0.5 text-xs font-medium" :class="invoiceStatusClass(invoice.status)">
                {{ invoiceStatusText(invoice.status) }}
              </span>
            </div>
            <div class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
              {{ formatTime(invoice.createdAt, 'short', client?.language) }}
            </div>
          </div>
          <div class="font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
            {{ formatMinorAmount(invoice.amount, invoice.currency) }}
          </div>
          <div class="flex items-center gap-2">
            <UButton
              v-if="invoice.hostedUrl"
              :to="invoice.hostedUrl"
              target="_blank"
              rel="noopener noreferrer"
              color="neutral"
              variant="soft"
              size="sm"
              trailingIcon="mdi:open-in-new"
            >
              {{ $t('common.preferences.billing.viewInvoice') }}
            </UButton>
            <UButton
              v-if="invoice.pdfUrl"
              :to="invoice.pdfUrl"
              target="_blank"
              rel="noopener noreferrer"
              color="neutral"
              variant="ghost"
              size="sm"
              square
              icon="mdi:file-pdf-box"
              :aria-label="$t('common.preferences.billing.downloadInvoice', { number: invoice.number ?? '' })"
              :title="$t('common.preferences.billing.downloadPdf')"
            />
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { ClientSite } from '~/utils/buildClientSettingsForm'

const { client, rate } = defineProps<{
  client: ClientSite | null
  rate: number
}>()
const emit = defineEmits<{ refresh: [] }>()

const toast = useToast()
const { locale, tm, rt, t } = useI18n()
const localePath = useLocalePath()
const { formatTime } = useTime()
const articlePacks = computed(() => buildArticlePackViews(t, locale.value))
const pendingAction = shallowRef<string | null>(null)
const checkoutInterval = shallowRef<'month' | 'year'>(client?.billingPlan === 'ANNUAL' ? 'year' : 'month')

const hasSubscription = computed(() => !!client?.stripeCustomerId)

const {
  data: invoices,
  error: invoiceError,
  status: invoiceStatus,
  refresh: refreshInvoices,
} = await useLazyFetch<BillingInvoice[]>('/api/stripe/invoices', {
  immediate: hasSubscription.value,
  default: emptyAsyncDataList,
})

// Shopify App Pricing owns plan changes and has no one-time purchases, so Stripe offers stay hidden.
const shopifyBilled = computed(() => client?.billingProvider === 'SHOPIFY')
const shopify = shopifyBilled.value ? await useShopify() : null
const shopifyPricingUrl = computed(() => shopify?.data.value?.pricingUrl ?? null)
const { data: siteStatus } = await useClientSiteStatus()
const agencyBilled = computed(() => !!siteStatus.value?.agencyBilled)
const stripeOffers = computed(() => !shopifyBilled.value && !agencyBilled.value)
const upgradeTargets = computed(() =>
  stripeOffers.value ? getUpgradeTargets(client?.plan, !!client?.stripeSubscriptionId) : [],
)
const selectedTarget = shallowRef<UpgradeTarget | null>(null)
const upgradeTarget = computed(() =>
  selectedTarget.value && upgradeTargets.value.includes(selectedTarget.value)
    ? selectedTarget.value
    : (upgradeTargets.value[0] ?? null),
)
const { data: planPricing } = await useLazyFetch<PlanPricing>('/api/stripe/plans', {
  immediate: Boolean(upgradeTarget.value),
  default: createAsyncDataDefault({
    STARTER: { month: null, year: null },
    PRO: { month: null, year: null },
    PREMIUM: { month: null, year: null },
    CUSTOM: { month: null, year: null },
  }),
})
const upsellKey = computed(() => upgradeCopyKey(upgradeTarget.value))
const upsellFeatures = computed<string[]>(() => {
  const messages = tm(`admin.upgrade.${upsellKey.value}.features`) as unknown[]
  return Array.isArray(messages) ? messages.map((message) => rt(message as string)) : []
})
const selectedPlanPrice = computed<PlanPrice | null>(() => {
  if (!upgradeTarget.value) return null
  return planPricing.value?.[upgradeTarget.value]?.[checkoutInterval.value] ?? null
})
const formatMinorAmount = (amount: number, currency: string) => {
  const formatter = new Intl.NumberFormat(locale.value, {
    style: 'currency',
    currency,
  })
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2
  return formatter.format(amount / 10 ** digits)
}
const formattedPlanPrice = computed(() => {
  const price = selectedPlanPrice.value
  return price ? formatMinorAmount(price.amount, price.currency) : ''
})
const formattedMonthlyEquivalent = computed(() => {
  const price = selectedPlanPrice.value
  return price ? formatMinorAmount(Math.round(price.amount / 12), price.currency) : ''
})
const selectedPricePeriod = computed(() =>
  checkoutInterval.value === 'year' ? $t('common.preferences.annually') : $t('common.preferences.monthly'),
)

const redirectTo = async (
  url: '/api/stripe/checkout' | '/api/stripe/portal' | '/api/stripe/subscribe',
  action: string,
  body: Record<string, unknown>,
) => {
  pendingAction.value = action
  try {
    const res = await $fetch<{ url: string | null }, typeof url>(url, {
      method: 'POST',
      body: { ...body, origin: window.location.origin },
    })
    if (res.url) window.location.href = res.url
    else throw new Error('no url')
  } catch (error) {
    toast.add(errorToast(error, $t('common.preferences.billing.actionFailed')))
    pendingAction.value = null
  }
}

const buyArticles = (pack: string) => redirectTo('/api/stripe/checkout', `pack-${pack}`, { pack })
const openPortal = () => redirectTo('/api/stripe/portal', 'portal', {})
const upgrade = () => {
  if (!upgradeTarget.value) return
  redirectTo('/api/stripe/subscribe', 'upgrade', {
    plan: upgradeTarget.value,
    interval: checkoutInterval.value,
  })
}

const billingPlanText = computed(() => {
  if (!client) return ''
  if (client.billingPlan === 'PERMANENT') return $t('common.preferences.billing.permanent')
  if (client.billingPlan === 'ANNUAL') return $t('common.preferences.billing.annual')
  return $t('common.preferences.billing.monthly')
})

const validityText = computed(() => {
  if (!client) return ''
  if (client.billingPlan === 'PERMANENT') return $t('common.preferences.validity.permanent')
  if (!client.nextBillingAt) return $t('common.preferences.validity.unknown')
  return $t('common.preferences.validity.until', {
    date: formatTime(client.nextBillingAt, 'short', client.language),
  })
})

const nextBillingDate = computed(() => {
  if (!client?.nextBillingAt) return '–'
  return formatTime(client.nextBillingAt, 'short', client.language)
})

const nextBillingAmountText = computed(() => {
  if (!client) return ''
  return client.billingPlan === 'ANNUAL'
    ? $t('common.preferences.nextBilling.annual')
    : $t('common.preferences.nextBilling.monthly')
})

const invoiceStatusText = (status: BillingInvoiceStatus | null) =>
  $t(`common.preferences.billing.invoiceStatus.${status ?? 'unknown'}`)

const invoiceStatusClass = (status: BillingInvoiceStatus | null) => {
  if (status === 'paid') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
  if (status === 'open') return 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
  if (status === 'void') return 'bg-neutral-500/15 text-neutral-600 dark:text-neutral-400'
  if (status === 'uncollectible') return 'bg-red-500/15 text-red-700 dark:text-red-400'
  return 'bg-blue-500/15 text-blue-700 dark:text-blue-400'
}

const formatSavings = computed(() => {
  if (!monthlyUsd.value) return ''

  const savingsUsd =
    client?.annualPaymentCents != null
      ? (Math.round(monthlyUsd.value * 1200) - client.annualPaymentCents) / 100
      : Math.round(monthlyUsd.value * 12 * 0.2)

  return new Intl.NumberFormat(languageTag(client?.language), {
    style: 'currency',
    currency: client?.currency ?? 'USD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: client?.currency === 'CZK' ? 0 : 2,
  }).format(savingsUsd * rate)
})

const monthlyUsd = computed(() =>
  client?.monthlyPaymentCents != null ? client.monthlyPaymentCents / 100 : (client?.monthlyPayment ?? 0),
)

const formatPrice = (type: 'monthly' | 'annual') => {
  if (monthlyUsd.value === 0) return '–'

  let amountUsd = type === 'monthly' ? monthlyUsd.value : monthlyUsd.value * 12

  if (type === 'annual' && client?.annualPaymentCents != null) {
    amountUsd = client.annualPaymentCents / 100
  } else if (type === 'annual' && client?.billingPlan === 'ANNUAL') {
    amountUsd = Math.round(amountUsd * 0.8)
  }

  return new Intl.NumberFormat(languageTag(client?.language), {
    style: 'currency',
    currency: client?.currency ?? 'USD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: client?.currency === 'CZK' ? 0 : 2,
  }).format(amountUsd * rate)
}
</script>
