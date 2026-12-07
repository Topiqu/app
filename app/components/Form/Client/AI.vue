<template>
  <div class="space-y-10">
    <header>
      <h2 class="text-xl font-bold text-highlighted">{{ $t('common.preferences.aiPage.title') }}</h2>
      <p class="mt-1 max-w-2xl text-sm leading-6 text-muted">
        {{ $t('common.preferences.aiPage.description') }}
      </p>
    </header>

    <section class="space-y-4">
      <div>
        <h3 class="text-base font-semibold text-highlighted">{{ $t('common.preferences.aiAuthor.title') }}</h3>
        <p class="mt-1 text-sm text-muted">{{ $t('common.preferences.aiAuthor.description') }}</p>
      </div>

      <div class="overflow-hidden rounded-(--topiqu-surface-radius) border border-default bg-default">
        <div class="grid gap-6 border-b border-default p-5 sm:grid-cols-[7rem_minmax(0,1fr)] sm:p-6">
          <div class="flex flex-col items-start gap-2">
            <AppFormLabel :text="$t('common.avatar.ai.label')" />
            <UserPictureUploader
              v-model="avatarUrl"
              :api="`/api/clients/${clientId}/ai-avatar`"
              :name="username || $t('common.preferences.aiAuthor.title')"
              @upload="onAvatarUploaded"
            >
              <template #default="{ open }">
                <button
                  type="button"
                  class="group relative rounded-full outline-none ring-1 ring-default transition hover:ring-primary focus-visible:ring-2 focus-visible:ring-primary"
                  :aria-label="`${$t('common.actions.change')} ${$t('common.avatar.ai.label')}`"
                  @click="open"
                >
                  <UserPicture :url="avatarUrl" size="xl" :name="username || $t('common.preferences.aiAuthor.title')" />
                  <span
                    class="absolute inset-0 grid place-items-center rounded-full bg-neutral-950/0 text-white transition group-hover:bg-neutral-950/45 group-focus-visible:bg-neutral-950/45"
                  >
                    <UIcon
                      name="mdi:camera-outline"
                      class="size-6 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100"
                    />
                  </span>
                </button>
              </template>
            </UserPictureUploader>
            <span class="text-xs text-muted">{{ $t('common.actions.change') }}</span>
          </div>

          <div class="grid min-w-0 gap-5">
            <AppFormField
              v-model="username"
              :label="$t('common.preferences.aiAuthor.username.label')"
              :placeholder="$t('common.preferences.aiAuthor.username.placeholder')"
              type="text"
            />
            <AppFormField
              v-model="bio"
              :label="$t('common.preferences.aiAuthor.bio.label')"
              :placeholder="$t('common.preferences.aiAuthor.bio.placeholder')"
              type="textarea"
              :rows="3"
              :maxLength="BIO_MAX_LENGTH"
            />
          </div>
        </div>

        <div class="grid gap-x-8 gap-y-6 p-5 sm:p-6 lg:grid-cols-2">
          <div class="flex min-w-0 flex-col gap-2">
            <AppFormLabel :text="$t('common.preferences.aiAuthor.toneOfVoice.label')" />
            <AppFormField
              v-model="aiToneOfVoice"
              type="text"
              :placeholder="$t('common.preferences.aiAuthor.toneOfVoice.placeholder')"
            />
            <div class="mt-1 flex flex-wrap gap-2">
              <UButton
                v-for="suggestion in toneSuggestions"
                :key="suggestion"
                color="neutral"
                :variant="aiToneOfVoice.includes(suggestion) ? 'soft' : 'outline'"
                size="xs"
                class="rounded-full"
                @click="toggleToneSuggestion(suggestion)"
              >
                {{ suggestion }}
              </UButton>
            </div>
          </div>

          <FormClientControversyScale v-model="aiControversyLevel" />
        </div>
      </div>
    </section>

    <FormClientVoice />

    <FormClientArticleQuality v-model="articleQuality" />

    <div v-if="!setupOnly" class="space-y-4">
      <div>
        <h3 class="text-base font-semibold text-highlighted">{{ $t('common.preferences.aiPage.capabilities') }}</h3>
        <p class="mt-1 text-sm text-muted">{{ $t('common.preferences.aiPage.capabilitiesDescription') }}</p>
      </div>
      <slot name="features" />
    </div>

    <section class="space-y-4">
      <div>
        <h3 class="text-base font-semibold text-highlighted">{{ $t('common.preferences.aiPage.transparency') }}</h3>
        <p class="mt-1 text-sm text-muted">{{ $t('common.preferences.aiPage.transparencyDescription') }}</p>
      </div>
      <div class="flex items-start gap-4 rounded-(--topiqu-surface-radius) border border-default bg-default p-5 sm:p-6">
        <div class="grid size-10 shrink-0 place-items-center rounded-xl bg-elevated text-muted">
          <UIcon name="mdi:information-outline" class="size-5" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="text-sm font-semibold text-highlighted">{{ $t('common.preferences.aiDisclosure.title') }}</div>
          <div class="mt-1 text-sm leading-5 text-muted">{{ $t('common.preferences.aiDisclosure.desc') }}</div>
        </div>
        <USwitch v-model="discloseAiContent" :aria-label="$t('common.preferences.aiDisclosure.title')" />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { ArticleQuality } from '~~/shared/utils/articleQuality'

