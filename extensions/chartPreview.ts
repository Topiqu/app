import type { Component } from 'vue'
import type { Editor as VueEditor } from '@tiptap/vue-3'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'

import { Extension } from '@tiptap/core'
import { VueRenderer } from '@tiptap/vue-3'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { isChartKind, readChart, type ChartData } from '~~/shared/utils/articleChart'

/** Each row's cell text, header row first, as the page reads it from the published table. */
export const tableRows = (table: ProseMirrorNode) => {
  const rows: string[][] = []
  table.forEach((row) => {
    const cells: string[] = []
    row.forEach((cell) => cells.push(cell.textContent.trim()))
    rows.push(cells)
  })
  return rows
}

// Nodes are immutable, so a table left untouched by an edit keeps its parsed chart.
const parsed = new WeakMap<ProseMirrorNode, ChartData | null>()
const chartOf = (table: ProseMirrorNode) => {
  if (!parsed.has(table)) parsed.set(table, readChart(table.attrs.chart, tableRows(table)))
  return parsed.get(table)!
}

/** Every table with a chart mark and what the page draws for it; a null chart means it stays a table. */
export const findChartTables = (doc: ProseMirrorNode) => {
  const found: { pos: number; table: ProseMirrorNode; chart: ChartData | null }[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'table') {
      if (isChartKind(node.attrs.chart)) found.push({ pos, table: node, chart: chartOf(node) })
      return false
    }
    return !node.isTextblock
  })
  return found
}

export const chartPreviewKey = new PluginKey<DecorationSet>('chartPreview')

type Slot = { key: string; table: ProseMirrorNode; chart: ChartData | null; renderer?: VueRenderer }

/**
 * Draws `component` (props `{ chart }`) right before each chart-marked table, leaving the table and its
 * column resizing alone. Widgets are keyed by their order, so ProseMirror keeps their DOM while the
 * author types and the renderer only gets new props when its table changes.
 */
export const ChartPreview = Extension.create<{ component: Component | null }>({
  name: 'chartPreview',
  addOptions: () => ({ component: null }),
  addProseMirrorPlugins() {
    const { component } = this.options
    if (!component) return []
    const editor = this.editor as VueEditor
    // By widget DOM: ProseMirror may draw a replacement widget before it destroys the old one.
    const slots = new Map<HTMLElement, Slot>()

    // Nuxt UI and i18n live in the app context, which `EditorContent` hands the editor only once it mounts.
    const mount = (dom: HTMLElement, slot: Slot) => {
      if (slot.renderer || !editor.appContext) return
      slot.renderer = new VueRenderer(component, { editor, props: { chart: slot.chart } })
      if (slot.renderer.el) dom.append(slot.renderer.el)
    }

    const build = (doc: ProseMirrorNode) =>
      DecorationSet.create(
        doc,
        findChartTables(doc).map(({ pos, table, chart }, index) => {
          const key = `chart-${index}`
          return Decoration.widget(
            pos,
            () => {
              const dom = document.createElement('div')
              dom.setAttribute('contenteditable', 'false')
              const slot: Slot = { key, table, chart }
              slots.set(dom, slot)
              mount(dom, slot)
              return dom
            },
            {
              key,
              table,
              chart,
              side: -1,
              ignoreSelection: true,
              stopEvent: () => true,
              destroy: (dom) => {
                slots.get(dom as HTMLElement)?.renderer?.destroy()
                slots.delete(dom as HTMLElement)
              },
            },
          )
        }),
      )

    return [
      new Plugin({
        key: chartPreviewKey,
        state: {
          init: (_, { doc }) => build(doc),
          apply: (tr, set) => (tr.docChanged ? build(tr.doc) : set),
        },
        props: { decorations: (state) => chartPreviewKey.getState(state) },
        view: () => ({
          update: (view) => {
            const specs = new Map(
              chartPreviewKey
                .getState(view.state)!
                .find()
                .map((decoration) => [decoration.spec.key as string, decoration.spec as Slot]),
            )
            for (const [dom, slot] of slots) {
              const spec = specs.get(slot.key)
              if (spec && spec.table !== slot.table) {
                slot.table = spec.table
                slot.chart = spec.chart
                slot.renderer?.updateProps({ chart: spec.chart })
              }
              mount(dom, slot)
            }
          },
          destroy: () => {
            for (const slot of slots.values()) slot.renderer?.destroy()
            slots.clear()
          },
        }),
      }),
    ]
  },
})
