/**
 * When "/" in the text opens the list of what can be added there (PGE-2): typed at the start of a line or after a space, as
 * nobody types it in "and/or" or in a path. What follows it, up to the caret, is searched for. Both work on ProseMirror's own
 * states, so they hold for every way a text gets in: a keyboard, a phone's, dictation.
 */
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { ResolvedPos } from '@tiptap/pm/model'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { N } from '@nexgile/spec-editor'

const QUERY_MAX = 40

/** A picture or a break in the line is one place of the text too, and no space. */
const textBefore = ($pos: ResolvedPos): string => $pos.parent.textBetween(0, $pos.parentOffset, undefined, '\ufffc')

/** Where the "/" stands that `transaction` typed, or null. */
export function slashTypedBy(transaction: Transaction): number | null {
  const { doc, before, selection } = transaction
  if (!transaction.docChanged || !selection.empty || doc.content.size !== before.content.size + 1) return null
  // somebody else typed it
  if ((transaction.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin) return null
  const { $from } = selection
  if (!$from.parent.isTextblock || $from.parent.type.spec.code || $from.marks().some((mark) => mark.type.name === N.code)) return null
  return /(?:^|\s)\/$/.test(textBefore($from)) ? $from.pos - 1 : null
}

/** What stands behind the "/" at `at`, or null when the caret left it, or the "/" is gone. */
export function queryAt(state: EditorState, at: number): string | null {
  const { $from, empty } = state.selection
  if (!empty || at < $from.start() || at >= $from.pos || $from.pos - at - 1 > QUERY_MAX) return null
  const typed = textBefore($from).slice(at - $from.start())
  return /^\/(?!\s)[^/\ufffc\n]*$/.test(typed) ? typed.slice(1) : null
}

/** A "/" that opened the list, and what is searched for. */
export interface SlashAsked {
  /** Where the "/" stands. */
  at: number
  query: string
}

/**
 * The same "/" after `transaction`, or null when the list closes. What somebody else changed, and what the server stored, comes as the whole
 * document in the place of itself: every position in it is gone then, only the caret keeps its place. The "/" is looked for before it.
 */
export function slashAfter(transaction: Transaction, state: EditorState, asked: SlashAsked): SlashAsked | null {
  const at = transaction.docChanged ? transaction.mapping.map(asked.at) : asked.at
  const query = queryAt(state, at)
  if (query !== null) return { at, query }
  const beforeCaret = state.selection.from - asked.query.length - 1
  return transaction.docChanged && transaction.getMeta(ySyncPluginKey) && queryAt(state, beforeCaret) === asked.query ? { at: beforeCaret, query: asked.query } : null
}
