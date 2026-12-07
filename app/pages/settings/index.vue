<template>
  <div
    class="topiqu-dashboard-page flex flex-col gap-6 pb-[max(7rem,calc(var(--topiqu-unsaved-bar-height,0px)+1.5rem))] pt-6"
  >
    <header class="flex items-center justify-between gap-4">
      <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-highlighted">
        {{ $t('common.preferences.title') }}
      </h1>

      <div class="flex items-center gap-1">
        <WebsiteImportEntry v-if="can('TENANT_SETTINGS') && activeTab === 'content'" />
        <LazyClientPreferencesGuide
          hydrateOnInteraction
          :focus="form.focus"
          :audience="form.audience"
          :language="form.language"
          :keywords="form.keywords"
        >
          <UButton
            square
            variant="ghost"
            size="sm"
            color="neutral"
            icon="mdi:information-outline"
            :aria-label="$t('common.preferences.explanation')"
            :title="$t('common.preferences.explanation')"
          />
        </LazyClientPreferencesGuide>
      </div>
    </header>

    <WebsiteImportPanel
      v-if="can('TENANT_SETTINGS') && (activeTab === 'content' || route.query.websiteImport)"
      :disabled="isDirty"
      @applied="refreshPreferences"
    />

    <div class="flex flex-col md:flex-row gap-6 md:gap-10">
      <TabNav v-model="activeTab" :tabs="tabs" :label="$t('common.preferences.title')" />

      <div
        v-if="clientPending && !client"
        class="min-w-0 flex-1 space-y-6"
        :aria-label="$t('common.loading')"
        aria-busy="true"
      >
        <USkeleton class="h-6 w-32" />
        <div class="space-y-4 rounded-(--topiqu-surface-radius) border border-default p-5">
          <USkeleton class="h-4 w-28" />
          <USkeleton class="h-24 w-48 max-w-full" />
          <USkeleton class="h-10 w-32" />
        </div>
        <USkeleton class="h-40 w-full rounded-(--topiqu-surface-radius)" />
      </div>
      <UAlert
        v-else-if="clientError"
        class="min-w-0 flex-1"
        color="error"
        :title="$t('common.messages.loadFailedTitle')"
        :actions="[{ label: $t('common.messages.retry'), onClick: () => refresh() }]"
      />
      <div v-else class="min-w-0 flex-1 space-y-8">
        <section v-show="activeTab === 'blog'" data-settings-tab="blog" class="space-y-8">
          <FormClientBlog
            v-model:description="form.description"
            v-model:socials="form.socials"
            :logoUrl="form.logoUrl"
            :faviconUrl="form.faviconUrl"
            :name="client?.name ?? ''"
            :domain="client?.domain ?? ''"
            @update:logoUrl="((form.logoUrl = $event.url), (form.optimizedUrl = $event.optimizedUrl))"
            @update:faviconUrl="form.faviconUrl = $event.url"
          />
          <SettingsDangerZone
            v-if="client?.canDeactivate"
            class="max-w-2xl"
            :clientId="client.id"
            :domain="client.domain"
          />
        </section>

        <section v-show="activeTab === 'branding'" data-settings-tab="branding" class="space-y-8">
          <FormClientBranding
            v-model:tagline="form.tagline"
            v-model:typographyPreset="form.typographyPreset"
            v-model:accentColor="form.accentColor"
            v-model:brandGradient="form.brandGradient"
            v-model:currentTheme="form.theme"
            :headingFontUrl="form.headingFontUrl"
            :bodyFontUrl="form.bodyFontUrl"
            :clientId="clientId ?? ''"
            :plan="client?.plan ?? 'BASIC'"
            :logoUrl="form.logoUrl"
            :description="form.description"
            :name="client?.name ?? ''"
            :domain="client?.domain ?? ''"
            @update:headingFontUrl="onFontStored('headingFontUrl', $event)"
            @update:bodyFontUrl="onFontStored('bodyFontUrl', $event)"
          />
          <FormClientFooter v-model="form.footerSettings" class="max-w-2xl" :plan="client?.plan ?? 'BASIC'" />
        </section>

        <section v-show="activeTab === 'domain'" data-settings-tab="domain" class="max-w-2xl space-y-5">
          <AdminDomainVerificationBanner />
          <FormClientDomain />
        </section>

        <section v-show="activeTab === 'content'" data-settings-tab="content">
          <UAlert
            v-if="isBasic"
            class="mb-5"
            color="primary"
            variant="soft"
            icon="mdi:information-outline"
            :title="$t('common.preferences.softGate.contentTitle')"
            :description="$t('common.preferences.softGate.contentDescription')"
          >
            <template #actions>
              <UButton
                :to="localePath({ name: 'settings', query: { tab: 'billing' } })"
                color="neutral"
                variant="soft"
                size="sm"
              >
                {{ $t('common.preferences.softGate.action') }}
              </UButton>
            </template>
          </UAlert>
          <LazyFormClientContent
            v-model:focus="form.focus"
            v-model:audience="form.audience"
            v-model:language="form.language"
            v-model:keywords="form.keywords"
          />
          <FormClientCommunity
            v-if="can('TENANT_SETTINGS')"
            v-model:commentsEnabled="form.commentsEnabled"
            v-model:commentGifsEnabled="form.commentGifsEnabled"
            :emoji="!isBasic"
            class="mt-10"
          />
          <FormClientTranslations
            v-if="can('AI_USE')"
            v-model:mode="form.translationMode"
            v-model:selection="form.translationSelection"
            v-model:languages="form.translationLanguages"
            class="mt-10"
            :language="form.language"
            :plan="client?.plan ?? 'BASIC'"
            :limit="client?.translationLanguageLimit ?? 0"
            :extra="client?.extraTranslationLanguages ?? 0"
            :canBuy="Boolean(client?.canBuyTranslationLanguages) && can('BILLING_CHANGE')"
            :currency="client?.currency ?? 'EUR'"
            :disabled="!activeFeatures.includes('AI') && !isBasic"
            @purchased="refresh()"
          />
        </section>

        <section v-show="activeTab === 'publishing'" data-settings-tab="publishing" class="space-y-10">
          <template v-if="can('AI_USE')">
            <UAlert
              v-if="isBasic"
              color="primary"
              variant="soft"
              icon="mdi:information-outline"
              :title="$t('common.preferences.softGate.publishingTitle')"
              :description="$t('common.preferences.softGate.publishingDescription')"
            >
              <template #actions>
                <UButton
                  :to="localePath({ name: 'settings', query: { tab: 'billing' } })"
                  color="neutral"
                  variant="soft"
                  size="sm"
                >
                  {{ $t('common.preferences.softGate.action') }}
                </UButton>
              </template>
            </UAlert>
            <FormClientFeatures
              v-else
              :codes="['ARTICLE_CRONS']"
              v-bind="featureToggles"
              @toggle:feature="toggleFeature"
            />
            <FormClientPublication
              v-if="activeFeatures.includes('AI') && activeFeatures.includes('ARTICLE_CRONS')"
              v-model:frequency="form.generationFrequency"
              v-model:schedule="releaseScheduleModel"
              v-model:autoRelease="form.autoRelease"
              v-model:aiSeriesEnabled="form.aiSeriesEnabled"
              :plan="client?.plan ?? 'BASIC'"
              :articlesRemaining="client?.articlesRemaining ?? null"
              :articleQuality="form.articleQuality"
              :nextReleaseAt="releaseScheduleDirty ? null : (client?.nextReleaseAt ?? null)"
            />
          </template>
          <FormClientPublicationChannels
            v-if="can('TENANT_SETTINGS') && can('INTEGRATION_CONTROL')"
            v-model="publicationChannelsModel"
            v-model:contentHome="form.contentHome"
            :linkedinConnected="Boolean(client?.linkedinCompanies?.length)"
          />
        </section>

        <FormClientIntegrationsCatalog
          v-show="activeTab === 'integrations'"
          data-settings-tab="integrations"
          :clientSiteId="client?.id ?? ''"
          :allowGtag="form.allowGtag"
          :gtagId="form.gtagId"
          :gamNetworkCode="form.gamNetworkCode"
          :dirty="isDirty"
          :currentPlan="client?.plan ?? 'BASIC'"
          :linkedinMode="form.linkedinMode"
          :linkedinType="form.linkedinCompanyType"
          @update:allowGtag="form.allowGtag = $event"
          @update:gtagId="form.gtagId = $event"
          @update:gamNetworkCode="form.gamNetworkCode = $event"
          @update:linkedinMode="form.linkedinMode = $event"
          @update:linkedinType="form.linkedinCompanyType = $event"
          @save="savePreferences"
        />

        <section v-show="activeTab === 'ai'" data-settings-tab="ai">
          <UAlert
            v-if="isBasic"
            class="mb-5"
            color="primary"
            variant="soft"
            icon="mdi:information-outline"
            :title="$t('common.preferences.softGate.aiTitle')"
            :description="$t('common.preferences.softGate.aiDescription')"
          >
            <template #actions>
              <UButton
                :to="localePath({ name: 'settings', query: { tab: 'billing' } })"
                color="neutral"
                variant="soft"
                size="sm"
              >
                {{ $t('common.preferences.softGate.action') }}
              </UButton>
            </template>
          </UAlert>
          <LazyFormClientAI
            v-model:articleQuality="form.articleQuality"
            v-model:discloseAiContent="form.discloseAiContent"
            :clientId="clientId ?? ''"
            :username="form.aiUser.username"
            :bio="form.aiUser.bio"
            :avatarUrl="form.aiUser.avatarUrl"
            :aiToneOfVoice="form.aiToneOfVoice"
            :aiControversyLevel="form.aiControversyLevel"
            :setupOnly="isBasic"
            @update:username="form.aiUser.username = $event"
            @update:bio="form.aiUser.bio = $event"
            @update:aiToneOfVoice="form.aiToneOfVoice = $event ?? ''"
            @update:aiControversyLevel="form.aiControversyLevel = $event"
            @update:avatarUrl="((form.aiUser.avatarUrl = $event), (pristine.aiUser.avatarUrl = $event))"
          >
            <template #features>
              <FormClientFeatures
                :codes="['AI', 'SENTIMENT']"
                v-bind="featureToggles"
                @toggle:feature="toggleFeature"
              />
            </template>
          </LazyFormClientAI>
        </section>

        <section v-if="activeTab === 'widgets'" data-settings-tab="widgets"><LazyFormClientWidgets /></section>
        <section v-show="activeTab === 'members'" data-settings-tab="members"><LazySettingsMembers /></section>
        <section v-if="showBilling" v-show="activeTab === 'billing'" data-settings-tab="billing">
          <FormClientBilling :client="client ?? null" :rate="rate" @refresh="refreshPreferences" />
        </section>
      </div>
    </div>

    <UnsavedBar :dirty="isDirty" :loading="isSaving" @reset="resetForm" @save="savePreferences" />
  </div>
