/**
 * Where the positions of a document are after a transaction, for the decorations that follow it.
 *
 * The collaboration binding draws the whole document again whenever a plugin comes or goes (a change to Suggesting does
 * that): one step that puts the same content in the place of all of it, without an `update` of the editor. Mapped
 * through that step every decoration would be deleted, and nothing would draw it again before the next edit.
 */
import type { Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'

/** The transaction's mapping; an empty one when the document is the same after it. */
export function editMapping(tr: Transaction): Mapping {
  return tr.docChanged && tr.before.eq(tr.doc) ? new Mapping() : tr.mapping
}
