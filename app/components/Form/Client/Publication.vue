<template>
  <section class="space-y-4">
    <div>
      <h3 class="text-base font-semibold text-highlighted">{{ $t('common.preferences.aiPage.automation') }}</h3>
      <p class="mt-1 text-sm text-muted">{{ $t('common.preferences.aiPage.automationDescription') }}</p>
    </div>

    <div class="overflow-hidden rounded-(--topiqu-surface-radius) border border-default bg-default">
      <div class="flex items-center gap-3 border-b border-default px-4 py-4 sm:px-5">
        <UIcon
          :name="!allowed ? 'mdi:lock-outline' : autoRelease ? 'mdi:publish' : 'mdi:file-document-edit-outline'"
          class="hidden size-5 shrink-0 text-muted sm:block"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold text-highlighted">{{ $t('common.preferences.autoRelease.title') }}</p>
          <p class="mt-0.5 text-sm leading-5 text-muted">
            {{
              !allowed
                ? $t('common.preferences.autoRelease.planRequired')
                : autoRelease
                  ? $t('common.preferences.autoRelease.warning')
                  : $t('common.preferences.autoRelease.desc')
            }}
          </p>
        </div>
        <USwitch
          :modelValue="allowed && autoRelease"
          :disabled="!allowed"
          :aria-label="$t('common.preferences.autoRelease.title')"
          @update:modelValue="setAutoRelease($event as boolean)"
        />
      </div>

      <div class="p-4 sm:p-5">
        <FormClientReleaseSchedule
          v-model:frequency="frequency"
          v-model:schedule="schedule"
          :articlesRemaining="articlesRemaining"
          :articleQuality="articleQuality"
          :nextReleaseAt="nextReleaseAt"
        />
      </div>

      <div class="flex items-center gap-3 border-t border-default px-4 py-4 sm:px-5">
        <UIcon name="mdi:playlist-plus" class="hidden size-5 shrink-0 text-muted sm:block" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5">
            <p class="text-sm font-semibold text-highlighted">{{ $t('common.preferences.aiSeries.title') }}</p>
            <UTooltip :text="$t('common.preferences.aiSeries.description')">
              <UButton
                icon="mdi:information-outline"
                color="neutral"
                variant="ghost"
                size="xs"
                :aria-label="$t('common.preferences.aiSeries.description')"
              />
            </UTooltip>
          </div>
          <p class="mt-0.5 text-sm leading-5 text-muted">{{ $t('common.preferences.aiSeries.summary') }}</p>
        </div>
        <USwitch v-model="aiSeriesEnabled" :aria-label="$t('common.preferences.aiSeries.title')" />
      </div>
    </div>

    <AppConfirmDialog
      v-model:open="confirmingAutoRelease"
      :title="$t('common.preferences.autoRelease.confirmTitle')"
      :message="$t('common.preferences.autoRelease.confirmMessage')"
      icon="mdi:alert-rhombus-outline"
      :confirmText="$t('common.actions.enable')"
      :cancelText="$t('common.actions.cancel')"
      @confirm="confirmAutoRelease"
    />
  </section>
</template>

<script setup lang="ts">
import type { ArticleQuality } from '~~/shared/utils/articleQuality'
import type { GenerationFrequency } from '~~/generated/zenstack/models'
import type { ReleaseScheduleSettings } from '~~/shared/utils/releaseSchedule'

const props = defineProps<{
  plan: string
  articlesRemaining?: number | null
  articleQuality?: ArticleQuality
  nextReleaseAt?: string | null
}>()
const frequency = defineModel<GenerationFrequency>('frequency', { required: true })
const schedule = defineModel<ReleaseScheduleSettings>('schedule', { required: true })
const autoRelease = defineModel<boolean>('autoRelease', { required: true })
const aiSeriesEnabled = defineModel<boolean>('aiSeriesEnabled', { required: true })

const allowed = computed(() => hasProPlan(props.plan))
const confirmingAutoRelease = shallowRef(false)
// Releasing without a review is the risky direction, so only turning it on asks first.
const setAutoRelease = (value: boolean) => {
  if (value) confirmingAutoRelease.value = true
  else autoRelease.value = false
}
const confirmAutoRelease = () => {
  autoRelease.value = true
  confirmingAutoRelease.value = false
}
</script>
