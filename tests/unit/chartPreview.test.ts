// @vitest-environment jsdom

import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, describe, expect, it } from 'vitest'
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { createApp, defineComponent, h, onMounted, onUnmounted } from 'vue'

import type { ChartData } from '../../shared/utils/articleChart'

import { ChartTable } from '../../extensions/chartTable'
import { ChartPreview, findChartTables } from '../../extensions/chartPreview'

const table = (rows: string[][], chart?: string) =>
  `<table${chart ? ` data-chart="${chart}"` : ''}><tbody>${rows
    .map(
      (row, r) => `<tr>${row.map((cell) => (r ? `<td><p>${cell}</p></td>` : `<th><p>${cell}</p></th>`)).join('')}</tr>`,
    )
    .join('')}</tbody></table>`

const sales = [
  ['Month', 'Sales'],
  ['Jan', '10'],
  ['Feb', '20'],
]

const lifecycle = { mounted: 0, unmounted: 0 }
const Preview = defineComponent({
  props: { chart: { type: Object as () => ChartData | null, default: null } },
  setup(props) {
    onMounted(() => lifecycle.mounted++)
    onUnmounted(() => lifecycle.unmounted++)
    return () => h('output', { 'data-kind': props.chart?.kind ?? 'none' }, props.chart?.categories.join(',') ?? '')
  },
})

const editors: Editor[] = []

const createEditor = (content: string) => {
  const element = document.createElement('div')
  document.body.append(element)
  const editor = new Editor({
    element,
    content,
    extensions: [
      StarterKit,
      ChartTable.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      ChartPreview.configure({ component: Preview }),
    ],
  })
  editors.push(editor)
  return editor
}

// `EditorContent` hands the editor its app context after the view exists; this stands in for it.
const provideAppContext = (editor: Editor) => {
  Object.assign(editor, { appContext: createApp({})._context })
  editor.view.dispatch(editor.state.tr)
}

const textPos = (editor: Editor, text: string) => {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) found = pos
  })
  return found
}

const previews = (editor: Editor) => editor.view.dom.querySelectorAll('output')

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy())
  document.body.replaceChildren()
  lifecycle.mounted = lifecycle.unmounted = 0
})

describe('chart preview', () => {
  it('reads each marked table the way the page does, and leaves unmarked tables alone', () => {
    const editor = createEditor(
      `${table(sales)}<p>Text</p>${table(sales, 'bar')}${table(
        [
          ['Team', 'Lead'],
          ['A', 'Ann'],
          ['B', 'Bob'],
        ],
        'line',
      )}`,
    )

    const found = findChartTables(editor.state.doc)
    expect(found.map(({ chart }) => chart)).toEqual([
      { kind: 'bar', categories: ['Jan', 'Feb'], series: [{ name: 'Sales', values: [10, 20], labels: ['10', '20'] }] },
      null,
    ])
    expect(found.map(({ pos }) => editor.state.doc.nodeAt(pos)?.attrs.chart)).toEqual(['bar', 'line'])
  })

  it('draws the chart right before its table once the editor has its app context', () => {
    const editor = createEditor(`<p>Intro</p>${table(sales, 'bar')}${table(sales)}`)
    expect(previews(editor)).toHaveLength(0)

    provideAppContext(editor)
    const [preview] = previews(editor)
    expect(previews(editor)).toHaveLength(1)
    expect(preview!.dataset.kind).toBe('bar')
    expect(preview!.textContent).toBe('Jan,Feb')

    const widget = preview!.closest('.ProseMirror-widget')!
    expect(widget.getAttribute('contenteditable')).toBe('false')
    // The table keeps Tiptap's own node view, which carries the column resizing.
    expect(widget.nextElementSibling?.classList.contains('tableWrapper')).toBe(true)
  })

  it('updates the same preview while the author edits the table, and removes it with the mark', () => {
    const editor = createEditor(`<p>Intro</p>${table(sales, 'bar')}`)
    provideAppContext(editor)
    const preview = previews(editor)[0]!

    editor.commands.insertContentAt(textPos(editor, 'Feb') + 3, 'ruary')
    editor.commands.insertContentAt(textPos(editor, 'Intro') + 5, ' text')
    expect(previews(editor)[0]).toBe(preview)
    expect(preview.textContent).toBe('Jan,February')
    expect(lifecycle.mounted).toBe(1)

    editor.chain().setTextSelection(textPos(editor, 'Jan')).updateAttributes('table', { chart: 'line' }).run()
    expect(previews(editor)[0]!.dataset.kind).toBe('line')

    editor.chain().setTextSelection(textPos(editor, 'Jan')).updateAttributes('table', { chart: null }).run()
    expect(previews(editor)).toHaveLength(0)
    expect(lifecycle.unmounted).toBe(lifecycle.mounted)
  })

  it('shows the fallback while the values are not numbers', () => {
    const editor = createEditor(table(sales, 'bar'))
    provideAppContext(editor)

    editor.commands.insertContentAt(textPos(editor, '20') + 2, ' pcs?')
    expect(previews(editor)[0]!.dataset.kind).toBe('none')
  })

  it('tears every preview down with the editor', () => {
    const editor = createEditor(`${table(sales, 'bar')}${table(sales, 'line')}`)
    provideAppContext(editor)
    expect(lifecycle.mounted).toBe(2)

    editors.pop()!.destroy()
    expect(lifecycle.unmounted).toBe(2)
  })
})