const { t } = useI18n()
const onAvatarUploaded = () => refreshClientSiteStatus()

const props = defineProps<{
  clientId: string
  username: string
  bio: string
  avatarUrl: string
  aiToneOfVoice?: string | null
  aiControversyLevel?: string | null
  setupOnly?: boolean
}>()
const emit = defineEmits<{
  'update:username': [string]
  'update:bio': [string]
  'update:aiToneOfVoice': [string | null]
  'update:aiControversyLevel': [ControversyLevel]
  'update:avatarUrl': [string]
}>()
defineSlots<{ features?: () => unknown }>()

const articleQuality = defineModel<ArticleQuality>('articleQuality', { required: true })
const discloseAiContent = defineModel<boolean>('discloseAiContent', { required: true })

const username = computed({
  get: () => props.username,
  set: (v) => emit('update:username', v),
})
const bio = computed({
  get: () => props.bio,
  set: (v) => emit('update:bio', v),
})
const aiToneOfVoice = computed({
  get: () => props.aiToneOfVoice ?? '',
  set: (v) => emit('update:aiToneOfVoice', v || null),
})

const toggleToneSuggestion = (suggestion: string) => {
  const current = aiToneOfVoice.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (current.includes(suggestion)) {
    aiToneOfVoice.value = current.filter((s) => s !== suggestion).join(', ')
  } else {
    aiToneOfVoice.value = [...current, suggestion].join(', ')
  }
}

const aiControversyLevel = computed({
  get: () => controversyLevelOf(props.aiControversyLevel),
  set: (v) => emit('update:aiControversyLevel', v),
})

const toneSuggestions = computed(() => [
  t('common.preferences.aiAuthor.toneOfVoice.suggestions.professional'),
  t('common.preferences.aiAuthor.toneOfVoice.suggestions.casual'),
  t('common.preferences.aiAuthor.toneOfVoice.suggestions.funny'),
  t('common.preferences.aiAuthor.toneOfVoice.suggestions.sarcastic'),
  t('common.preferences.aiAuthor.toneOfVoice.suggestions.technical'),
  t('common.preferences.aiAuthor.toneOfVoice.suggestions.inspiring'),
])
// The uploader writes straight to the AI author row, so this only mirrors the saved URL back into
// the settings form — it is never part of what the Save button sends.
const avatarUrl = computed({
  get: () => props.avatarUrl,
  set: (v) => emit('update:avatarUrl', v ?? ''),
})
</script>
