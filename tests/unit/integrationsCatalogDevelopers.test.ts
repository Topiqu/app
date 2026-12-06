// @vitest-environment nuxt
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'

import IntegrationsCatalog from '../../app/components/Form/Client/IntegrationsCatalog.vue'

registerEndpoint('/api/api-keys', () => ({ keys: [] }))
registerEndpoint('/api/webhooks', () => ({ webhooks: [] }))

const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

const mount = async (route = '/?tab=integrations') => {
  const wrapper = await mountSuspended(IntegrationsCatalog, {
    route,
    props: {
      clientSiteId: 'site-a',
      allowGtag: false,
      gtagId: '',
      gamNetworkCode: '',
      dirty: false,
      currentPlan: 'STARTER',
    },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}
const disclosure = (wrapper: Awaited<ReturnType<typeof mount>>) =>
  wrapper.findAll('button').find((button) => button.text() === 'For developers')!

describe('integrations catalog developer tools', () => {
  it('keeps webhooks and API keys in a closed disclosure after the other Starter integrations', async () => {
    const wrapper = await mount()
    const toggle = disclosure(wrapper)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.text()).toContain('Google Ad Manager')
    expect(wrapper.text()).toContain('WordPress')
    expect(wrapper.text()).not.toContain('Webhooks')
    expect(wrapper.text()).not.toContain('API Access')

    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.text()).toContain('Webhooks')
    expect(wrapper.text()).toContain('API Access')
  })

  it('opens the disclosure when a search finds a developer tool', async () => {
    const wrapper = await mount()
    await wrapper.get('input[placeholder="Search integrations"]').setValue('webhook')
    await flushPromises()
    expect(disclosure(wrapper).attributes('aria-expanded')).toBe('true')
    expect(wrapper.text()).toContain('Webhooks')
    expect(wrapper.text()).not.toContain('Google Analytics')
  })

  it('opens the webhooks dialog from its link while the disclosure stays closed', async () => {
    const wrapper = await mount('/?tab=integrations&integration=webhooks')
    const dialog = await vi.waitFor(() => {
      const element = document.body.querySelector<HTMLElement>('[role="dialog"]')
      expect(element).not.toBeNull()
      return element!
    })
    expect(dialog.textContent).toContain('Webhooks')
    expect(dialog.textContent).toContain('Starter')
    expect(disclosure(wrapper).attributes('aria-expanded')).toBe('false')
  })

  it('labels the Google Analytics dialog with the Starter lane it sits in', async () => {
    await mount('/?tab=integrations&integration=analytics')
    const dialog = await vi.waitFor(() => {
      const element = document.body.querySelector<HTMLElement>('[role="dialog"]')
      expect(element).not.toBeNull()
      return element!
    })
    expect(dialog.textContent).toContain('Starter')
    expect(dialog.textContent).not.toMatch(/\bPro\b/)
  })
})
