import { Node } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    prosCons: { insertProsCons: (labels: { title?: string; pros: string; cons: string }) => ReturnType }
  }
}

/** Optional heading of the block, e.g. the option it weighs. A paragraph, so it stays out of the article outline. */
export const ProsConsTitle = Node.create({
  name: 'prosConsTitle',
  content: 'inline*',
  defining: true,
  parseHTML() {
    return [{ tag: 'p[data-pros-cons-title]', context: 'prosCons/', priority: 60 }]
  },
  renderHTML() {
    return ['p', { 'data-pros-cons-title': '' }, 0]
  },
})

/** One column: an editable label paragraph, then the list. The label is what exports and feeds show. */
export const ProsConsSide = Node.create({
  name: 'prosConsSide',
  content: 'paragraph bulletList',
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      side: {
        default: 'pros',
        parseHTML: (element) => (element.getAttribute('data-side') === 'cons' ? 'cons' : 'pros'),
        renderHTML: (attrs) => ({ 'data-side': attrs.side }),
      },
    }
  },
  parseHTML() {
    return [{ tag: 'div[data-side]', context: 'prosCons/' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', HTMLAttributes, 0]
  },
})

const side = (side: 'pros' | 'cons', label: string) => ({
  type: 'prosConsSide',
  attrs: { side },
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: label }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
  ],
})

/**
 * `<div data-type="pros-cons">`: a title (empty is hidden on the page), then a pros and a cons column, styled by
 * `main.css`. A block stored before the title existed gets an empty one when the editor parses it.
 */
export const ProsCons = Node.create<{ titlePlaceholder: string }>({
  name: 'prosCons',
  group: 'block',
  content: 'prosConsTitle prosConsSide prosConsSide',
  defining: true,
  isolating: true,
  addOptions() {
    return { titlePlaceholder: '' }
  },
  addExtensions() {
    return [ProsConsTitle]
  },
  parseHTML() {
    return [
      {
        tag: 'div[data-type="pros-cons"]',
        // The parser cannot fill a missing leading node, so a block stored before titles parses from a copy with one.
        contentElement: (node) => {
          const el = node as HTMLElement
          if (el.querySelector(':scope > p[data-pros-cons-title]')) return el
          const copy = el.cloneNode(true) as HTMLElement
          const title = el.ownerDocument.createElement('p')
          title.setAttribute('data-pros-cons-title', '')
          copy.prepend(title)
          return copy
        },
      },
    ]
  },
  renderHTML() {
    return ['div', { 'data-type': 'pros-cons' }, 0]
  },
  addCommands() {
    return {
      insertProsCons:
        ({ title = '', pros, cons }) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            content: [
              { type: 'prosConsTitle', ...(title && { content: [{ type: 'text', text: title }] }) },
              side('pros', pros),
              side('cons', cons),
            ],
          }),
    }
  },
  // The editor-only hint for an empty title; decorations never reach the stored HTML.
  addProseMirrorPlugins() {
    const placeholder = this.options.titlePlaceholder
    return [
      new Plugin({
        props: {
          decorations: ({ doc }) => {
            if (!placeholder) return null
            const empty: Decoration[] = []
            doc.descendants((node, pos) => {
              if (node.type.name === 'prosConsTitle' && node.content.size === 0)
                empty.push(
                  Decoration.node(pos, pos + node.nodeSize, { class: 'is-empty', 'data-placeholder': placeholder }),
                )
              return node.type.name !== 'prosConsTitle'
            })
            return DecorationSet.create(doc, empty)
          },
        },
      }),
    ]
  },
})
