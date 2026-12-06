<template>
  <ul v-if="items.length" class="mt-2 space-y-2">
    <li v-for="{ match, source } in items" :key="match.sourceIndex" class="text-xs leading-5 text-muted">
      <p v-if="source.knowledge" class="font-medium text-highlighted">
        {{ $t('articles.editor.factCheck.companySource') }} · {{ source.title }}
        <span class="font-normal text-muted">
          · {{ $t('articles.editor.factCheck.sourceVersion', { version: source.knowledge.version }) }}
          <template v-if="source.knowledge.asOf"> · {{ formatDate(source.knowledge.asOf) }}</template>
        </span>
      </p>
      <p v-if="source.knowledge?.product">
        {{ $t('articles.editor.factCheck.catalogThen') }}: {{ formatOffer(source.knowledge.product) }}
      </p>
      <p
        v-if="freshness?.get(source.index)?.changed && freshness.get(source.index)?.currentProduct"
        class="text-warning"
      >
        {{ $t('articles.editor.factCheck.catalogNow') }}:
        {{ formatOffer(freshness.get(source.index)!.currentProduct!) }}
      </p>
      <p v-if="source.knowledge && freshness?.get(source.index)?.changed" class="font-medium text-warning">
        {{ $t('articles.editor.factCheck.companyChanged') }}
      </p>
      <a
        v-if="source.url"
        :href="source.url"
        target="_blank"
        rel="noopener noreferrer"
        class="font-medium text-primary hover:underline"
      >
        {{ $t('articles.editor.factCheck.sourceNumber', { number: match.sourceIndex + 1 }) }}
        <UIcon name="mdi:open-in-new" class="inline size-3" />
      </a>
      <span v-if="match.evidence"> “{{ match.evidence }}”</span>
    </li>
  </ul>
</template>

<script setup lang="ts">
import type {
  FactCheckSource,
  FactCheckSourceMatch,
  FactCheckKnowledgeEvidence,
  FactCheckKnowledgeFreshness,
} from '~~/shared/types/articleFactCheck'
const { matches, sources } = defineProps<{
  matches: FactCheckSourceMatch[]
  sources: FactCheckSource[]
  freshness: Map<number, FactCheckKnowledgeFreshness> | null
}>()
const { locale, t } = useI18n()
const formatOffer = (product: NonNullable<FactCheckKnowledgeEvidence['product']>) => {
  const price =
    product.price && product.currency
      ? new Intl.NumberFormat(locale.value, { style: 'currency', currency: product.currency }).format(
          Number(product.price),
        )
      : null
  const availability =
    product.availability === 'OUT_OF_STOCK'
      ? t('articles.editor.factCheck.outOfStock')
      : product.availability
        ? t(`articles.productCard.availability.${product.availability}`)
        : null
  return [price, availability].filter(Boolean).join(' · ') || '—'
}
const formatDate = (date: string) =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(new Date(date))
const items = computed(() =>
  matches.flatMap((match) => {
    const source = sources.find((source) => source.index === match.sourceIndex)
    return source ? [{ match, source }] : []
  }),
)
</script>
