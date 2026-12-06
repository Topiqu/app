<template>
  <section data-article-fact-check>
    <UCollapsible v-model:open="open">
      <UButton
        color="neutral"
        variant="ghost"
        type="button"
        class="w-full"
        :ui="{ trailingIcon: 'ms-auto' }"
        icon="mdi:shield-search"
        :trailingIcon="open ? 'mdi:chevron-up' : 'mdi:chevron-down'"
      >
        <span class="flex min-w-0 flex-1 items-center justify-between gap-3 text-left">
          <span class="font-semibold text-highlighted">{{ $t('articles.editor.factCheck.title') }}</span>
          <UIcon v-if="locked" name="mdi:lock-outline" class="size-4 text-muted" />
          <span
            v-else-if="result"
            class="text-sm font-semibold tabular-nums"
            :class="
              result.counts.problematic || state === 'stale' || changedSources?.size ? 'text-warning' : 'text-success'
            "
          >
            {{ result.counts.supported }}/{{ result.counts.total }}
          </span>
        </span>
      </UButton>
      <template #content>
        <div class="mt-2 border-l-2 border-primary/35 pl-4">
          <p class="text-xs leading-5 text-muted">{{ $t('articles.editor.factCheck.description') }}</p>

          <p v-if="!locked && can('TENANT_SETTINGS')" class="mt-2 text-xs leading-5 text-muted">
            <UIcon name="mdi:database-search-outline" class="mr-1 inline size-4 align-text-bottom" />
            {{ $t('articles.editor.factCheck.companyDescription') }}
          </p>

          <div v-if="!locked" class="mt-3 space-y-2 border-t border-default pt-3">
            <UFormField
              v-if="history.length"
              :label="$t('articles.editor.factCheck.historyTitle')"
              :help="$t('articles.editor.factCheck.historyHelp')"
            >
              <USelect
                :modelValue="result?.saved?.id"
                :items="historyItems"
                :placeholder="$t('articles.editor.factCheck.selectHistory')"
                :disabled="historyPending || state === 'running'"
                class="w-full"
                size="sm"
                @update:modelValue="$emit('loadHistory', $event)"
              />
            </UFormField>
            <p v-else-if="historyPending" class="text-xs text-muted">{{ $t('common.loading') }}</p>
            <p v-else class="text-xs text-muted">{{ $t('articles.editor.factCheck.historyEmpty') }}</p>
            <UButton
              v-if="historyError"
              color="neutral"
              variant="link"
              size="xs"
              icon="mdi:refresh"
              @click="$emit('loadHistory')"
            >
              {{ $t('common.messages.retry') }}
            </UButton>
          </div>

          <UButton
            v-if="locked"
            class="mt-3"
            size="sm"
            variant="soft"
            icon="mdi:star-four-points"
            :to="localePath({ name: 'settings', query: { tab: 'billing' } })"
          >
            {{ $t('articles.editor.ai.upsell.cta') }}
          </UButton>

          <div v-else-if="state === 'running'" class="mt-4 space-y-2" aria-live="polite">
            <p class="text-sm text-muted">{{ $t('articles.editor.factCheck.running') }}</p>
            <UProgress :aria-label="$t('articles.editor.factCheck.running')" />
          </div>

          <UAlert
            v-else-if="state === 'error'"
            class="mt-4"
            color="error"
            variant="soft"
            icon="mdi:alert-circle-outline"
            :title="$t('articles.editor.factCheck.errorTitle')"
            :description="$t(`articles.editor.factCheck.error.${errorKind}`)"
          />

          <template v-if="!locked && result && state !== 'running'">
            <div class="mt-4 flex items-start justify-between gap-3">
              <div>
                <p class="text-2xl font-bold tabular-nums text-highlighted">{{ result.counts.total }}</p>
                <p class="text-xs text-muted">{{ $t('articles.editor.factCheck.claimsFound') }}</p>
              </div>
              <UBadge v-if="state === 'stale' || changedSources?.size" color="warning" variant="soft">
                {{ $t('articles.editor.factCheck.stale') }}
              </UBadge>
            </div>

            <p class="mt-2 text-xs text-muted">
              {{ $t('articles.editor.factCheck.checkedAt', { date: formatDate(result.analyzedAt) }) }}
            </p>
            <p class="mt-1 text-xs" :class="result.saved ? 'text-muted' : 'text-warning'">
              {{
                result.saved
                  ? $t('articles.editor.factCheck.savedRevision', { version: result.saved.editVersion })
                  : $t('articles.editor.factCheck.notSaved')
              }}
            </p>
            <div v-if="companySources.length" class="mt-3 space-y-2">
              <UButton
                color="neutral"
                variant="outline"
                size="xs"
                icon="mdi:refresh"
                :loading="checkingFreshness"
                @click="checkFreshness"
              >
                {{ $t('articles.editor.factCheck.checkFreshness') }}
              </UButton>
              <p v-if="freshnessError" class="text-xs text-error">{{ $t('common.messages.loadFailedTitle') }}</p>
              <p
                v-else-if="changedSources !== null"
                class="text-xs"
                :class="changedSources.size ? 'text-warning' : 'text-muted'"
              >
                {{
                  $t(
                    changedSources.size
                      ? 'articles.editor.factCheck.companyChanged'
                      : 'articles.editor.factCheck.companyUnchanged',
                  )
                }}
              </p>
            </div>
            <div class="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div class="rounded-md bg-default p-2">
                <span class="text-muted">{{ $t('articles.editor.factCheck.supported') }}</span>
                <strong class="float-right tabular-nums text-success">{{ result.counts.supported }}</strong>
              </div>
              <div class="rounded-md bg-default p-2">
                <span class="text-muted">{{ $t('articles.editor.factCheck.problematic') }}</span>
                <strong class="float-right tabular-nums text-error">{{ result.counts.problematic }}</strong>
              </div>
            </div>

            <UAlert
              v-if="!result.claims.length"
              class="mt-4"
              color="neutral"
              variant="soft"
              icon="mdi:information-outline"
              :title="$t('articles.editor.factCheck.noClaimsTitle')"
              :description="$t('articles.editor.factCheck.noClaimsDescription')"
            />

            <div v-if="sourceIssues.length" class="mt-4">
              <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                {{ $t('articles.editor.factCheck.sourceIssues') }}
              </p>
              <ul class="space-y-2">
                <li
                  v-for="source in sourceIssues"
                  :key="source.index"
                  class="rounded-md border border-warning/30 bg-warning/5 p-2.5"
                >
                  <div class="flex min-w-0 items-start gap-2">
                    <UIcon name="mdi:link-variant-off" class="mt-0.5 size-4 shrink-0 text-warning" />
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-xs font-medium text-highlighted">{{ source.url }}</p>
                      <p class="mt-0.5 text-xs text-muted">
                        {{ $t(`articles.editor.factCheck.sourceStatus.${source.status}`) }}
                      </p>
                    </div>
                    <UButton
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      icon="mdi:arrow-right"
                      :aria-label="$t('articles.editor.optimization.goTo')"
                      @click="$emit('navigateSources')"
                    />
                  </div>
                </li>
              </ul>
            </div>

            <ul v-if="reviewClaims.length" class="mt-4 space-y-3">
              <li v-for="claim in reviewClaims" :key="claim.id" class="rounded-md border border-default bg-default p-3">
                <div class="flex items-start gap-2">
                  <UIcon
                    :name="verdictIcon(claim.verdict)"
                    class="mt-0.5 size-4 shrink-0"
                    :class="verdictClass(claim.verdict)"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <UBadge :color="verdictColor(claim.verdict)" variant="soft" size="sm">
                        {{ $t(`articles.editor.factCheck.verdict.${claim.verdict}`) }}
                      </UBadge>
                      <UBadge v-if="claim.importance === 'high'" color="neutral" variant="outline" size="sm">
                        {{ $t('articles.editor.factCheck.highImportance') }}
                      </UBadge>
                    </div>
                    <blockquote class="mt-2 text-sm font-medium leading-5 text-highlighted">
                      “{{ claim.text }}”
                    </blockquote>
                    <p class="mt-2 text-xs leading-5 text-muted">{{ claim.explanation }}</p>
                    <ArticleEditorFactCheckEvidence
                      :matches="claim.sourceMatches"
                      :sources="result.sources"
                      :freshness="freshness"
                    />
                  </div>
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="mdi:arrow-right"
                    :aria-label="$t('articles.editor.factCheck.goToClaim')"
                    :disabled="state === 'stale'"
                    @click="$emit('navigate', claim.blockIndex)"
                  />
                </div>
              </li>
            </ul>

            <UCollapsible v-if="supportedClaims.length" v-model:open="supportedOpen" class="mt-4">
              <UButton
                color="neutral"
                variant="ghost"
                size="sm"
                class="w-full"
                :ui="{ trailingIcon: 'ms-auto' }"
                icon="mdi:check-circle-outline"
                :trailingIcon="supportedOpen ? 'mdi:chevron-up' : 'mdi:chevron-down'"
                :label="$t('articles.editor.factCheck.supportedClaims', { count: supportedClaims.length })"
              />
              <template #content>
                <ul class="mt-2 space-y-2">
                  <li
                    v-for="claim in supportedClaims"
                    :key="claim.id"
                    class="flex items-start gap-2 text-xs text-muted"
                  >
                    <UIcon name="mdi:check" class="mt-0.5 size-3.5 shrink-0 text-success" />
                    <div class="min-w-0 flex-1">
                      <UButton
                        color="neutral"
                        variant="link"
                        size="xs"
                        :ui="{ base: 'h-auto whitespace-normal p-0 text-left font-normal' }"
                        :disabled="state === 'stale'"
                        @click="$emit('navigate', claim.blockIndex)"
                      >
                        {{ claim.text }}
                      </UButton>
                      <ArticleEditorFactCheckEvidence
                        :matches="claim.sourceMatches"
                        :sources="result.sources"
                        :freshness="freshness"
                      />
                    </div>
                  </li>
                </ul>
              </template>
            </UCollapsible>
          </template>

          <UButton
            v-if="!locked && state !== 'running'"
            class="mt-4 w-full"
            color="primary"
            variant="soft"
            icon="mdi:shield-search"
            :disabled="!canRun"
            @click="$emit('run')"
          >
            {{ result ? $t('articles.editor.factCheck.runAgain') : $t('articles.editor.factCheck.run') }}
          </UButton>
          <p v-if="!locked && !canRun" class="mt-2 text-xs text-muted">
            {{ $t('articles.editor.factCheck.notEnoughContent') }}
          </p>
          <p v-if="result" class="mt-3 text-[11px] leading-4 text-muted">
            {{ $t('articles.editor.factCheck.disclaimer') }}
          </p>
        </div>
      </template>
    </UCollapsible>
  </section>
