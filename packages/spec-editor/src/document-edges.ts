/**
 * Ctrl+End and Ctrl+Home (Cmd+Down and Cmd+Up on macOS) in a document that ends or starts with a block that keeps the
 * caret: a table, code, Markdown kept as written. The browser's own keys would go into that block (what is typed then is
 * code, or a part of the comment), and at a table to the last paragraph before it. The caret goes beside the block
 * instead, where typing makes a paragraph. Everywhere else the browser's keys are right and stay.
 */
import { Extension } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import type { Command } from '@tiptap/pm/state'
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

export const SpecDocumentEdgeKeys = Extension.create({
  name: 'specDocumentEdgeKeys',
  addKeyboardShortcuts() {
    const go = (edge: 'start' | 'end') => () => toDocumentEdge(edge)(this.editor.state, this.editor.view.dispatch)
    return { 'Mod-End': go('end'), 'Mod-Home': go('start'), 'Cmd-ArrowDown': go('end'), 'Cmd-ArrowUp': go('start') }
  },
})
