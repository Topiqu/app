<template>
  <div
    class="topiqu-dashboard-page flex flex-1 flex-col pb-12"
    :style="{ '--editor-command-bar-height': `${commandBarHeight}px` }"
  >
    <div
      ref="commandBar"
      role="region"
      data-editor-command-bar
      :data-editor-submitting="submitting"
      :data-editor-title-length="editedArticle.title?.length || 0"
      :aria-label="$t('articles.editor.title')"
      class="z-20 -mx-4 mb-6 flex flex-wrap items-center gap-2 border-b border-default bg-default px-4 py-3 sm:flex-col sm:flex-nowrap sm:items-stretch xl:sticky xl:top-0 xl:flex-row xl:items-center xl:justify-between"
    >
      <div class="flex min-w-0 flex-1 items-center gap-3 sm:flex-none">
        <UButton
          icon="mdi:arrow-left"
          color="neutral"
          variant="soft"
          :aria-label="$t('common.actions.back') || 'Back'"
          @click="goBack"
        />
        <h1 class="min-w-0 text-lg font-bold max-sm:sr-only">
          {{ isNew ? $t('articles.addArticle') : $t('articles.updateArticle') }}
        </h1>
        <div class="flex items-center gap-2 min-w-0">
          <ArticleStatusPill v-if="tr.isSource" :status="editedArticle.status" />
          <UBadge v-else :color="translationBadgeColor" variant="soft" size="sm">
            {{ $t(`articles.translations.status.${tr.active?.status ?? 'MISSING'}`) }}
          </UBadge>
        </div>
      </div>

      <div class="flex min-w-0 w-full flex-wrap items-center gap-2 max-sm:contents xl:ml-auto xl:w-auto">
        <UButton
          icon="mdi:dots-horizontal"
          color="neutral"
          variant="soft"
          square
          data-editor-actions-toggle
          class="max-sm:order-1 sm:hidden"
          :aria-label="$t('common.actions.more')"
          :aria-expanded="actionsOpen"
          :aria-controls="actionsPanelId"
          @click="actionsOpen = !actionsOpen"
        />

        <div
          :id="actionsPanelId"
          class="flex min-w-0 flex-wrap items-center gap-2 max-sm:order-3 max-sm:w-full sm:contents"
          :class="{ 'max-sm:hidden': !actionsOpen }"
        >
          <div v-if="autosaveVisible" class="flex items-center gap-1.5 text-xs text-muted" aria-live="polite">
            <UIcon :name="saveStatusIcon" size="16" class="transition duration-300" :class="saveStatusClass" />
            <template v-if="saving">{{ $t('common.messages.savingNow') }}</template>
            <template v-else-if="lastSavedAt">
              {{ $t('common.messages.savedAgo') }}
            </template>
            <template v-else>{{ $t('common.messages.unsaved') }}</template>
          </div>

          <UButton
            icon="mdi:eye-outline"
            color="neutral"
            variant="ghost"
            square
            :aria-label="$t('articles.editor.preview.title')"
            @click="previewing = true"
          />
          <UButton
            v-if="livePath"
            :to="livePath"
            target="_blank"
            icon="mdi:open-in-new"
            color="neutral"
            variant="ghost"
            :aria-label="$t('common.actions.view')"
          />
          <ArticleEditorLanguageTabs
            v-if="isNew || tr.enabled"
            v-model="editorLanguageModel"
            class="shrink-0"
            :primaryLanguage="primaryLanguage"
            :targetLanguages="editorTargetLanguages"
            :byLanguage="tr.byLanguage"
            :sourceValue="isNew ? primaryLanguage : ''"
            :disabled="aiGenerating"
          />
          <UButton
            v-if="!isNew && tr.isSource"
            icon="mdi:history"
            color="neutral"
            variant="ghost"
            :aria-label="$t('articles.editor.history.title')"
            :disabled="submitting || aiGenerating"
            @click="historyOpen = true"
          />

          <UButton
            v-if="isNew && drafts?.length"
            icon="mdi:file-document-outline"
            color="neutral"
            variant="soft"
            class="shrink-0"
            @click="draftsOpen = true"
          >
            {{ $t('articles.editor.drafts.loadDrafts') }}
          </UButton>

          <UButton
            v-if="!isNew && tr.isSource && article?.status === 'draft' && !article.releaseAt"
            :to="localePath({ name: 'admin-review-id', params: { id: article.id } })"
            icon="mdi:clipboard-check-outline"
            color="neutral"
            variant="soft"
            :disabled="submitting || aiGenerating || hasChanges"
            :aria-label="$t('articles.approval.title')"
            :title="$t('articles.approval.title')"
          />

          <ArticleEditorShopify
            v-if="tr.isSource && clientSite?.plan !== 'BASIC'"
            ref="shopifyPanel"
            :articleId="isNew ? undefined : article?.id"
            :disabled="submitting || aiGenerating || hasChanges"
          />

          <UButton
            icon="mdi:cog"
            color="neutral"
            variant="soft"
            class="xl:hidden"
            square
            :aria-label="$t('articles.editor.settingsTitle')"
            :title="$t('articles.editor.settingsTitle')"
            @click="sidebarOpen = true"
          />

          <UButton
            v-if="tr.isSource && (isNew || editedArticle.status === 'draft')"
            color="neutral"
            variant="soft"
            class="shrink-0"
            :disabled="submitting || aiGenerating"
            @click="submit('draft')"
          >
            {{ isNew ? $t('articles.saveAsDraft') : $t('articles.saveChanges') }}
          </UButton>

          <template v-if="!isNew && !tr.isSource">
            <UButton
              v-if="tr.active?.status !== 'PUBLISHED'"
              color="neutral"
              variant="soft"
              icon="mdi:content-save-outline"
              :loading="tr.pending === 'save'"
              :disabled="Boolean(tr.pending) || !tr.hasBody || !tr.isDirty"
              @click="tr.save()"
            >
              {{ $t('common.actions.saveChanges') }}
            </UButton>
            <UDropdownMenu v-if="tr.hasBody" :items="translationActions">
              <UButton
                icon="mdi:dots-vertical"
                color="neutral"
                variant="ghost"
                :disabled="Boolean(tr.pending)"
                :aria-label="$t('common.actions.more')"
              />
            </UDropdownMenu>
          </template>
        </div>

        <UButton
          v-if="tr.isSource"
          :disabled="submitting || aiGenerating"
          :loading="submitting"
          color="primary"
          variant="solid"
          class="shrink-0 max-sm:order-2"
          @click="requestPublish"
        >
          <span class="sm:hidden">{{ publishLabelShort }}</span>
          <span class="max-sm:hidden">{{ publishLabel }}</span>
        </UButton>

        <UButton
          v-if="!isNew && !tr.isSource"
          class="max-sm:order-2"
          :icon="tr.hasBody ? 'mdi:check-circle-outline' : 'mdi:translate'"
          :loading="Boolean(tr.pending)"
          :disabled="Boolean(tr.pending)"
          @click="tr.hasBody ? tr.save('PUBLISHED') : tr.translateNow()"
        >
          {{
            $t(
              !tr.hasBody
                ? tr.active?.status === 'SKIPPED'
                  ? 'articles.translations.actions.translateAnyway'
                  : 'articles.translations.actions.translate'
                : tr.active?.status === 'PUBLISHED'
                  ? 'articles.saveChanges'
                  : 'articles.translations.actions.approve',
            )
          }}
        </UButton>
      </div>
    </div>

    <UAlert
      v-if="successMessage"
      class="mb-4"
      color="success"
      variant="soft"
      icon="mdi:check-circle"
      :title="successMessage"
    />

    <UProgress v-if="!isNew && tr.status === 'pending'" class="mb-6" :aria-label="$t('common.loading')" />

    <UAlert
      v-if="editConflict || tr.conflict"
      class="mb-6"
      color="warning"
      variant="soft"
      icon="mdi:source-branch"
      :title="$t('articles.editor.history.conflict')"
      :description="$t('articles.editor.history.conflictDescription')"
    >
      <template #actions>
        <UButton color="neutral" variant="soft" @click="downloadDraft">
          {{ $t('articles.editor.history.downloadDraft') }}
        </UButton>
        <UButton color="warning" @click="reloadLatest">
          {{ $t('articles.editor.history.reloadLatest') }}
        </UButton>
      </template>
    </UAlert>

    <UAlert
      v-if="recoverableGeneration && recoverableGeneration.id !== generation.sessionId"
      class="mb-6"
      color="warning"
      variant="soft"
      icon="mdi:history"
      :title="$t('articles.editor.ai.recoveryTitle')"
      :description="$t('articles.editor.ai.recoveryDescription')"
    >
      <template #actions>
        <UButton size="sm" color="warning" @click="restoreGeneration">{{
          $t('articles.editor.ai.restoreGeneration')
        }}</UButton>
        <UButton size="sm" color="neutral" variant="ghost" @click="dismissGeneration">{{
          $t('articles.editor.ai.dismissGeneration')
        }}</UButton>
      </template>
    </UAlert>

    <ArticleEditorReleaseHold
      v-if="
        !isNew && tr.isSource && article?.releaseHold && editedArticle.status === 'draft' && !editedArticle.releaseAt
      "
      class="mb-6"
      :hold="article.releaseHold"
      :pending="submitting"
      @publish="requestPublish"
    />

    <UAlert
      v-if="!tr.isSource && tr.pending === 'translate'"
      class="mb-6"
      color="info"
      icon="mdi:translate"
      :title="$t('articles.translations.status.TRANSLATING')"
      :description="$t('articles.editor.backgroundTasksHelp')"
    >
      <template #description>
        <p>{{ $t('articles.editor.backgroundTasksHelp') }}</p>
        <UProgress class="mt-3" :aria-label="$t('articles.translations.status.TRANSLATING')" />
      </template>
    </UAlert>

    <UAlert
      v-if="!isNew && !tr.isSource && !tr.hasBody && !tr.error"
      class="mb-6"
      color="neutral"
      variant="soft"
      icon="mdi:translate"
      :title="$t(`articles.translations.status.${tr.active?.status ?? 'MISSING'}`)"
    >
      <template #description>
        <p>{{ $t(`articles.translations.empty.${tr.active?.status ?? 'MISSING'}`) }}</p>
        <p v-if="tr.active?.status === 'SKIPPED' && marketFit?.reason" class="mt-1 italic">{{ marketFit.reason }}</p>
      </template>
    </UAlert>

    <UAlert
      v-if="!tr.isSource && tr.hasBody && marketFit?.verdict === 'ADAPT' && marketFit.localPassages.length"
      class="mb-6"
      color="info"
      variant="soft"
      icon="mdi:map-marker-outline"
      :title="$t('articles.translations.marketFit.adaptedTitle')"
    >
      <template #description>
        <p>{{ $t('articles.translations.marketFit.adaptedText') }}</p>
        <ul class="mt-1 list-disc ps-5">
          <li v-for="passage in marketFit.localPassages" :key="passage">{{ passage }}</li>
        </ul>
      </template>
    </UAlert>

    <UAlert
      v-if="!isNew && tr.error"
      class="mb-6"
      color="error"
      icon="mdi:alert-circle-outline"
      :title="$t('common.messages.loadFailedTitle')"
      :description="$t('common.messages.loadFailedText')"
    >
      <template #actions>
        <UButton color="error" variant="soft" size="sm" @click="tr.refresh()">
          {{ $t('common.messages.retry') }}
        </UButton>
      </template>
    </UAlert>

    <UAlert
      v-if="!tr.isSource && tr.active?.error && !tr.pending"
      class="mb-6"
      color="error"
      icon="mdi:alert-circle-outline"
      :title="$t('common.messages.operationFailed')"
      :description="
        $t(
          tr.active.error === 'TRANSLATION_TIMEOUT'
            ? 'articles.editor.translationTimedOut'
            : 'common.messages.loadFailedText',
        )
      "
    />

    <div
      class="grid flex-1 items-start gap-8"
      :class="settingsExpanded ? 'xl:grid-cols-[minmax(0,1fr)_30rem]' : 'xl:grid-cols-[minmax(0,1fr)_3rem]'"
    >
      <div class="min-w-0 flex flex-col gap-6">
        <ArticleEditorGenerationRun
          v-if="aiRun"
          ref="generationRun"
          :style="{ scrollMarginTop: `${commandBarHeight + 16}px` }"
          :run="aiRun"
          :words="aiWordCount"
          :outline="aiOutline"
          :canVerify="factCheckCanRun"
          :authorName="clientStatus?.aiUser?.username"
          :retryDisabled="!customPrompt.trim()"
          @stop="requestStopGeneration"
          @retry="generateAIContent"
          @dismiss="generation.clear()"
          @verify="verifyGeneratedFacts"
          @fillImage="(after) => tiptapEditor?.fillImage(after)"
          @addVideo="(url) => tiptapEditor?.insertVideo(url)"
          @showImage="(url) => tiptapEditor?.focusImage(url)"
          @showCover="navigateOptimization({ kind: 'featured-image' })"
        />
        <div ref="titleTarget" class="rounded-(--topiqu-surface-radius) transition-shadow">
          <UFormField name="title" :label="$t('common.labels.articleTitle')">
            <UInput
              :id="`${editorFieldId}-title`"
              v-model="titleModel"
              :disabled="tr.pending === 'translate'"
              name="title"
              :placeholder="$t('common.labels.articleTitle')"
              class="w-full"
            />
          </UFormField>
        </div>
        <UFormField
          v-if="tr.isSource"
          name="slug"
          :label="$t('articles.editor.slug.label')"
          :help="slugRedirected ? $t('articles.editor.slug.redirectNote') : undefined"
        >
          <UFieldGroup class="w-full">
            <UBadge color="neutral" variant="outline" size="lg" :label="slugPrefix" />
            <UInput
              :id="`${editorFieldId}-slug`"
              v-model="slugModel"
              name="slug"
              class="w-full"
              :placeholder="$t('articles.editor.slug.placeholder')"
              @blur="normalizeSlug"
            />
          </UFieldGroup>
        </UFormField>
        <div ref="excerptTarget" class="rounded-(--topiqu-surface-radius) transition-shadow">
          <UFormField name="perex" :label="$t('common.labels.articleExcerpt')">
            <UTextarea
              :id="`${editorFieldId}-perex`"
              name="perex"
              :modelValue="excerptModel ?? undefined"
              :disabled="tr.pending === 'translate'"
              :placeholder="$t('common.labels.articleExcerpt')"
              class="w-full"
              autoresize
              @update:modelValue="excerptModel = $event || null"
            />
          </UFormField>
        </div>

        <ArticleEditorSummary
          :key="isNew ? newArticleLanguage : tr.activeLang"
          v-model:answer="answerModel"
          v-model:takeaways="takeawaysModel"
          :disabled="aiGenerating || tr.pending === 'translate'"
        />

        <div ref="contentTarget" class="mt-4 min-w-0 max-w-full">
          <TiptapEditor
            ref="tiptapEditor"
            v-model="bodyModel"
            :edit="bodyEditable && !aiGenerating && tr.pending !== 'translate'"
            class="min-h-[500px]"
          />

          <ArticleEditorFaq
            :key="isNew ? newArticleLanguage : tr.activeLang"
            v-model="faqModel"
            :disabled="aiGenerating || tr.pending === 'translate'"
          />
        </div>
      </div>
      <aside class="hidden self-start xl:block" :aria-label="$t('articles.editor.settingsTitle')">
        <div
          v-if="settingsExpanded"
          class="rounded-(--topiqu-surface-radius) border border-default bg-default px-5 pb-5"
        >
          <ArticleEditorSettingsPanel ref="desktopSettingsPanel" v-bind="settingsPanelBindings">
            <template #actions>
              <UButton
                icon="mdi:close"
                color="neutral"
                variant="ghost"
                square
                class="ms-1 self-center"
                :aria-label="$t('common.actions.collapse')"
                @click="settingsExpanded = false"
              />
            </template>
          </ArticleEditorSettingsPanel>
        </div>
        <UButton
          v-else
          icon="mdi:cog-outline"
          color="neutral"
          variant="soft"
          square
          :aria-label="$t('common.actions.expand')"
          @click="settingsExpanded = true"
        />
      </aside>
    </div>

    <UModal
      v-model:open="discardTranslationOpen"
      :title="$t('articles.translations.discardTitle')"
      :description="$t('articles.translations.discardMessage')"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="discardTranslationOpen = false">
            {{ $t('common.actions.cancel') }}
          </UButton>
          <UButton color="error" icon="mdi:delete-outline" @click="discardTranslation">
            {{ $t('articles.translations.actions.discard') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <LazyArticleDrafts
      v-model:open="draftsOpen"
      :drafts="drafts"
      :loading="loading"
      @select="loadDraft"
      @close="draftsOpen = false"
    />
    <LazyArticleEditorHistory
      v-if="historyOpen && article"
      v-model:open="historyOpen"
      :articleId="article.id"
      :currentVersion="article.editVersion ?? 0"
      @restore="restoreRevision"
    />

    <UModal
      v-model:open="previewing"
      fullscreen
      :title="$t('articles.editor.preview.title')"
      :ui="{ body: 'p-0 sm:p-0 overflow-hidden' }"
    >
      <template #body>
        <LazyArticleEditorPreview
          :articleId="editedArticle.id"
          :title="titleModel"
          :excerpt="excerptModel"
          :answer="answerModel"
          :takeaways="cleanTakeaways(takeawaysModel)"
          :faq="cleanFaq(faqModel)"
          :content="bodyModel"
          :imageUrl="editedArticle.imageUrl"
          :imageCredit="previewImageCredit"
          :author="previewAuthor"
          :aiInvolvement="editedArticle.aiInvolvement"
          :tags="articleTags"
          :sources="editedArticle.sources"
          :series="previewSeries"
        />
      </template>
    </UModal>

    <USlideover v-model:open="sidebarOpen" :title="$t('articles.editor.settingsTitle')" class="xl:hidden">
      <template #body>
        <ArticleEditorSettingsPanel ref="mobileSettingsPanel" v-bind="settingsPanelBindings" />
      </template>
    </USlideover>

    <UModal
      v-model:open="discardConfirmOpen"
      :title="$t('common.messages.discardChangesTitle')"
      :description="$t('common.messages.discardChangesText')"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="discardConfirmOpen = false">{{
            $t('common.actions.cancel')
          }}</UButton>
          <UButton color="error" size="sm" icon="mdi:trash-can-outline" @click="confirmDiscard">
            {{ $t('common.messages.discardConfirm') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="mediaPublishReviewOpen"
      :title="$t('articles.editor.mediaRights.publishTitle')"
      :description="
        $t('articles.editor.mediaRights.publishDescription', {
          count: pendingMediaReport?.counts.needsAttention ?? 0,
        })
      "
    >
      <template #body>
        <ul class="space-y-2">
          <li
            v-for="item in pendingMediaReport?.items.filter((entry) => entry.state === 'needs-attention')"
            :key="item.key"
            class="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/5 p-3"
          >
            <AppMedia :src="item.url" alt="" containerClass="size-14 shrink-0 rounded-md" aspectRatio="1 / 1" />
            <div class="min-w-0">
              <p class="truncate text-sm font-medium text-highlighted">
                {{ item.asset?.originalFilename || item.url }}
              </p>
              <p class="mt-1 text-xs leading-5 text-muted">
                {{ item.issues.map((issue) => $t(`articles.editor.mediaRights.issue.${issue.code}`)).join(' · ') }}
              </p>
            </div>
          </li>
        </ul>
        <p class="mt-4 text-xs leading-5 text-muted">{{ $t('articles.editor.mediaRights.publishDisclaimer') }}</p>
      </template>
      <template #footer>
        <div class="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <UButton color="neutral" variant="ghost" @click="openMediaRightsPanel">{{
            $t('articles.editor.mediaRights.fixMedia')
          }}</UButton>
          <UButton color="warning" :loading="submitting" @click="confirmMediaRightsPublish">{{
            $t('articles.editor.mediaRights.publishAnyway')
          }}</UButton>
        </div>
      </template>
    </UModal>

    <ArticleEditorPublishDialog
      v-model:open="publishDialogOpen"
      :topiquPublished="editedArticle.status === 'published'"
      :topiquEnabled="clientStatus?.publishToWeb !== false"
      :scheduled="publishScheduled"
      :blog="shopifyPanel?.blog"
      :publication="shopifyPanel?.publication"
      :label="publishLabel"
      :loading="submitting"
      @confirm="confirmPublish"
    />
  </div>
</template>

<script setup lang="ts">
import type { HistoryState } from 'vue-router'
import type { FaqEntry } from '~~/shared/utils/articleFaq'

import type SettingsPanel from './SettingsPanel.vue'

const editorFieldId = useId()
const actionsPanelId = useId()
const actionsOpen = shallowRef(false)
const route = useRoute()
const router = useRouter()
const localePath = useLocalePath()
const toast = useToast()
const confirm = useConfirm()
const { t } = useI18n()
const { invalidateArticles, invalidateArticlesAndStats } = useCacheInvalidation()

const { data: clientStatus } = await useClientSiteStatus()
const clientSite = clientStatus
const requestFetch = useRequestFetch()

const routeId = 'id' in route.params ? String(route.params.id ?? '') : ''
const isNew = routeId === 'new'
const sidebarOpen = shallowRef(false)
const settingsExpanded = useLocalStorage('topiqu-editor-settings-expanded', true)
const discardConfirmOpen = shallowRef(false)
const submitting = shallowRef(false)
const historyOpen = shallowRef(false)
const editConflict = shallowRef(false)
const mediaPublishReviewOpen = shallowRef(false)
const pendingMediaReport = shallowRef<MediaRightsReport | null>(null)
const pendingMediaTarget = shallowRef<'draft' | 'published'>('published')
const pendingShopify = shallowRef<ShopifyPublishMode | null>(null)
const publishDialogOpen = shallowRef(false)
const shopifyPanel = useTemplateRef('shopifyPanel')

const article = shallowRef<ArticleWithDetails | undefined>(undefined)

const init = (): ArticleWithDetails => ({
  id: '',
  createdAt: '',
  user: null,
  tags: [],
  views: 0,
  readingTime: null,
  _count: null,
  title: '',
  excerpt: '',
  content: '',
  slug: '',
  imageUrl: '',
  imageCredit: null,
  coverMediaId: null,
  status: 'draft',
  releaseAt: null,
  sources: [],
  answer: null,
  keyTakeaways: [],
  faq: [],
  savedAmount: 0,
  savedTimeMinutes: 0,
  aiInvolvement: 'NONE',
})

const editedArticle = ref(init())
// The run lives in the store, so leaving the editor neither stops it nor needs this page kept alive.
const generation = useArticleGenerationStore()
const requestedLanguage = LANGUAGE_OPTIONS.find((language) => language === route.query.language)
const newArticleLanguage = shallowRef<Language>(
  (isNew ? requestedLanguage : undefined) ?? (clientSite.value?.language as Language) ?? 'en',
)
// A run restored after a page load arrives after setup; its article belongs to the language it was written in.
watch(
  () => isNew && generation.target === 'new' && generation.language,
  (language) => {
    if (language) newArticleLanguage.value = language
  },
  { immediate: true },
)
const newLanguageDrafts = reactive(
  Object.fromEntries(LANGUAGE_OPTIONS.map((language) => [language, translationDraft()])) as Record<
    Language,
    ReturnType<typeof translationDraft>
  >,
)
const currentLanguageDraft = (): ReturnType<typeof translationDraft> => ({
  title: editedArticle.value.title ?? '',
  excerpt: editedArticle.value.excerpt ?? '',
  content: editedArticle.value.content ?? '',
  answer: editedArticle.value.answer ?? '',
  keyTakeaways: editedArticle.value.keyTakeaways ?? [],
  faq: readFaq(editedArticle.value.faq),
})
const selectedSeries = shallowRef<ArticleSeriesSelection | null>(null)
const articleTags = shallowRef<string[]>([])
const optimizedImageUrl = shallowRef('')
const customPrompt = shallowRef(typeof route.query.prompt === 'string' ? route.query.prompt.slice(0, 5000) : '')
const aiOptions = ref(defaultArticleGenerationOptions())
const generationTarget = computed(() => (isNew ? 'new' : (article.value?.id ?? null)))
const ownsGeneration = computed(() => !!generationTarget.value && generation.target === generationTarget.value)
const aiRun = computed(() => (ownsGeneration.value ? generation.run : null))
const aiGenerating = computed(() => aiRun.value?.status === 'running')
// A run restored after a page load arrives after setup, and this form starts empty after any remount.
watch(
  () => (ownsGeneration.value ? generation.prompt : ''),
  (prompt) => {
    if (!prompt || customPrompt.value) return
    customPrompt.value = prompt
    const options = generation.options
    if (options) aiOptions.value = { ...options, modules: [...options.modules], research: { ...options.research } }
  },
  { immediate: true },
)
const aiWordCount = computed(() => {
  const text = (editedArticle.value.content ?? '').replace(/<[^>]*>/g, ' ').trim()
  return text ? text.split(/\s+/).length : 0
})
const aiOutline = computed(() => (aiGenerating.value ? writtenHeadings(editedArticle.value.content) : []))
const requestStopGeneration = () => void generation.requestStop()
const serializeSourceState = () =>
  articleEditorSnapshot(editedArticle.value, articleTags.value, selectedSeries.value?.id ?? null)
const sourceBaseline = shallowRef(serializeSourceState())

const { idle } = useIdle(5 * 60 * 1000)
const { drafts, loading, draftsOpen, successMessage, lastSavedAt, saving, loadDraft, saveDraftNow } =
  await useArticleDrafts(editedArticle, idle, {
    enabled: isNew,
    paused: aiGenerating,
    language: newArticleLanguage,
    onDraftLoaded: (draft) => {
      if (draft.language) newArticleLanguage.value = draft.language
      selectedSeries.value = null
      articleTags.value = []
    },
  })

const {
  recoverableGeneration,
  refreshRecoverableGeneration,
  restoreGeneration,
  dismissGeneration,
  dismissGenerationSession,
  markGenerationSessionsSaved,
} = useArticleGenerationRecovery({
  documentKey: routeId,
  target: generationTarget,
  editedArticle,
  articleTags,
  ownsGeneration,
  generation,
  onRestored: isNew ? saveDraftNow : undefined,
})

if (!isNew) {
  try {
    const data = await requestFetch<ArticleWithDetails, '/api/articles/:id'>(
      `/api/articles/${routeId}` as '/api/articles/:id',
      {
        query: { clientSiteId: clientSite.value?.id },
      },
    )
    article.value = data
    editedArticle.value = {
      ...data,
      releaseAt: data.releaseAt ? new Date(data.releaseAt).toISOString().slice(0, 16) : null,
    }
    selectedSeries.value = data.articleSeries ?? null
    articleTags.value = data.tags.map(({ tag }) => tag.id)
    sourceBaseline.value = serializeSourceState()
    await refreshRecoverableGeneration()
  } catch (e: any) {
    console.error(e)
    const status = Number(e?.statusCode || e?.status || e?.response?.status)
    const key =
      status === 401
        ? 'common.errors.unauthorized'
        : status === 403
          ? 'common.errors.forbidden'
          : 'common.errors.articleNotFound'
    toast.add({ color: 'error', title: t(key) })
    router.push(localePath({ name: 'admin' }))
  }
}

// Whatever the run produced for this document so far, also after coming back to the editor.
watch(
  () => (ownsGeneration.value ? generation.article : null),
  (generated) => {
    if (!generated) return
    const { tags, ...fields } = generated
    Object.assign(editedArticle.value, fields)
    if (tags) articleTags.value = tags
  },
  { immediate: true },
)
watch(aiGenerating, (now, before) => {
  if (now || !before) return
  retryOptimization()
  if (isNew) void saveDraftNow()
})

// Language is a dimension of the article, not a separate screen: `tr.activeLang === ''` edits
// the source, anything else edits that translation through the same fields.
// Product routes intentionally have no public-domain client-site payload. The detail contract
// carries the resolved source language, so editor tabs remain correct in the persistent shell.
const primaryLanguage = computed<Language>(() =>
  isNew ? newArticleLanguage.value : ((article.value?.language ?? clientSite.value?.language ?? 'en') as Language),
)

// `?lang=` lets the admin table deep-link straight to a language. The primary language is the
// source tab, which the composable represents as an empty string. Seeded at construction rather
// than assigned afterwards, so nothing can reconcile it away before the payload lands.
const requestedLang = route.query.lang as string | undefined
const initialLang = !isNew && requestedLang && requestedLang !== primaryLanguage.value ? requestedLang : ''

const tr = reactive(useArticleTranslations(article.value?.id, initialLang))
const discardTranslationOpen = shallowRef(false)
const requestLanguageSwitch = async (language: string) => {
  if (language === tr.activeLang) return
  if (tr.isDirty) {
    const discard = await confirm({
      title: t('articles.translations.unsaved'),
      message: t('common.messages.discardChangesText'),
      confirmText: t('common.messages.discardConfirm'),
      cancelText: t('common.actions.cancel'),
      variant: 'danger',
    })
    if (!discard) return
    tr.draft = translationDraft(tr.active)
  }
  tr.activeLang = language
}
const activeLanguageModel = computed({
  get: () => tr.activeLang,
  set: (language: string) => {
    void requestLanguageSwitch(language)
  },
})
const editorTargetLanguages = computed(() =>
  isNew ? LANGUAGE_OPTIONS.filter((language) => language !== primaryLanguage.value) : tr.targetLanguages,
)
const editorLanguageModel = computed({
  get: () => (isNew ? newArticleLanguage.value : activeLanguageModel.value),
  set: (language: string) => {
    if (aiGenerating.value) return
    if (isNew) {
      newLanguageDrafts[newArticleLanguage.value] = currentLanguageDraft()
      const { answer, ...next } = newLanguageDrafts[language as Language]
      Object.assign(editedArticle.value, next, { answer: answer || null })
      newArticleLanguage.value = language as Language
    } else activeLanguageModel.value = language
  },
})

/** Public URL of whichever language is on screen — only once it has a slug to point at. */
const requestUrl = useRequestURL()
const livePath = computed(() => {
  if (isNew || !activeSlug.value) return ''
  const language = (tr.isSource ? primaryLanguage.value : tr.activeLang) as Language
  return publicationUrl(
    clientStatus.value,
    localePath({ name: 'clanky-slug', params: { slug: activeSlug.value } }, language),
    requestUrl,
  )
})

const translationBadgeColor = computed(() => {
  const status = tr.active?.status
  if (status === 'PUBLISHED') return 'success' as const
  if (status === 'READY') return 'warning' as const
  if (status === 'FAILED') return 'error' as const
  return 'neutral' as const
})
const marketFit = computed(() => readMarketFit(tr.active?.marketFit))
const activeSlug = computed(() => (tr.isSource ? editedArticle.value.slug : (tr.active?.slug ?? '')))
const bodyEditable = computed(() => tr.isSource || tr.hasBody)

watch(
  () => tr.activeLang,
  (language) => {
    if (!import.meta.client) return
    const url = new URL(window.location.href)
    if (language) url.searchParams.set('lang', language)
    else url.searchParams.delete('lang')
    window.history.replaceState(window.history.state, '', url)
  },
)

const bodyModel = computed({
  get: () => (tr.isSource ? editedArticle.value.content : tr.draft.content),
  set: (value: string) => {
    if (tr.isSource) editedArticle.value.content = value
    else tr.draft.content = value
  },
})

const titleModel = computed({
  get: () => (tr.isSource ? editedArticle.value.title : tr.draft.title),
  set: (value: string) => {
    if (tr.isSource) editedArticle.value.title = value
    else tr.draft.title = value
  },
})

const excerptModel = computed({
  get: () => (tr.isSource ? editedArticle.value.excerpt : tr.draft.excerpt),
  set: (value: string | null) => {
    if (tr.isSource) editedArticle.value.excerpt = value
    else tr.draft.excerpt = value ?? ''
  },
})

const answerModel = computed({
  get: () => (tr.isSource ? (editedArticle.value.answer ?? null) : tr.draft.answer || null),
  set: (value: string | null) => {
    if (tr.isSource) editedArticle.value.answer = value
    else tr.draft.answer = value ?? ''
  },
})

const takeawaysModel = computed<string[]>({
  get: () => (tr.isSource ? (editedArticle.value.keyTakeaways ?? []) : tr.draft.keyTakeaways),
  set: (value) => {
    if (tr.isSource) editedArticle.value.keyTakeaways = value
    else tr.draft.keyTakeaways = value
  },
})

const faqModel = computed<FaqEntry[]>({
  get: () => (tr.isSource ? readFaq(editedArticle.value.faq) : tr.draft.faq),
  set: (value) => {
    if (tr.isSource) editedArticle.value.faq = value
    else tr.draft.faq = value
  },
})

const sourcesModel = computed<string[]>({
  get: () => editedArticle.value.sources ?? [],
  set: (value) => {
    editedArticle.value.sources = value
  },
})

const optimizationInput = computed(() => ({
  title: titleModel.value ?? '',
  excerpt: excerptModel.value ?? null,
  content: bodyModel.value ?? '',
  answer: answerModel.value ?? null,
  imageUrl: editedArticle.value.imageUrl ?? null,
  sources: sourcesModel.value,
  tenantDomain: clientStatus.value?.domain ?? null,
}))
const {
  state: optimizationState,
  result: optimizationResult,
  retry: retryOptimization,
} = useArticleOptimization(optimizationInput)
const factCheckInput = computed(() => ({
  title: titleModel.value ?? '',
  excerpt: excerptModel.value ?? null,
  content: bodyModel.value ?? '',
  sources: sourcesModel.value,
  language: (isNew ? newArticleLanguage.value : tr.isSource ? primaryLanguage.value : tr.activeLang) as Language,
}))
const {
  state: factCheckState,
  result: factCheckResult,
  errorKind: factCheckErrorKind,
  canRun: factCheckCanRun,
  run: runFactCheck,
  history: factCheckHistory,
  historyPending: factCheckHistoryPending,
  historyError: factCheckHistoryError,
  loadHistory: loadFactCheckHistory,
} = useArticleFactCheck(factCheckInput, () =>
  !isNew && tr.isSource && article.value
    ? {
        articleId: article.value.id,
        editVersion: article.value.editVersion ?? 0,
        dirty: serializeSourceState() !== sourceBaseline.value,
      }
    : null,
)
const mediaRightsInput = computed(() => ({
  imageUrl: editedArticle.value.imageUrl ?? null,
  coverMediaId: editedArticle.value.coverMediaId ?? null,
  content: bodyModel.value ?? '',
}))
const {
  state: mediaRightsState,
  result: mediaRightsResult,
  refresh: refreshMediaRights,
} = useMediaRights(mediaRightsInput)
const titleTarget = useTemplateRef<HTMLElement>('titleTarget')
const excerptTarget = useTemplateRef<HTMLElement>('excerptTarget')
const contentTarget = useTemplateRef<HTMLElement>('contentTarget')
const tiptapEditor = useTemplateRef<{
  focusBlock: (index?: number) => boolean
  fillImage: (after: string | null) => void
  insertVideo: (url?: string) => void
  focusImage: (src: string) => boolean
}>('tiptapEditor')
type SettingsPanelHandle = { focusOptimizationTarget: (target: OptimizationTarget) => Promise<HTMLElement | null> }
const desktopSettingsPanel = useTemplateRef<SettingsPanelHandle>('desktopSettingsPanel')
const mobileSettingsPanel = useTemplateRef<SettingsPanelHandle>('mobileSettingsPanel')
const highlightClasses = ['ring-2', 'ring-primary', 'ring-offset-2', 'ring-offset-default']
let highlightedElement: HTMLElement | null = null
const clearHighlight = () => {
  highlightedElement?.classList.remove(...highlightClasses)
  highlightedElement = null
}
const { start: clearHighlightLater } = useTimeoutFn(clearHighlight, 1500, { immediate: false })
onScopeDispose(clearHighlight)
const highlight = (element: HTMLElement | null) => {
  clearHighlight()
  if (!element) return
  highlightedElement = element
  element.classList.add(...highlightClasses)
  clearHighlightLater()
}
const navigateOptimization = async (target: OptimizationTarget) => {
  const wasMobile = sidebarOpen.value
  const canvasTarget = target.kind === 'title' || target.kind === 'excerpt' || target.kind === 'content'
  if (wasMobile && canvasTarget) {
    sidebarOpen.value = false
    await nextTick()
  }
  let element: HTMLElement | null = null
  if (target.kind === 'title') element = titleTarget.value
  else if (target.kind === 'excerpt') element = excerptTarget.value
  else if (target.kind === 'content') {
    element = contentTarget.value
    tiptapEditor.value?.focusBlock(target.blockIndex)
  } else {
    settingsExpanded.value = true
    await nextTick()
    const panel = wasMobile ? mobileSettingsPanel.value : desktopSettingsPanel.value
    element = (await panel?.focusOptimizationTarget(target)) ?? null
  }
  element?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  highlight(element)
}
const navigateFactCheck = (blockIndex: number) => navigateOptimization({ kind: 'content', blockIndex })
const navigateFactCheckSources = () => navigateOptimization({ kind: 'sources' })
const navigateMedia = (item: MediaRightsItem) =>
  navigateOptimization(
    item.placement === 'cover' ? { kind: 'featured-image' } : { kind: 'content', blockIndex: item.blockIndex },
  )
const attachMedia = (item: MediaRightsItem, mediaId: string) => {
  if (item.placement === 'cover') editedArticle.value.coverMediaId = mediaId
  else bodyModel.value = setImageMediaId(bodyModel.value ?? '', item.url, mediaId)
  void refreshMediaRights()
}

const autosaveVisible = computed(() => isNew && (saving.value || lastSavedAt.value !== null))
const saveConfirmed = shallowRef(false)
const { start: clearSaveConfirmed } = useTimeoutFn(() => (saveConfirmed.value = false), 1400, { immediate: false })
const saveStatusIcon = computed(() =>
  saving.value ? 'mdi:cloud-sync' : saveConfirmed.value ? 'mdi:check-circle' : 'mdi:cloud-check',
)
const saveStatusClass = computed(() =>
  saving.value
    ? 'animate-spin motion-reduce:animate-none'
    : saveConfirmed.value
      ? 'scale-125 text-success'
      : 'scale-100',
)

watch(saving, (current, previous) => {
  if (!current && previous && lastSavedAt.value) {
    saveConfirmed.value = true
    clearSaveConfirmed()
  }
})

const isBlank = computed(() => isBlankArticle(editedArticle.value))

const previewing = shallowRef(false)

const releaseAtInput = computed<string | null>({
  get: () => {
    const value = editedArticle.value.releaseAt
    if (!value) return null
    if (typeof value === 'string') return value.slice(0, 16)
    return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  },
  set: (value) => {
    editedArticle.value.releaseAt = value
  },
})

// A new article's slug follows its title until the author edits it; a saved one never moves by itself.
const slugTouched = shallowRef(
  !!editedArticle.value.slug && editedArticle.value.slug !== articleSlug(editedArticle.value.title ?? ''),
)
const slugModel = computed({
  get: () => editedArticle.value.slug ?? '',
  set: (value: string) => {
    slugTouched.value = true
    editedArticle.value.slug = value
  },
})
const normalizeSlug = () => {
  editedArticle.value.slug = articleSlug(editedArticle.value.slug ?? '') || articleSlug(editedArticle.value.title ?? '')
}
// The public address lives in the article's own language, not the admin UI's.
const slugPrefix = computed(() =>
  localePath({ name: 'clanky-slug', params: { slug: 'x' } }, primaryLanguage.value).replace(/x$/, ''),
)
const slugRedirected = computed(
  () => !isNew && Boolean(article.value?.publishedAt) && editedArticle.value.slug !== article.value?.slug,
)
const addTag = (id: string) => {
  if (!articleTags.value.includes(id)) articleTags.value = [...articleTags.value, id]
}
const removeTag = (id: string) => {
  articleTags.value = articleTags.value.filter((tag) => tag !== id)
}
const setReleaseQuick = (kind: 'now' | 'inHour' | 'tomorrow' | 'clear') => {
  if (kind === 'clear') {
    editedArticle.value.releaseAt = null
    return
  }
  const date = new Date()
  if (kind === 'inHour') date.setHours(date.getHours() + 1)
  if (kind === 'tomorrow') {
    date.setDate(date.getDate() + 1)
    date.setHours(8, 0, 0, 0)
  }
  date.setSeconds(0, 0)
  editedArticle.value.releaseAt = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16)
}

// `Hero.vue` wants the part number, which only the selected series knows. An article not yet in
// the series lands one past the end.
const previewSeries = computed(() => {
  const series = selectedSeries.value
  if (!series?.name) return null
  const ids = (series.articles ?? []).map((article) => article.id)
  const index = ids.indexOf(editedArticle.value.id)
  if (index >= 0) return { name: series.name, current: index + 1, total: ids.length }

  return { name: series.name, current: ids.length + 1, total: ids.length + 1 }
})

const previewAuthor = computed(() => editedArticle.value.user ?? null)
const previewImageCredit = computed(() => (editedArticle.value.imageCredit as CoverCredit | null) ?? null)

const aiAvailable = computed(() => hasAiPlan(clientStatus.value?.plan))
// AI opens first only while there is nothing to lose, or on the `?ai=1` deep link.
const settingsTab = shallowRef<'article' | 'ai' | 'checks'>(
  aiAvailable.value && (isBlank.value || route.query.ai === '1' || !!customPrompt.value) ? 'ai' : 'article',
)

const publishLabel = computed(() => t(`articles.${publishAction(editedArticle.value, isNew)}`))
const publishLabelShort = computed(() => {
  const action = publishAction(editedArticle.value, isNew)
  return t(`articles.${action === 'createAndPublish' ? 'publishNow' : action}`)
})
const publishScheduled = computed(() => publishAction(editedArticle.value, isNew) === 'schedule')

const handleUpload = (file: { url: string; optimizedUrl: string; mediaAsset?: { id: string } }) => {
  editedArticle.value.imageUrl = file.url
  // The author's own picture inherits neither the previous cover's AI label nor its attribution.
  editedArticle.value.imageCredit = null
  editedArticle.value.coverMediaId = file.mediaAsset?.id ?? null
  optimizedImageUrl.value = file.optimizedUrl
}

const generationRun = useTemplateRef<ComponentPublicInstance>('generationRun')
// The bar's height varies with wrapping and it is sticky from `xl`; a fixed margin let it cover the run's header.
const { height: commandBarHeight } = useElementSize(useTemplateRef<HTMLElement>('commandBar'), undefined, {
  box: 'border-box',
})

const generateAIContent = async () => {
  if (generation.running) return toast.add({ color: 'warning', title: t('articles.editor.ai.run.busy') })
  sidebarOpen.value = false
  const run = generation.start({
    prompt: customPrompt.value,
    options: { ...aiOptions.value, language: primaryLanguage.value },
    target: generationTarget.value!,
    editorPath: route.path,
    articleId: isNew ? undefined : article.value?.id,
  })
  void nextTick(() => generationRun.value?.$el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }))
  await run
}

