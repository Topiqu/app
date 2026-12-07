<template>
  <section id="brands" class="rounded-lg border border-default bg-default p-4 sm:p-5" :aria-labelledby="headingId">
    <div class="flex items-start gap-3">
      <span class="grid size-10 shrink-0 place-items-center rounded-lg bg-elevated text-muted" aria-hidden="true">
        <UIcon :name="data && !data.allowed ? 'mdi:lock-outline' : 'mdi:tag-outline'" class="size-5" />
      </span>
      <div>
        <h2 :id="headingId" class="text-sm font-semibold text-highlighted">{{ $t('knowledge.brands.title') }}</h2>
        <p class="mt-0.5 text-sm text-muted">
          {{ data && !data.allowed ? $t('knowledge.brands.planRequired') : $t('knowledge.brands.description') }}
        </p>
      </div>
    </div>

    <form v-if="data?.allowed" class="mt-4 flex flex-col gap-3" @submit.prevent="save">
      <div class="flex flex-col gap-2 sm:flex-row sm:items-start">
        <UInputTags
          v-model="brands"
          class="flex-1"
          :max="MAX_OWN_BRANDS"
          :maxLength="60"
          addOnBlur
          addOnPaste
          :placeholder="$t('knowledge.brands.placeholder')"
          :aria-label="$t('knowledge.brands.title')"
        />
        <UButton type="submit" color="neutral" variant="outline" :loading="saving" :disabled="!changed">
          {{ $t('knowledge.brands.save') }}
        </UButton>
      </div>
      <div v-if="suggestions.length" class="flex flex-wrap items-center gap-1.5">
        <span class="text-xs text-muted">{{ $t('knowledge.brands.fromProducts') }}</span>
        <UButton
          v-for="suggestion in suggestions"
          :key="suggestion.brand"
          size="xs"
          color="neutral"
          variant="soft"
          icon="mdi:plus"
          :disabled="brands.length >= MAX_OWN_BRANDS"
          @click="brands = [...brands, suggestion.brand]"
        >
          {{
            $t('knowledge.brands.suggestion', { brand: suggestion.brand, n: suggestion.products }, suggestion.products)
          }}
        </UButton>
      </div>
    </form>
  </section>
</template>

<script setup lang="ts">
const { t } = useI18n()
const toast = useToast()
const queryCache = useQueryCache()
const headingId = useId()

const { data } = useLazyFetch('/api/knowledge/brands')
const brands = ref<string[]>([])
watch(
  () => data.value?.brands,
  (saved) => {
    if (saved) brands.value = [...saved]
  },
  { immediate: true },
)
const changed = computed(() => ownBrandsOf(brands.value).join('\n') !== (data.value?.brands ?? []).join('\n'))
const suggestions = computed(() =>
  (data.value?.suggestions ?? []).filter(
    (suggestion) => !brands.value.some((brand) => foldText(brand) === foldText(suggestion.brand)),
  ),
)

const saving = shallowRef(false)
const save = async () => {
  saving.value = true
  try {
    const result = await $fetch<{ brands: string[] }, '/api/knowledge/brands'>('/api/knowledge/brands', {
      method: 'PUT',
      body: { brands: brands.value },
    })
    if (data.value) data.value = { ...data.value, brands: result.brands }
    brands.value = [...result.brands]
    void queryCache.invalidateQueries({ key: queryKeys.backlinks.list })
    toast.add({ color: 'success', title: t('knowledge.brands.saved') })
  } catch (cause) {
    toast.add({ color: 'error', title: fetchErrorMessage(cause, t('knowledge.actionError')) })
  } finally {
    saving.value = false
  }
}
</script>
