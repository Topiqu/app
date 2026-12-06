<template>
  <div class="flex min-w-0 max-w-2xl flex-col gap-6">
    <h2 data-branding-section="identity" class="text-lg font-semibold text-highlighted">
      {{ $t('common.preferences.branding.identity') }}
    </h2>
    <UFormField
      :label="$t('common.preferences.companyLogo.label')"
      :description="$t('common.preferences.companyLogo.description')"
    >
      <FormClientLogoUploader
        :imageUrl="logoUrl"
        @upload="emit('update:logoUrl', { url: $event.url, optimizedUrl: $event.optimizedUrl })"
      />
    </UFormField>

    <UFormField
      :label="$t('common.preferences.branding.favicon')"
      :description="$t('common.preferences.branding.faviconHelp')"
    >
      <FormClientLogoUploader :imageUrl="faviconUrl" assetType="favicon" @upload="emit('update:faviconUrl', $event)" />
    </UFormField>

    <UFormField :label="$t('common.preferences.companyDescription.label')" :hint="`${description.length}/255`">
      <UTextarea
        v-model="description"
        :placeholder="$t('common.preferences.companyDescription.placeholder')"
        :maxLength="255"
        autoresize
      />
    </UFormField>

    <section class="@container min-w-0 space-y-4 rounded-(--topiqu-surface-radius) border border-default p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <span data-branding-section="socials" class="text-lg font-semibold text-highlighted">
          {{ $t('common.preferences.socials.label') }}
        </span>
        <UDropdownMenu :items="availableSocialItems">
          <UButton
            color="neutral"
            variant="soft"
            size="sm"
            icon="mdi:plus"
            :label="$t('common.preferences.branding.addSocial')"
          />
        </UDropdownMenu>
      </div>

      <div v-if="socials.length" class="divide-y divide-default">
        <div
          v-for="(social, index) in socials"
          :key="social.platform"
          class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-3 first:pt-0 last:pb-0 @sm:grid-cols-[7rem_minmax(0,1fr)_auto]"
        >
          <div class="col-span-2 flex min-w-0 items-center gap-2 @sm:col-span-1">
            <UIcon size="18" :name="platformIcons[social.platform]" class="shrink-0 text-muted" />
            <span class="text-sm font-medium text-highlighted">{{
              $t(`common.preferences.socials.platforms.${social.platform}`)
            }}</span>
          </div>
          <UFormField
            :label="$t(`common.preferences.socials.platforms.${social.platform}`)"
            :ui="{ wrapper: 'sr-only', container: 'mt-0' }"
            :error="!isValidUrl(social.url) ? $t('common.messages.invalidUrlShort') : undefined"
            class="min-w-0"
          >
            <UInput
              v-model="socials[index]!.url"
              :placeholder="platformPlaceholders[social.platform]"
              :maxLength="255"
              class="w-full"
              @blur="normalizeUrl(index)"
            />
          </UFormField>
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            square
            icon="mdi:trash-can-outline"
            :aria-label="`${$t('common.actions.delete')}: ${$t(`common.preferences.socials.platforms.${social.platform}`)}`"
            @click="removeSocial(index)"
          />
        </div>
      </div>

      <UEmpty v-else size="sm" :description="$t('common.preferences.socials.noSocials')" />
    </section>
  </div>
</template>

<script setup lang="ts">
import type { SocialPlatform } from '~~/generated/zenstack/models'

const { logoUrl, faviconUrl, name, domain } = defineProps<{
  logoUrl: string
  faviconUrl: string
  name: string
  domain: string
}>()
const description = defineModel<string>('description', { required: true })
const socials = defineModel<{ platform: SocialPlatform; url: string }[]>('socials', { required: true })

const emit = defineEmits<{
  'update:logoUrl': [url: { url: string; optimizedUrl: string }]
  'update:faviconUrl': [url: { url: string; optimizedUrl: string }]
}>()

const socialPlatforms: SocialPlatform[] = ['FACEBOOK', 'TWITTER', 'INSTAGRAM', 'LINKEDIN', 'YOUTUBE', 'OTHER']
const availableSocialItems = computed(() =>
  socialPlatforms
    .filter((platform) => !socials.value.some((social) => social.platform === platform))
    .map((platform) => ({
      label: $t(`common.preferences.socials.platforms.${platform}`),
      icon: platformIcons[platform],
      onSelect: () => addSocial(platform),
    })),
)

const platformIcons: Record<SocialPlatform, string> = {
  FACEBOOK: 'mdi:facebook',
  TWITTER: 'mdi:alpha-x-circle',
  INSTAGRAM: 'mdi:instagram',
  LINKEDIN: 'mdi:linkedin',
  YOUTUBE: 'mdi:youtube',
  OTHER: 'mdi:web',
}

const platformPlaceholders = computed(() => ({
  FACEBOOK: `https://facebook.com/${name ?? ''}`,
  TWITTER: `https://x.com/${name ?? ''}`,
  INSTAGRAM: `https://instagram.com/${name ?? ''}`,
  LINKEDIN: `https://linkedin.com/company/${name ?? ''}`,
  YOUTUBE: `https://youtube.com/@${name ?? ''}`,
  OTHER: `https://${domain ?? ''}`,
}))

const addSocial = (platform: SocialPlatform) => {
  if (socials.value.some((s) => s.platform === platform)) return
  socials.value = [...socials.value, { platform, url: platformPlaceholders.value[platform] }]
}

const removeSocial = (index: number) => {
  socials.value = socials.value.toSpliced(index, 1)
}

const normalizeUrl = (index: number) => {
  const next = [...socials.value]
  next[index]!.url = next[index]!.url.replace(/^http:\/\//, 'https://')
  socials.value = next
}

const isValidUrl = (url: string) => !url.trim() || (url.startsWith('https://') && URL.canParse(url))
</script>
