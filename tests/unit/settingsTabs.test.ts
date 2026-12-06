// @vitest-environment nuxt
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { flushPromises } from '@vue/test-utils'
import { shallowRef, type ShallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockNuxtImport, mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'

import SettingsPage from '../../app/pages/settings/index.vue'

const mocks = vi.hoisted(() => ({
  scopes: undefined as unknown as ShallowRef<string[]>,
  client: {} as Record<string, unknown>,
  query: {} as Record<string, string>,
}))
mockNuxtImport('useRoute', () => () => ({ query: mocks.query }))
mockNuxtImport('useAuth', () => () => ({ data: shallowRef({ user: { id: 'user-a', clientSiteId: 'site-a' } }) }))
mockNuxtImport('useTenantScope', () => () => (scope: string) => mocks.scopes.value.includes(scope))
mockNuxtImport('useCurrencyRate', () => () => shallowRef(1))
mockNuxtImport('useClientFeatures', () => () => ({ pending: shallowRef(false), toggle: vi.fn() }))
mockNuxtImport('useCacheInvalidation', () => () => ({ invalidateClientFeatures: vi.fn() }))
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)
registerEndpoint('/api/clients/site-a', () => mocks.client)
registerEndpoint('/api/features', () => [])

const marker = (name: string) => ({ template: `<div data-part="${name}" />` })
const stubs = {
  TabNav: {
    props: ['tabs', 'modelValue', 'label'],
    template: '<nav><span v-for="tab in tabs" :key="tab.id" data-tab>{{ tab.id }}</span></nav>',
  },
  FormClientBlog: marker('blog'),
  SettingsDangerZone: marker('danger-zone'),
  FormClientBranding: marker('appearance'),
  FormClientFooter: marker('footer'),
  AdminDomainVerificationBanner: marker('domain-banner'),
  FormClientDomain: marker('domain'),
  FormClientContent: marker('content'),
  FormClientCommunity: marker('community'),
  FormClientTranslations: marker('translations'),
  FormClientFeatures: {
    props: ['codes'],
    template: `<div :data-part="'features:' + codes.join(',')" />`,
  },
  FormClientPublication: marker('publication'),
  FormClientPublicationChannels: marker('channels'),
  FormClientIntegrationsCatalog: marker('integrations'),
  FormClientAI: { template: '<div data-part="ai-author"><slot name="features" /></div>' },
  FormClientWidgets: marker('widgets'),
  SettingsMembers: marker('members'),
  FormClientBilling: marker('billing'),
  WebsiteImportEntry: true,
  WebsiteImportPanel: true,
  LazyClientPreferencesGuide: true,
  UnsavedBar: true,
}

const ALL_SCOPES = ['TENANT_SETTINGS', 'AI_USE', 'INTEGRATION_CONTROL', 'MEMBER_CONTROL', 'BILLING_CHANGE']
const mounted: Array<{ unmount: () => void }> = []
const mount = async (tab?: string) => {
  mocks.query = tab ? { tab } : {}
  const wrapper = await mountSuspended(SettingsPage, {
    global: { mocks: { $t: (key: string) => key }, stubs },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.find('[data-settings-tab]').exists()).toBe(true))
  return wrapper
}
type Page = Awaited<ReturnType<typeof mount>>
const tabIds = (wrapper: Page) => wrapper.findAll('[data-tab]').map((tab) => tab.text())
const parts = (wrapper: Page, tab: string) =>
  wrapper
    .findAll(`[data-settings-tab="${tab}"] [data-part], [data-settings-tab="${tab}"][data-part]`)
    .map((part) => part.attributes('data-part'))
const visibleTab = (wrapper: Page) =>
  wrapper
    .findAll('[data-settings-tab]')
    .filter((section) => section.isVisible())
    .map((section) => section.attributes('data-settings-tab'))

