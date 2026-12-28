/**
 * EDT-4: **Insert table** in the document toolbar while the person edits a document (not in Suggesting or Viewing: a
 * suggestion holds text only). It puts a table of three columns, a header row and two rows where the caret is (at the
 * top level, where tables stand), with the caret in its first cell. The table menu (`TableMenu.tsx`) shows while the
 * caret is in a table. Imported once by each document page; in the browser only, and a hot reload removes the
 * registration before the module runs again.
 */
import { insertTable, kindIsSource } from '@nexgile/spec-editor'
import { Table } from 'lucide-react'
import { registerSpecDocumentAction, type SpecDocumentContext } from '../registries'

export const INSERT_TABLE_ACTION_ID = 'tables.insert'

export function insertTableVisible(ctx: SpecDocumentContext): boolean {
  return !kindIsSource(ctx.kind) && ctx.mode === 'editing' && ctx.editor !== null && !ctx.editor.isDestroyed && !ctx.locked
}

/** Puts a new table where the caret is and moves the focus into its first cell. */
export function insertTableAtCaret(ctx: Pick<SpecDocumentContext, 'editor'>): void {
  const editor = ctx.editor
  if (!editor || editor.isDestroyed || !editor.isEditable) return
  insertTable()(editor.state, editor.view.dispatch)
  editor.view.focus()
}

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: INSERT_TABLE_ACTION_ID,
    icon: Table,
    labelKey: 'specs.editor.table.insert',
    placement: 'toolbar',
    place: 'slash',
    part: true,
    visible: insertTableVisible,
    run: ctx => insertTableAtCaret(ctx),
  })
  if (import.meta.hot) import.meta.hot.dispose(() => remove())
}
