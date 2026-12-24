/**
 * Ctrl+End and Ctrl+Home (Cmd+Down and Cmd+Up on macOS), also with Shift. The browser's own keys stop at what cannot be
 * typed into: with the front matter above the text, or a badge behind the last words (of a link, or "No test" of a
 * criterion), they do nothing at all. So the editor sets the caret itself.
 *
 * In a document that ends or starts with a block that keeps the caret (a table, code, Markdown kept as written) the caret
 * goes beside the block, where typing makes a paragraph: inside, what is typed then is code, or a part of the comment.
 */
import { Extension } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { TextSelection, type Command } from '@tiptap/pm/state'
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

/** The first or the last place of the document's text, the front matter not counted. `extend`: what is selected grows to there. */
export function toTextEdge(edge: 'start' | 'end', { extend = false }: { extend?: boolean } = {}): Command {
  return ({ doc, selection, tr }, dispatch) => {
    const first = doc.firstChild?.type.name === N.frontMatter ? doc.firstChild.nodeSize : 0
    const found = edge === 'end' ? TextSelection.findFrom(doc.resolve(doc.content.size), -1, true) : TextSelection.findFrom(doc.resolve(first), 1, true)
    if (!found) return false
    dispatch?.(tr.setSelection(extend ? TextSelection.between(selection.$anchor, found.$head) : found).scrollIntoView())
    return true
  }
}

export const SpecDocumentEdgeKeys = Extension.create({
  name: 'specDocumentEdgeKeys',
  addKeyboardShortcuts() {
    const go = (edge: 'start' | 'end') => () => {
      const { state, view } = this.editor
      return toDocumentEdge(edge)(state, view.dispatch) || toTextEdge(edge)(state, view.dispatch)
    }
    const select = (edge: 'start' | 'end') => () => toTextEdge(edge, { extend: true })(this.editor.state, this.editor.view.dispatch)
    return {
      'Mod-End': go('end'),
      'Mod-Home': go('start'),
      'Cmd-ArrowDown': go('end'),
      'Cmd-ArrowUp': go('start'),
      'Shift-Mod-End': select('end'),
      'Shift-Mod-Home': select('start'),
      'Shift-Cmd-ArrowDown': select('end'),
      'Shift-Cmd-ArrowUp': select('start'),
    }
  },
})
