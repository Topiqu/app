<template>
  <UModal
    v-model:open="open"
    :title="$t('knowledge.addTitle')"
    :dismissible="!saving"
    :close="!saving"
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #body>
      <form id="knowledge-add" class="flex flex-col gap-4" @submit.prevent="submit">
        <UTabs v-model="kind" :items="kindTabs" :content="false" class="w-full" />

        <template v-if="kind === 'NOTE'">
          <UFormField :label="$t('knowledge.fields.title')" required>
            <UInput v-model="form.title" class="w-full" maxlength="200" required />
          </UFormField>
          <UFormField :label="$t('knowledge.fields.content')" required>
            <UTextarea v-model="form.text" class="w-full" :rows="8" autoresize :maxrows="16" required />
          </UFormField>
        </template>
        <template v-else-if="kind === 'FILE'">
          <UFileUpload
            v-model="file"
            accept=".pdf,.docx,.txt,.md"
            icon="mdi:file-upload-outline"
            :label="$t('knowledge.fields.file')"
            :aria-label="$t('knowledge.fields.file')"
            :description="$t('knowledge.fields.fileHint', { size: maxSize })"
            layout="list"
            position="inside"
            class="min-h-36 w-full"
          />
        </template>
        <template v-else-if="kind === 'FEED'">
          <UFormField :label="$t('knowledge.feed.url')" :hint="$t('knowledge.feed.urlHint')" required>
            <UInput
              v-model="form.url"
              type="text"
              inputmode="url"
              class="w-full"
              placeholder="https://"
              required
              :disabled="saving"
              @blur="form.url = normalizeSourceUrl(form.url)"
            />
          </UFormField>
          <details class="group -mt-2 text-sm">
            <summary
              class="inline-flex cursor-pointer list-none items-center gap-1 text-muted hover:text-highlighted [&::-webkit-details-marker]:hidden"
            >
              <UIcon name="mdi:help-circle-outline" class="size-4" aria-hidden="true" />
              {{ $t('knowledge.feed.where') }}
            </summary>
            <ul class="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted">
              <li>{{ $t('knowledge.feed.whereBuiltIn') }}</li>
              <li>{{ $t('knowledge.feed.wherePlugin') }}</li>
            </ul>
          </details>
          <div class="grid gap-4 sm:grid-cols-2">
            <UFormField :label="$t('knowledge.feed.language')" :help="$t('knowledge.feed.languageHint')" required>
              <USelect v-model="form.language" :items="contentLanguages" class="w-full">
                <template #leading><LanguageFlag :language="form.language" /></template>
                <template #item-leading="{ item }"><LanguageFlag :language="item.value" /></template>
              </USelect>
            </UFormField>
            <UFormField :label="$t('knowledge.feed.currency')" :help="$t('knowledge.feed.currencyHint')" required>
              <USelectMenu v-model="form.currency" :items="[...KNOWLEDGE_CURRENCIES]" class="w-full" />
            </UFormField>
          </div>
          <p v-if="feedPreview" class="flex items-start gap-2 text-sm" aria-live="polite">
            <UIcon name="mdi:check-circle" class="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            <span class="min-w-0">
              <span class="font-semibold text-highlighted">{{ $t('knowledge.products', feedPreview.found) }}</span>
              <span v-if="feedPreview.sample.length" class="text-muted"> · {{ feedPreview.sample.join(', ') }}</span>
              <span v-if="feedPreview.fits < feedPreview.found" class="block text-xs text-muted">
                {{ $t('knowledge.feed.planLimit', { count: feedPreview.fits }) }}
              </span>
            </span>
          </p>
        </template>
        <template v-else>
          <UFormField
            v-if="webScope === 'LIST'"
            :label="$t('knowledge.fields.urls')"
            :help="$t('knowledge.fields.urlsHint', { count: KNOWLEDGE_LIMITS.maxSitemapPages })"
            required
          >
            <UTextarea
              v-model="form.urls"
              class="w-full"
              :rows="6"
              autoresize
              :maxrows="14"
              placeholder="https://"
              required
              :disabled="saving"
            />
          </UFormField>
          <UFormField v-else :label="$t('knowledge.fields.url')" required>
            <UInput
              v-model="form.url"
              type="text"
              inputmode="url"
              class="w-full"
              placeholder="https://"
              required
              :disabled="saving"
              @blur="form.url = normalizeSourceUrl(form.url)"
            />
          </UFormField>
          <URadioGroup
            v-model="webScope"
            :legend="$t('knowledge.web.scope')"
            :items="webScopeItems"
            :ui="{ legend: 'mb-2 font-medium' }"
          />
          <p v-if="webScope === 'SITE'" class="-mt-2 pl-6 text-sm text-muted">
            {{ $t('knowledge.web.siteHint', { count: KNOWLEDGE_LIMITS.maxSitemapPages }) }}
          </p>
          <template v-if="webScope === 'SITE'">
            <div
              v-if="discovered"
              class="rounded-md border border-default bg-elevated/40 p-3 text-sm"
              aria-live="polite"
            >
              <dl class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
                <dt class="text-muted">{{ $t('knowledge.sitemap.found') }}</dt>
                <dd class="text-right font-semibold tabular-nums">{{ discovered.found }}</dd>
                <dt class="text-muted">{{ $t('knowledge.sitemap.existing') }}</dt>
                <dd class="text-right font-semibold tabular-nums">{{ discovered.existing }}</dd>
                <dt class="text-muted">{{ $t('knowledge.sitemap.offered') }}</dt>
                <dd class="text-right font-semibold tabular-nums text-highlighted">{{ discovered.urls.length }}</dd>
              </dl>
              <p v-if="sitemapCapNote" class="mt-2 text-xs text-muted">{{ sitemapCapNote }}</p>
            </div>
          </template>
          <p v-if="webScope === 'LIST' && listedUrls.length < pastedUrls.length" class="-mt-2 text-sm text-muted">
            {{ $t('knowledge.sitemap.cappedByBatch', { count: KNOWLEDGE_LIMITS.maxSitemapPages }) }}
          </p>
          <div v-if="progress" class="flex flex-col gap-1.5" aria-live="polite">
            <UProgress :modelValue="progress.done" :max="progress.total" />
            <p class="text-xs text-muted">{{ $t('knowledge.sitemapProgress', progress) }}</p>
          </div>
        </template>

        <AddSourceSettings
          v-if="kind !== 'FEED'"
          v-model:title="form.title"
          v-model:validAsOf="form.validAsOf"
          v-model:isPublic="form.isPublic"
          v-model:publicUrl="form.publicUrl"
          :kind="kind"
          :today="today"
          :showTitle="kind === 'FILE' || (kind === 'URL' && webScope === 'PAGE')"
        />
      </form>
    </template>
    <template #footer>
      <div class="flex w-full flex-col gap-3 sm:flex-row sm:items-center">
        <AddSourceConsent
          v-model:confirmed="form.confirmed"
          :isPublic="form.isPublic || kind === 'FEED'"
          class="sm:flex-1"
        />
        <div class="flex justify-end gap-2">
          <UButton color="neutral" variant="ghost" :disabled="saving" @click="open = false">{{
            $t('knowledge.cancel')
          }}</UButton>
          <UButton
            type="submit"
            form="knowledge-add"
            :loading="saving"
            :disabled="!form.confirmed || (kind === 'FILE' && !file)"
          >
            {{ submitLabel }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { InternalApi } from 'nitropack'

import AddSourceConsent from './AddSourceConsent.vue'
import AddSourceSettings from './AddSourceSettings.vue'

const props = defineProps<{ initialUrl?: string | null; feeds?: boolean }>()
const emit = defineEmits<{ created: [] }>()
const open = defineModel<boolean>('open', { default: false })
const { t } = useI18n()
const toast = useToast()
const clientSite = await useClientSite()

type Kind = 'NOTE' | 'FILE' | 'URL' | 'FEED'
const kind = shallowRef<Kind>('NOTE')
const webScope = shallowRef<'PAGE' | 'SITE' | 'LIST'>('PAGE')
const kindTabs = computed(() =>
  (['NOTE', 'FILE', 'URL', 'FEED'] as const)
    .filter((value) => value !== 'FEED' || props.feeds)
    .map((value) => ({ value, label: t(`knowledge.addKinds.${value}`) })),
)
// Only a starting point: Heureka feeds state no currency, so the author confirms it.
const DEFAULT_CURRENCIES: Record<Language, string> = {
  cs: 'CZK',
  de: 'EUR',
  fr: 'EUR',
  en: 'USD',
  es: 'EUR',
  it: 'EUR',
  pl: 'PLN',
  sk: 'EUR',
  nl: 'EUR',
  pt: 'EUR',
}
const tenantLanguage: Language = isLanguage(clientSite?.language) ? clientSite.language : 'en'
const webScopeItems = computed(() => [
  { value: 'PAGE', label: t('knowledge.web.page') },
  { value: 'SITE', label: t('knowledge.web.site') },
  { value: 'LIST', label: t('knowledge.web.list') },
])
const progress = shallowRef<{ done: number; total: number } | null>(null)
type Discovery = { urls: string[]; found: number; existing: number; quotaLeft: number }
const discovered = shallowRef<Discovery | null>(null)
type FeedPreview = { found: number; fits: number; sample: string[] }
const feedPreview = shallowRef<FeedPreview | null>(null)
const file = shallowRef<File | null>(null)
const saving = shallowRef(false)
const blank = () => ({
  title: '',
  text: '',
  url: '',
  urls: '',
  publicUrl: '',
  validAsOf: '',
  isPublic: false,
  confirmed: false,
  language: tenantLanguage,
  currency: DEFAULT_CURRENCIES[tenantLanguage],
})
const today = new Date().toISOString().slice(0, 10)
const form = reactive(blank())
const maxSize = `${KNOWLEDGE_LIMITS.maxFileBytes / 1024 / 1024} MB`

watch(
  open,
  (value) => {
    if (value) {
      // An empty string opens the whole-website import for an address the user types.
      if (props.initialUrl != null) {
        kind.value = 'URL'
        webScope.value = 'SITE'
        form.url = props.initialUrl.replace(/^http:/i, 'https:')
      }
      return
    }
    Object.assign(form, blank())
    file.value = null
    kind.value = 'NOTE'
    webScope.value = 'PAGE'
    progress.value = null
  },
  { immediate: true },
)
watch([open, kind, webScope, () => form.url], () => {
  discovered.value = null
  feedPreview.value = null
})

// The offer is capped, so say why it is smaller than the sitemap: otherwise 50 of 392 reads as
// a 50-page sitemap.
const sitemapCapNote = computed(() => {
  const found = discovered.value
  if (!found || found.urls.length >= found.found - found.existing) return null
  return found.quotaLeft < KNOWLEDGE_LIMITS.maxSitemapPages
    ? t('knowledge.sitemap.cappedByQuota', { count: found.quotaLeft })
    : t('knowledge.sitemap.cappedByBatch', { count: KNOWLEDGE_LIMITS.maxSitemapPages })
})
const pastedUrls = computed(() => [...new Set(form.urls.split(/\s+/).map(normalizeSourceUrl).filter(Boolean))])
const listedUrls = computed(() => pastedUrls.value.slice(0, KNOWLEDGE_LIMITS.maxSitemapPages))

const submitLabel = computed(() => {
  if (kind.value === 'FEED') return feedPreview.value ? t('knowledge.add') : t('knowledge.feed.verify')
  if (kind.value === 'URL' && webScope.value === 'LIST')
    return t('knowledge.sitemap.import', { count: listedUrls.value.length })
  if (kind.value !== 'URL' || webScope.value !== 'SITE') return t('knowledge.add')
  return discovered.value?.urls.length
    ? t('knowledge.sitemap.import', { count: discovered.value.urls.length })
    : t('knowledge.sitemap.discover')
})

const errorMessage = (cause: any) => {
  const code = cause?.data?.data?.code
  return code === 'KNOWLEDGE_DUPLICATE'
    ? t('knowledge.errors.duplicate')
    : code === 'KNOWLEDGE_QUOTA'
      ? t('knowledge.errors.quota')
      : fetchErrorMessage(cause, t('knowledge.actionError'))
}

const pageForm = (url: string) => {
  const body = new FormData()
  body.set('kind', 'URL')
  body.set('url', url)
  body.set('isPublic', String(form.isPublic))
  body.set('confirmed', String(form.confirmed))
  if (form.validAsOf) body.set('validAsOf', form.validAsOf)
  return body
}

const normalizeSourceUrl = (value: string) => {
  const url = value.trim()
  if (!url || /^[a-z][a-z\d+.-]*:/i.test(url)) return url
  return url.startsWith('//') ? `https:${url}` : `https://${url}`
}

const discoverSitemap = () =>
  $fetch<InternalApi['/api/knowledge/sitemap']['post'], '/api/knowledge/sitemap'>('/api/knowledge/sitemap', {
    method: 'POST',
    body: { url: normalizeSourceUrl(form.url) },
  })

// Pages go through the regular URL endpoint two at a time, gentle on the site and on the
// per-tenant rate limit; a full quota or the rate limit ends the import early.
const importPages = async (urls: string[]) => {
  const queue = [...urls]
  let added = 0
  let stopped = false
  progress.value = { done: 0, total: urls.length }
  const worker = async () => {
    while (queue.length && !stopped) {
      try {
        await $fetch<unknown, '/api/knowledge'>('/api/knowledge', { method: 'POST', body: pageForm(queue.shift()!) })
        added += 1
      } catch (cause: any) {
        if (cause?.data?.data?.code === 'KNOWLEDGE_QUOTA' || cause?.statusCode === 429) stopped = true
      }
      progress.value = { done: progress.value!.done + 1, total: urls.length }
    }
  }
  await Promise.all([worker(), worker()])
  toast.add({ color: 'success', title: t('knowledge.sitemapImported', { added, skipped: urls.length - added }) })
  open.value = false
  emit('created')
}

const submit = async () => {
  if (saving.value || !form.confirmed) return
  if (kind.value === 'URL' && webScope.value === 'LIST') {
    if (!listedUrls.value.length) return
    saving.value = true
    try {
      await importPages(listedUrls.value)
    } finally {
      saving.value = false
    }
    return
  }
  if (kind.value === 'URL' && webScope.value === 'SITE') {
    saving.value = true
    try {
      if (discovered.value?.urls.length) await importPages(discovered.value.urls)
      else {
        const found = await discoverSitemap()
        discovered.value = found
        if (!found.urls.length) toast.add({ color: 'error', title: t('knowledge.errors.sitemapEmpty') })
      }
    } catch (cause: any) {
      toast.add({ color: 'error', title: errorMessage(cause) })
    } finally {
      saving.value = false
    }
    return
  }
  // A feed is checked first, so a wrong link fails here rather than later in the list.
  if (kind.value === 'FEED' && !feedPreview.value) {
    saving.value = true
    try {
      feedPreview.value = await $fetch<FeedPreview, '/api/knowledge/feed'>('/api/knowledge/feed', {
        method: 'POST',
        body: { url: normalizeSourceUrl(form.url), currency: form.currency },
      })
    } catch (cause: any) {
      toast.add({ color: 'error', title: errorMessage(cause) })
    } finally {
      saving.value = false
    }
    return
  }
  const body = new FormData()
  body.set('kind', kind.value)
  body.set('isPublic', String(form.isPublic))
  body.set('confirmed', String(form.confirmed))
  if (form.title.trim()) body.set('title', form.title.trim())
  if (form.validAsOf) body.set('validAsOf', form.validAsOf)
  if (kind.value === 'NOTE') body.set('text', form.text)
  if (kind.value === 'URL' || kind.value === 'FEED') body.set('url', normalizeSourceUrl(form.url))
  if (kind.value === 'FEED') {
    body.set('language', form.language)
    body.set('currency', form.currency)
  }
  if (kind.value === 'FILE' && file.value) body.set('file', file.value)
  if (form.isPublic && kind.value !== 'URL') body.set('publicUrl', form.publicUrl.trim())

  saving.value = true
  try {
    await $fetch<unknown, '/api/knowledge'>('/api/knowledge', { method: 'POST', body })
    toast.add({ color: 'success', title: t('knowledge.added') })
    open.value = false
    emit('created')
  } catch (cause: any) {
    toast.add({ color: 'error', title: errorMessage(cause) })
  } finally {
    saving.value = false
  }
}
</script>
