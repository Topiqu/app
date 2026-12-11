<template>
  <div
    ref="listOrigin"
    class="flex min-h-0 min-w-0 w-full flex-1 flex-col gap-4 p-px sm:overflow-hidden"
    data-article-table
    :data-search-query="globalFilter"
  >
    <div class="shrink-0 space-y-3 border-b border-default bg-default py-3" data-article-table-toolbar>
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
        <UFormField
          :label="$t('articles.searchPlaceholder')"
          :ui="{ label: 'sr-only' }"
          class="w-full min-w-0 sm:flex-1"
        >
          <UInput
            v-model="globalFilter"
            type="search"
            :placeholder="$t('articles.searchPlaceholder')"
            icon="mdi:magnify"
            class="w-full"
          />
        </UFormField>
        <UButton
          class="shrink-0"
          color="neutral"
          variant="soft"
          icon="mdi:filter-variant"
          :aria-expanded="filtersOpen"
          @click="filtersOpen = !filtersOpen"
        >
          {{ $t('common.labels.filters') }}
          <UBadge v-if="activeFilterCount" color="primary" variant="solid">{{ activeFilterCount }}</UBadge>
        </UButton>
        <UButton
          class="shrink-0"
          color="neutral"
          variant="soft"
          icon="mdi:tag-multiple-outline"
          @click="tagsOpen = true"
        >
          {{ $t('articles.tags.manageTags') }}
        </UButton>
        <div v-if="rows.length" class="shrink-0">
          <Exports :articles="rows" />
        </div>
      </div>
      <div
        v-show="filtersOpen"
        class="grid gap-3 overflow-y-auto overscroll-contain rounded-(--topiqu-surface-radius) border border-default p-4 sm:max-h-[min(22rem,calc(100dvh-8rem))] sm:grid-cols-2 lg:grid-cols-3"
      >
        <UFormField :label="$t('common.labels.status')"
          ><USelect v-model="statusFilter" :items="statusItems"
        /></UFormField>
        <UFormField :label="$t('common.labels.dateFrom')"><AppDateInput v-model="dateFrom" /></UFormField>
        <UFormField :label="$t('common.labels.dateTo')"><AppDateInput v-model="dateTo" /></UFormField>
        <UFormField :label="$t('common.labels.sortBy')"><USelect v-model="sortField" :items="sortItems" /></UFormField>
        <UFormField :label="$t('common.labels.order')"><USelect v-model="sortOrder" :items="orderItems" /></UFormField>
        <div class="flex items-end">
          <UButton color="neutral" variant="soft" icon="mdi:filter-remove-outline" @click="clearFilters">{{
            $t('common.actions.clear')
          }}</UButton>
        </div>
      </div>
    </div>

    <div
      v-if="firstDraftSlug && !filtered && !loadFailed"
      class="flex shrink-0 flex-wrap items-center gap-3 rounded-(--topiqu-surface-radius) border border-default bg-elevated/40 px-4 py-3"
    >
      <UButton icon="mdi:pencil-outline" @click="openEditor(firstDraftSlug)">
        {{ $t('common.setup.checklist.resumeDraft') }}
      </UButton>
      <p class="min-w-0 flex-1 text-sm text-muted">{{ $t('common.setup.checklist.resumeDescription') }}</p>
    </div>

    <UAlert
      v-if="loadFailed"
      color="error"
      icon="mdi:alert-circle-outline"
      :title="$t('common.messages.loadFailedTitle')"
      :description="$t('common.messages.loadFailedText')"
    >
      <template #actions>
        <UButton icon="mdi:refresh" color="error" variant="soft" @click="refetch()">
          {{ $t('common.messages.retry') }}
        </UButton>
      </template>
    </UAlert>

    <div
      v-else-if="isPending && !rows.length"
      class="space-y-3 rounded-(--topiqu-surface-radius) border border-default bg-default p-4"
      aria-busy="true"
      :aria-label="$t('common.loading')"
    >
      <div class="hidden grid-cols-[3.5rem_minmax(0,1fr)_8rem] gap-4 border-b border-default pb-4 sm:grid">
        <USkeleton class="h-4 w-10" />
        <USkeleton class="h-4 w-24" />
        <USkeleton class="h-4 w-20" />
      </div>
      <div v-for="index in 3" :key="index" class="flex items-center gap-4 py-2">
        <USkeleton class="size-14 shrink-0" />
        <div class="min-w-0 flex-1 space-y-2">
          <USkeleton class="h-4 w-3/4" />
          <USkeleton class="h-3 w-1/3" />
        </div>
        <USkeleton class="hidden h-9 w-32 sm:block" />
      </div>
    </div>

    <UEmpty
      v-else-if="!isPending && rows.length === 0 && filtered"
      icon="mdi:filter-remove-outline"
      :title="$t('articles.list.noMatchesTitle')"
      :description="$t('articles.list.noMatchesDescription')"
      :actions="[
        { label: $t('articles.home.clearFilters'), color: 'neutral', variant: 'outline', onClick: clearFilters },
      ]"
      data-articles-empty="filtered"
    />
    <UEmpty
      v-else-if="!isPending && rows.length === 0 && !articles?.total"
      icon="mdi:file-document-outline"
      :title="$t('articles.list.emptyTitle')"
      :description="$t('articles.list.emptyDescription')"
      :actions="emptyActions"
      data-articles-empty="none"
    >
      <template v-if="canGenerateAi && topics.length" #footer>
        <div class="w-full max-w-md text-left" data-articles-empty-topics>
          <p class="mb-2 text-sm font-medium text-highlighted">{{ $t('articles.list.websiteTopics') }}</p>
          <WebsiteImportTopics />
        </div>
      </template>
    </UEmpty>

    <div
      v-else
      class="hidden min-h-0 flex-1 overflow-auto rounded-(--topiqu-surface-radius) border border-default bg-default sm:block"
      :aria-busy="isPending"
    >
      <UTable
        :data="rows"
        :columns="columns"
        :loading="isPending"
        :ui="{
          root: 'overflow-visible',
          base: 'w-full min-w-[48rem] table-fixed',
          thead: 'sticky top-0 z-20 bg-default shadow-[0_1px_0_var(--ui-border)]',
          tr: 'border-b border-default',
        }"
      >
        <template #title-header>
          <UButton color="neutral" variant="ghost" :trailingIcon="sortIcon('title')" @click="toggleSort('title')">
            {{ $t('articles.columns.title') }}
          </UButton>
        </template>
        <template #status-header>
          <UButton color="neutral" variant="ghost" :trailingIcon="sortIcon('status')" @click="toggleSort('status')">
            {{ $t('articles.columns.status') }}
          </UButton>
        </template>
        <template #createdAt-header>
          <UButton
            color="neutral"
            variant="ghost"
            :trailingIcon="sortIcon('createdAt')"
            @click="toggleSort('createdAt')"
          >
            {{ $t('articles.columns.date') }}
          </UButton>
        </template>
        <template #imageUrl-cell="{ row }">
          <NuxtLink
            :to="articleUrl(row.original.slug, row.original.language)"
            class="block focus-visible:outline-offset-2"
          >
            <AppMedia
              :src="row.original.imageUrl"
              :alt="row.original.title"
              aspectRatio="1 / 1"
              sizes="56px"
              containerClass="size-14 rounded-md"
            />
          </NuxtLink>
        </template>
        <template #title-cell="{ row }">
          <NuxtLink
            :to="articleUrl(row.original.slug, row.original.language)"
            class="block min-w-0 max-w-full truncate"
            :title="row.original.title"
            :class="row.original.status === 'archived' ? 'text-muted line-through' : 'font-medium'"
          >
            {{ row.original.title }}
          </NuxtLink>
        </template>
        <template #status-cell="{ row }">
          <ArticleStatusCell :row="row" :pending="pendingStatusIds.has(row.original.id)" @update="debouncedSetStatus" />
        </template>
        <template #languages-cell="{ row }">
          <ArticleTranslationMenu
            :source="sourceLanguage(row.original)"
            :slug="row.original.slug"
            :translations="row.original.translations"
            :translating="translatingArticleId === row.original.id"
            :allowed="translationTargets"
            @translate="(language) => translateArticle(row.original, language)"
          />
        </template>
        <template #createdAt-cell="{ row }">{{ formatTime(row.original.createdAt, 'shortDatetime') }}</template>
        <template #actions-cell="{ row }">
          <div class="flex justify-end gap-1">
            <UTooltip :text="$t('articles.openArticle')">
              <UButton
                :to="articleUrl(row.original.slug, row.original.language)"
                icon="mdi:eye-outline"
                color="neutral"
                variant="ghost"
                square
                :aria-label="$t('articles.openArticle')"
              />
            </UTooltip>
            <UTooltip :text="row.original.status === 'archived' ? $t('articles.messages.archivedCannotEdit') : ''">
              <UButton
                icon="mdi:pencil"
                color="neutral"
                variant="ghost"
                :disabled="row.original.status === 'archived'"
                :aria-label="$t('common.actions.edit')"
                @click="openEditor(row.original.slug)"
              />
            </UTooltip>
            <UDropdownMenu :items="desktopActionItems(row.original)">
              <UButton
                icon="mdi:dots-vertical"
                color="neutral"
                variant="ghost"
                square
                :aria-label="$t('common.actions.more')"
              />
            </UDropdownMenu>
          </div>
        </template>
      </UTable>
    </div>

    <div v-if="rows.length" class="space-y-3 sm:hidden" :aria-busy="pendingStatusIds.size > 0">
      <UCard v-for="article in rows" :key="article.id">
        <div class="flex gap-3">
          <NuxtLink :to="articleUrl(article.slug, article.language)" class="block shrink-0">
            <AppMedia
              :src="article.imageUrl"
              :alt="article.title"
              aspectRatio="1 / 1"
              sizes="80px"
              containerClass="size-20 rounded-lg"
            />
          </NuxtLink>
          <div class="min-w-0 flex-1 space-y-2">
            <NuxtLink
              :to="articleUrl(article.slug, article.language)"
              class="line-clamp-2 font-semibold"
              :class="article.status === 'archived' ? 'line-through text-muted' : ''"
            >
              {{ article.title }}
            </NuxtLink>
            <ArticleStatusCell
              :row="{ original: article }"
              :pending="pendingStatusIds.has(article.id)"
              @update="debouncedSetStatus"
            />
            <ArticleTranslationMenu
              :source="sourceLanguage(article)"
              :slug="article.slug"
              :translations="article.translations"
              :translating="translatingArticleId === article.id"
              :allowed="translationTargets"
              @translate="(language) => translateArticle(article, language)"
            />
            <p class="text-xs text-muted">{{ formatTime(article.createdAt, 'shortDatetime') }}</p>
          </div>
          <div class="flex flex-col gap-1">
            <UButton
              :to="articleUrl(article.slug, article.language)"
              icon="mdi:eye-outline"
              color="neutral"
              variant="ghost"
              square
              :aria-label="$t('articles.openArticle')"
            />
            <UButton
              icon="mdi:pencil"
              color="neutral"
              variant="ghost"
              square
              :disabled="article.status === 'archived'"
              :aria-label="$t('common.actions.edit')"
              @click="openEditor(article.slug)"
            />
            <LazyArticleTag :articleId="article.id" hydrateOnInteraction>
              <UButton
                icon="mdi:tag-outline"
                color="neutral"
                variant="ghost"
                square
                :aria-label="$t('articles.tags.title')"
              />
            </LazyArticleTag>
            <UDropdownMenu :items="mobileActionItems(article)">
              <UButton
                icon="mdi:dots-vertical"
                color="neutral"
                variant="ghost"
                square
                :aria-label="$t('common.actions.more')"
              />
            </UDropdownMenu>
          </div>
        </div>
      </UCard>
    </div>

    <div v-if="totalPages > 1" class="flex shrink-0 justify-center pb-2">
      <UPagination
        :page="page"
        :total="totalPages"
        :itemsPerPage="1"
        color="neutral"
        variant="outline"
        activeColor="primary"
        activeVariant="solid"
        showEdges
        @update:page="setPage"
      />
    </div>
  </div>
  <LazyArticleTag
    v-if="tagTargetId"
    :key="tagTargetId"
    v-model="tagOpen"
    :articleId="tagTargetId"
    hydrateOnInteraction
  />
