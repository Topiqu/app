<template>
  <UModal
    v-model:open="open"
    :title="$t('common.webhooks.deliveriesTitle')"
    :description="$t('common.webhooks.deliveriesDescription')"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <UProgress v-if="isPending" :aria-label="$t('common.loading')" />
      <UAlert
        v-else-if="error"
        color="error"
        variant="subtle"
        icon="mdi:alert-circle-outline"
        :title="$t('common.webhooks.deliveriesFailed')"
      />
      <p v-else-if="!deliveries.length" class="text-sm text-muted">{{ $t('common.webhooks.deliveriesEmpty') }}</p>
      <UTable v-else :data="deliveries" :columns="columns">
        <template #event-cell="{ row }">
          <p class="text-highlighted">{{ $t(`common.webhooks.event.${row.original.event}`) }}</p>
          <p class="text-xs text-muted">
            {{ $t('common.webhooks.attempts', { n: row.original.attempts }, row.original.attempts) }}
          </p>
        </template>
        <template #status-cell="{ row }">
          <UBadge :color="deliveryColor[row.original.status]" variant="soft" size="sm">
            {{ $t(`common.webhooks.deliveryStatus.${row.original.status}`) }}
          </UBadge>
        </template>
        <template #lastStatusCode-cell="{ row }">
          <span class="text-xs text-muted">{{ responseLabel(row.original) }}</span>
        </template>
        <template #createdAt-cell="{ row }">
          <NuxtTime :datetime="row.original.createdAt" relative class="text-xs text-muted" />
        </template>
        <template #actions-cell="{ row }">
          <UButton
            v-if="row.original.status === 'SUCCEEDED' || row.original.status === 'FAILED'"
            size="xs"
            color="neutral"
            variant="soft"
            icon="mdi:send-clock-outline"
            :loading="busy === row.original.id"
            :disabled="!active || busy !== null"
            @click="redeliver(row.original.id)"
          >
            {{ $t('common.webhooks.redeliver') }}
          </UButton>
        </template>
      </UTable>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

type DeliveryStatus = 'PENDING' | 'SENDING' | 'SUCCEEDED' | 'FAILED'
interface Delivery {
  id: string
  event: WebhookEventCode
  status: DeliveryStatus
  attempts: number
  lastStatusCode: number | null
  createdAt: string
}

const open = defineModel<boolean>('open', { required: true })
const { webhookId, active } = defineProps<{ webhookId: string; active: boolean }>()

const { t } = useI18n()
const toast = useToast()
const busy = shallowRef<string | null>(null)

const { data, isPending, error, refetch } = useQuery({
  key: () => [...queryKeys.webhooks.all, 'deliveries', webhookId],
  query: () =>
    $fetch<{ deliveries: Delivery[] }, '/api/webhooks/:id/deliveries'>(
      `/api/webhooks/${webhookId}/deliveries` as '/api/webhooks/:id/deliveries',
    ),
  enabled: () => open.value,
  staleTime: 0,
})
const deliveries = computed(() => data.value?.deliveries ?? [])
const deliveryColor = { PENDING: 'neutral', SENDING: 'info', SUCCEEDED: 'success', FAILED: 'error' } as const
const columns = computed<TableColumn<Delivery>[]>(() => [
  { accessorKey: 'event', header: t('common.webhooks.columns.event') },
  { accessorKey: 'status', header: t('common.webhooks.columns.status') },
  { accessorKey: 'lastStatusCode', header: t('common.webhooks.columns.response') },
  { accessorKey: 'createdAt', header: t('common.webhooks.columns.time') },
  { id: 'actions', header: () => h('span', { class: 'sr-only' }, t('common.webhooks.redeliver')) },
])
const responseLabel = (delivery: Delivery) =>
  delivery.lastStatusCode
    ? t('common.webhooks.httpStatus', { status: delivery.lastStatusCode })
    : delivery.attempts
      ? t('common.webhooks.unreachable')
      : '—'

const redeliver = async (deliveryId: string) => {
  busy.value = deliveryId
  try {
    await $fetch<unknown, '/api/webhooks/:id/deliveries/:deliveryId/redeliver'>(
      `/api/webhooks/${webhookId}/deliveries/${deliveryId}/redeliver` as '/api/webhooks/:id/deliveries/:deliveryId/redeliver',
      { method: 'POST' },
    )
    toast.add({ color: 'success', title: t('common.webhooks.redelivered') })
    await refetch()
  } catch (fetchError) {
    toast.add({ color: 'error', title: fetchErrorMessage(fetchError, t('common.webhooks.actionFailed')) })
  } finally {
    busy.value = null
  }
}
</script>
