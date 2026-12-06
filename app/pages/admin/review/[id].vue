<template>
  <div class="mx-auto w-full min-w-0 max-w-4xl space-y-6 px-4 py-6 sm:px-6">
    <header>
      <UButton
        v-if="review?.canEdit && review.article"
        :to="localePath({ name: 'admin-editor-id', params: { id: review.article.slug } })"
        color="neutral"
        variant="ghost"
        icon="mdi:arrow-left"
        class="mb-3"
      >
        {{ $t('common.actions.edit') }}
      </UButton>
      <h1 class="text-2xl font-bold tracking-tight text-highlighted">{{ $t('articles.approval.title') }}</h1>
      <p class="mt-1 text-sm text-muted">{{ $t('articles.approval.description') }}</p>
    </header>
    <USkeleton v-if="pending" class="h-48 w-full" :aria-label="$t('common.loading')" />
    <UAlert v-else-if="error || !review" color="error" :title="$t('common.messages.loadFailedTitle')" />
    <template v-else>
      <section class="space-y-3 rounded-(--topiqu-surface-radius) border border-default p-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-sm font-medium text-highlighted">{{ $t(`articles.approval.status.${review.state}`) }}</p>
            <p v-if="review.request" class="text-xs text-muted">
              {{ $t('articles.approval.revision', { version: review.request.editVersion }) }}
            </p>
          </div>
          <UButton
            v-if="review.canRequest"
            icon="mdi:clipboard-check-outline"
            :loading="busy"
            @click="decide('request')"
          >
            {{ $t('articles.approval.request') }}
          </UButton>
          <UButton
            v-else-if="review.state === 'PENDING' && !review.canDecide"
            color="neutral"
            variant="outline"
            icon="mdi:content-copy"
            @click="copyLink"
          >
            {{ $t(copied ? 'articles.approval.copied' : 'articles.approval.copyLink') }}
          </UButton>
        </div>
        <p v-if="review.request?.note" class="whitespace-pre-wrap rounded-md bg-elevated p-3 text-sm">
          {{ review.request.note }}
        </p>
        <div v-if="review.canDecide" class="space-y-2">
          <UFormField :label="$t('articles.approval.note')">
            <UTextarea v-model="note" :maxlength="2000" :rows="3" class="w-full" />
          </UFormField>
          <div class="flex flex-wrap gap-2">
            <UButton icon="mdi:check" :loading="busy" @click="decide('approve')">{{
              $t('articles.approval.approve')
            }}</UButton>
            <UButton color="neutral" variant="outline" :disabled="!note.trim() || busy" @click="decide('return')">
              {{ $t('articles.approval.return') }}
            </UButton>
          </div>
        </div>
      </section>
      <article
        v-if="review.article"
        class="space-y-5 rounded-(--topiqu-surface-radius) border border-default bg-default p-5 sm:p-8"
      >
        <h2 class="text-3xl font-bold tracking-tight text-highlighted">{{ review.article.title }}</h2>
        <p v-if="review.article.excerpt" class="text-lg leading-relaxed">{{ review.article.excerpt }}</p>
        <AppMedia
          v-if="review.article.imageUrl"
          :src="review.article.imageUrl"
          :alt="review.article.title"
          aspectRatio="16 / 9"
          sizes="800px"
          containerClass="rounded-md"
        />
        <ArticleSummary :answer="review.article.answer" :takeaways="review.article.keyTakeaways" />
        <div class="article-content" :class="ARTICLE_PROSE_CLASS">
          <ArticleParsed :articleId="review.article.id" :blocks="review.article.blocks" readOnly />
        </div>
        <ArticleFaq :entries="faq" />
        <ul v-if="review.article.sources.length" class="space-y-1 border-t border-default pt-4">
          <li v-for="source in review.article.sources" :key="source">
            <a
              :href="source"
              target="_blank"
              rel="noopener noreferrer"
              class="break-all text-sm text-primary hover:underline"
              >{{ source }}</a
            >
          </li>
        </ul>
      </article>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { InternalApi } from 'nitropack'
definePageMeta({ middleware: 'admin', shell: 'product', dashboardSidebar: false })
const { t } = useI18n()
useSeoMeta({ title: () => t('articles.approval.title'), robots: 'noindex, nofollow' })
const route = useRoute()
const localePath = useLocalePath()
const toast = useToast()
const confirm = useConfirm()
const { copy, copied } = useClipboard({ legacy: true })
const id = computed(() => String(route.params.id))
const {
  data: review,
  pending,
  error,
  refresh,
} = await useFetch<InternalApi['/api/articles/:id/approval']['get']>(() => `/api/articles/${id.value}/approval`)
const faq = computed(() => readFaq(review.value?.article?.faq))
const { invalidateEditorialReports } = useCacheInvalidation()
const busy = shallowRef(false)
const note = shallowRef('')
const copyLink = () => copy(window.location.href)
const decide = async (action: 'request' | 'approve' | 'return') => {
  if (busy.value || !review.value?.article) return
  const version = review.value.article.editVersion
  if (
    action === 'approve' &&
    !(await confirm({
      title: t('articles.approval.approve'),
      message: t('articles.approval.description'),
      confirmText: t('articles.approval.approve'),
    }))
  )
    return
  busy.value = true
  try {
    await $fetch<unknown, '/api/articles/:id/approval'>(
      `/api/articles/${id.value}/approval` as '/api/articles/:id/approval',
      {
        method: 'POST',
        body: {
          action,
          editVersion: version,
          ...(action === 'return' ? { note: note.value } : {}),
        },
      },
    )
    note.value = ''
    await Promise.all([refresh(), invalidateEditorialReports()])
  } catch (error) {
    toast.add({ color: 'error', title: fetchErrorMessage(error, t('common.messages.operationFailed')) })
    await refresh()
  } finally {
    busy.value = false
  }
}
</script>