</template>

<script setup lang="ts">
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { ArticleStatus } from '~~/generated/zenstack/models'

const router = useRouter()
const route = useRoute()
const toast = useToast()
const { invalidateArticleLists, invalidateArticlesAndStats } = useCacheInvalidation()
const queryCache = useQueryCache()
const confirm = useConfirm()
const tagsOpen = useState('dashboard-tags-open', () => false)
const localePath = useLocalePath()
const { data: clientSite } = await useClientSiteStatus()
const sourceLanguage = (article: ArticleWithDetails): Language => article.language ?? clientSite.value?.language ?? 'en'
const translationTargets = computed<Language[]>(() =>
  clientSite.value ? [clientSite.value.language, ...(clientSite.value.translationLanguages ?? [])] : [],
)
const requestUrl = useRequestURL()
const articleUrl = (slug: string, language?: Language) =>
  publicationUrl(
    clientSite.value,
    localePath({ name: 'clanky-slug', params: { slug } }, language ?? clientSite.value?.language),
    requestUrl,
  )
const { formatTime } = useTime()
const requestFetch = useRequestFetch()
const translatingArticleId = shallowRef<string | null>(null)
let disposed = false
const listOrigin = useTemplateRef<HTMLElement>('listOrigin')

const translateArticle = async (article: ArticleWithDetails, language: Language) => {
  if (disposed || translatingArticleId.value) return
  const id = article.id
  const translation = article.translations?.find((row) => row.language === language)
  const body = {
    language,
    replace: !!translation,
    expectedUpdatedAt: translationVersion(translation),
    background: true,
  }
  translatingArticleId.value = id
  try {
    await $fetch<unknown, '/api/articles/:id/translate'>(
      `/api/articles/${id}/translate` as '/api/articles/:id/translate',
      {
        method: 'POST',
        body,
      },
    )
  } catch (error: unknown) {
    if (!disposed) toast.add({ color: 'error', title: fetchErrorMessage(error, $t('common.messages.operationFailed')) })
    if (!disposed) translatingArticleId.value = null
    return
  }
  try {
    await invalidateArticleLists()
  } catch {
    console.warn('[ArticleTable] Could not refresh translated article data.')
  } finally {
    if (!disposed) {
      translatingArticleId.value = null
      toast.add({
        color: 'info',
        title: $t('articles.editor.translationStarted'),
        description: $t('articles.editor.backgroundTasksHelp'),
      })
    }
  }
}

