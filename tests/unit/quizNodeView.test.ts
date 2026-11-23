// @vitest-environment nuxt

import { nextTick } from 'vue'
import StarterKit from '@tiptap/starter-kit'
import { enableAutoUnmount } from '@vue/test-utils'
import { generateHTML, generateJSON } from '@tiptap/core'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

import QuizExtension from '../../extensions/quiz'
import QuizNodeView from '../../extensions/Quiz.vue'
import { quizQuestionsAttr } from '../../shared/utils/polls'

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

const question = (text: string, pollId?: string) => ({
  ...(pollId && { pollId }),
  question: text,
  options: [
    { ...(pollId && { id: `${pollId}-a` }), label: `${text} A`, correct: true },
    { ...(pollId && { id: `${pollId}-b` }), label: `${text} B` },
  ],
})
const attrs = (questions: unknown[], title = 'Kvíz') => ({ id: 'n1', quizId: 'z1', title, questions })

const mount = async (nodeAttrs: Record<string, unknown>, isEditable = true) => {
  const updateAttributes = vi.fn()
  const deleteNode = vi.fn()
  const wrapper = await mountSuspended(QuizNodeView, {
    props: { ...nodeViewDefaults, node: node(nodeAttrs), updateAttributes, deleteNode, editor: editor(isEditable) },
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
const panel = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!
const textInputs = () => Array.from(panel().querySelectorAll<HTMLInputElement>('input:not([type="radio"])'))
const radios = () => Array.from(panel().querySelectorAll<HTMLInputElement>('input[type="radio"]'))
const panelButton = (label: string) =>
  Array.from(panel().querySelectorAll<HTMLButtonElement>('button')).find(
    (b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label,
  )!
const type = async (input: HTMLInputElement, value: string) => {
  input.value = value
  input.dispatchEvent(new Event('input'))
  await nextTick()
}
const t = (key: string, params: Record<string, unknown> = {}) => useNuxtApp().$i18n.t(key, params)
const lastQuestions = (update: ReturnType<typeof vi.fn>) => update.mock.lastCall![0].questions

describe('quiz node view', () => {
  it('previews the first question as the page renders it, without answering', async () => {
    const { wrapper } = await mount(attrs([question('Q1'), question('Q2')], ' Pavouci '))
    const section = wrapper.find('section')
    expect(section.attributes('inert')).toBeDefined()
    expect(section.text()).toContain('Pavouci')
    expect(section.find('[role="heading"]').text()).toBe('Q1')
    expect(section.findAll('li').map((li) => li.text())).toEqual(['Q1 A', 'Q1 B'])
  })

  it('shows the node Tiptap swaps in, in the preview and the panel', async () => {
    const { wrapper } = await mount(attrs([question('Old')]))
    await openPanel(wrapper)
    expect(textInputs().map((input) => input.value)).toEqual(['Kvíz', 'Old', 'Old A', 'Old B'])

    await wrapper.setProps({ node: node(attrs([question('New'), question('Next')], 'Nový')) })
    expect(wrapper.find('[role="heading"]').text()).toBe('New')
    expect(textInputs().map((input) => input.value)).toEqual([
      'Nový',
      'New',
      'New A',
      'New B',
      'Next',
      'Next A',
      'Next B',
    ])
  })

  it('writes edits on top of the current node, keeping poll and option ids', async () => {
    const { wrapper, updateAttributes } = await mount(attrs([question('Q1', 'p1'), question('Q2', 'p2')]))
    await openPanel(wrapper)

    await type(textInputs()[0]!, 'Titulek ')
    expect(updateAttributes).toHaveBeenLastCalledWith({ title: 'Titulek ' })

    await type(textInputs()[6]!, 'Bé ')
    expect(lastQuestions(updateAttributes)[1].options).toEqual([
      { id: 'p2-a', label: 'Q2 A', correct: true },
      { id: 'p2-b', label: 'Bé ' },
    ])
    expect(lastQuestions(updateAttributes)[0]).toEqual(question('Q1', 'p1'))

    radios()[1]!.dispatchEvent(new Event('change'))
    expect(lastQuestions(updateAttributes)[0].options).toEqual([
      { id: 'p1-a', label: 'Q1 A' },
      { id: 'p1-b', label: 'Q1 B', correct: true },
    ])
  })

  it('adds, reorders and removes questions', async () => {
    const { wrapper, updateAttributes } = await mount(attrs([question('Q1', 'p1'), question('Q2', 'p2')]))
    await openPanel(wrapper)

    panelButton(t('articles.quiz.moveDown', { index: 1 })).click()
    expect(lastQuestions(updateAttributes).map((q: { pollId: string }) => q.pollId)).toEqual(['p2', 'p1'])

    panelButton(t('articles.quiz.removeQuestion', { index: 1 })).click()
    expect(lastQuestions(updateAttributes).map((q: { pollId: string }) => q.pollId)).toEqual(['p2'])

    panelButton(t('articles.quiz.addQuestion')).click()
    const added = lastQuestions(updateAttributes)[2]
    expect(added.pollId).toBeUndefined()
    expect(added.options.filter((o: { correct?: boolean }) => o.correct)).toHaveLength(1)
  })

  it('stops at ten questions and five options', async () => {
    const full = { ...question('Q'), options: Array.from({ length: 5 }, (_, i) => ({ label: `${i}`, correct: !i })) }
    const { wrapper } = await mount(attrs(Array.from({ length: 10 }, () => full)))
    await openPanel(wrapper)
    expect(panel().textContent).toContain(t('articles.quiz.questionLimit', { max: 10 }))
    expect(panelButton(t('articles.quiz.addQuestion'))).toBeUndefined()
    expect(panelButton(t('articles.poll.addOption'))).toBeUndefined()
  })

  it('deletes from the action row, which a read-only editor does not show', async () => {
    const { wrapper, deleteNode } = await mount(attrs([question('Q')]))
    await actions(wrapper)[1]!.trigger('click')
    expect(deleteNode).toHaveBeenCalledOnce()

    const { wrapper: readOnly } = await mount(attrs([question('Q')]), false)
    expect(actions(readOnly)).toHaveLength(0)
  })
})

describe('quiz node HTML', () => {
  const extensions = [StarterKit, QuizExtension]

  it('round-trips the stored format', () => {
    const questions = [question('Q1', 'p1'), { ...question('Q2', 'p2'), explanation: 'Protože.' }]
    const html = `<div data-type="quiz" data-questions="${quizQuestionsAttr(questions).replace(/"/g, '&quot;')}" data-id="n1" data-quiz-id="z1" data-title="Kvíz"></div>`
    const json = generateJSON(html, extensions)
    expect(json.content[0].attrs).toEqual({ id: 'n1', quizId: 'z1', title: 'Kvíz', questions })
    expect(generateHTML(json, extensions)).toBe(html)
  })

  it('reads the single-question format and writes it back in the current one', () => {
    const options = question('Q', 'p1').options
    const legacy = `<div data-type="quiz" data-poll-id="p1" data-question="Q" data-options="${JSON.stringify(options).replace(/"/g, '&quot;')}" data-explanation="E"></div>`
    const html = generateHTML(generateJSON(legacy, extensions), extensions)
    const el = new DOMParser().parseFromString(html, 'text/html').querySelector('div')!
    expect(el.getAttribute('data-quiz-id')).toBe('p1')
    expect(el.hasAttribute('data-poll-id')).toBe(false)
    expect(JSON.parse(el.getAttribute('data-questions')!)).toEqual([
      { pollId: 'p1', question: 'Q', options, explanation: 'E' },
    ])
  })
})
