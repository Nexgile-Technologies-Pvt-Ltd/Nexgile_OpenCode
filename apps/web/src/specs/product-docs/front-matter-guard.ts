/**
 * Front matter in the editor (SPC-08 step 3): it changes only through the Front matter panel, never as free text.
 *
 * - `frontMatterGuardPlugin` refuses a local transaction that would change the document's front matter (typing that
 *   reaches into it, a deletion across it, a select-all and type) unless the panel made it. Changes from others and
 *   the CRDT's undo arrive through y-tiptap (`isChangeOrigin`) and always pass: the shared document decides.
 * - `frontMatterFieldsTransaction` is what the panel dispatches: `setFrontMatterFields` on the current text (unknown
 *   keys, their order and comments stay), as one ordinary transaction, so it reaches the others like any edit and is
 *   undone with Ctrl+Z. With `replace`, front matter the panel cannot edit is replaced by the four fields alone.
 */
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { frontMatterOfDoc, replaceFrontMatter, setFrontMatterFields, type FrontMatterFields } from '@nexgile/spec-editor'

/** The meta of the panel's own transactions. */
export const FRONT_MATTER_PANEL_META = 'specsFrontMatterPanel'

export const frontMatterGuardKey = new PluginKey('specFrontMatterGuard')

/** True when `tr` changes the front matter and nothing allows it. */
export function changesFrontMatterUnasked(tr: Transaction, before: EditorState): boolean {
  if (!tr.docChanged || tr.getMeta(FRONT_MATTER_PANEL_META) === true) return false
  if ((tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin) return false
  return frontMatterOfDoc(before.doc) !== frontMatterOfDoc(tr.doc)
}

/** Refuses local changes of the front matter; `onRefused` says where to change it instead. */
export function frontMatterGuardPlugin(onRefused: () => void): Plugin {
  return new Plugin({
    key: frontMatterGuardKey,
    filterTransaction(tr, state) {
      if (!changesFrontMatterUnasked(tr, state)) return true
      onRefused()
      return false
    },
  })
}

/**
 * The transaction that sets `fields` in the document's front matter, or null when the text would not change. Throws
 * `FrontMatterNotEditable` for front matter the panel may not edit, unless `replace` is set: then the front matter
 * becomes the four fields alone.
 */
export function frontMatterFieldsTransaction(state: EditorState, fields: FrontMatterFields, options: { replace?: boolean } = {}): Transaction | null {
  const raw = frontMatterOfDoc(state.doc)
  const next = setFrontMatterFields(options.replace ? null : raw, fields)
  if (next === raw) return null
  const tr = state.tr
  replaceFrontMatter(tr, next)
  if (!tr.docChanged) return null
  return tr.setMeta(FRONT_MATTER_PANEL_META, true)
}