// The editor resolves an article by its source slug, not its id — see `GET /api/articles/[id]`.
const openEditor = (slug: string) => router.push(localePath({ name: 'admin-editor-id', params: { id: slug } }))

const page = shallowRef(Number(route.query.page) || 1)
const limit = 20
const globalFilter = shallowRef((route.query.query as string) || '')
const statusFilter = shallowRef((route.query.status as string) || 'all')
const dateFrom = shallowRef((route.query.dateFrom as string) || '')
const dateTo = shallowRef((route.query.dateTo as string) || '')
const sortField = shallowRef((route.query.sort as string) || 'createdAt')
const sortOrder = shallowRef((route.query.order as string) || 'desc')
const filtersOpen = shallowRef(statusFilter.value !== 'all' || Boolean(dateFrom.value) || Boolean(dateTo.value))
const tagOpen = shallowRef(false)
const tagTargetId = shallowRef('')
const debouncedFilter = refDebounced(globalFilter, 400)
const statusItems = computed(() => [
  { label: $t('common.labels.all'), value: 'all' },
  { label: $t('articles.status.draft'), value: 'draft' },
  { label: $t('articles.status.published'), value: 'published' },
  { label: $t('articles.status.archived'), value: 'archived' },
])
const sortItems = computed(() => [
  { label: $t('articles.columns.title'), value: 'title' },
  { label: $t('articles.columns.status'), value: 'status' },
  { label: $t('articles.columns.date'), value: 'createdAt' },
])
const orderItems = computed(() => [
  { label: $t('common.sortOptions.newest'), value: 'desc' },
  { label: $t('common.sortOptions.oldest'), value: 'asc' },
])
const listQuery = computed(() => ({
  page: page.value,
  limit,
  ...(debouncedFilter.value ? { query: debouncedFilter.value } : {}),
  ...(statusFilter.value !== 'all' ? { status: statusFilter.value } : {}),
  ...(dateFrom.value ? { dateFrom: dateFrom.value } : {}),
  ...(dateTo.value ? { dateTo: dateTo.value } : {}),
  sort: sortField.value,
  order: sortOrder.value,
}))

