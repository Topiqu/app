import { mergeAttributes, Node } from '@tiptap/core'
import { isCalloutTone, type CalloutTone } from '~~/shared/utils/articleEmbeds'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (tone?: CalloutTone, label?: string) => ReturnType
      setCalloutTone: (tone: CalloutTone, label?: string) => ReturnType
      unsetCallout: () => ReturnType
    }
  }
}

/**
 * `<aside data-type="callout" data-tone aria-label>`: styled by `main.css`, so exports keep it as a plain aside.
 * The label ("Tip", "Upozornění") is its accessible name and the caption the CSS shows; translation carries it.
 */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  // No headings, tables or nested boxes: a callout is a short aside, and a heading inside it would
  // join the article outline.
  content: '(paragraph | bulletList | orderedList)+',
  defining: true,
  addAttributes() {
    return {
      tone: {
        default: 'note',
        parseHTML: (element) => {
          const tone = element.getAttribute('data-tone')
          return isCalloutTone(tone) ? tone : 'note'
        },
        renderHTML: (attrs) => ({ 'data-tone': attrs.tone }),
      },
      label: {
        default: null,
        parseHTML: (element) => element.getAttribute('aria-label')?.trim() || null,
        renderHTML: (attrs) => (attrs.label ? { 'aria-label': attrs.label } : {}),
      },
    }
  },
  parseHTML() {
    return [{ tag: 'aside[data-type="callout"]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['aside', mergeAttributes({ 'data-type': 'callout' }, HTMLAttributes), 0]
  },
  addCommands() {
    return {
      setCallout:
        (tone = 'note', label) =>
        ({ commands }) =>
          commands.wrapIn(this.name, { tone, label: label ?? null }),
      setCalloutTone:
        (tone, label) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { tone, ...(label !== undefined && { label }) }),
      unsetCallout:
        () =>
        ({ commands }) =>
          commands.lift(this.name),
    }
  },
})
