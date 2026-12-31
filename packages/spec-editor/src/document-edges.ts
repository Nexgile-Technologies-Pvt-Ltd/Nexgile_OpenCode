/**
 * Ctrl+End and Ctrl+Home (Cmd+Down and Cmd+Up on macOS), also with Shift. The browser's own keys stop at what cannot be
 * typed into: with the front matter above the text, or a badge behind the last words (of a link, or "No test" of a
 * criterion), they do nothing at all. So the editor sets the caret itself.
 *
 * In a document that ends or starts with a block that keeps the caret (a table, code, Markdown kept as written) the caret
 * goes beside the block, where typing makes a paragraph: inside, what is typed then is code, or a part of the comment.
 *
 * Ctrl+Up and Ctrl+Down (Option on macOS), also with Shift, go to the beginning and the end of the paragraph, and pressed there to those of the
 * one before and after. For the browser a paragraph ends at the mark of a comment, so in a criterion with one they went up by a line of the
 * screen, and a criterion that was cut stayed in part.
 */
import { Extension, isMacOS } from '@tiptap/core'
import { GapCursor } from '@tiptap/pm/gapcursor'
import type { ResolvedPos } from '@tiptap/pm/model'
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

/** The beginning or the end of the paragraph, heading or criterion that the caret is in; there already, of the one beside it. */
export function toParagraphEdge(edge: 'start' | 'end', { extend = false }: { extend?: boolean } = {}): Command {
  return ({ doc, selection, tr }, dispatch) => {
    const { $head, $anchor } = selection
    // the lines of code are the browser's own paragraphs
    if (!(selection instanceof TextSelection) || $head.parent.type.spec.code) return false
    const edgeOf = ($at: ResolvedPos) => (edge === 'start' ? $at.start() : $at.end())
    const here = edgeOf($head)
    const next = here === $head.pos ? TextSelection.findFrom(doc.resolve(edge === 'start' ? $head.before() : $head.after()), edge === 'start' ? -1 : 1, true) : null
    const to = doc.resolve(next && next.$head.parent.type.name !== N.frontMatter ? edgeOf(next.$head) : here)
    dispatch?.(tr.setSelection(extend ? TextSelection.between($anchor, to) : TextSelection.create(doc, to.pos)).scrollIntoView())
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
    const paragraph = (edge: 'start' | 'end', extend = false) => () => toParagraphEdge(edge, { extend })(this.editor.state, this.editor.view.dispatch)
    const byParagraph = isMacOS() ? 'Alt' : 'Ctrl'
    return {
      'Mod-End': go('end'),
      'Mod-Home': go('start'),
      'Cmd-ArrowDown': go('end'),
      'Cmd-ArrowUp': go('start'),
      'Shift-Mod-End': select('end'),
      'Shift-Mod-Home': select('start'),
      'Shift-Cmd-ArrowDown': select('end'),
      'Shift-Cmd-ArrowUp': select('start'),
      [`${byParagraph}-ArrowUp`]: paragraph('start'),
      [`${byParagraph}-ArrowDown`]: paragraph('end'),
      [`Shift-${byParagraph}-ArrowUp`]: paragraph('start', true),
      [`Shift-${byParagraph}-ArrowDown`]: paragraph('end', true),
    }
  },
})
