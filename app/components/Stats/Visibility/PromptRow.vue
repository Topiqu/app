<template>
  <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 py-1">
    <UCollapsible v-model:open="open" class="contents" :ui="{ content: 'col-span-2 row-start-2' }">
      <UButton
        type="button"
        color="neutral"
        variant="ghost"
        :ui="{ base: 'group/prompt h-auto min-h-10 w-full items-start justify-start px-3 py-2.5' }"
      >
        <span class="flex w-full items-start gap-3 text-left">
          <span class="mt-1.5 size-2.5 shrink-0 rounded-full" :class="tones[outcome.status]" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="flex min-w-0 items-start gap-2">
              <span
                class="min-w-0 flex-1 whitespace-normal text-sm font-medium leading-5 text-highlighted"
                :class="{ 'line-clamp-2 sm:line-clamp-1': !open }"
                >{{ prompt.text }}</span
              >
              <UBadge v-if="!prompt.active" color="warning" variant="subtle" size="sm" icon="mdi:pause">
                {{ $t('visibility.prompts.paused') }}
              </UBadge>
              <UBadge
                v-if="counted"
                :color="outcome.status === 'CITED' ? 'success' : 'neutral'"
                variant="soft"
                size="sm"
                class="shrink-0 tabular-nums"
                :title="$t(`visibility.outcome.${outcome.status}`, outcome)"
              >
                <span aria-hidden="true">{{ outcome.cited }}/{{ outcome.checked }}</span>
                <span class="sr-only">{{ $t(`visibility.outcome.${outcome.status}`, outcome) }}</span>
              </UBadge>
              <span v-else class="shrink-0 text-xs leading-5 text-muted">
                {{ $t(`visibility.outcome.${outcome.status}`, outcome) }}
              </span>
              <UIcon
                v-if="prompt.latestRuns.length"
                name="mdi:chevron-down"
                class="mt-0.5 size-4 shrink-0 text-muted transition-transform group-data-[state=open]/prompt:rotate-180"
                aria-hidden="true"
              />
            </span>
            <span v-if="citing.length" class="mt-1 flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted">
              {{ $t('visibility.opportunities.citing') }}
              <UBadge v-for="domain in citing" :key="domain" color="neutral" variant="outline" size="sm">
                {{ domain }}
              </UBadge>
              <span v-if="citingRest > 0" class="tabular-nums">+{{ citingRest }}</span>
            </span>
            <span v-if="prompt.effect" class="mt-1 block whitespace-normal text-xs text-muted">
              {{
                $t('visibility.opportunities.effect', {
                  title: prompt.effect.article.title,
                  after: prompt.effect.after.cited,
                  afterTotal: prompt.effect.after.checked,
                  before: prompt.effect.before.cited,
                  beforeTotal: prompt.effect.before.checked,
                })
              }}
            </span>
          </span>
        </span>
      </UButton>

      <template #content>
        <p class="px-3 py-2 text-xs text-muted">
          <template v-if="counted">{{ $t(`visibility.outcome.${outcome.status}`, outcome) }} · </template>
          {{ prompt.language.toUpperCase() }} · {{ $t(`visibility.prompts.sources.${prompt.source}`) }}
        </p>
        <ul class="mx-3 mt-2 divide-y divide-default border-t border-default">
          <li v-for="run in prompt.latestRuns" :key="run.id">
            <UCollapsible>
              <UButton
                type="button"
                color="neutral"
                variant="ghost"
                class="group/run w-full"
                :ui="{ base: 'h-auto min-h-10 justify-start px-3 py-2.5' }"
              >
                <span class="flex w-full items-center gap-3 text-left text-sm">
                  <span class="size-2 shrink-0 rounded-full" :class="tones[runOutcome(run)]" aria-hidden="true" />
                  <span class="min-w-0 flex-1 font-medium text-highlighted">
                    {{ $t(`visibility.providers.${run.provider}`) }}
                  </span>
                  <span class="text-xs text-muted">{{ $t(`visibility.runs.${runOutcome(run)}`) }}</span>
                  <NuxtTime :datetime="run.executedAt" relative class="hidden text-xs text-muted sm:inline" />
                  <UIcon
                    name="mdi:chevron-down"
                    class="size-4 shrink-0 text-muted transition-transform group-data-[state=open]/run:rotate-180"
                    aria-hidden="true"
                  />
                </span>
              </UButton>
              <template #content>
                <div class="space-y-4 border-t border-default bg-elevated/35 px-4 py-4">
                  <p v-if="run.status === 'FAILED'" class="text-sm text-error">
                    {{ $t('visibility.messages.failed') }}
                  </p>
                  <div v-else-if="run.responseText">
                    <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                      {{ $t('visibility.runs.response') }}
                    </p>
                    <StatsAnswerMarkdown :text="run.responseText" class="max-h-96 overflow-y-auto pr-2" />
                  </div>
                  <div v-if="run.citations.length">
                    <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                      {{ $t('visibility.runs.citations') }}
                    </p>
                    <ul class="space-y-2">
                      <li
                        v-for="citation in run.citations"
                        :key="citation.normalizedUrl"
                        class="flex items-start gap-2 text-sm"
                      >
                        <UIcon
                          :name="citation.owned ? 'mdi:check-circle' : 'mdi:link-variant'"
                          :class="citation.owned ? 'text-success' : 'text-muted'"
                          class="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <a
                          :href="citation.url"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="min-w-0 truncate text-primary hover:underline"
                        >
                          {{ citation.title || citation.domain }}
                        </a>
                        <span v-if="citation.productName" class="shrink-0 text-xs text-muted">
                          {{ $t('visibility.runs.product', { name: citation.productName }) }}
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
              </template>
            </UCollapsible>
          </li>
        </ul>
      </template>
    </UCollapsible>

    <div class="col-start-2 row-start-1 flex shrink-0 items-center gap-1">
      <UButton
        v-if="opportunityAction"
        :to="opportunityAction.to"
        size="sm"
        variant="soft"
        :icon="opportunityAction.icon"
        :aria-label="$t(opportunityAction.label)"
      >
        <span class="hidden sm:inline">{{ $t(opportunityAction.label) }}</span>
      </UButton>
      <UButton
        v-if="canSample"
        size="sm"
        color="neutral"
        variant="ghost"
        icon="mdi:radar"
        square
        :loading="running"
        :disabled="!prompt.active || disabled"
        :aria-label="$t('visibility.prompts.run')"
        @click="emit('run')"
      />
      <UDropdownMenu :items="actions" :content="{ align: 'end' }">
        <UButton
          size="sm"
          color="neutral"
          variant="ghost"
          icon="mdi:dots-horizontal"
          square
          :aria-label="$t('visibility.prompts.actions')"
        />
      </UDropdownMenu>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

