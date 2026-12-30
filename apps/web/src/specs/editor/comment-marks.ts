/**
 * What makes a comment one, `<!--` and `-->`, stands in the page only while the caret is in it (QAL-1): the label says already that it is
 * a note to whoever writes, and beside the words the marks read as something broken. The document keeps them as they are.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Selection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { isComment } from './nodes/RawBlockView'

/** A comment of the document: where its text is, and how long its marks are, with the spaces beside them. */
interface Comment {
  from: number
  to: number
  open: number
  close: number
}

/** The comments in each block, counted from its start: a block that nobody changed is the same object in the next text, and only the others are read. */
const inBlocks = new WeakMap<ProseMirrorNode, readonly Comment[]>()

function commentsIn(block: ProseMirrorNode): readonly Comment[] {
  const known = inBlocks.get(block)
  if (known) return known
  const found: Comment[] = []
  const read = (node: ProseMirrorNode, pos: number): boolean => {
    if (node.type.name !== 'rawBlock') return !node.isTextblock
    const text = node.textContent
    if (isComment(text) && /[^\s<>!-]/.test(text)) found.push({ from: pos + 1, to: pos + 1 + node.content.size, open: /^\s*<!--\s*/.exec(text)![0].length, close: /\s*-->\s*$/.exec(text)![0].length })
    return false
  }
  if (read(block, 0)) block.descendants((node, pos) => read(node, pos + 1))
  inBlocks.set(block, found)
  return found
}

export function commentsOf(doc: ProseMirrorNode): Comment[] {
  const found: Comment[] = []
  doc.forEach((block, start) => {
    for (const one of commentsIn(block)) found.push({ ...one, from: start + one.from, to: start + one.to })
  })
  return found
}

interface Marks {
  comments: readonly Comment[]
  /** The one with the caret, whose marks show; -1: none. */
  at: number
  set: DecorationSet
}

const HIDDEN = { class: 'spec-comment-mark' }

function marksOf(doc: ProseMirrorNode, comments: readonly Comment[], { from, to }: Pick<Selection, 'from' | 'to'>, old?: Marks): Marks {
  const at = comments.findIndex((one) => to >= one.from && from <= one.to)
  if (old && old.comments === comments && old.at === at) return old
  const hidden = comments.filter((_, index) => index !== at).flatMap((one) => [Decoration.inline(one.from, one.from + one.open, HIDDEN), Decoration.inline(one.to - one.close, one.to, HIDDEN)])
  return { comments, at, set: DecorationSet.create(doc, hidden) }
}

const commentMarksKey = new PluginKey<Marks>('specCommentMarks')

export const commentMarksPlugin = (): Plugin<Marks> =>
  new Plugin<Marks>({
    key: commentMarksKey,
    state: {
      init: (_config, state) => marksOf(state.doc, commentsOf(state.doc), state.selection),
      apply: (tr, old) => (tr.docChanged ? marksOf(tr.doc, commentsOf(tr.doc), tr.selection) : tr.selectionSet ? marksOf(tr.doc, old.comments, tr.selection, old) : old),
    },
    props: { decorations: (state) => commentMarksKey.getState(state)?.set },
  })
