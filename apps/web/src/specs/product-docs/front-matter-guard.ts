/**
 * Front matter in the editor (SPC-08 step 3): it changes only through the Front matter panel, never as free text.
 *
 * - `frontMatterGuardPlugin` refuses a local transaction that would change the document's front matter (typing that
 *   reaches into it, a deletion across it) unless the panel made it. Changes from others and
 *   the CRDT's undo arrive through y-tiptap (`isChangeOrigin`) and always pass: the shared document decides.
 * - The same plugin keeps the caret out of the front matter: the browser moves none in a block that cannot be edited,
 *   so whoever comes into the document with the keyboard would be held there and could type nothing. And it takes the
 *   front matter out of "select all": whoever selects everything and pastes their own text replaces the text.
 * - `frontMatterFieldsTransaction` is the panel's change: `setFrontMatterFields` on the current text (unknown keys,
 *   their order and comments stay). With `replace`, front matter the panel cannot edit is replaced by the four fields.
 * - `writeFrontMatterFields` makes it. In a shared document it writes the shared text a whole line at a time
 *   (`frontMatterLineEdits`), as the binding's own change, so it reaches the others like any edit and Ctrl+Z undoes it.
 *   The binding would write only the letters that differ (`always` to `manual` keeps no letter, `always` to `auto`
 *   keeps the `a`), and two people changing one line at once, one of them offline, would merge letter by letter into
 *   a value neither chose, in that line or the next (`inclusion: manualuto`, `description: Rules for the APImanual`).
 *   A line at a time, changes to different lines merge as they are, and two changes of one line become two lines (a
 *   key twice, or two values run together): front matter that is not valid YAML, which the panel and the checks say.
 */
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import type { Editor } from '@tiptap/core'
import * as Y from 'yjs'
import { frontMatterOfDoc, N, replaceFrontMatter, setFrontMatterFields, type FrontMatterFields } from '@nexgile/spec-editor'

/** The meta of the panel's own transactions. */
export const FRONT_MATTER_PANEL_META = 'specsFrontMatterPanel'

export const frontMatterGuardKey = new PluginKey('specFrontMatterGuard')