</template>

<script setup lang="ts">
import equal from 'fast-deep-equal'

import type { TabItem } from '~/components/TabNav.vue'

definePageMeta({ middleware: 'admin', shell: 'dashboard' })

const toast = useToast()
const { data: auth } = useAuth()
const route = useRoute()
const router = useRouter()
const localePath = useLocalePath()
const isSaving = shallowRef(false)

const clientId = computed(() => auth.value?.user.clientSiteId)

const {
  data: client,
  refresh,
  pending: clientPending,
  error: clientError,
} = await useLazyFetch<ClientSite>(() => `/api/clients/${clientId.value}`)
const { data: features } = await useLazyFetch(`/api/features`, { watch: [clientId] })
const rate = useCurrencyRate(() => client.value?.currency ?? 'EUR')

const form = ref(buildClientSettingsForm(client.value))
const publicationChannelsModel = computed({
  get: () => publicationChannelSettings(form.value),
  set: (settings: PublicationChannelSettings) => Object.assign(form.value, settings),
})
const releaseScheduleModel = computed({
  get: () => releaseScheduleSettings(form.value),
  set: (settings: ReleaseScheduleSettings) => Object.assign(form.value, settings),
})
const pristine = ref(buildClientSettingsForm(client.value))
watch(client, (value) => {
  if (!value) return
  const next = reconcileClientSettingsForm(form.value, pristine.value, value)
  form.value = next.form
  pristine.value = next.pristine
})
const isDirty = computed(() => !equal(form.value, pristine.value))
const releaseScheduleDirty = computed(
  () =>
    form.value.generationFrequency !== pristine.value.generationFrequency ||
    !equal(releaseScheduleSettings(form.value), releaseScheduleSettings(pristine.value)),
)