import type { VisibilityOverview, VisibilityPrompt } from '~/types/visibility'
const props = defineProps<{
  prompt: VisibilityPrompt
  /** Open opportunity: AI keeps citing other sites for this question. */
  opportunity?: VisibilityOverview['opportunities'][number]
  canSample: boolean
  canGenerate: boolean
  canEnableAi: boolean
  running: boolean
  disabled: boolean
  actions: DropdownMenuItem[][]
}>()
const emit = defineEmits<{ run: [] }>()
const localePath = useLocalePath()
const open = shallowRef(false)
const outcome = computed(() => promptOutcome(props.prompt.latestRuns))
const counted = computed(() => outcome.value.status === 'CITED' || outcome.value.status === 'NOT_CITED')
const citing = computed(() => props.opportunity?.citedDomains.slice(0, 3) ?? [])
const citingRest = computed(() => (props.opportunity?.citedDomains.length ?? 0) - citing.value.length)
const opportunityAction = computed(() => {
  if (!props.opportunity) return null
  const { article } = props.opportunity
  if (props.canGenerate)
    return {
      to: {
        path: localePath({ name: 'admin-editor-id', params: { id: article?.slug ?? 'new' } }),
        query: { ai: '1', prompt: props.prompt.text },
      },
      icon: article ? 'mdi:file-edit-outline' : 'mdi:plus',
      label: article ? 'visibility.opportunities.update' : 'visibility.opportunities.create',
    }
  if (props.canEnableAi)
    return {
      to: localePath({ name: 'settings', query: { tab: 'ai' } }),
      icon: 'mdi:robot-outline',
      label: 'visibility.opportunities.enableAi',
    }
  return null
})
const tones: Record<string, string> = {
  UNCHECKED: 'bg-accented',
  RUNNING: 'bg-info',
  FAILED: 'bg-error',
  CITED: 'bg-success',
  NOT_CITED: 'bg-neutral-400',
}
</script>
