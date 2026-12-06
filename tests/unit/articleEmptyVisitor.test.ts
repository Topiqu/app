// @vitest-environment nuxt
import { describe, expect, it } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'

import EmptyVisitor from '../../app/components/Article/Empty/Visitor.vue'

describe('empty blog visitor state', () => {
  // It only renders while the blog has no articles, so a "browse articles" link would lead nowhere.
  it('offers no link to browse articles', async () => {
    const wrapper = await mountSuspended(EmptyVisitor, {
      props: { site: { name: 'Pražírna', description: 'Káva a příprava.' } },
    })
    expect(wrapper.text()).toContain('Pražírna')
    expect(wrapper.find('a[href="#articles"]').exists()).toBe(false)
    expect(wrapper.find('[data-primary-cta]').exists()).toBe(false)
    wrapper.unmount()
  })
})