const {
  data: articles,
  isPending,
  error,
  refetch,
} = useQuery({
  key: () => ['articles', 'list', listQuery.value],
  query: () =>
    requestFetch<{ data: ArticleWithDetails[]; total: number }, '/api/articles/search'>('/api/articles/search', {
      query: listQuery.value,
    }),
  placeholderData: (previous) => previous,
})

const optimisticStatuses = shallowRef<Record<string, ArticleStatus>>({})
const pendingStatusIds = shallowRef(new Set<string>())
const optimisticStatus = useOptimisticStatus()
const rows = computed(() =>
  (articles.value?.data ?? []).map((article) =>
    optimisticStatuses.value[article.id]
      ? { ...article, status: optimisticStatuses.value[article.id] as ArticleStatus }
      : article,
  ),
)
const totalPages = computed(() => Math.ceil((articles.value?.total ?? 0) / limit))
const visibility = useDocumentVisibility()
const { pause: pauseTranslations, resume: resumeTranslations } = useIntervalFn(() => refetch(), 3000, {
  immediate: false,
})
watch(
  () =>
    visibility.value === 'visible' &&
    rows.value.some((article) =>
      article.translations?.some(
        (translation) => translation.translationStartedAt || ['PENDING', 'TRANSLATING'].includes(translation.status),
      ),
    ),
  (running) => (running ? resumeTranslations() : pauseTranslations()),
  { immediate: true },
)
const loadFailed = computed(() => !!error.value && rows.value.length === 0)
const activeFilterCount = computed(
  () => [statusFilter.value !== 'all', dateFrom.value, dateTo.value].filter(Boolean).length,
)
const filtered = computed(() => !!globalFilter.value.trim() || activeFilterCount.value > 0)
const can = useTenantScope()
const firstDraftSlug = computed(() =>
  can('ARTICLE_WRITE') && clientSite.value?.setup?.hasPublishedArticle === false
    ? rows.value.find(
        (row) => row.slug === clientSite.value?.setup?.draftArticleSlug && row.status === 'draft' && !row.releaseAt,
      )?.slug
    : null,
)
const canGenerateAi = computed(
  () =>
    can('ARTICLE_WRITE') &&
    can('AI_USE') &&
    hasAiPlan(clientSite.value?.plan) &&
    Number(clientSite.value?.articlesRemaining ?? 0) >= articleCreditCost(clientSite.value?.articleQuality),
)
const topics = useWebsiteTopics()
const emptyActions = computed(() => {
  if (!can('ARTICLE_WRITE')) return []
  const editor = (query?: Record<string, string>) =>
    localePath({ name: 'admin-editor-id', params: { id: 'new' }, query })
  const ai = canGenerateAi.value
  return [
    ...(ai ? [{ label: $t('articles.empty.owner.aiCta'), icon: 'mdi:auto-fix', to: editor({ ai: '1' }) }] : []),
    {
      label: $t(ai ? 'articles.empty.owner.writeSelfCta' : 'articles.empty.owner.writeCta'),
      icon: 'mdi:pencil-outline',
      color: 'neutral' as const,
      variant: 'outline' as const,
      to: editor(),
    },
  ]
})
const columns = computed<TableColumn<ArticleWithDetails>[]>(() => [
  {
    accessorKey: 'imageUrl',
    header: $t('articles.columns.imageUrl'),
    enableSorting: false,
    meta: {
      class: {
        th: 'hidden w-20 lg:table-cell',
        td: 'hidden w-20 lg:table-cell',
      },
    },
  },
  {
    accessorKey: 'title',
    header: $t('articles.columns.title'),
    meta: {
      class: {
        th: 'w-auto overflow-hidden',
        td: 'min-w-0 max-w-0 overflow-hidden',
      },
    },
  },
  {
    accessorKey: 'status',
    header: $t('articles.columns.status'),
    meta: { class: { th: 'w-52', td: 'w-52 overflow-hidden' } },
  },
  {
    id: 'languages',
    header: $t('articles.translations.languageTabs'),
    meta: {
      class: {
        th: 'hidden w-28 lg:table-cell',
        td: 'hidden w-28 lg:table-cell',
      },
    },
  },
  {
    accessorKey: 'createdAt',
    header: $t('articles.columns.date'),
    meta: {
      class: {
        th: 'hidden w-48 xl:table-cell',
        td: 'hidden w-48 whitespace-nowrap xl:table-cell',
      },
    },
  },
  {
    id: 'actions',
    header: $t('articles.columns.actions'),
    meta: { class: { th: 'w-32', td: 'w-32' } },
  },
])

