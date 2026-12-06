// @vitest-environment nuxt
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'

import IntegrationsCatalog from '../../app/components/Form/Client/IntegrationsCatalog.vue'

registerEndpoint('/api/api-keys', () => ({ keys: [] }))

const mounted: Array<{ unmount: () => void }> = []
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('integrations catalog dialog links', () => {
  // The setup checklist links to `?integration=<id>`; a query left behind would make that link a no-op.
  it('drops the dialog query once the linked dialog closes', async () => {
    const wrapper = await mountSuspended(IntegrationsCatalog, {
      route: '/?tab=integrations&integration=analytics',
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
    const router = useRouter()
    const close = await vi.waitFor(() => {
      const button = document.body.querySelector<HTMLButtonElement>('[role="dialog"] [data-slot="close"]')
      expect(button).not.toBeNull()
      return button!
    })
    expect(router.currentRoute.value.query.integration).toBe('analytics')
    close.click()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({ tab: 'integrations' }))
  })
})