const onFontStored = async (field: 'headingFontUrl' | 'bodyFontUrl', url: string) => {
  form.value[field] = url
  pristine.value[field] = url
  await refreshPreferences()
}

useSeoMeta({ title: () => `${client.value?.name ?? ''} - ${$t('common.preferences.title')}` })

const activeFeatures = computed(() => client.value?.activeFeatures ?? [])
const allowedFeatures = computed(
  () => client.value?.allowedFeatures ?? { AI: false, SENTIMENT: false, ARTICLE_CRONS: false },
)

const isBasic = computed(() => client.value?.plan === 'BASIC')
const showBilling = computed(() => client.value?.billingPlan !== 'PERMANENT')
const can = useTenantScope()

// A tab appears when the member may see at least one of its sections; the sections repeat their own scope.
const tabs = computed<TabItem[]>(() => {
  const settings = can('TENANT_SETTINGS')
  const tab = (id: string, icon: string, visible: boolean) =>
    visible ? [{ id, labelKey: `common.preferences.tabs.${id}`, icon }] : []
  return [
    ...tab('blog', 'mdi:card-account-details-outline', settings),
    ...tab('branding', 'mdi:palette-outline', settings),
    ...tab('domain', 'mdi:web', settings),
    ...tab('content', 'mdi:text-box-outline', settings),
    ...tab('publishing', 'mdi:calendar-clock-outline', can('AI_USE') || (settings && can('INTEGRATION_CONTROL'))),
    ...tab('ai', 'mdi:robot-outline', can('AI_USE')),
    ...tab('integrations', 'mdi:puzzle-outline', can('INTEGRATION_CONTROL')),
    ...tab('widgets', 'mdi:widgets-outline', settings),
    ...tab('members', 'mdi:account-group-outline', true),
    ...tab('billing', 'mdi:credit-card-outline', showBilling.value && can('BILLING_CHANGE')),
  ]
})

