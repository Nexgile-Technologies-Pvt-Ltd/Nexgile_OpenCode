/**
 * Writing in place of a starting document's hints. A new feature, product, steering or design document has a line in
 * italics under each heading that says what belongs there. A paragraph that is all in italics counts as such a hint
 * wherever the Specs read a document (`hasOwnText`, `parseFeatureRules`): it is nobody's text and no rule. So what a person writes
 * in its place must not take its italics over, as an editor does when text is typed over formatted text:
 *
 * - text typed, pasted or composed (an input method, a dead key) over the whole hint, and text typed at its start, is plain;
 * - Enter at its end starts a plain paragraph.
 *
 * Italics a person asks for (Ctrl+I, the menu) stay: they are in the state's stored marks, or typed at the end of a line.
 */
import { Extension } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'
import { isSuggesting } from '../suggestions/suggest-remote'

/** A paragraph whose whole text is in italics. */
export function isHint(node: ProseMirrorNode): boolean {
  if (node.type.name !== N.paragraph || node.textContent.trim() === '') return false
  let italic = true
  node.forEach(child => {
    if (child.isText && !child.marks.some(mark => mark.type.name === N.italic)) italic = false
  })
  return italic
}

/** Whether `from` to `to` is a whole hint, or the place before its first character. */
function replacesHint(state: EditorState, from: number, to: number): boolean {
  const $from = state.doc.resolve(from)
  if (!$from.sameParent(state.doc.resolve(to)) || $from.parentOffset !== 0 || !isHint($from.parent)) return false
  return to === from || to === $from.end()
}

/** `text` typed from `from` to `to` without the hint's italics; null when no hint is written over, or the person chose the format. */
export function typeOverHint(state: EditorState, from: number, to: number, text: string): Transaction | null {
  if (state.storedMarks || !replacesHint(state, from, to)) return null
  const tr = state.tr.replaceWith(from, to, state.schema.text(text))
  return tr.setSelection(TextSelection.create(tr.doc, from + text.length)).scrollIntoView()
}

/** Whether the caret stands at the end of a hint, where Enter starts a paragraph of the person's own. */
export function atEndOfHint(state: EditorState): boolean {
  const { $from, empty } = state.selection
  return empty && $from.depth === 1 && $from.parent.isTextblock && $from.parentOffset === $from.parent.content.size && isHint($from.parent)
}

/** Pasted plain text, which ProseMirror gives the format of the text at the selection, without its italics. */
function withoutItalics(slice: Slice): Slice {
  const plain = (fragment: Fragment): Fragment => {
    const nodes: ProseMirrorNode[] = []
    fragment.forEach(node => nodes.push(node.isText ? node.mark(node.marks.filter(mark => mark.type.name !== N.italic)) : node.copy(plain(node.content))))
    return Fragment.fromArray(nodes)
  }
  return new Slice(plain(slice.content), slice.openStart, slice.openEnd)
}

export const SpecHints = Extension.create({
  name: 'specHints',
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key: new PluginKey('specHints'),
        props: {
          handleTextInput(view, from, to, text) {
            if (!editor.isEditable || view.composing) return false
            const tr = typeOverHint(view.state, from, to, text)
            if (tr) view.dispatch(tr)
            return tr !== null
          },
          transformPasted(slice, view, plain) {
            const { from, to } = view.state.selection
            return plain && replacesHint(view.state, from, to) ? withoutItalics(slice) : slice
          },
          handleDOMEvents: {
            compositionstart(view) {
              const { from, to, empty } = view.state.selection
              // what is composed is written into the page, beside whatever stands there: the hint goes first
              if (editor.isEditable && !empty && !isSuggesting(view.state) && replacesHint(view.state, from, to)) view.dispatch(view.state.tr.deleteSelection())
              return false
            },
          },
        },
      }),
    ]
  },
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => editor.isEditable && !isSuggesting(editor.state) && atEndOfHint(editor.state) && editor.commands.splitBlock({ keepMarks: false }),
    }
  },
})
