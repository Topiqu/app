<template>
  <div class="topiqu-dashboard-page flex min-h-0 flex-1 flex-col gap-5 py-6">
    <header class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div class="max-w-2xl">
        <h1 class="text-2xl font-bold text-highlighted">{{ $t('common.navigation.knowledge') }}</h1>
        <p class="mt-1 text-sm text-muted">{{ $t('knowledge.description') }}</p>
      </div>
      <UButton icon="mdi:plus" class="shrink-0" :disabled="quotaFull" @click="openAdd()">
        {{ $t('knowledge.add') }}
      </UButton>
    </header>

    <KnowledgeWebsiteOffer
      v-if="websiteUrl && data && !websiteImported"
      :url="websiteUrl"
      :disabled="quotaFull"
      @import="openAdd(websiteUrl)"
    />

    <dl
      v-if="limits"
      class="grid divide-x divide-default rounded-lg border border-default bg-default"
      :class="meters.length === 2 ? 'grid-cols-2' : 'grid-cols-3'"
      :aria-label="$t('knowledge.usageTitle')"
    >
      <div v-for="meter in meters" :key="meter.key" class="flex flex-col gap-2 px-3 py-3 sm:px-4">
        <dt class="text-xs text-muted">{{ $t(`knowledge.meters.${meter.key}`) }}</dt>
        <dd class="text-sm font-semibold tabular-nums text-highlighted">
          {{ formatCount(meter.used) }} <span class="font-normal text-muted">/ {{ formatCount(meter.max) }}</span>
        </dd>
        <UProgress
          :modelValue="meter.used"
          :max="meter.max || 1"
          size="2xs"
          :color="meter.used >= meter.max * 0.9 ? 'warning' : 'neutral'"
          aria-hidden="true"
        />
      </div>
    </dl>

    <KnowledgeWritingSources v-if="data" v-model="knowledgeOnly" />

    <KnowledgePlayground v-if="indexedCount" />

    <div v-if="status === 'pending' && !data" class="flex flex-col gap-3" aria-busy="true">
      <USkeleton v-for="index in 3" :key="index" class="h-20 w-full" />
    </div>
    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      icon="mdi:alert-circle-outline"
      :title="$t('knowledge.loadError')"
    />
    <UEmpty
      v-else-if="!sources.length"
      icon="mdi:book-open-page-variant-outline"
      :title="$t('knowledge.empty')"
      :description="$t('knowledge.emptyDescription')"
      :actions="[{ label: $t('knowledge.add'), icon: 'mdi:plus', onClick: () => openAdd() }]"
    />
    <ul v-else class="flex flex-col gap-3" :aria-label="$t('common.navigation.knowledge')">
      <li
        v-for="source in sources"
        :key="source.id"
        class="flex flex-col gap-4 rounded-lg border border-default bg-default p-4 sm:flex-row sm:items-center sm:p-5"
      >
        <span class="grid size-10 shrink-0 place-items-center rounded-lg bg-elevated text-muted" aria-hidden="true">
          <UIcon :name="KIND_ICONS[source.kind]" class="size-5" />
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              variant="link"
              color="neutral"
              :ui="{ base: 'p-0 font-medium text-highlighted', label: 'truncate' }"
              :label="source.title"
              @click="openEdit(source.id)"
            />
            <UBadge :color="STATUS_COLORS[source.status]" variant="subtle" size="sm">
              {{ $t(`knowledge.status.${source.status}`) }}
            </UBadge>
            <UBadge v-if="source.publicUrl" color="info" variant="outline" size="sm" icon="mdi:earth">
              {{ $t('knowledge.public') }}
            </UBadge>
            <UBadge v-if="isStale(source)" color="warning" variant="outline" size="sm" icon="mdi:clock-alert-outline">
              {{ $t('knowledge.stale') }}
            </UBadge>
          </div>
          <p class="mt-1 flex flex-wrap gap-x-2 text-xs text-muted">
            <span>{{ $t(`knowledge.kinds.${source.kind}`) }}</span>
            <template v-if="knowledgeAsOf(source)">
              <span aria-hidden="true">·</span>
              <span>{{ $t('knowledge.asOf') }} <AppTime :datetime="knowledgeAsOf(source)!" preset="date" /></span>
            </template>
            <template v-if="source.status === 'INDEXED'">
              <span aria-hidden="true">·</span>
              <span>{{
                $t(
                  ['FEED', 'SHOPIFY'].includes(source.kind) ? 'knowledge.products' : 'knowledge.chunks',
                  source.chunkCount,
                )
              }}</span>
            </template>
            <span aria-hidden="true">·</span>
            <span v-if="source.lastUsedAt">
              {{ $t('knowledge.usage', source.usageCount) }}
              <AppTime :datetime="source.lastUsedAt" preset="relative" />
            </span>
            <span v-else>{{ $t('knowledge.unused') }}</span>
          </p>
          <p v-if="source.status === 'FAILED'" class="mt-1 text-xs text-error">{{ failure(source) }}</p>
          <p v-else-if="source.error" class="mt-1 text-xs text-warning">{{ $t('knowledge.refreshFailed') }}</p>
          <p v-if="feedNote(source)" class="mt-1 text-xs text-muted">{{ feedNote(source) }}</p>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <USwitch
            :modelValue="source.useInArticles"
            :label="$t('knowledge.useInArticles')"
            :aria-label="$t('knowledge.useInArticlesFor', { title: source.title })"
            @update:modelValue="toggleUse(source.id, $event)"
          />
          <UDropdownMenu :items="actions(source)">
            <UButton
              icon="mdi:dots-vertical"
              color="neutral"
              variant="ghost"
              :aria-label="$t('knowledge.actions', { title: source.title })"
            />
          </UDropdownMenu>
        </div>
      </li>
    </ul>

    <KnowledgeBrands />

    <KnowledgeAddSource
      v-model:open="addOpen"
      :initialUrl="addWebsiteUrl"
      :feeds="!!limits?.maxProducts"
      @created="refresh"
    />
    <KnowledgeEditSource :id="editId" v-model:open="editOpen" @saved="refresh" />
  </div>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