// The page remounts on a new slug, so the Shopify panel picks the send up from history state.
const shopifyHandoff = (mode: ShopifyPublishMode | null, review?: MediaRightsReview): HistoryState =>
  mode ? { shopify: { mode, review: review ? { fingerprint: review.fingerprint, acknowledged: true } : null } } : {}
// Opens the channel choice only where Shopify is set up and publishing would change something there.
const requestPublish = () => {
  const offersShopify =
    shopifyPanel.value?.ready &&
    (editedArticle.value.status !== 'published' || shopifyPanel.value.publication?.shopifyArticleId)
  if (offersShopify) publishDialogOpen.value = true
  else if (clientStatus.value?.publishToWeb === false)
    toast.add({ color: 'error', title: t('common.errors.publicationChannelDisabled') })
  else void submit('published')
}
const confirmPublish = (choice: PublishChoice) => {
  publishDialogOpen.value = false
  void submit(choice.topiqu ? 'published' : 'draft', undefined, choice.shopify)
}

const submit = async (
  targetStatus: 'draft' | 'published',
  mediaRightsReview?: MediaRightsReview,
  shopify: ShopifyPublishMode | null = null,
) => {
  if (submitting.value) return
  if (isNew) {
    newLanguageDrafts[newArticleLanguage.value] = currentLanguageDraft()
  }
  const sourceDraft = isNew ? newLanguageDrafts[primaryLanguage.value] : null
  if (!(sourceDraft?.title ?? editedArticle.value.title)?.trim())
    return toast.add({ color: 'error', title: t('common.messages.articleTitleRequired') })
  if (targetStatus === 'published' && !hasArticleBody(sourceDraft?.content ?? editedArticle.value.content))
    return toast.add({ color: 'error', title: t('articles.editor.contentRequired') })
  if (
    hasIncompleteFaq(readFaq(editedArticle.value.faq)) ||
    (isNew && Object.values(newLanguageDrafts).some((draft) => hasIncompleteFaq(draft.faq)))
  )
    return toast.add({ color: 'error', title: t('articles.editor.faq.incomplete') })

  const releaseAt = editedArticle.value.releaseAt ? new Date(editedArticle.value.releaseAt) : null
  const schedulesForLater = targetStatus === 'published' && !!releaseAt && releaseAt.getTime() > Date.now()
  const effectiveStatus = schedulesForLater ? 'draft' : targetStatus

  const payload = {
    title: sourceDraft?.title ?? editedArticle.value.title,
    ...(!isNew ? { expectedVersion: article.value?.editVersion, tagIds: articleTags.value } : {}),
    ...(isNew ? { language: primaryLanguage.value } : {}),
    excerpt: sourceDraft?.excerpt ?? editedArticle.value.excerpt,
    content: sourceDraft?.content ?? editedArticle.value.content,
    slug: articleSlug(
      sourceDraft && !slugTouched.value ? sourceDraft.title : editedArticle.value.slug || editedArticle.value.title,
    ),
    status: targetStatus,
    imageUrl: editedArticle.value.imageUrl,
    imageCredit: editedArticle.value.imageCredit,
    coverMediaId: editedArticle.value.coverMediaId,
    aiInvolvement: editedArticle.value.aiInvolvement,
    readingTime: editedArticle.value.readingTime,
    totalWords: editedArticle.value.totalWords,
    savedAmount: editedArticle.value.savedAmount,
    savedTimeMinutes: editedArticle.value.savedTimeMinutes,
    allowedComments: editedArticle.value.allowedComments,
    answer: editedArticle.value.answer?.trim() || null,
    keyTakeaways: cleanTakeaways(editedArticle.value.keyTakeaways),
    faq: cleanFaq(readFaq(editedArticle.value.faq)),
    format: editedArticle.value.format,
    structureVariant: editedArticle.value.structureVariant,
    prompt: editedArticle.value.prompt,
    articleSeriesId: selectedSeries.value?.id || null,
    ...(isNew ? { tags: articleTags.value } : {}),
    releaseAt,
    sources: (editedArticle.value.sources ?? []).map((source) => source.trim()).filter(Boolean),
    ...(mediaRightsReview ? { mediaRightsReview } : {}),
  }

  submitting.value = true
  try {
    if (isNew) {
      const created = await $fetch<{ id: string; slug: string }, '/api/articles'>('/api/articles', {
        method: 'POST',
        body: payload,
      })
      const translationResults = await Promise.allSettled(
        (Object.entries(newLanguageDrafts) as [Language, ReturnType<typeof translationDraft>][])
          .filter(([language, draft]) => language !== primaryLanguage.value && draft.title && draft.content)
          .map(([language, draft]) =>
            $fetch<unknown, '/api/articles/:id/translations'>(
              `/api/articles/${created.id}/translations` as '/api/articles/:id/translations',
              {
                method: 'POST',
                body: {
                  language,
                  ...draft,
                  answer: draft.answer.trim() || null,
                  keyTakeaways: cleanTakeaways(draft.keyTakeaways),
                  faq: cleanFaq(draft.faq),
                },
              },
            ),
          ),
      )
      toast.add({
        color: translationResults.some((result) => result.status === 'rejected') ? 'warning' : 'success',
        title: t(
          translationResults.some((result) => result.status === 'rejected')
            ? 'articles.editor.translationSaveFailedAfterCreate'
            : targetStatus === 'published'
              ? 'articles.editor.articlePublished'
              : 'articles.editor.draftCreated',
        ),
        description: editedArticle.value.title,
        actions:
          effectiveStatus === 'published' && publicationUrl(clientStatus.value)
            ? [
                {
                  label: t('common.actions.view'),
                  trailingIcon: 'mdi:open-in-new',
                  to: publicationUrl(
                    clientStatus.value,
                    localePath({ name: 'clanky-slug', params: { slug: created.slug } }, primaryLanguage.value),
                    requestUrl,
                  ),
                  target: '_blank',
                },
              ]
            : undefined,
      })
      await invalidateArticlesAndStats()
      await markGenerationSessionsSaved()
      // The route param is the slug, and changing it remounts the page (Nuxt's default page key
      // interpolates params) — which is what we want exactly once: `useArticleTranslations` bakes
      // the article id into its fetch URL at construction, so it has to be rebuilt against the
      // saved article before the language tabs mean anything.
      allowNavigation.value = true
      await router.replace({
        path: localePath({ name: 'admin-editor-id', params: { id: created.slug } }),
        state: shopifyHandoff(shopify, mediaRightsReview),
      })
    } else {
      const saved = await $fetch<{ success: boolean; editVersion: number }, '/api/articles/:id'>(
        `/api/articles/${article.value!.id}` as '/api/articles/:id',
        {
          method: 'PATCH',
          body: payload,
        },
      )
      // Keep the version even if a subsequent tag/cache request fails after the article was saved.
      article.value = { ...article.value!, editVersion: saved.editVersion }
      editConflict.value = false
      toast.add({
        color: 'success',
        title: t('common.messages.saveSuccess'),
        description: payload.title,
        actions:
          effectiveStatus === 'published' && publicationUrl(clientStatus.value)
            ? [
                {
                  label: t('common.actions.view'),
                  trailingIcon: 'mdi:open-in-new',
                  to: publicationUrl(
                    clientStatus.value,
                    localePath({ name: 'clanky-slug', params: { slug: payload.slug } }, primaryLanguage.value),
                    requestUrl,
                  ),
                  target: '_blank',
                },
              ]
            : undefined,
      })
      await invalidateArticles()
      // Stay in the document. Re-baseline the two fields `hasChanges` compares, or leaving would
      // prompt to discard work that is already saved.
      const slugChanged = payload.slug !== article.value!.slug
      article.value = {
        ...article.value!,
        title: payload.title,
        content: payload.content,
        slug: payload.slug,
      }
      editedArticle.value.slug = payload.slug
      editedArticle.value.status = effectiveStatus
      editedArticle.value.sources = payload.sources
      sourceBaseline.value = serializeSourceState()
      await markGenerationSessionsSaved()
      // The route param is the slug, and the old one now only redirects on the public page.
      if (slugChanged) {
        allowNavigation.value = true
        await router.replace({
          path: localePath({ name: 'admin-editor-id', params: { id: payload.slug } }),
          state: shopifyHandoff(shopify, mediaRightsReview),
        })
      } else if (shopify) await shopifyPanel.value?.send(shopify, mediaRightsReview)
    }
  } catch (e: any) {
    const responseData = e?.data?.data ?? e?.data ?? e?.response?._data?.data ?? e?.response?._data
    if (['ARTICLE_EDIT_CONFLICT', 'ARTICLE_VERSION_REQUIRED'].includes(responseData?.code)) {
      editConflict.value = true
      return
    }
    if (responseData?.code === 'MEDIA_RIGHTS_REVIEW_REQUIRED' && responseData.report) {
      pendingMediaReport.value = responseData.report
      pendingMediaTarget.value = targetStatus
      pendingShopify.value = shopify
      mediaPublishReviewOpen.value = true
      return
    }
    if (responseData?.code === 'MEDIA_UNAVAILABLE') {
      toast.add({ color: 'error', title: t('articles.editor.mediaUnavailable'), duration: 10000 })
      return
    }
    toast.add({
      color: 'error',
      title: fetchErrorMessage(e, t('common.messages.saveFailed')),
    })
  } finally {
    submitting.value = false
  }
}

