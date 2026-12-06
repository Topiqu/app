// @vitest-environment nuxt
import { shallowRef } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'

import KeywordsPage from '../../app/pages/admin/keywords.vue'
import EmptyChecklist from '../../app/components/Article/Empty/Checklist.vue'
import DomainBanner from '../../app/components/Admin/DomainVerificationBanner.vue'

// Each link lands on the settings tab that now holds what it points at.
const site = {
  domain: 'blog.example.com',
  domainVerified: false,
  description: null,
  plan: 'PRO',
  focus: null,
  audience: null,
  setup: { hasPublishedArticle: false },
}
mockNuxtImport('useClientSiteStatus', () => () => ({ data: shallowRef(site) }))
mockNuxtImport('useClientSite', () => async () => site)
mockNuxtImport('$fetch', () => async () => ({ txt: null, routing: { name: 'blog', value: 'edge.topiqu.com' } }))
mockNuxtImport('useKeywordPlan', () => () => ({
  data: shallowRef({ enabled: false, markets: [], clusters: [], results: [] }),
  error: shallowRef(null),
  isPending: shallowRef(false),
  refetch: vi.fn(),
}))
mockNuxtImport('useContentActions', () => () => ({ data: shallowRef(null) }))
mockNuxtImport(
  'useLocalePath',
  () => () => (route: string | { name: string; query?: Record<string, string> }) =>
    typeof route === 'string'
      ? route
      : route.query
        ? `/${route.name}?${new URLSearchParams(route.query)}`
        : `/${route.name}`,
)

const mounted: Array<{ unmount: () => void }> = []
const mount = async (component: Parameters<typeof mountSuspended>[0]) => {
  const wrapper = await mountSuspended(component, { global: { mocks: { $t: (key: string) => key } } })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}
const hrefs = (wrapper: Awaited<ReturnType<typeof mount>>) =>
  wrapper.findAll('a[href^="/settings"]').map((link) => link.attributes('href'))
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('settings deep links', () => {
  it('sends custom-domain verification to the Domain tab', async () => {
    expect(hrefs(await mount(DomainBanner))).toEqual(['/settings?tab=domain'])
  })

  it('sends the empty blog checklist to the Blog profile and the Domain tab', async () => {
    expect(hrefs(await mount(EmptyChecklist))).toEqual([
      '/settings?tab=blog',
      '/settings?tab=content',
      '/settings?tab=domain',
    ])
  })

  it('sends a disabled topic plan to the Publishing tab, where scheduled articles are switched on', async () => {
    expect(hrefs(await mount(KeywordsPage))).toEqual(['/settings?tab=publishing'])
  })
})
