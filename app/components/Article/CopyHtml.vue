<template>
  <UButton
    color="neutral"
    variant="soft"
    icon="mdi:language-html5"
    :label="$t('articles.export.html.copy')"
    :loading="copying"
    @click="copyHtml(articleId, language)"
  />
</template>

<script setup lang="ts">
defineProps<{ articleId: string; language?: string }>()

const { copying, copyHtml } = useCopyArticleHtml()
</script>