const toggleSort = (field: 'title' | 'status' | 'createdAt') => {
  if (sortField.value === field) sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc'
  else {
    sortField.value = field
    sortOrder.value = 'asc'
  }
}
const sortIcon = (field: string) =>
  sortField.value === field
    ? sortOrder.value === 'asc'
      ? 'mdi:arrow-up'
      : 'mdi:arrow-down'
    : 'mdi:unfold-more-horizontal'

const setPage = (nextPage: number) => {
  page.value = Math.min(Math.max(nextPage, 1), Math.max(totalPages.value, 1))
  router.push({ query: { ...listQuery.value, limit: undefined } })
  nextTick(() =>
    listOrigin.value?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    }),
  )
}

const syncUrl = () => {
  page.value = 1
  router.replace({
    query: {
      ...(globalFilter.value ? { query: globalFilter.value } : {}),
      ...(statusFilter.value !== 'all' ? { status: statusFilter.value } : {}),
      ...(dateFrom.value ? { dateFrom: dateFrom.value } : {}),
      ...(dateTo.value ? { dateTo: dateTo.value } : {}),
      sort: sortField.value,
      order: sortOrder.value,
    },
  })
}
const syncTextUrl = useDebounceFn(syncUrl, 400)
onScopeDispose(() => {
  disposed = true
  syncTextUrl.cancel()
})
watch(globalFilter, syncTextUrl)
watch([statusFilter, dateFrom, dateTo, sortField, sortOrder], syncUrl)