const activeTab = computed<string>({
  get() {
    const q = Array.isArray(route.query.tab) ? route.query.tab[0] : route.query.tab
    return tabs.value.some((t) => t.id === q) ? (q as string) : (tabs.value[0]?.id ?? 'blog')
  },
  set(v) {
    router.replace({ query: { ...route.query, tab: v } })
  },
})

const { pending: featurePending, toggle: toggleFeature } = useClientFeatures(client, refresh)
const featureToggles = computed(() => ({
  activeFeatures: activeFeatures.value,
  allowed: {
    AI: (allowedFeatures.value.AI ?? false) && can('BILLING_CHANGE'),
    SENTIMENT: (allowedFeatures.value.SENTIMENT ?? false) && can('BILLING_CHANGE'),
    ARTICLE_CRONS: (allowedFeatures.value.ARTICLE_CRONS ?? false) && can('BILLING_CHANGE'),
  },
  features: features.value ?? [],
  currency: client.value?.currency ?? 'EUR',
  plan: client.value?.plan ?? 'BASIC',
  billingPlan: client.value?.billingPlan ?? 'MONTHLY',
  pending: featurePending.value,
}))
const { invalidateClientFeatures } = useCacheInvalidation()
const refreshPreferences = () => Promise.all([refresh(), invalidateClientFeatures()])

const savePreferences = async () => {
  if (!clientId.value) return toast.add({ color: 'error', title: $t('common.preferences.messages.noClientId') })
  isSaving.value = true
  try {
    await $fetch<unknown, '/api/clients/:id'>(`/api/clients/${clientId.value}` as '/api/clients/:id', {
      method: 'PATCH',
      body: buildClientSettingsPatch(form.value, pristine.value),
    })
    toast.add({ color: 'success', title: $t('common.messages.saveSuccess'), description: client.value?.name })
    // The publication surface reads the tenant from its own cached entry, which this PATCH just made stale.
    await Promise.all([refreshPreferences(), refreshNuxtData(`shopify-status-${clientId.value}`)])
    form.value = buildClientSettingsForm(client.value)
    pristine.value = buildClientSettingsForm(client.value)
  } catch (e: any) {
    toast.add(errorToast(e, $t('common.messages.saveFailed')))
  } finally {
    isSaving.value = false
  }
}

const discardChanges = useDiscardChanges()
const resetForm = () => {
  const edited = structuredClone(toRaw(form.value))
  form.value = structuredClone(toRaw(pristine.value))
  discardChanges(() => (form.value = edited))
}
</script>
