<template>
  <section class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="font-semibold text-highlighted">{{ $t('common.externalPublications.title') }}</h2>
        <p class="text-sm text-muted">{{ $t('common.externalPublications.description') }}</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <UButton
          v-if="can('AI_USE')"
          size="sm"
          color="neutral"
          variant="outline"
          icon="mdi:clipboard-check-outline"
          :disabled="importing || !publications?.length"
          :loading="assessing"
          @click="assess"
        >
          {{ $t('common.externalPublications.assess') }}
        </UButton>
        <UButton size="sm" icon="mdi:plus" @click="open = true">{{ $t('common.externalPublications.add') }}</UButton>
      </div>
    </div>
    <div
      v-if="progress"
      class="flex flex-wrap items-center gap-3 rounded-md border border-default px-3 py-2 text-sm"
      role="status"
    >
      <span>{{ $t('common.externalPublications.progress', progress) }}</span>
      <span v-if="importing" class="text-muted">{{ $t('common.externalPublications.background') }}</span>
      <span v-else-if="job?.status === 'STOPPED'" class="text-muted">{{
        $t('common.externalPublications.stopped')
      }}</span>
      <UButton color="neutral" variant="link" size="sm" @click="open = true">{{
        $t('common.externalPublications.details')
      }}</UButton>
    </div>
    <div class="overflow-hidden rounded-(--topiqu-surface-radius) border border-default">
      <div v-if="isPending" class="space-y-2 p-4" :aria-label="$t('common.loading')" aria-busy="true">
        <USkeleton v-for="i in 2" :key="i" class="h-10 w-full" />
      </div>
      <UAlert
        v-else-if="error"
        color="error"
        :title="$t('common.messages.loadFailedTitle')"
        :actions="[{ label: $t('common.messages.retry'), onClick: () => refetch() }]"
      />
      <p v-else-if="!publications?.length" class="p-4 text-sm text-muted">
        {{ $t('common.externalPublications.empty') }}
      </p>
      <ul v-else class="max-h-80 divide-y divide-default overflow-auto">
        <li v-for="publication in publications" :key="publication.id" class="flex min-w-0 items-center gap-3 px-4 py-3">
          <div class="min-w-0 flex-1">
            <a
              :href="publication.url"
              target="_blank"
              rel="noopener noreferrer"
              class="block truncate font-medium text-highlighted hover:underline"
            >
              {{ publication.title }} <UIcon name="mdi:open-in-new" class="inline size-3.5 text-muted" />
            </a>
            <p class="truncate text-xs text-muted">{{ publication.url }}</p>
            <div
              v-if="publication.coverage.some((entry) => entry.angle)"
              class="mt-2 space-y-2 border-l-2 border-primary/40 pl-3"
            >
              <div v-for="entry in publication.coverage.filter((item) => item.angle)" :key="entry.keyword">
                <p class="text-xs font-medium text-highlighted">
                  {{ $t('common.externalPublications.expand') }} · {{ entry.keyword }}
                </p>
                <p class="mt-0.5 text-sm leading-5">{{ entry.angle }}</p>
                <p v-if="entry.reason" class="mt-0.5 text-xs text-muted">{{ entry.reason }}</p>
                <p class="text-xs text-muted">{{ formatDay(entry.checkedAt) }}</p>
              </div>
            </div>
          </div>
          <div class="shrink-0 text-right text-xs text-muted">
            <p>{{ $t(`languages.${publication.language}`) }}</p>
            <p>{{ formatDay(publication.fetchedAt) }}</p>
          </div>
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            icon="mdi:close"
            :aria-label="$t('common.actions.delete')"
            :loading="removing === publication.id"
            @click="remove(publication.id)"
          />
        </li>
      </ul>
    </div>
    <UModal
      v-model:open="open"
      :title="$t('common.externalPublications.add')"
      :description="$t('common.externalPublications.help')"
      :dismissible="!discovering && !starting"
      :close="!discovering && !starting"
    >
      <template #body>
        <div class="space-y-4">
          <UTabs v-model="mode" :items="modeItems" :content="false" :disabled="busy" class="w-full" />
          <UFormField :label="$t('common.externalPublications.language')">
            <USelect v-model="language" :items="languages" class="w-full" :disabled="busy" />
          </UFormField>
          <template v-if="mode === 'manual'">
            <UFormField
              :label="$t('common.externalPublications.bulkUrls')"
              :help="$t('common.externalPublications.bulkHelp', { count: EXTERNAL_PUBLICATION_LIMIT })"
              required
            >
              <UTextarea v-model="manual" :rows="5" placeholder="https://…" class="w-full" :disabled="busy" />
            </UFormField>
            <p v-if="manualParsed.invalid.length" class="text-xs text-error">
              {{ $t('common.externalPublications.invalidUrls', { count: manualParsed.invalid.length }) }}
            </p>
            <p v-else class="text-xs text-muted">
              {{ $t('common.externalPublications.chosen', { count: manualParsed.urls.length }) }}
            </p>
            <UButton
              :disabled="
                busy ||
                manualParsed.invalid.length > 0 ||
                !manualParsed.urls.length ||
                manualParsed.urls.length > EXTERNAL_PUBLICATION_LIMIT
              "
              :loading="importing"
              @click="importUrls(manualParsed.urls)"
            >
              {{ $t('common.externalPublications.importSelected') }}
            </UButton>
          </template>
          <template v-else>
            <form class="flex flex-col gap-2" @submit.prevent="discover">
              <UFormField :label="$t('common.externalPublications.url')" required>
                <UInput v-model="url" type="url" required placeholder="https://…" class="w-full" :disabled="busy" />
              </UFormField>
              <UButton
                type="submit"
                color="neutral"
                variant="outline"
                :disabled="busy || !url"
                :loading="discovering"
                class="self-start"
              >
                {{ $t('common.externalPublications.discover') }}
              </UButton>
            </form>
            <template v-if="discovered !== null">
              <UInput
                v-model="filter"
                type="search"
                icon="mdi:magnify"
                :placeholder="$t('articles.searchPlaceholder')"
                :aria-label="$t('articles.searchPlaceholder')"
                class="w-full"
                :disabled="busy"
              />
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="text-sm text-muted">
                  {{ $t('common.externalPublications.select', { count: selected.length, found: discovered.length }) }}
                </p>
                <div class="flex gap-2">
                  <UButton
                    color="neutral"
                    variant="link"
                    size="sm"
                    :disabled="busy || !matching.length"
                    @click="selectMatching"
                  >
                    {{ $t('common.externalPublications.selectAll') }}
                  </UButton>
                  <UButton
                    color="neutral"
                    variant="link"
                    size="sm"
                    :disabled="busy || !selected.length"
                    @click="selected = []"
                  >
                    {{ $t('common.externalPublications.clearSelection') }}
                  </UButton>
                </div>
              </div>
              <ul v-if="visible.length" class="max-h-64 space-y-2 overflow-y-auto rounded-md border border-default p-3">
                <li v-for="page in visible" :key="page">
                  <UCheckbox
                    :modelValue="selected.includes(page)"
                    :disabled="busy || (!selected.includes(page) && selected.length >= EXTERNAL_PUBLICATION_LIMIT)"
                    :label="page"
                    :ui="{ label: 'break-all text-xs' }"
                    @update:modelValue="(checked) => toggle(page, !!checked)"
                  />
                </li>
              </ul>
              <p v-if="matching.length > visible.length" class="text-xs text-muted">
                {{ $t('common.externalPublications.listLimit', { count: visible.length, found: matching.length }) }}
              </p>
              <p v-if="!visible.length" class="text-sm text-muted">{{ $t('common.externalPublications.noPages') }}</p>
              <UButton :disabled="busy || !selected.length" :loading="importing" @click="importUrls([...selected])">{{
                $t('common.externalPublications.importSelected')
              }}</UButton>
            </template>
          </template>
          <div v-if="progress" class="space-y-2 rounded-md border border-default p-3" role="status" aria-live="polite">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>{{ $t('common.externalPublications.progress', progress) }}</span>
              <UButton v-if="importing" color="neutral" variant="outline" size="xs" :disabled="stopping" @click="stop">
                {{ $t('common.externalPublications.stop') }}
              </UButton>
            </div>
            <UProgress :modelValue="progress.done" :max="progress.total" size="sm" />
            <p v-if="job?.errorCode" class="text-xs text-error">{{ $t('common.externalPublications.jobError') }}</p>
            <p v-if="importing" class="text-xs text-muted">{{ $t('common.externalPublications.background') }}</p>
            <ul v-if="failures.length" class="max-h-28 space-y-1 overflow-auto text-xs text-error">
              <li v-for="failure in failures" :key="failure" class="break-all">
                {{ failure }}
              </li>
            </ul>
            <UButton
              v-if="!importing && retryUrls.length"
              color="neutral"
              variant="outline"
              size="sm"
              @click="importUrls(retryUrls, job?.language)"
            >
              {{ $t('common.externalPublications.retryRemaining', { count: retryUrls.length }) }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </section>
</template>

<script setup lang="ts">
import type { InternalApi } from 'nitropack'
import type { Language } from '~~/generated/zenstack/models'

import { EXTERNAL_PUBLICATION_LIMIT, parseExternalPublicationUrls } from '~~/shared/utils/externalPublications'

const { t, locale } = useI18n()
const toast = useToast()
const confirm = useConfirm()
const requestFetch = useRequestFetch()
const { data: site } = await useClientSiteStatus()
const can = useTenantScope()
const open = shallowRef(false)
const url = shallowRef('')
const mode = shallowRef<'manual' | 'sitemap'>('manual')
const modeItems = computed(() => [
  { label: t('common.externalPublications.manual'), value: 'manual' as const },
  { label: t('common.externalPublications.sitemap'), value: 'sitemap' as const },
])
const manual = shallowRef('')
const manualParsed = computed(() => parseExternalPublicationUrls(manual.value))
type Job = NonNullable<InternalApi['/api/external-publications/import']['get']>
const job = shallowRef<Job | null>(null)
const starting = shallowRef(false)
const stopping = shallowRef(false)
const assessing = shallowRef(false)
const importing = computed(
  () => starting.value || job.value?.status === 'PROCESSING' || job.value?.status === 'PENDING',
)
const progress = computed(
  () => job.value && { done: job.value.cursor, total: job.value.urls.length, imported: job.value.imported },
)
const failures = computed(() => job.value?.failedUrls ?? [])
const retryUrls = computed(() =>
  job.value && !importing.value
    ? [...new Set([...job.value.failedUrls, ...job.value.urls.slice(job.value.cursor)])]
    : [],
)
let disposed = false
let controller: AbortController | undefined
let timer: ReturnType<typeof setInterval> | undefined
let polling = false
let revision = 0
onScopeDispose(() => {
  disposed = true
  revision++
  controller?.abort()
  if (timer) clearInterval(timer)
})
const language = shallowRef<Language>(site.value?.language ?? 'en')
const languages = computed(() => LANGUAGE_OPTIONS.map((value) => ({ value, label: t(`languages.${value}`) })))
const discovering = shallowRef(false)
const busy = computed(() => discovering.value || importing.value)
const discovered = shallowRef<string[] | null>(null)
const selected = shallowRef<string[]>([])
const filter = shallowRef('')
const removing = shallowRef<string | null>(null)
const matching = computed(() =>
  (discovered.value ?? []).filter((page) => page.toLowerCase().includes(filter.value.toLowerCase())),
)
const visible = computed(() => matching.value.slice(0, 100))
const selectMatching = () => {
  selected.value = [...new Set([...selected.value, ...matching.value])].slice(0, EXTERNAL_PUBLICATION_LIMIT)
}
const {
  data: publications,
  error,
  isPending,
  refetch,
} = useQuery({
  key: () => queryKeys.externalPublications.list,
  query: () => requestFetch<InternalApi['/api/external-publications']['get']>('/api/external-publications'),
})
const { refetch: refreshPlan } = useKeywordPlan()
const formatDay = (date: string | Date) =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(new Date(date))
const toggle = (page: string, checked: boolean) => {
  if (checked && selected.value.length < EXTERNAL_PUBLICATION_LIMIT) selected.value = [...selected.value, page]
  else if (!checked) selected.value = selected.value.filter((value) => value !== page)
}
const discover = async () => {
  if (busy.value) return
  discovering.value = true
  controller = new AbortController()
  const signal = controller.signal
  const target = site.value?.id
  discovered.value = null
  selected.value = []
  filter.value = ''
  try {
    const response = await $fetch<{ urls: string[] }, '/api/external-publications/discover'>(
      '/api/external-publications/discover',
      {
        method: 'POST',
        body: { url: url.value },
        signal,
      },
    )
    if (!disposed && site.value?.id === target)
      discovered.value = parseExternalPublicationUrls(response.urls.join('\n')).urls
  } catch (error) {
    if (!disposed) toast.add({ color: 'error', title: fetchErrorMessage(error, t('common.messages.operationFailed')) })
  } finally {
    controller = undefined
    discovering.value = false
  }
}
const refreshImport = async () => {
  const clientSiteId = site.value?.id
  if (!clientSiteId || polling || starting.value || stopping.value || disposed) return
  const request = revision
  polling = true
  try {
    const next = await $fetch<Job | null, '/api/external-publications/import'>('/api/external-publications/import', {
      query: { clientSiteId },
    })
    if (disposed || request !== revision || site.value?.id !== clientSiteId) return
    const changed = job.value?.id === next?.id && job.value?.imported !== next?.imported
    const finished = importing.value && next && !['PENDING', 'PROCESSING'].includes(next.status)
    job.value = next
    if (changed || finished) await Promise.all([refetch(), refreshPlan()])
  } catch (error) {
    if (!disposed && request === revision && site.value?.id === clientSiteId) {
      // Do not keep polling an authorization/tenant mismatch.
      const code = (error as { statusCode?: number }).statusCode
      if (code === 403 || code === 409 || code === 401) job.value = null
    }
  } finally {
    polling = false
    if (request !== revision && !disposed) void refreshImport()
  }
}
onMounted(() => {
  void refreshImport()
  timer = setInterval(() => {
    if (importing.value) void refreshImport()
  }, 1500)
})
watch(
  () => site.value?.id,
  () => {
    revision++
    job.value = null
    manual.value = ''
    discovered.value = null
    selected.value = []
    language.value = site.value?.language ?? 'en'
    controller?.abort()
    void refreshImport()
  },
)
const importUrls = async (urls: string[], targetLanguage = language.value) => {
  const clientSiteId = site.value?.id
  if (!clientSiteId || disposed || busy.value || !urls.length || urls.length > EXTERNAL_PUBLICATION_LIMIT) return
  const request = ++revision
  starting.value = true
  try {
    const next = await $fetch<Job, '/api/external-publications/import'>('/api/external-publications/import', {
      method: 'POST',
      body: { clientSiteId, language: targetLanguage, urls },
    })
    if (!disposed && request === revision && site.value?.id === clientSiteId) {
      job.value = next
      manual.value = ''
      selected.value = []
    }
  } catch (error) {
    if (!disposed && request === revision)
      toast.add({ color: 'error', title: fetchErrorMessage(error, t('common.messages.operationFailed')) })
  } finally {
    starting.value = false
    void refreshImport()
  }
}
const stop = async () => {
  const current = job.value
  if (!current || stopping.value) return
  const request = ++revision
  stopping.value = true
  try {
    const next = await $fetch<Job | null, '/api/external-publications/import/stop'>(
      '/api/external-publications/import/stop',
      {
        method: 'POST',
        body: { clientSiteId: current.clientSiteId, id: current.id },
      },
    )
    if (!disposed && request === revision && site.value?.id === current.clientSiteId) {
      job.value = next
      await Promise.all([refetch(), refreshPlan()])
    }
  } catch (error) {
    if (!disposed && request === revision)
      toast.add({ color: 'error', title: fetchErrorMessage(error, t('common.messages.operationFailed')) })
  } finally {
    stopping.value = false
    void refreshImport()
  }
}
const assess = async () => {
  const clientSiteId = site.value?.id
  if (
    !clientSiteId ||
    assessing.value ||
    !(await confirm({
      title: t('common.externalPublications.assess'),
      message: t('common.externalPublications.assessHelp'),
    })) ||
    site.value?.id !== clientSiteId
  )
    return
  assessing.value = true
  try {
    const result = await $fetch<{ assessed: number }, '/api/external-publications/assess'>(
      '/api/external-publications/assess',
      {
        method: 'POST',
        body: { clientSiteId },
      },
    )
    if (!disposed && site.value?.id === clientSiteId) {
      await Promise.all([refetch(), refreshPlan()])
      toast.add({ color: 'success', title: t('common.externalPublications.assessed', { count: result.assessed }) })
    }
  } catch (error) {
    if (!disposed && site.value?.id === clientSiteId)
      toast.add({ color: 'error', title: fetchErrorMessage(error, t('common.messages.operationFailed')) })
  } finally {
    assessing.value = false
  }
}
const remove = async (id: string) => {
  if (
    removing.value ||
    !(await confirm({
      title: t('common.externalPublications.remove'),
      message: t('common.externalPublications.removeHelp'),
      variant: 'danger',
    }))
  )
    return
  removing.value = id
  try {
    await $fetch<unknown, '/api/external-publications/:id'>(
      `/api/external-publications/${id}` as '/api/external-publications/:id',
      { method: 'DELETE' },
    )
    await Promise.all([refetch(), refreshPlan()])
  } catch (error) {
    toast.add({ color: 'error', title: fetchErrorMessage(error, t('common.messages.operationFailed')) })
  } finally {
    removing.value = null
  }
}
</script>
