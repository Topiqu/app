<template>
  <div
    class="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.85fr)]"
  >
    <div class="flex min-w-0 flex-col gap-6">
      <h2 data-branding-section="visual-style" class="text-lg font-semibold text-highlighted">
        {{ $t('common.preferences.branding.visualStyle') }}
      </h2>
      <section class="min-w-0 space-y-4" aria-labelledby="brand-color-heading">
        <h3 id="brand-color-heading" class="text-base font-semibold text-highlighted">
          {{ $t('common.preferences.branding.brandColor') }}
        </h3>
        <FormClientBrandColorEditor
          :theme="currentTheme"
          :accentColor
          :brandGradient
          :logoUrl
          :clientId
          :plan
          @update:theme="emit('update:currentTheme', $event)"
          @update:accentColor="emit('update:accentColor', $event)"
          @update:brandGradient="emit('update:brandGradient', $event)"
        />
      </section>

      <section class="min-w-0 space-y-4 border-t border-default pt-6" aria-labelledby="brand-typography-heading">
        <h3 id="brand-typography-heading" class="text-base font-semibold text-highlighted">
          {{ $t('common.preferences.branding.typography') }}
        </h3>
        <FormClientBrandTypographyEditor
          :preset="typographyPreset"
          :headingFontUrl
          :bodyFontUrl
          :clientId
          :plan
          @update:preset="emit('update:typographyPreset', $event)"
          @update:headingFontUrl="emit('update:headingFontUrl', $event)"
          @update:bodyFontUrl="emit('update:bodyFontUrl', $event)"
        />
      </section>

      <div class="min-w-0 border-t border-default pt-6">
        <UFormField :label="$t('common.preferences.branding.tagline')" :hint="`${tagline.length}/80`">
          <UInput
            v-model="tagline"
            :maxlength="80"
            :placeholder="$t('common.preferences.branding.taglinePlaceholder')"
          />
        </UFormField>
      </div>
    </div>
    <aside class="order-first min-w-0 xl:order-last xl:sticky xl:top-6">
      <FormClientBrandingPreview
        :logoUrl
        :name
        :domain
        :tagline
        :description
        :currentTheme
        :typographyPreset
        :accentColor
        :brandGradient
        :headingFontUrl
        :bodyFontUrl
        :plan
      />
    </aside>
  </div>
</template>

<script setup lang="ts">
import type { ThemeKey } from '~~/shared/utils/tenantTheme'
import type { BrandGradient } from '~~/shared/utils/publicationBranding'
import type { PublicationTypography } from '~~/generated/zenstack/models'

// Logo and description are edited on the Blog tab; here they only feed the colour palette and the preview.
const {
  logoUrl,
  description,
  typographyPreset,
  name,
  domain,
  currentTheme,
  accentColor,
  brandGradient,
  headingFontUrl,
  bodyFontUrl,
  clientId,
  plan,
} = defineProps<{
  logoUrl: string
  description: string
  typographyPreset: PublicationTypography
  accentColor: string
  brandGradient: BrandGradient | null
  headingFontUrl: string
  bodyFontUrl: string
  clientId: string
  plan: string
  name: string
  domain: string
  currentTheme: ThemeKey
}>()
const tagline = defineModel<string>('tagline', { required: true })

const emit = defineEmits<{
  'update:typographyPreset': [preset: PublicationTypography]
  'update:accentColor': [color: string]
  'update:brandGradient': [gradient: BrandGradient | null]
  'update:headingFontUrl': [url: string]
  'update:bodyFontUrl': [url: string]
  'update:currentTheme': [theme: ThemeKey]
}>()
</script>
