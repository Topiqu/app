// @vitest-environment nuxt

import { nextTick } from 'vue'
import { enableAutoUnmount } from '@vue/test-utils'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useNuxtApp } from '#app'

import CtaNode from '../../app/components/Tiptap/CtaNode.vue'

enableAutoUnmount(afterEach)

const cta = { title: 'Need help?', text: 'We answer within a day.', label: 'Contact us', url: '/contact', tone: 'info' }
const node = (attrs: Record<string, unknown>) => ({ attrs: { ...cta, ...attrs } }) as never
const editor = (isEditable = true) => ({ isEditable, on: vi.fn(), off: vi.fn() }) as never
const nodeViewDefaults = {
  getPos: () => 0,
  selected: false,
  decorations: [],
  innerDecorations: {} as never,
  extension: {} as never,
  view: {} as never,
  HTMLAttributes: {},
}

const mount = async (attrs: Record<string, unknown> = {}, isEditable = true) => {
  const updateAttributes = vi.fn()
  const deleteNode = vi.fn()
  const wrapper = await mountSuspended(CtaNode, {
    props: { ...nodeViewDefaults, node: node(attrs), updateAttributes, deleteNode, editor: editor(isEditable) },
  })
  return { wrapper, updateAttributes, deleteNode }
}

type Wrapper = Awaited<ReturnType<typeof mount>>['wrapper']

const actions = (wrapper: Wrapper) => wrapper.findAll('[role="group"] button')
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')
const openPanel = async (wrapper: Wrapper) => {
  await actions(wrapper)[0]!.trigger('click')
  await nextTick()
}
const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  field.value = value
  field.dispatchEvent(new Event('input'))
  await nextTick()
}
const warning = (wrapper: Wrapper) => wrapper.find('[role="status"]')
const t = (key: string) => useNuxtApp().$i18n.t(key)

describe('CTA node view', () => {
  it('previews the block as the page renders it, with its button out of reach', async () => {
    const { wrapper } = await mount()
    const preview = wrapper.find('section')
    expect(preview.text()).toContain('Need help?')
    expect(preview.text()).toContain('We answer within a day.')
    expect(preview.text()).toContain('Contact us')
    expect(preview.attributes('inert')).toBeDefined()
    expect(warning(wrapper).exists()).toBe(false)
  })

  it('warns while the block would be left out of the page', async () => {
    const { wrapper } = await mount({ url: 'http://example.com' })
    expect(warning(wrapper).text()).toBe(t('articles.editor.cta.urlInvalid'))

    await wrapper.setProps({ node: node({ url: '//evil.example' }) })
    expect(warning(wrapper).text()).toBe(t('articles.editor.cta.urlInvalid'))

    await wrapper.setProps({ node: node({ label: ' ' }) })
    expect(warning(wrapper).text()).toBe(t('articles.editor.cta.incomplete'))

    await wrapper.setProps({ node: node({ url: 'https://example.com/a' }) })
    expect(warning(wrapper).exists()).toBe(false)
  })

  it('edits in the panel apply live, and the preview follows the node Tiptap swaps in', async () => {
    const { wrapper, updateAttributes } = await mount()
    await openPanel(wrapper)
    const fields = dialog()!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
    expect(Array.from(fields, (field) => field.value).slice(0, 4)).toEqual([
      'Need help?',
      'We answer within a day.',
      'Contact us',
      '/contact',
    ])

    await type(fields[0]!, 'Still stuck?')
    expect(updateAttributes).toHaveBeenLastCalledWith({ title: 'Still stuck?' })
    await type(fields[3]!, ' https://example.com/help ')
    expect(updateAttributes).toHaveBeenLastCalledWith({ url: 'https://example.com/help' })

    await wrapper.setProps({ node: node({ title: 'Still stuck?' }) })
    expect(wrapper.find('section').text()).toContain('Still stuck?')
    expect(dialog()!.querySelector('input')!.value).toBe('Still stuck?')
  })

  it('closes the panel with its done button', async () => {
    const { wrapper } = await mount()
    await openPanel(wrapper)
    const done = Array.from(dialog()!.querySelectorAll('button')).find((button) =>
      button.textContent?.includes(t('articles.editor.block.done')),
    )
    done!.click()
    await vi.waitFor(() => expect(dialog()).toBeNull())
  })

  it('deletes from the action row, which a read-only editor does not show', async () => {
    const { wrapper, deleteNode } = await mount()
    await actions(wrapper)[1]!.trigger('click')
    expect(deleteNode).toHaveBeenCalledOnce()

    const { wrapper: readOnly } = await mount({}, false)
    expect(actions(readOnly)).toHaveLength(0)
  })
})