/** True when `tr` changes the front matter and nothing allows it. */
export function changesFrontMatterUnasked(tr: Transaction, before: EditorState): boolean {
  if (!tr.docChanged || tr.getMeta(FRONT_MATTER_PANEL_META) === true) return false
  if ((tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin) return false
  return frontMatterOfDoc(before.doc) !== frontMatterOfDoc(tr.doc)
}

/** Puts a caret that stands in the front matter at the start of the text after it; null when it stands elsewhere. */
export function caretOutOfFrontMatter(state: EditorState): Transaction | null {
  const { selection, doc } = state
  const first = doc.firstChild
  if (!selection.empty || first?.type.name !== N.frontMatter || selection.from > first.nodeSize) return null
  const text = Selection.findFrom(doc.resolve(first.nodeSize), 1)
  return text ? state.tr.setSelection(text).setMeta('addToHistory', false) : null
}

/**
 * "Select all" with the front matter in it becomes all the text after it, so that what is pasted, typed or cut goes for
 * the text; null for any other selection, and for a document that ends in something no text selection can hold.
 */
export function selectAllWithoutFrontMatter(state: EditorState): Transaction | null {
  const { selection, doc } = state
  const first = doc.firstChild
  if (selection.empty || first?.type.name !== N.frontMatter || selection.from >= first.nodeSize) return null
  const start = Selection.findFrom(doc.resolve(first.nodeSize), 1, true)
  const end = Selection.atEnd(doc)
  if (!start || !(end instanceof TextSelection) || selection.to < end.to || start.from > end.to) return null
  return state.tr.setSelection(TextSelection.create(doc, start.from, end.to)).setMeta('addToHistory', false)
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
    appendTransaction: (_transactions, _before, state) => caretOutOfFrontMatter(state) ?? selectAllWithoutFrontMatter(state),
    props: {
      handleDOMEvents: {
        focus(view) {
          const tr = caretOutOfFrontMatter(view.state)
          if (tr) view.dispatch(tr)
          return false
        },
      },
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

/** One edit of a text: insert `insert` at `index`, then remove the `remove` characters that were at `index`. */
export interface TextEdit {
  index: number
  remove: number
  insert: string
}

/** Past this many line pairs the lines are compared as one block (front matter the panel edits is at most 16 KB). */
const MAX_LINE_PAIRS = 250_000

/** The runs of lines that differ, `a[from, to)` replaced by `b[fromB, toB)`, by a longest common subsequence of lines. */
function changedRuns(a: readonly string[], b: readonly string[]): { from: number; to: number; fromB: number; toB: number }[] {
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix + prefix < a.length && suffix + prefix < b.length && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  const n = a.length - prefix - suffix
  const m = b.length - prefix - suffix
  if (n === 0 && m === 0) return []
  if (n === 0 || m === 0 || n * m > MAX_LINE_PAIRS) return [{ from: prefix, to: prefix + n, fromB: prefix, toB: prefix + m }]
  // lcs[i][j]: the longest common subsequence of a[prefix + i ..] and b[prefix + j ..] (the middles)
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[prefix + i] === b[prefix + j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
  }
  const runs: { from: number; to: number; fromB: number; toB: number }[] = []
  let i = 0
  let j = 0
  let run: { from: number; to: number; fromB: number; toB: number } | null = null
  const close = () => {
    if (run) runs.push(run)
    run = null
  }
  while (i < n || j < m) {
    if (i < n && j < m && a[prefix + i] === b[prefix + j]) {
      close()
      i++
      j++
      continue
    }
    run ??= { from: prefix + i, to: prefix + i, fromB: prefix + j, toB: prefix + j }
    if (j < m && (i === n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) run.toB = prefix + ++j
    else run.to = prefix + ++i
  }
  close()
  return runs
}

/**
 * The edits that turn `before` into `after` a whole line at a time, in the order of the text (apply them from the
 * last): the lines both keep stay as they are, by a longest common subsequence of lines; each run of other lines gets
 * its new lines inserted before it and is then removed, each line with the break before it, or the first lines with
 * the break after them. So an edit never keeps part of a line it changes, never touches a line both texts keep, and
 * what it inserts is anchored to the line before (or the start), not to the letters it removes: another person's line
 * added after a removed one stays after the new one.
 */
export function frontMatterLineEdits(before: string, after: string): TextEdit[] {
  if (before === after) return []
  if (before === '') return [{ index: 0, remove: 0, insert: after }]
  if (after === '') return [{ index: 0, remove: before.length, insert: '' }]
  const a = before.split('\n')
  const b = after.split('\n')
  const starts: number[] = []
  let offset = 0
  for (const line of a) {
    starts.push(offset)
    offset += line.length + 1
  }
  // where a line added after the last would start
  starts.push(offset)
  const length = (lines: readonly string[]) => lines.reduce((count, line) => count + line.length + 1, 0)
  return changedRuns(a, b).map(({ from, to, fromB, toB }) => {
    const removed = a.slice(from, to)
    const added = b.slice(fromB, toB)
    if (from > 0) return { index: starts[from]! - 1, remove: length(removed), insert: added.map(line => `\n${line}`).join('') }
    // the first lines, with the break after each, while a line follows them
    if (to < a.length) return { index: 0, remove: length(removed), insert: added.map(line => `${line}\n`).join('') }
    return { index: 0, remove: before.length, insert: added.join('\n') }
  })
}

/** The shared text of the document's front matter, when the editor is bound to a shared document whose first node is it. */
function sharedFrontMatter(state: EditorState): { doc: Y.Doc; text: Y.XmlText } | null {
  const sync = ySyncPluginKey.getState(state) as { doc?: unknown; type?: unknown } | undefined
  if (!(sync?.doc instanceof Y.Doc) || !(sync.type instanceof Y.XmlFragment) || sync.type.length === 0) return null
  const first = sync.type.get(0)
  if (!(first instanceof Y.XmlElement) || first.nodeName !== N.frontMatter || first.length !== 1) return null
  const text = first.get(0)
  return text instanceof Y.XmlText ? { doc: sync.doc, text } : null
}

/**
 * Sets `fields` in the editor's document (see the top of this file); false when nothing changed or the editor's own
 * rules (a size limit, say) refused the change. Throws `FrontMatterNotEditable` as `frontMatterFieldsTransaction`.
 */
export function writeFrontMatterFields(editor: Editor, fields: FrontMatterFields, options: { replace?: boolean } = {}): boolean {
  return writeFrontMatterTransaction(editor, frontMatterFieldsTransaction(editor.state, fields, options))
}

/** The transaction that makes the front matter `next` (a panel's change), or null when the text would not change. */
export function frontMatterTextTransaction(state: EditorState, next: string): Transaction | null {
  if (next === frontMatterOfDoc(state.doc)) return null
  const tr = state.tr
  replaceFrontMatter(tr, next)
  if (!tr.docChanged) return null
  return tr.setMeta(FRONT_MATTER_PANEL_META, true)
}

/**
 * Makes the document's front matter `next` as `writeFrontMatterFields` does, a whole line at a time: SSK-1's Skill
 * tab writes a skill's description and category with it. False when nothing changed or the editor refused it.
 */
export function writeFrontMatterText(editor: Editor, next: string): boolean {
  return writeFrontMatterTransaction(editor, frontMatterTextTransaction(editor.state, next))
}

function writeFrontMatterTransaction(editor: Editor, tr: Transaction | null): boolean {
  if (!tr) return false
  const before = frontMatterOfDoc(editor.state.doc)
  const after = frontMatterOfDoc(tr.doc)
  const shared = sharedFrontMatter(editor.state)
  // no shared text to write (a document that has no front matter yet, an editor without one): the transaction
  if (!shared || before === null || after === null || shared.text.toString() !== before) {
    editor.view.dispatch(tr)
    return true
  }
  // what the editor would do with the transaction decides (a plugin refusing it says why)
  if (editor.state.applyTransaction(tr).transactions.length === 0) return false
  const edits = frontMatterLineEdits(before, after)
  if (edits.length === 0) return false
  // as the binding's own change: it shows in the editor and the undo manager tracks it
  shared.doc.transact(() => {
    for (const edit of [...edits].reverse()) {
      if (edit.insert) shared.text.insert(edit.index, edit.insert)
      if (edit.remove > 0) shared.text.delete(edit.index + edit.insert.length, edit.remove)
    }
  }, ySyncPluginKey)
  return true
}