beforeEach(() => {
  mocks.scopes = shallowRef([...ALL_SCOPES])
  mocks.client = {
    id: 'site-a',
    name: 'My blog',
    domain: 'my-blog.topiqu.com',
    plan: 'PRO',
    billingPlan: 'MONTHLY',
    currency: 'EUR',
    canDeactivate: true,
    activeFeatures: ['AI', 'ARTICLE_CRONS'],
    allowedFeatures: { AI: true, SENTIMENT: false, ARTICLE_CRONS: true },
    socials: [],
    keywords: [],
    aiUser: null,
    generationFrequency: 'DAILY',
  }
})
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('settings tabs', () => {
  it('orders the tabs by what people look for and opens the blog profile first', async () => {
    const wrapper = await mount()
    expect(tabIds(wrapper)).toEqual([
      'blog',
      'branding',
      'domain',
      'content',
      'publishing',
      'ai',
      'integrations',
      'widgets',
      'members',
      'billing',
    ])
    expect(visibleTab(wrapper)).toEqual(['blog'])
  }, 30_000)

  it('renders each section in its own tab', async () => {
    const wrapper = await mount()
    expect(parts(wrapper, 'blog')).toEqual(['blog', 'danger-zone'])
    expect(parts(wrapper, 'branding')).toEqual(['appearance', 'footer'])
    expect(parts(wrapper, 'domain')).toEqual(['domain-banner', 'domain'])
    expect(parts(wrapper, 'content')).toEqual(['content', 'community', 'translations'])
    expect(parts(wrapper, 'publishing')).toEqual(['features:ARTICLE_CRONS', 'publication', 'channels'])
    expect(parts(wrapper, 'ai')).toEqual(['ai-author', 'features:AI,SENTIMENT'])
    expect(parts(wrapper, 'integrations')).toEqual(['integrations'])
    expect(parts(wrapper, 'members')).toEqual(['members'])
    expect(parts(wrapper, 'billing')).toEqual(['billing'])
  })

  it('shows only the tab named in the link, and keeps old links on their closest tab', async () => {
    expect(visibleTab(await mount('publishing'))).toEqual(['publishing'])
    expect(visibleTab(await mount('domain'))).toEqual(['domain'])
    expect(visibleTab(await mount('branding'))).toEqual(['branding'])
    expect(visibleTab(await mount('ai'))).toEqual(['ai'])
    expect(visibleTab(await mount('unknown'))).toEqual(['blog'])
  })

  it('hides the schedule until AI and scheduled generation are both on', async () => {
    mocks.client = { ...mocks.client, activeFeatures: ['AI'] }
    const wrapper = await mount('publishing')
    expect(parts(wrapper, 'publishing')).toEqual(['features:ARTICLE_CRONS', 'channels'])
  })

  it('offers the paid-plan notice instead of the scheduling switch on Basic', async () => {
    mocks.client = { ...mocks.client, plan: 'BASIC', activeFeatures: [] }
    const wrapper = await mount('publishing')
    const publishing = wrapper.get('[data-settings-tab="publishing"]')
    expect(publishing.text()).toContain('common.preferences.softGate.publishingTitle')
    expect(parts(wrapper, 'publishing')).toEqual(['channels'])
  })

  it('shows a tab only when the member may see one of its sections', async () => {
    mocks.scopes.value = ['TENANT_SETTINGS']
    const settingsOnly = await mount()
    expect(tabIds(settingsOnly)).toEqual(['blog', 'branding', 'domain', 'content', 'widgets', 'members'])
    expect(parts(settingsOnly, 'content')).toEqual(['content', 'community'])

    mocks.scopes.value = ['AI_USE']
    const aiOnly = await mount()
    expect(tabIds(aiOnly)).toEqual(['publishing', 'ai', 'members'])
    expect(parts(aiOnly, 'publishing')).toEqual(['features:ARTICLE_CRONS', 'publication'])

    mocks.scopes.value = ['TENANT_SETTINGS', 'INTEGRATION_CONTROL']
    const channelsOnly = await mount('publishing')
    expect(tabIds(channelsOnly)).toContain('publishing')
    expect(tabIds(channelsOnly)).not.toContain('ai')
    expect(parts(channelsOnly, 'publishing')).toEqual(['channels'])

    mocks.scopes.value = ['TENANT_SETTINGS', 'AI_USE']
    mocks.client = { ...mocks.client, billingPlan: 'PERMANENT' }
    expect(tabIds(await mount())).not.toContain('billing')
  })

  it('labels every tab in all interface languages', async () => {
    const wrapper = await mount()
    for (const locale of ['cs', 'en', 'de', 'fr']) {
      const common = JSON.parse(readFileSync(join(process.cwd(), `i18n/locales/${locale}/common.json`), 'utf8'))
      const labels = common.common.preferences.tabs as Record<string, string>
      for (const id of tabIds(wrapper)) expect(labels[id], `${locale}: ${id}`).toBeTruthy()
    }
  })
})