</template>

<script setup lang="ts">
import type {
  ArticleFactCheckResult,
  FactCheckKnowledgeFreshness,
  FactCheckHistoryEntry,
} from '~~/shared/types/articleFactCheck'

import type { ArticleFactCheckState, ArticleFactCheckErrorKind } from '~/composables/useArticleFactCheck'

const props = defineProps<{
  state: ArticleFactCheckState
  result: ArticleFactCheckResult | null
  history: FactCheckHistoryEntry[]
  historyPending: boolean
  historyError: boolean
  canRun: boolean
  errorKind: ArticleFactCheckErrorKind
  locked?: boolean
}>()
defineEmits<{ run: []; navigate: [blockIndex: number]; navigateSources: []; loadHistory: [reportId?: string] }>()

const localePath = useLocalePath()
const can = useTenantScope()
const { locale, t } = useI18n()
const formatDate = (date: string) =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date))
const historyItems = computed(() =>
  props.history.map((entry) => ({
    value: entry.id,
    label: t('articles.editor.factCheck.historyEntry', {
      version: entry.editVersion,
      date: formatDate(entry.analyzedAt),
    }),
  })),
)
const companySources = computed(() => (props.result?.sources ?? []).filter((source) => source.knowledge))
const freshness = shallowRef<Map<number, FactCheckKnowledgeFreshness> | null>(null)
const changedSources = computed(() =>
  freshness.value ? new Set([...freshness.value].filter(([, state]) => state.changed).map(([index]) => index)) : null,
)
const freshnessError = shallowRef(false)
const checkingFreshness = shallowRef(false)
watch(
  () => props.result,
  () => {
    freshness.value = null
    freshnessError.value = false
    checkingFreshness.value = false
  },
)
const checkFreshness = async () => {
  if (checkingFreshness.value) return
  const report = props.result
  const sources = companySources.value
  checkingFreshness.value = true
  freshnessError.value = false
  try {
    const states = await $fetch<FactCheckKnowledgeFreshness[], '/api/articles/fact-check-freshness'>(
      '/api/articles/fact-check-freshness',
      {
        method: 'POST',
        body: { sources: sources.map((source) => source.knowledge!) },
      },
    )
    if (props.result === report)
      freshness.value = new Map(
        sources.flatMap((source, index) => (states[index] ? [[source.index, states[index]!] as const] : [])),
      )
  } catch {
    if (props.result === report) {
      freshness.value = null
      freshnessError.value = true
    }
  } finally {
    if (props.result === report) checkingFreshness.value = false
  }
}
const open = shallowRef(false)
const supportedOpen = shallowRef(false)
// Recheck when the report arrives or the user reopens it. No polling or provider call.
watch([() => props.result, open], ([report, isOpen]) => {
  if (report && isOpen && companySources.value.length && !checkingFreshness.value) void checkFreshness()
})
const sorted = computed(() => sortFactCheckClaims(props.result?.claims ?? []))
const supportedClaims = computed(() => sorted.value.filter((claim) => claim.verdict === 'supported'))
const reviewClaims = computed(() => sorted.value.filter((claim) => claim.verdict !== 'supported'))
const sourceIssues = computed(() => (props.result?.sources ?? []).filter((source) => source.status !== 'ready'))
const verdictColor = (verdict: FactCheckVerdict) =>
  ({
    supported: 'success',
    partial: 'warning',
    unsupported: 'warning',
    contradicted: 'error',
    unverifiable: 'neutral',
  })[verdict] as 'success' | 'warning' | 'error' | 'neutral'
const verdictIcon = (verdict: FactCheckVerdict) =>
  ({
    supported: 'mdi:check-circle-outline',
    partial: 'mdi:circle-half-full',
    unsupported: 'mdi:help-circle-outline',
    contradicted: 'mdi:close-circle-outline',
    unverifiable: 'mdi:minus-circle-outline',
  })[verdict]
const verdictClass = (verdict: FactCheckVerdict) =>
  ({
    supported: 'text-success',
    partial: 'text-warning',
    unsupported: 'text-warning',
    contradicted: 'text-error',
    unverifiable: 'text-muted',
  })[verdict]
</script>
