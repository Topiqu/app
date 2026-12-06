<template>
  <section v-if="draft" class="space-y-4" :aria-labelledby="headingId">
    <div>
      <h3 :id="headingId" class="text-base font-semibold text-highlighted">
        {{ $t('common.preferences.aiAuthor.voice.title') }}
      </h3>
      <p class="mt-1 text-sm text-muted">{{ $t('common.preferences.aiAuthor.voice.description') }}</p>
    </div>
    <div class="space-y-5 rounded-(--topiqu-surface-radius) border border-default bg-default p-5 sm:p-6">
      <ul v-if="draft.samples.length" class="space-y-4">
        <li v-for="(sample, index) in draft.samples" :key="sample.text" class="flex items-start gap-3">
          <figure class="min-w-0 flex-1">
            <blockquote class="border-l-2 border-default pl-3 text-sm leading-6 text-default">
              {{ sample.text }}
            </blockquote>
            <figcaption v-if="sample.source" class="mt-1 truncate pl-3 text-xs text-muted">
              {{ sample.source }}
            </figcaption>
          </figure>
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            square
            icon="mdi:close"
            :aria-label="$t('common.preferences.aiAuthor.voice.remove')"
            @click="removeSample(index)"
          />
        </li>
      </ul>
      <div class="grid gap-4 sm:grid-cols-2">
        <UFormField :label="$t('common.preferences.aiAuthor.voice.address.label')">
          <USelect v-model="address" class="w-full" valueKey="value" labelKey="label" :items="addressItems" />
        </UFormField>
        <UFormField :label="$t('common.preferences.aiAuthor.voice.register.label')">
          <USelect v-model="register" class="w-full" valueKey="value" labelKey="label" :items="registerItems" />
        </UFormField>
      </div>
      <div class="flex flex-wrap gap-2">
        <UButton :loading="saving" :disabled="!dirty || resetting" @click="save">
          {{ $t('common.actions.save') }}
        </UButton>
        <UButton color="neutral" variant="outline" :loading="resetting" :disabled="saving" @click="reset">
          {{ $t('common.preferences.aiAuthor.voice.reread') }}
        </UButton>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { VoiceProfile } from '~~/shared/utils/voiceProfile'

type Draft = Pick<VoiceProfile, 'samples' | 'address' | 'register'>
type Answer = { profile: VoiceProfile | null; edited: boolean }

const { t } = useI18n()
const toast = useToast()
const headingId = useId()
const { data } = await useLazyFetch('/api/clients/voice', { key: 'client-voice' })

const draftOf = (answer: Answer | null | undefined): Draft | null =>
  answer?.profile
    ? { samples: [...answer.profile.samples], address: answer.profile.address, register: answer.profile.register }
    : // The owner removed every passage: the section stays, so a new reading can still be asked for.
      answer?.edited
      ? { samples: [], address: null, register: null }
      : null

const draft = shallowRef<Draft | null>(draftOf(data.value))
watch(data, (answer) => (draft.value = draftOf(answer)))
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(draftOf(data.value)))

const removeSample = (index: number) => {
  if (draft.value) draft.value = { ...draft.value, samples: draft.value.samples.filter((_, at) => at !== index) }
}
// USelect has no empty value, so "not set" travels as its own item.
const choice = <Key extends 'address' | 'register'>(key: Key) =>
  computed({
    get: () => draft.value?.[key] ?? 'NONE',
    set: (value: NonNullable<Draft[Key]> | 'NONE') => {
      if (draft.value) draft.value = { ...draft.value, [key]: value === 'NONE' ? null : value }
    },
  })
const address = choice('address')
const register = choice('register')
const items = (key: 'address' | 'register', values: readonly string[]) =>
  [...values, 'NONE'].map((value) => ({ value, label: t(`common.preferences.aiAuthor.voice.${key}.${value}`) }))
const addressItems = computed(() => items('address', ['INFORMAL', 'FORMAL']))
const registerItems = computed(() => items('register', ['STANDARD', 'COLLOQUIAL']))

const saving = shallowRef(false)
const resetting = shallowRef(false)
const send = async (method: 'PUT' | 'DELETE', busy: Ref<boolean>) => {
  busy.value = true
  try {
    data.value = await $fetch<Answer, '/api/clients/voice'>('/api/clients/voice', {
      method,
      ...(method === 'PUT' ? { body: draft.value } : {}),
    })
    toast.add({ color: 'success', title: t('common.preferences.aiAuthor.voice.saved') })
  } catch (error) {
    toast.add({ color: 'error', title: fetchErrorMessage(error, t('common.preferences.aiAuthor.voice.failed')) })
  } finally {
    busy.value = false
  }
}
const save = () => send('PUT', saving)
const reset = () => send('DELETE', resetting)
</script>
