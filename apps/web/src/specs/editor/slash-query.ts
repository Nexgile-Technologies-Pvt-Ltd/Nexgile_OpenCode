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
