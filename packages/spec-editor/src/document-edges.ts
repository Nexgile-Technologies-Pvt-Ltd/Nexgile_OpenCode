/**
 * Ctrl+End and Ctrl+Home (Cmd+Down and Cmd+Up on macOS) in a document that ends or starts with a block that keeps the
 * caret: a table, code, Markdown kept as written. The browser's own keys would go into that block (what is typed then is
 * code, or a part of the comment), and at a table to the last paragraph before it. The caret goes beside the block
 * instead, where typing makes a paragraph. The browser's keys also need a caret to start from: after a click on what
 * cannot be typed into (the front matter) the page shows none, and the first press only puts one before the title. The
 * caret goes to the document's edge then too. Everywhere else the browser's keys are right and stay.
 */
import { Extension } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { TextSelection, type Command } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { N } from './nodes.ts'

const KEEPS_THE_CARET: ReadonlySet<string> = new Set([N.specTable, N.specCodeBlock, N.rawBlock])

export function toDocumentEdge(edge: 'start' | 'end'): Command {
  return ({ doc, schema, tr }, dispatch) => {
    const block = edge === 'end' ? doc.lastChild : doc.firstChild
    if (!block || !KEEPS_THE_CARET.has(block.type.name)) return false
    const $gap = doc.resolve(edge === 'end' ? doc.content.size : 0)
    const paragraph = schema.nodes[N.paragraph]
    if (!paragraph || !doc.canReplaceWith($gap.index(), $gap.index(), paragraph)) return false
    dispatch?.(tr.setSelection(new GapCursor($gap)).scrollIntoView())
    return true
  }
}

/** The first or the last place of the document's text, the front matter not counted. */
export function toTextEdge(edge: 'start' | 'end'): Command {
  return ({ doc, tr }, dispatch) => {
    const first = doc.firstChild?.type.name === N.frontMatter ? doc.firstChild.nodeSize : 0
    const found = edge === 'end' ? TextSelection.findFrom(doc.resolve(doc.content.size), -1, true) : TextSelection.findFrom(doc.resolve(first), 1, true)
    if (!found) return false
    dispatch?.(tr.setSelection(found).scrollIntoView())
    return true
  }
}

/** The page has no caret in the text, though the editor has the keys: the last click was on what cannot be typed into. */
function noCaret(view: EditorView): boolean {
  const at = view.dom.ownerDocument.getSelection()?.anchorNode
  return !at || !view.dom.contains(at)
}

export const SpecDocumentEdgeKeys = Extension.create({
  name: 'specDocumentEdgeKeys',
  addKeyboardShortcuts() {
    const go = (edge: 'start' | 'end') => () => {
      const { state, view } = this.editor
      return toDocumentEdge(edge)(state, view.dispatch) || (noCaret(view) && toTextEdge(edge)(state, view.dispatch))
    }
    return { 'Mod-End': go('end'), 'Mod-Home': go('start'), 'Cmd-ArrowDown': go('end'), 'Cmd-ArrowUp': go('start') }
  },
})