const clearFilters = () => {
  globalFilter.value = ''
  statusFilter.value = 'all'
  dateFrom.value = ''
  dateTo.value = ''
  sortField.value = 'createdAt'
  sortOrder.value = 'desc'
}

const setStatus = async ({ id, status }: { id: string; status: ArticleStatus }) => {
  if (disposed || pendingStatusIds.value.has(id)) return
  const previous = rows.value.find((article) => article.id === id)?.status
  if (!previous || previous === status || !['draft', 'published', 'archived'].includes(status)) return
  optimisticStatuses.value = { ...optimisticStatuses.value, [id]: status }
  pendingStatusIds.value = new Set([...pendingStatusIds.value, id])
  const sequence = optimisticStatus.saving()
  const queryKey = ['articles', 'list', listQuery.value] as const
  let committed = false

  try {
    await $fetch<unknown, '/api/articles/:id'>(`/api/articles/${id}` as `/api/articles/:id`, {
      method: 'PATCH',
      body: { status },
    })
    committed = true
    const cached = queryCache.getQueryData<{ data: ArticleWithDetails[]; total: number }>(queryKey)
    if (cached)
      queryCache.setQueryData(queryKey, {
        ...cached,
        data: cached.data.map((article) => (article.id === id ? { ...article, status } : article)),
      })
    if (!disposed)
      toast.add({
        color: 'success',
        title: $t('articles.status.changeSuccess', [$t(`articles.status.${status}`)]),
        description: rows.value.find((article) => article.id === id)?.title,
      })
    await invalidateArticleLists()
    optimisticStatus.saved(sequence)
  } catch (error: unknown) {
    if (committed) {
      optimisticStatus.saved(sequence)
      console.warn('[ArticleTable] Could not refresh saved article data.')
    } else if (!disposed) {
      optimisticStatuses.value = { ...optimisticStatuses.value, [id]: previous }
      optimisticStatus.reverted(sequence)
      toast.add({
        color: 'error',
        title: fetchErrorMessage(error, $t('articles.messages.statusChangeFailed')),
      })
    } else optimisticStatus.reverted(sequence)
  } finally {
    if (!disposed) {
      const { [id]: _finished, ...rest } = optimisticStatuses.value
      optimisticStatuses.value = rest
      const nextPending = new Set(pendingStatusIds.value)
      nextPending.delete(id)
      pendingStatusIds.value = nextPending
    }
  }
}

