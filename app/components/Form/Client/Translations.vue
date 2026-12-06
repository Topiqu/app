<template>
  <section class="space-y-4" :class="disabled && 'opacity-60 pointer-events-none'">
    <div>
      <h3 class="text-base font-semibold text-highlighted">{{ $t('common.preferences.translation.title') }}</h3>
      <p class="mt-1 text-sm text-muted">{{ $t('common.preferences.translation.desc') }}</p>
    </div>

    <div class="rounded-(--topiqu-surface-radius) border border-default bg-default p-5 sm:p-6">
      <div class="grid gap-6 lg:grid-cols-2">
        <div class="flex min-w-0 flex-col gap-2">
          <AppFormLabel :forId="modeId" :text="$t('common.preferences.translation.mode.label')" />
          <USelectMenu :id="modeId" v-model="mode" valueKey="value" labelKey="label" :items="modeOptions" upwards />
        </div>
        <div v-if="mode === 'AUTO' || mode === 'HYBRID'" class="flex min-w-0 flex-col gap-2">
          <AppFormLabel :forId="selectionId" :text="$t('common.preferences.translation.selection.label')" />
          <USelectMenu
            :id="selectionId"
            v-model="selection"
            valueKey="value"
            labelKey="label"
            :items="selectionOptions"
            upwards
          />
          <p class="text-xs leading-5 text-muted">
            {{ $t(`common.preferences.translation.selection.help.${selection}`) }}
          </p>
        </div>
      </div>

      <FormClientTranslationLanguages
        v-if="mode !== 'OFF'"
        v-model="languages"
        class="mt-6"
        :language
        :plan
        :limit
        :extra
        :canBuy
        :currency
        @purchased="emit('purchased')"
      />

      <div
        v-if="mode === 'AUTO' || mode === 'HYBRID'"
        class="mt-5 flex items-start gap-3 border-t border-default pt-5 text-muted"
      >
        <UIcon name="mdi:information-outline" class="mt-0.5 size-4 shrink-0" />
        <p class="text-xs leading-5">{{ $t('common.preferences.translation.tokenWarning') }}</p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
const { language, plan, limit, extra, canBuy, currency, disabled } = defineProps<{
  language: string
  plan: string
  limit: number
  extra: number
  canBuy: boolean
  currency: string
  disabled?: boolean
}>()
const mode = defineModel<'OFF' | 'MANUAL' | 'AUTO' | 'HYBRID'>('mode', { required: true })
const selection = defineModel<'SMART' | 'ALL'>('selection', { required: true })
const languages = defineModel<string[]>('languages', { required: true })
const emit = defineEmits<{ purchased: [] }>()

const { t } = useI18n()
const modeId = useId()
const selectionId = useId()

const modeOptions = computed(() =>
  (['OFF', 'MANUAL', 'AUTO', 'HYBRID'] as const).map((value) => ({
    value,
    label: t(`common.preferences.translation.mode.options.${value}`),
  })),
)
const selectionOptions = computed(() =>
  (['SMART', 'ALL'] as const).map((value) => ({
    value,
    label: t(`common.preferences.translation.selection.options.${value}`),
  })),
)
</script>