definePageMeta({ middleware: 'admin', shell: 'dashboard' })
useSeoMeta({ title: () => $t('common.navigation.knowledge') })

const KIND_ICONS = {
  NOTE: 'mdi:note-text-outline',
  FILE: 'mdi:file-document-outline',
  URL: 'mdi:link-variant',
  FEED: 'mdi:storefront-outline',
  SHOPIFY: 'mdi:shopify',
} as const
const STATUS_COLORS = { PENDING: 'neutral', PROCESSING: 'warning', INDEXED: 'success', FAILED: 'error' } as const

const { t, locale } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const { data, status, error, refresh } = await useLazyFetch('/api/knowledge')
const { data: clientStatus } = await useClientSiteStatus()
const sources = computed(() => data.value?.sources ?? [])
watch(
  () => sources.value.map((source) => `${source.id}:${source.status}:${source.useInArticles}`).join(','),
  () => refreshClientSiteStatus(),
)
const websiteUrl = computed(() => clientStatus.value?.websiteUrl ?? null)
const websiteImported = computed(() => {
  const host = urlHost(websiteUrl.value)
  return (
    !!host &&
    sources.value.some(
      (source) => source.kind === 'URL' && source.status !== 'FAILED' && urlHost(source.sourceUrl) === host,
    )
  )
})
const limits = computed(() => data.value?.limits)
const knowledgeOnly = computed({
  get: () => data.value?.knowledgeOnly ?? false,
  set: (value: boolean) => {
    if (data.value) data.value = { ...data.value, knowledgeOnly: value }
  },
})
const quotaFull = computed(() => !!limits.value && limits.value.usage.sources >= limits.value.maxSources)
const meters = computed(() => {
  if (!limits.value) return []
  const { usage, maxSources, maxCharacters, maxProducts } = limits.value
  return [
    { key: 'sources', used: usage.sources, max: maxSources },
    { key: 'characters', used: usage.characters, max: maxCharacters },
    // A plan without product feeds has nothing to meter, unless products outlived a downgrade.
    ...(maxProducts || usage.products ? [{ key: 'products', used: usage.products, max: maxProducts }] : []),
  ]
})
const indexedCount = computed(() => sources.value.filter((source) => source.status === 'INDEXED').length)
const addOpen = shallowRef(false)
const addWebsiteUrl = shallowRef<string | null>(null)
const openAdd = (url: string | null = null) => {
  addWebsiteUrl.value = url
  addOpen.value = true
}
const editOpen = shallowRef(false)
const editId = shallowRef<string | null>(null)
const formatCount = (value: number) =>
  new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }).format(value)

