<template>
  <section class="space-y-4 rounded-(--topiqu-surface-radius) border border-default bg-default p-5">
    <h2 class="text-lg font-semibold text-highlighted">
      {{ $t(custom ? 'common.customBilling.title' : 'common.customBilling.planTitle') }}
    </h2>
    <p class="text-sm text-muted">
      {{
        custom
          ? $t('common.customBilling.policy')
          : $t('common.customBilling.planPolicy', {
              plan: planName(plan),
              included: minSeats,
              monthly: money(CUSTOM_MEMBER_CENTS.month),
              annual: money(CUSTOM_MEMBER_CENTS.year),
            })
      }}
    </p>
    <form class="flex flex-wrap items-end gap-3" @submit.prevent="preview">
      <UFormField :label="$t(custom ? 'common.customBilling.seats' : 'common.customBilling.planSeats')" name="seats"
        ><UInputNumber v-model="seats" :min="minSeats" :max="CUSTOM_MAX_SEATS" :disabled="busy"
      /></UFormField>
      <UButton type="submit" color="neutral" variant="soft" :loading="busy" :disabled="!Number.isSafeInteger(seats)">{{
        $t('common.customBilling.preview')
      }}</UButton>
    </form>
    <UAlert
      v-if="failure"
      color="error"
      :title="$t('common.preferences.billing.actionFailed')"
      :description="failure"
    />
    <div v-if="quote" class="space-y-3 border-t border-default pt-4" aria-live="polite">
      <p class="text-sm text-toned">
        {{
          $t('common.customBilling.recurring', {
            amount: money(quote.recurring),
            period: $t(quote.interval === 'year' ? 'common.preferences.annually' : 'common.preferences.monthly'),
          })
        }}
      </p>
      <p class="font-semibold text-highlighted">{{ $t('common.customBilling.due', { amount: money(quote.due) }) }}</p>
      <p class="text-sm text-muted">
        {{ $t(quote.decrease ? 'common.customBilling.decrease' : 'common.customBilling.confirmPolicy') }}
      </p>
      <div class="flex flex-wrap gap-2">
        <UButton :loading="busy" :disabled="seats !== quotedSeats" @click="confirm">{{
          $t('common.customBilling.confirm')
        }}</UButton>
        <UButton color="neutral" variant="ghost" :disabled="busy" @click="quote = null">{{
          $t('common.actions.cancel')
        }}</UButton>
      </div>
    </div>
    <p v-if="pendingPayment" class="text-sm text-warning" role="status">{{ $t('common.customBilling.pending') }}</p>
  </section>
</template>

<script setup lang="ts">
import type { InternalApi } from 'nitropack'
import type { ClientPlan } from '~~/generated/zenstack/models'

import { INCLUDED_TEAM_SEATS } from '~~/shared/utils/teamSeats'
import { CUSTOM_MAX_SEATS, CUSTOM_MEMBER_CENTS, CUSTOM_MIN_SEATS } from '~~/shared/utils/billingCatalog'

const { plan, paidSeats } = defineProps<{ plan: Exclude<ClientPlan, 'BASIC'>; paidSeats: number | null }>()
const emit = defineEmits<{ changed: [] }>()
const { locale, t } = useI18n()
const toast = useToast()
const { data: auth } = useAuth()
const { invalidateClientFeatures } = useCacheInvalidation()
const custom = computed(() => plan === 'CUSTOM')
// CUSTOM's base covers only the owner and starts at 3; a self-serve plan starts at the seats it includes.
const minSeats = computed(() => (plan === 'CUSTOM' ? CUSTOM_MIN_SEATS : INCLUDED_TEAM_SEATS[plan]))
const seats = ref(paidSeats ?? minSeats.value)
const busy = shallowRef(false)
const failure = shallowRef('')
const pendingPayment = shallowRef(false)
type Quote = { quote: string; due: number; recurring: number; interval: 'month' | 'year'; decrease: boolean }
const quote = shallowRef<Quote | null>(null)
const quotedSeats = shallowRef(0)
const money = (amount: number) =>
  new Intl.NumberFormat(locale.value, { style: 'currency', currency: 'USD' }).format(amount / 100)
watch(
  () => paidSeats,
  (value) => {
    seats.value = value ?? minSeats.value
  },
)
watch(seats, () => {
  quote.value = null
})
const request = async (token?: string) => {
  busy.value = true
  failure.value = ''
  try {
    const result = await $fetch<InternalApi['/api/stripe/seats']['post'], '/api/stripe/seats'>('/api/stripe/seats', {
      method: 'POST',
      body: { seats: seats.value, ...(token ? { quote: token } : {}) },
    })
    if ('quote' in result && result.quote) {
      quote.value = result as Quote
      quotedSeats.value = seats.value
    } else if ('applied' in result) {
      quote.value = null
      pendingPayment.value = result.pending
      if (result.url) await navigateTo(result.url, { external: true })
      await invalidateClientFeatures()
      await refreshNuxtData(`tenant-members:${auth.value?.user.id}:${auth.value?.user.clientSiteId}`)
      emit('changed')
      if (result.applied) toast.add({ color: 'success', title: t('common.messages.saveSuccess') })
    }
  } catch (error) {
    const code = (error as { data?: { data?: { code?: string } } }).data?.data?.code
    failure.value =
      code === 'TEAM_SEATS_IN_USE'
        ? t('common.customBilling.inUse')
        : code === 'SUBSCRIPTION_CHANGE_PENDING'
          ? t('common.customBilling.notActive')
          : fetchErrorMessage(error, t('common.customBilling.retry'))
    quote.value = null
  } finally {
    busy.value = false
  }
}
const preview = () => request()
const confirm = () => quote.value && request(quote.value.quote)
</script>
