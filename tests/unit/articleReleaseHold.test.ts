// @vitest-environment nuxt

import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'

import ReleaseHold from '../../app/components/Article/Editor/ReleaseHold.vue'

// The page's SEO defaults read the rest of the route.
const route = vi.hoisted(() => {
  const path = '/cs/admin/editor/clanek'
  return { hash: '', path, fullPath: path, query: {}, params: {}, meta: {}, matched: [], name: 'editor' }
})
mockNuxtImport('useRoute', () => () => route)

enableAutoUnmount(afterEach)

const hold = { reasons: ['review' as const], issues: [{ code: 'invented_detail', note: 'Vraťte „Někdo namítne“.' }] }

// jsdom does not implement scrolling.
const scroll = vi.fn()

describe('ReleaseHold banner', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = scroll
  })
  afterEach(() => {
    route.hash = ''
    scroll.mockReset()
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })

  it('scrolls to and focuses itself when the held-article email links to it', async () => {
    route.hash = '#release-hold'
    const wrapper = await mountSuspended(ReleaseHold, { props: { hold }, attachTo: document.body })

    expect(wrapper.attributes('id')).toBe('release-hold')
    expect(scroll).toHaveBeenCalledWith({ block: 'center' })
    expect(document.activeElement).toBe(wrapper.element)
  })

  it('stays put on a plain visit to the editor', async () => {
    await mountSuspended(ReleaseHold, { props: { hold } })

    expect(scroll).not.toHaveBeenCalled()
  })
})
