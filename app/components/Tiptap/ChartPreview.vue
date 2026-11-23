<template>
  <ArticleChart v-if="chart" :chart />
  <p v-else class="not-prose mt-6 mb-2 flex items-start gap-1.5 text-sm text-muted">
    <UIcon name="mdi:chart-box-outline" class="mt-0.5 size-4 shrink-0" />
    {{ $t('articles.editor.chart.unreadable') }}
  </p>
</template>

<script setup lang="ts">
import type { ChartData } from '~~/shared/utils/articleChart'

defineProps<{ chart: ChartData | null }>()
</script>
