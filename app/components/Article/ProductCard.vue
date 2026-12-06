<template>
  <aside
    :aria-label="$t('articles.productCard.label', { name: product.name })"
    class="not-prose relative my-6 flex items-center gap-4 rounded-(--topiqu-surface-radius) border border-default bg-default p-4 transition-shadow hover:shadow-md sm:gap-5 sm:p-5"
  >
    <!-- Fixed square box: the copy is at most 480 px on its longer side, any aspect, so it never shifts layout. -->
    <AppMedia
      v-if="product.imageUrl"
      :src="product.imageUrl"
      alt=""
      aspectRatio="1 / 1"
      fit="contain"
      sizes="96px sm:128px"
      :width="480"
      :height="480"
      containerClass="size-24 shrink-0 rounded-lg sm:size-32"
    />
    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      <span v-if="shop" class="truncate text-xs text-muted">{{ shop }}</span>
      <!-- Not a `p`: `.article-content p` would add a paragraph's margins inside the card. -->
      <span class="line-clamp-2 font-semibold leading-snug text-highlighted">{{ product.name }}</span>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span v-if="price" class="text-lg font-semibold tabular-nums text-highlighted">
          {{ $t('articles.productCard.from', { price }) }}
        </span>
        <UBadge
          v-if="product.availability"
          :color="product.availability === 'IN_STOCK' ? 'success' : 'neutral'"
          variant="soft"
          size="sm"
        >
          {{ $t(`articles.productCard.availability.${product.availability}`) }}
        </UBadge>
      </div>
      <!-- The one link covers the whole card, so the photo and the name open the product too. -->
      <UButton
        :to="product.url"
        external
        size="sm"
        trailingIcon="mdi:arrow-right"
        class="mt-1.5 self-start after:absolute after:inset-0"
        @click="countClick"
      >
        {{ $t('articles.productCard.view') }}<span class="sr-only">: {{ product.name }}</span>
      </UButton>
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { ProductCardData } from '~~/shared/utils/articleEmbeds'

const { product, articleId } = defineProps<{ product: ProductCardData; articleId: string }>()
const { locale } = useI18n()
const analyticsGranted = useAnalyticsConsent()

// `keepalive` lets the request outlive the page the link is about to replace.
const countClick = () => {
  if (!analyticsGranted.value) return
  void $fetch<{ counted: boolean }, '/api/articles/:id/product-click'>(
    `/api/articles/${articleId}/product-click` as '/api/articles/:id/product-click',
    { method: 'POST', body: { productId: product.productId }, keepalive: true },
  ).catch(() => {
    /* Measurement must not interrupt the visit. */
  })
}

const shop = computed(() => {
  try {
    return new URL(product.url).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
})

const price = computed(() => {
  if (!product.price || !product.currency) return null
  try {
    return new Intl.NumberFormat(locale.value, { style: 'currency', currency: product.currency }).format(
      Number(product.price),
    )
  } catch {
    return null
  }
})
</script>