const openChecksPanel = () => {
  settingsExpanded.value = true
  settingsTab.value = 'checks'
  if (window.matchMedia('(max-width: 1279px)').matches) sidebarOpen.value = true
}
const openMediaRightsPanel = () => {
  mediaPublishReviewOpen.value = false
  openChecksPanel()
}
const verifyGeneratedFacts = () => {
  openChecksPanel()
  void runFactCheck()
}
const confirmMediaRightsPublish = async () => {
  const fingerprint = pendingMediaReport.value?.fingerprint
  if (!fingerprint) return
  mediaPublishReviewOpen.value = false
  await submit(pendingMediaTarget.value, { fingerprint, acknowledged: true }, pendingShopify.value)
}

const hasChanges = computed(() => {
  // A rewritten translation is unsaved work too — leaving would drop it just as silently.
  if (tr.isDirty) return true
  return serializeSourceState() !== sourceBaseline.value
})

const allowNavigation = shallowRef(false)
const pendingDestination = shallowRef<string | null>(null)

const restoreRevision = async (snapshot: ArticleRevisionSnapshot) => {
  if (submitting.value || aiGenerating.value || !tr.isSource) return
  if (
    hasChanges.value &&
    !(await confirm({
      title: t('articles.editor.history.restoreConfirm'),
      message: t('common.messages.discardChangesText'),
      confirmText: t('articles.editor.history.loadDraft'),
      cancelText: t('common.actions.cancel'),
      variant: 'danger',
    }))
  )
    return
  const { tagIds, ...fields } = snapshot
  Object.assign(editedArticle.value, fields)
  articleTags.value = tagIds
  historyOpen.value = false
  toast.add({
    color: 'success',
    title: t('articles.editor.history.loaded'),
    description: t('articles.editor.history.loadedDescription'),
  })
}