const debouncedSetStatus = (id: string, status: ArticleStatus) => void setStatus({ id, status })
const { mutate: deleteArticle, isLoading: isDeleting } = useMutation({
  mutation: async (id: string) =>
    $fetch<unknown, '/api/articles/:id'>(`/api/articles/${id}` as '/api/articles/:id', { method: 'DELETE' }),
  onSuccess: () =>
    toast.add({
      color: 'success',
      title: $t('articles.messages.deleteSuccess'),
    }),
  onError: (error: unknown) =>
    toast.add({
      color: 'error',
      title: fetchErrorMessage(error, $t('articles.messages.deleteFailed')),
    }),
  onSettled: invalidateArticlesAndStats,
})

async function del(id: string) {
  const confirmed = await confirm({
    title: $t('common.messages.deleteConfirmTitle'),
    message: $t('common.messages.deleteConfirmText'),
    icon: 'mdi:alert-outline',
    confirmText: $t('common.actions.delete'),
    cancelText: $t('common.messages.deleteCancel'),
    variant: 'danger',
  })
  if (confirmed && !isDeleting.value) deleteArticle(id)
}

const { exportJson, exportCsv, exportPdf } = useExport()
const { copyHtml } = useCopyArticleHtml()
const exportItems = (article: ArticleWithDetails): DropdownMenuItem[][] => [
  [
    {
      label: $t('articles.export.html.copy'),
      icon: 'mdi:language-html5',
      onSelect: () => copyHtml(article.id),
    },
    {
      label: $t('articles.export.title.json'),
      icon: 'mdi:code-json',
      onSelect: () => exportJson(article),
    },
    {
      label: $t('articles.export.title.csv'),
      icon: 'mdi:file-delimited',
      onSelect: () => exportCsv(article),
    },
    {
      label: $t('articles.export.title.pdf'),
      icon: 'mdi:file-pdf-box',
      onSelect: () => exportPdf(article),
    },
  ],
]

const desktopActionItems = (article: ArticleWithDetails): DropdownMenuItem[][] => [
  [
    {
      label: $t('articles.tags.title'),
      icon: 'mdi:tag-outline',
      onSelect: () => {
        tagTargetId.value = article.id
        tagOpen.value = true
      },
    },
  ],
  ...(article.status === 'archived' ? [] : exportItems(article)),
  [
    {
      label: $t('common.actions.delete'),
      icon: 'mdi:delete',
      color: 'error',
      onSelect: () => del(article.id),
    },
  ],
]

const mobileActionItems = (article: ArticleWithDetails): DropdownMenuItem[][] => [
  [
    {
      label: $t('common.actions.delete'),
      icon: 'mdi:delete',
      color: 'error',
      onSelect: () => del(article.id),
    },
  ],
  ...(article.status === 'archived' ? [] : exportItems(article)),
]
</script>
