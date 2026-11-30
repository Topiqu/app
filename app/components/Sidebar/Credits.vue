<template>
  <UTooltip v-if="overview?.enabled" :text="label" :disabled="!collapsed">
    <UButton
      :to="localePath({ name: 'admin-credits' })"
      icon="mdi:ticket-outline"
      color="neutral"
      variant="ghost"
      :aria-label="label"
      :square="collapsed"
      :ui="{ base: collapsed ? 'self-center' : 'w-full justify-start' }"
    >
      <span v-if="!collapsed" class="flex min-w-0 flex-col items-start text-start leading-tight">
        <span class="truncate">{{ creditsText }}</span>
        <span v-if="articles" class="truncate text-xs text-muted">{{ articlesText }}</span>
      </span>
    </UButton>
  </UTooltip>
</template>

<script setup lang="ts">
const { collapsed } = defineProps<{ collapsed?: boolean }>()

const { t } = useI18n()
const localePath = useLocalePath()
const { data: overview } = useArticleBatchOverview()

const free = computed(() => overview.value?.credits.free ?? 0)
const articles = computed(() => affordableArticleCount(free.value, overview.value?.quality))
const creditsText = computed(() => t('articleBatch.meter.credits', { n: free.value }, free.value))
const articlesText = computed(() => t('articleBatch.meter.articles', { n: articles.value }, articles.value))
const label = computed(() => (articles.value ? `${creditsText.value} · ${articlesText.value}` : creditsText.value))
</script>
