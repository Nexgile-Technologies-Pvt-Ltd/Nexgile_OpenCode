/**
 * DPH-1, **Bring this page to the new form**: one suggestion that takes lines of a feature away and writes their requirement in full
 * depth at the end of their group (`@nexgile/spec-model/new-form` has the words, and does the same to the Markdown).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { N } from './nodes.ts'
import { blockSuggestionOf, isSuggestionMark, proposeBlockSuggestion, suggestionMark } from './suggestions.ts'

export interface ProposedNewForm {
  id: string
  /** Where the text of its first line begins: of the rule, or of the heading that is one. */
  at: number
  /** The heading stays, and what it gets comes before the requirements that wait below it. */
  isHeading: boolean
  /** Where the text of each line begins that goes. */
  lines: readonly number[]
  blocks: readonly ProseMirrorNode[]
}

/** Whether a line has text that waits for a decision, or stands in a block that does: then nobody else writes there. */
export function hasSuggestion(doc: ProseMirrorNode, pos: number): boolean {
  const $pos = doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth--) if (blockSuggestionOf($pos.node(depth))) return true
  let waits = false
  $pos.parent.descendants((node) => {
    if (node.marks.some(isSuggestionMark)) waits = true
    return !waits
  })
  return waits
}

/** The end of the group that `pos` stands in, between two top-level blocks; what waits there counts to it, unless `isBeforeWaiting`. */
function endOfGroup(doc: ProseMirrorNode, pos: number, isBeforeWaiting: boolean): number {
  const waits = (index: number) => blockSuggestionOf(doc.child(index))?.kind === 'insert'
  let end = doc.resolve(pos).index(0) + 1
  while (end < doc.childCount && (doc.child(end).type.name !== N.heading || waits(end))) end++
  if (isBeforeWaiting) while (waits(end - 1)) end--
  let at = 0
  for (let i = 0; i < end; i++) at += doc.child(i).nodeSize
  return at
}

/** Writes the suggestion into `tr`; false when something else waits on one of its lines. */
export function proposeNewForm(tr: Transaction, input: ProposedNewForm): boolean {
  const { id, lines, blocks } = input
  if ([input.at, ...lines].some((pos) => hasSuggestion(tr.doc, pos))) return false
  // from the end, so that the places of the lines stay right
  const at = endOfGroup(tr.doc, input.at, input.isHeading)
  proposeBlockSuggestion(tr, { id, from: at, to: at, blocks })
  const mark = suggestionMark(tr.doc.type.schema, 'delete', id)
  for (const pos of lines) {
    const $pos = tr.doc.resolve(pos)
    if ($pos.parent.content.size > 0) tr.addMark($pos.start(), $pos.end(), mark)
  }
  return true
}