const downloadDraft = () => {
  const snapshot = tr.isSource
    ? { article: editedArticle.value, tagIds: articleTags.value }
    : { articleId: article.value?.id, language: tr.activeLang, ...tr.draft }
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${articleSlug(editedArticle.value.title) || 'article'}-draft.json`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const reloadLatest = async () => {
  if (
    !(await confirm({
      title: t('articles.editor.history.reloadLatest'),
      message: t('articles.editor.history.reloadConfirm'),
      confirmText: t('articles.editor.history.reloadLatest'),
      cancelText: t('common.actions.cancel'),
      variant: 'danger',
    }))
  )
    return
  allowNavigation.value = true
  window.location.reload()
}

// Returning restores the store's article, so it takes the author's edits of the result along.
const keepGeneratedEdits = () => {
  const { title, excerpt, content, slug, imageUrl, imageCredit, coverMediaId, sources, answer, keyTakeaways, faq } =
    editedArticle.value
  generation.article = {
    ...generation.article,
    title,
    excerpt,
    content,
    slug,
    imageUrl,
    imageCredit,
    coverMediaId,
    sources,
    answer,
    keyTakeaways,
    faq,
    tags: articleTags.value,
  }
}

onBeforeRouteLeave((to) => {
  // A running generation keeps going in the store; the result is waiting when the author returns.
  if (aiGenerating.value) return true
  const onGeneratedSource = isNew ? newArticleLanguage.value === generation.language : tr.isSource
  if (aiRun.value && onGeneratedSource && !tr.isDirty) {
    keepGeneratedEdits()
    return true
  }
  if (allowNavigation.value || !hasChanges.value) return true
  pendingDestination.value = to.fullPath
  discardConfirmOpen.value = true
  return false
})

if (import.meta.client) {
  useEventListener(window, 'beforeunload', (event) => {
    if (allowNavigation.value || aiGenerating.value || !hasChanges.value) return
    event.preventDefault()
  })
}

// The leave guard decides whether unsaved work needs a confirmation.
const goBack = () => router.push(localePath({ name: 'admin' }))

const confirmDiscard = async () => {
  const destination = pendingDestination.value ?? localePath({ name: 'admin' })
  if (ownsGeneration.value && !generation.running) {
    // Discarded on purpose, so it must not come back as a recovery offer.
    if (generation.sessionId) void dismissGenerationSession(generation.sessionId).catch(() => undefined)
    generation.clear()
  }
  allowNavigation.value = true
  discardConfirmOpen.value = false
  await router.push(destination)
}

const discardTranslation = async () => {
  await tr.discard()
  discardTranslationOpen.value = false
}

const translationActions = computed(() => [
  {
    label: t('articles.translations.actions.retranslate'),
    icon: 'mdi:translate',
    disabled: tr.isDirty,
    onSelect: () => tr.translateNow(),
  },
  {
    label: t('articles.translations.actions.discard'),
    icon: 'mdi:delete-outline',
    color: 'error' as const,
    onSelect: () => {
      discardTranslationOpen.value = true
    },
  },
])

watch(
  () => editedArticle.value.title,
  (newTitle) => {
    if (isNew && !slugTouched.value) editedArticle.value.slug = articleSlug(newTitle ?? '')
  },
  // The generated title may already be in place when the author returns to the editor.
  { immediate: true },
)

const settingsPanelEvents = {
  'onUpdate:tab': (value: 'article' | 'ai' | 'checks') => (settingsTab.value = value),
  'onUpdate:selectedSeries': (value: ArticleSeriesSelection | null | undefined) =>
    (selectedSeries.value = value ?? null),
  'onUpdate:customPrompt': (value: string) => (customPrompt.value = value),
  'onUpdate:aiOptions': (value: ArticleGenerationOptions) => (aiOptions.value = value),
  'onUpdate:releaseAt': (value: string | null) => (releaseAtInput.value = value),
  'onUpdate:sources': (value: string[]) => (sourcesModel.value = value),
  onUpload: handleUpload,
  onGenerate: generateAIContent,
  onAddTag: addTag,
  onRemoveTag: removeTag,
  onQuickRelease: setReleaseQuick,
  onRetryOptimization: retryOptimization,
  onNavigateOptimization: navigateOptimization,
  onRunFactCheck: runFactCheck,
  onLoadFactCheckHistory: loadFactCheckHistory,
  onNavigateFactCheck: navigateFactCheck,
  onNavigateFactCheckSources: navigateFactCheckSources,
  onNavigateMedia: navigateMedia,
  onAttachMedia: attachMedia,
  onRefreshMediaRights: refreshMediaRights,
}
const settingsPanelBindings = computed(
  () =>
    ({
      ...settingsPanelEvents,
      tab: settingsTab.value,
      selectedSeries: selectedSeries.value,
      customPrompt: customPrompt.value,
      aiOptions: aiOptions.value,
      releaseAt: releaseAtInput.value,
      sources: sourcesModel.value,
      article: article.value,
      imageUrl: editedArticle.value.imageUrl,
      articleTags: articleTags.value,
      aiAvailable: aiAvailable.value,
      aiGenerating: aiGenerating.value,
      optimizationState: aiGenerating.value ? 'analyzing' : optimizationState.value,
      optimizationResult: aiGenerating.value ? null : optimizationResult.value,
      factCheckState: factCheckState.value,
      factCheckResult: factCheckResult.value,
      factCheckHistory: factCheckHistory.value,
      factCheckHistoryPending: factCheckHistoryPending.value,
      factCheckHistoryError: factCheckHistoryError.value,
      factCheckCanRun: factCheckCanRun.value,
      factCheckErrorKind: factCheckErrorKind.value,
      mediaRightsState: mediaRightsState.value,
      mediaRightsResult: mediaRightsResult.value,
    }) satisfies InstanceType<typeof SettingsPanel>['$props'],
)
</script>
