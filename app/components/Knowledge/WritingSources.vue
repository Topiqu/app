<template>
  <section class="rounded-lg border border-default bg-default p-4 sm:p-5" :aria-labelledby="headingId">
    <h2 :id="headingId" class="text-sm font-semibold text-highlighted">{{ $t('knowledge.writingSources.title') }}</h2>
    <URadioGroup
      class="mt-3"
      variant="card"
      orientation="horizontal"
      :modelValue="knowledgeOnly ? 'knowledge' : 'web'"
      :items="items"
      :disabled="saving"
      :aria-labelledby="headingId"
      @update:modelValue="save($event === 'knowledge')"
    />
  </section>
</template>

<script setup lang="ts">
const knowledgeOnly = defineModel<boolean>({ required: true })

const { t } = useI18n()
const toast = useToast()
const headingId = useId()
const items = computed(() => [
  {
    value: 'web',
    label: t('knowledge.writingSources.web.label'),
    description: t('knowledge.writingSources.web.description'),
  },
  {
    value: 'knowledge',
    label: t('knowledge.writingSources.knowledge.label'),
    description: t('knowledge.writingSources.knowledge.description'),
  },
])

const saving = shallowRef(false)
const save = async (value: boolean) => {
  if (value === knowledgeOnly.value) return
  saving.value = true
  try {
    const result = await $fetch<{ knowledgeOnly: boolean }, '/api/knowledge/settings'>('/api/knowledge/settings', {
      method: 'PUT',
      body: { knowledgeOnly: value },
    })
    knowledgeOnly.value = result.knowledgeOnly
    // The article editor reads the setting from the cached status.
    void refreshClientSiteStatus()
    toast.add({ color: 'success', title: t('knowledge.writingSources.saved') })
  } catch (cause) {
    toast.add({ color: 'error', title: fetchErrorMessage(cause, t('knowledge.actionError')) })
  } finally {
    saving.value = false
  }
}
</script>