type Source = (typeof sources.value)[number]

const isStale = (source: Source) => isKnowledgeStale(knowledgeAsOf(source))

const failure = (source: Source) =>
  source.kind === 'FEED' && KNOWLEDGE_FEED_ERRORS.some((code) => code === source.error)
    ? t(`knowledge.feed.errors.${source.error}`)
    : t('knowledge.failed')

// What the last sync left out, so a short catalog is not a mystery.
const feedNote = (source: Source) => {
  const report = source.syncReport as KnowledgeFeedReport | null
  if (!['FEED', 'SHOPIFY'].includes(source.kind) || !report) return null
  const skipped = Object.values(report.skipped).reduce((sum, count) => sum + (count ?? 0), 0)
  return (
    [
      skipped && t('knowledge.feed.skipped', skipped),
      report.truncated &&
        t(source.kind === 'SHOPIFY' ? 'common.shopify.catalog.limit' : 'knowledge.feed.truncated', report.truncated),
    ]
      .filter(Boolean)
      .join(' · ') || null
  )
}
const openEdit = (id: string) => {
  editId.value = id
  editOpen.value = true
}
// The editor links a used source here as `?source=<id>`; the detail endpoint scopes it to the tenant.
const linkedSource = useRoute().query.source
if (typeof linkedSource === 'string') openEdit(linkedSource)
// The setup checklist links here as `?add=site`: the whole-website import, once the quota is known to have room.
if (useRoute().query.add === 'site') {
  whenever(
    limits,
    () => {
      if (!quotaFull.value) openAdd('')
    },
    { once: true, immediate: true },
  )
}

// Indexing runs server-side; poll only while something is still in flight.
const indexing = computed(() => sources.value.some((source) => ['PENDING', 'PROCESSING'].includes(source.status)))
const { pause, resume } = useIntervalFn(refresh, 3000, { immediate: false })
watch(indexing, (active) => (active ? resume() : pause()), { immediate: true })

const run = async (request: () => Promise<unknown>, success?: string) => {
  try {
    await request()
    if (success) toast.add({ color: 'success', title: success })
  } catch (cause: any) {
    toast.add({ color: 'error', title: fetchErrorMessage(cause, t('knowledge.actionError')) })
  } finally {
    await refresh()
  }
}

const toggleUse = (id: string, useInArticles: boolean) =>
  run(() =>
    $fetch<unknown, '/api/knowledge/:id'>(`/api/knowledge/${id}` as '/api/knowledge/:id', {
      method: 'PATCH',
      body: { useInArticles },
    }),
  )

const remove = async (source: Source) => {
  if (
    !(await confirm({
      title: t('knowledge.deleteTitle'),
      message: t('knowledge.deleteDescription'),
      variant: 'danger',
    }))
  )
    return
  await run(
    () =>
      $fetch<unknown, '/api/knowledge/:id'>(`/api/knowledge/${source.id}` as '/api/knowledge/:id', {
        method: 'DELETE',
      }),
    t('knowledge.deleted'),
  )
}

const actions = (source: Source): DropdownMenuItem[][] => [
  [
    {
      label: t('knowledge.edit'),
      icon: 'mdi:pencil-outline',
      onSelect: () => openEdit(source.id),
    },
    ...(['URL', 'FEED', 'SHOPIFY'].includes(source.kind) || source.status === 'FAILED'
      ? [
          {
            label: t(['URL', 'FEED', 'SHOPIFY'].includes(source.kind) ? 'knowledge.refresh' : 'knowledge.retry'),
            icon: 'mdi:refresh',
            disabled: source.status === 'PROCESSING',
            onSelect: () =>
              run(() =>
                $fetch<unknown, '/api/knowledge/:id/refresh'>(
                  `/api/knowledge/${source.id}/refresh` as '/api/knowledge/:id/refresh',
                  { method: 'POST' },
                ),
              ),
          },
        ]
      : []),
    ...(source.publicUrl
      ? [{ label: t('knowledge.openPublic'), icon: 'mdi:open-in-new', to: source.publicUrl, target: '_blank' }]
      : []),
  ],
  [
    {
      label: t('knowledge.delete'),
      icon: 'mdi:delete-outline',
      color: 'error' as const,
      onSelect: () => remove(source),
    },
  ],
]
</script>
