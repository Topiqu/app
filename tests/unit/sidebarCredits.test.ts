// @vitest-environment nuxt

import { computed } from 'vue'
import { createI18n } from 'vue-i18n'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'

import cs from '../../i18n/locales/cs/articleBatch.json'
import en from '../../i18n/locales/en/articleBatch.json'
import { czechPluralIndex } from '../../shared/utils/plural'
import Credits from '../../app/components/Sidebar/Credits.vue'

const state = vi.hoisted(() => ({ overview: null as Record<string, unknown> | null }))
mockNuxtImport('useArticleBatchOverview', () => () => ({ data: computed(() => state.overview) }))

enableAutoUnmount(afterEach)

const overview = (free: number, quality = 'ULTRA', enabled = true) => ({ enabled, quality, credits: { free } })

const mount = (locale: 'cs' | 'en', collapsed = false) =>
  mountSuspended(Credits, {
    props: { collapsed },
    global: {
      // UTooltip needs the UApp provider, which a lone meter does not have.
      stubs: { UTooltip: { template: '<slot />' } },
      plugins: [
        createI18n({
          legacy: false,
          locale,
          missingWarn: false,
          fallbackWarn: false,
          pluralRules: { cs: czechPluralIndex },
          messages: { cs, en },
        }),
      ],
    },
  })

describe('Sidebar credit meter', () => {
  it('shows free credits as the articles they pay for at the current quality', async () => {
    state.overview = overview(48)
    const wrapper = await mount('cs')
    expect(wrapper.text()).toContain('48 volných kreditů')
    expect(wrapper.text()).toContain('na 16 článků')
    expect(wrapper.find('a').attributes('href')).toContain('credits')
  })

  it('uses the Czech few form and drops the article line when no article is affordable', async () => {
    state.overview = overview(3, 'STANDARD')
    expect((await mount('cs')).text()).toContain('na 3 články')

    state.overview = overview(1, 'ULTRA')
    const wrapper = await mount('en')
    expect(wrapper.text()).toBe('1 free credit')
  })

  it('keeps the balance in the accessible name when the sidebar is collapsed', async () => {
    state.overview = overview(10, 'STANDARD')
    const wrapper = await mount('en', true)
    expect(wrapper.text()).toBe('')
    expect(wrapper.find('a').attributes('aria-label')).toBe('10 free credits · enough for 10 articles')
  })

  it('renders nothing on a plan without AI articles', async () => {
    state.overview = overview(48, 'HIGH', false)
    expect((await mount('en')).find('a').exists()).toBe(false)
  })
})
