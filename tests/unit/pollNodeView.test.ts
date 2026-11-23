// @vitest-environment nuxt

import { nextTick } from 'vue'
import { enableAutoUnmount } from '@vue/test-utils'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

import PollNodeView from '../../extensions/Poll.vue'

enableAutoUnmount(afterEach)

const node = (attrs: Record<string, unknown>) => ({ attrs }) as never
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

const mount = async (attrs: Record<string, unknown>, isEditable = true) => {
  const updateAttributes = vi.fn()
  const deleteNode = vi.fn()
  const wrapper = await mountSuspended(PollNodeView, {
    props: { ...nodeViewDefaults, node: node(attrs), updateAttributes, deleteNode, editor: editor(isEditable) },
  })
  return { wrapper, updateAttributes, deleteNode }
}

type Wrapper = Awaited<ReturnType<typeof mount>>['wrapper']

const actions = (wrapper: Wrapper) => wrapper.findAll('[role="group"] button')
const openPanel = async (wrapper: Wrapper) => {
  await actions(wrapper)[0]!.trigger('click')
  await nextTick()
}
// The panel is teleported out of the node view, as it is out of the editor.
const panelInputs = () => Array.from(document.body.querySelectorAll<HTMLInputElement>('[role="dialog"] input'))
const type = async (input: HTMLInputElement, value: string) => {
  input.value = value
  input.dispatchEvent(new Event('input'))
  await nextTick()
}
// What the reader would see: the question, then each option.
const preview = (wrapper: Wrapper) => [
  wrapper.find('[role="heading"]').text(),
  ...wrapper.findAll('section li').map((li) => li.text()),
]

describe('poll node view', () => {
  it('previews the poll as the page renders it, without voting', async () => {
    const { wrapper } = await mount({
      id: 'p',
      question: ' Q? ',
      options: [
        { id: 'a', label: 'A' },
        { id: 'b', label: ' ' },
      ],
    })
    expect(preview(wrapper)).toEqual(['Q?', 'A'])
    expect(wrapper.find('section').attributes('inert')).toBeDefined()
  })

  it('shows the node Tiptap swaps in, in the preview and the panel', async () => {
    const { wrapper } = await mount({ id: 'p', question: 'Old?', options: [{ id: 'a', label: 'Old A' }] })
    await openPanel(wrapper)
    expect(panelInputs().map((input) => input.value)).toEqual(['Old?', 'Old A'])

    await wrapper.setProps({
      node: node({
        id: 'p',
        question: 'New?',
        options: [
          { id: 'a', label: 'New A' },
          { id: 'b', label: 'New B' },
        ],
      }),
    })
    expect(preview(wrapper)).toEqual(['New?', 'New A', 'New B'])
    expect(panelInputs().map((input) => input.value)).toEqual(['New?', 'New A', 'New B'])
  })

  it('writes edits on top of the current node, keeping option ids and spaces as typed', async () => {
    const { wrapper, updateAttributes } = await mount({
      id: 'p',
      question: 'Q',
      options: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
    })
    await openPanel(wrapper)
    await type(panelInputs()[2]!, 'Bé ')
    expect(updateAttributes).toHaveBeenLastCalledWith({
      id: 'p',
      options: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'Bé ' },
      ],
    })
  })

  it('restores the default question only once the author leaves an emptied field', async () => {
    const { wrapper, updateAttributes } = await mount({ id: 'p', question: '', options: [{ label: 'A' }] })
    await openPanel(wrapper)
    expect(updateAttributes).not.toHaveBeenCalled()
    panelInputs()[0]!.dispatchEvent(new FocusEvent('blur'))
    expect(updateAttributes).toHaveBeenLastCalledWith({ id: 'p', question: expect.any(String) })
    expect(updateAttributes.mock.lastCall![0].question).not.toBe('')
  })

  it('deletes from the action row, which a read-only editor does not show', async () => {
    const { wrapper, deleteNode } = await mount({ id: 'p', question: 'Q', options: [{ label: 'A' }] })
    await actions(wrapper)[1]!.trigger('click')
    expect(deleteNode).toHaveBeenCalledOnce()

    const { wrapper: readOnly } = await mount({ id: 'p', question: 'Q', options: [{ label: 'A' }] }, false)
    expect(actions(readOnly)).toHaveLength(0)
  })
})
