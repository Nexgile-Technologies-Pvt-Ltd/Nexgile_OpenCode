/**
 * EDT-4: editing a table in an editor of the spec schema (the browser's; the server never edits). The schema's table
 * nodes are prosemirror-tables' roles, so its commands, cell selection and keys work on them; this file adds what a
 * GitHub-flavoured Markdown table needs:
 *
 * - **Commands** for the table menu: insert a table, add and remove rows and columns, set a column's alignment, delete
 *   the table (`TABLE_COMMANDS`, `insertTable`). A row or a column added takes the caret, so typing goes into it. Each is a ProseMirror command: called without `dispatch` it says
 *   whether it would apply, which is what the menu shows as enabled.
 * - **Keys** (`SpecTableKeys`): Tab goes to the next cell and, in the last one, adds a row; Shift+Tab goes back;
 *   Enter goes to the cell below and, in the last row, adds a row (a cell's Markdown holds one line, so Enter never
 *   splits a cell); Shift+Enter and Mod+Enter do nothing in a cell; Backspace at a cell's start and Delete at its end
 *   stay in the cell; Backspace or Delete with every cell selected deletes the table; the arrow keys leave a table that
 *   starts or ends the document (`leaveTable`: the caret goes before or after it, where typing starts a paragraph).
 * - **The first row is the header row**, and a column's alignment is its header cell's: after each local change the
 *   rows' cells are made header cells (first row) or body cells (the others), and every cell takes its column's
 *   alignment (a row added above the header row takes the header's), so what the page shows is what the Markdown says
 *   (`tableLines` writes the first row as the header).
 * - **A paste into a cell is one line**: blocks pasted there become their inline content joined by spaces; cells copied
 *   from a table are pasted over the cells as prosemirror-tables pastes them.
 * - Changes from the shared document (other people, the person's undo) are taken as they are: prosemirror-tables'
 *   repair of a table's shape and the header rule above run on the person's own changes only. Two people repairing
 *   the same table at once would each add the missing cells, and the document would grow both repairs.
 */

import { Extension, type AnyExtension } from '@tiptap/core'
import { Fragment, Slice, type Node as ProseMirrorNode, type ResolvedPos, type Schema } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state'
import {
  addColumnAfter,
  addColumnBefore,
  addRow,
  addRowAfter,
  addRowBefore,
  CellSelection,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
  isInTable,
  selectedRect,
  TableMap,
  tableEditing,
  type TableRect,
} from '@tiptap/pm/tables'
import { GapCursor } from '@tiptap/pm/gapcursor'
import { isSharedChange } from './collab/adapter.ts'
import { N } from './nodes.ts'
import { type TableAlign } from './tables.ts'

const CELL_TYPES: readonly string[] = [N.specTableHeader, N.specTableCell]

/** Whether a node is a table cell (header or body). */
export function isTableCell(node: ProseMirrorNode | null | undefined): boolean {
  return !!node && CELL_TYPES.includes(node.type.name)
}

/** The depth of the cell around a position, or -1. */
function cellDepth($pos: ResolvedPos): number {
  for (let d = $pos.depth; d > 0; d--) if (isTableCell($pos.node(d))) return d
  return -1
}

/** A new table: a header row and `bodyRows` rows of `columns` empty cells. */
export function newTable(schema: Schema, columns = 3, bodyRows = 2): ProseMirrorNode {
  const types = schema.nodes
  const row = (type: string) => types[N.specTableRow]!.create(null, Array.from({ length: Math.max(1, columns) }, () => types[type]!.create()))
  return types[N.specTable]!.create(null, [row(N.specTableHeader), ...Array.from({ length: Math.max(0, bodyRows) }, () => row(N.specTableCell))])
}

/**
 * Inserts a new table where the caret is, at the top level (a table stands there only): in place of an empty paragraph
 * of its own, else after the top-level block the caret is in. The caret goes into its first header cell.
 */
export function insertTable(columns = 3, bodyRows = 2): Command {
  return (state, dispatch) => {
    if (!state.schema.nodes[N.specTable]) return false
    if (dispatch) {
      const table = newTable(state.schema, columns, bodyRows)
      const tr = state.tr
      const $at = state.selection.$from
      let at: number
      if ($at.depth === 0) {
        at = $at.pos
        tr.insert(at, table)
      } else {
        const block = $at.node(1)
        if ($at.depth === 1 && block.type.name === N.paragraph && block.content.size === 0 && !block.attrs.suggestion) {
          at = $at.before(1)
          tr.replaceWith(at, $at.after(1), table)
        } else {
          at = $at.after(1)
          tr.insert(at, table)
        }
      }
      // inside the table, its first row, its first cell
      tr.setSelection(TextSelection.create(tr.doc, at + 3)).scrollIntoView()
      dispatch(tr)
    }
    return true
  }
}

/** Sets the alignment of the selected columns (every cell of each), or takes it off when they all have it already. */
export function setColumnAlign(align: TableAlign): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false
    if (dispatch) {
      const rect = selectedRect(state)
      const head = rect.table.firstChild
      let all = true
      for (let col = rect.left; col < rect.right; col++) if (head?.maybeChild(col)?.attrs.align !== align) all = false
      const next = all ? null : align
      const tr = state.tr
      const seen = new Set<number>()
      for (let row = 0; row < rect.map.height; row++) {
        for (let col = rect.left; col < rect.right; col++) {
          const pos = rect.map.map[row * rect.map.width + col]!
          if (seen.has(pos)) continue
          seen.add(pos)
          const cell = rect.table.nodeAt(pos)
          if (cell && cell.attrs.align !== next) tr.setNodeMarkup(rect.tableStart + pos, null, { ...cell.attrs, align: next })
        }
      }
      dispatch(tr)
    }
    return true
  }
}

/** The alignment of the column the selection starts in (its header cell's), or null. */
export function columnAlignAt(state: EditorState): TableAlign | null {
  if (!isInTable(state)) return null
  try {
    const rect = selectedRect(state)
    const align = rect.table.firstChild?.maybeChild(rect.left)?.attrs.align
    return align === 'left' || align === 'center' || align === 'right' ? align : null
  } catch {
    return null
  }
}

/** The cell the caret is in: its position, its row and column, and its table's. */
function caretCell(state: EditorState): { cellPos: number; row: number; col: number; map: TableMap; table: ProseMirrorNode; tableStart: number } | null {
  const sel = state.selection
  if (!(sel instanceof TextSelection)) return null
  const depth = cellDepth(sel.$head)
  if (depth < 3) return null
  const $head = sel.$head
  const table = $head.node(depth - 2)
  if (table.type.name !== N.specTable) return null
  const tableStart = $head.start(depth - 2)
  const cellPos = $head.before(depth)
  const map = TableMap.get(table)
  const rect = map.findCell(cellPos - tableStart)
  return { cellPos, row: rect.top, col: rect.left, map, table, tableStart }
}

/** A caret at the end of the cell at `cellPos` (a position in `doc`). */
function caretAtEndOf(doc: ProseMirrorNode, cellPos: number): TextSelection {
  const cell = doc.nodeAt(cellPos)
  return TextSelection.create(doc, cellPos + 1 + (cell?.content.size ?? 0))
}

/** Tab (1) and Shift+Tab (-1) in a table: the next or the previous cell; Tab in the last cell adds a row. */
export function tabInTable(direction: 1 | -1): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false
    if (goToNextCell(direction)(state, dispatch)) return true
    if (direction === -1) return true
    const at = caretCell(state) ?? cellOfSelection(state)
    if (!at) return true
    if (dispatch) {
      const tr = state.tr
      addRow(tr, { map: at.map, tableStart: at.tableStart, table: at.table, left: 0, right: at.map.width, top: 0, bottom: at.map.height }, at.map.height)
      const table = tr.doc.nodeAt(at.tableStart - 1)!
      const map = TableMap.get(table)
      const first = at.tableStart + map.map[(map.height - 1) * map.width]!
      dispatch(tr.setSelection(caretAtEndOf(tr.doc, first)).scrollIntoView())
    }
    return true
  }
}

/** The last cell of a cell selection, as the caret's cell. */
function cellOfSelection(state: EditorState): ReturnType<typeof caretCell> {
  const sel = state.selection
  if (!(sel instanceof CellSelection)) return null
  const $cell = sel.$headCell
  const table = $cell.node(-1)
  const tableStart = $cell.start(-1)
  const map = TableMap.get(table)
  const rect = map.findCell($cell.pos - tableStart)
  return { cellPos: $cell.pos, row: rect.top, col: rect.left, map, table, tableStart }
}

/** Enter in a table: the cell below; in the last row, a new row. Never splits a cell. */
export const enterInTable: Command = (state, dispatch) => {
  if (!isInTable(state)) return false
  const at = caretCell(state) ?? cellOfSelection(state)
  if (!at) return true
  if (dispatch) {
    const tr = state.tr
    let map = at.map
    if (at.row + 1 >= at.map.height) {
      addRow(tr, { map: at.map, tableStart: at.tableStart, table: at.table, left: 0, right: at.map.width, top: 0, bottom: at.map.height }, at.map.height)
      map = TableMap.get(tr.doc.nodeAt(at.tableStart - 1)!)
    }
    const below = at.tableStart + map.map[(at.row + 1) * map.width + Math.min(at.col, map.width - 1)]!
    dispatch(tr.setSelection(caretAtEndOf(tr.doc, below)).scrollIntoView())
  }
  return true
}

/** Shift+Enter and Mod+Enter in a table: nothing (a cell's Markdown is one line; a line break would end the row). */
export const lineBreakInCell: Command = (state) => isInTable(state)

/**
 * Backspace at the start of a cell and Delete at its end stay in the cell (never joining cells or lifting text out);
 * with every cell of a table selected, they delete the table.
 */
export function deleteAtCellEdge(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const sel = state.selection
    if (sel instanceof CellSelection) {
      if (!sel.isColSelection() || !sel.isRowSelection()) return false
      return deleteTable(state, dispatch)
    }
    if (!sel.empty) return false
    const $at = sel.$head
    if (!isTableCell($at.parent)) return false
    return direction === -1 ? $at.parentOffset === 0 : $at.parentOffset === $at.parent.content.size
  }
}

/**
 * A prosemirror-tables command that adds a row or a column, followed by the caret moving into the new cell of the
 * caret's column (a row) or row (a column), at its end: what is typed next goes into what was just added.
 */
function addingAndMoving(add: Command, where: 'rowBefore' | 'rowAfter' | 'columnBefore' | 'columnAfter'): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false
    if (!dispatch) return add(state)
    const rect = selectedRect(state)
    let added: Transaction | null = null
    if (!add(state, (tr) => (added = tr))) return false
    const tr = added as Transaction | null
    if (!tr) return true
    const table = tr.doc.nodeAt(rect.tableStart - 1)
    if (table?.type.name === N.specTable) {
      const map = TableMap.get(table)
      const row = where === 'rowBefore' ? rect.top : where === 'rowAfter' ? rect.bottom : rect.top
      const col = where === 'columnBefore' ? rect.left : where === 'columnAfter' ? rect.right : rect.left
      const at = map.map[Math.min(row, map.height - 1) * map.width + Math.min(col, map.width - 1)]
      if (at !== undefined) tr.setSelection(caretAtEndOf(tr.doc, rect.tableStart + at)).scrollIntoView()
    }
    dispatch(tr)
    return true
  }
}

/**
 * Leaving a table at the document's start or end with the arrow keys: ArrowDown on the last line of its last row and
 * ArrowRight at the end of its last cell, when the table is the document's last block, put the caret after it (a gap
 * cursor, where typing starts a paragraph); ArrowUp and ArrowLeft at its first cell's start do the same before a first
 * table. Elsewhere the arrows are the gap cursor's and prosemirror-tables' own.
 */
export function leaveTable(direction: 'up' | 'down' | 'left' | 'right', endOfTextblock: (dir: 'up' | 'down' | 'left' | 'right') => boolean): Command {
  return (state, dispatch) => {
    const sel = state.selection
    if (!(sel instanceof TextSelection) || !sel.empty) return false
    const at = caretCell(state)
    if (!at) return false
    const forward = direction === 'down' || direction === 'right'
    const $head = sel.$head
    const tablePos = at.tableStart - 1
    const $table = state.doc.resolve(tablePos)
    // a table stands at the top level: only the document's first or last block has nothing to go to
    if ($table.depth !== 0) return false
    if (forward ? $table.index() + 1 < state.doc.childCount : $table.index() > 0) return false
    const vertical = direction === 'up' || direction === 'down'
    if (vertical) {
      if (forward ? at.row !== at.map.height - 1 : at.row !== 0) return false
    } else {
      const last = at.row === at.map.height - 1 && at.col === at.map.width - 1
      const first = at.row === 0 && at.col === 0
      if (forward ? !last || $head.parentOffset !== $head.parent.content.size : !first || $head.parentOffset !== 0) return false
    }
    if (!endOfTextblock(direction)) return false
    const $gap = state.doc.resolve(forward ? tablePos + at.table.nodeSize : tablePos)
    // a paragraph may stand there (what typing at the gap cursor makes)
    const paragraph = state.schema.nodes[N.paragraph]
    if (!paragraph || !state.doc.canReplaceWith($gap.index(), $gap.index(), paragraph)) return false
    if (dispatch) dispatch(state.tr.setSelection(new GapCursor($gap)).scrollIntoView())
    return true
  }
}

/**
 * prosemirror-tables' removal of the selected rows or columns, refused where they are all of the table's (Delete table
 * does that). prosemirror-tables refuses that only when it runs, so asked without `dispatch` it would say it applies,
 * and the menu would offer an item that does nothing.
 */
function removingPart(remove: Command, all: (rect: TableRect) => boolean): Command {
  return (state, dispatch) => {
    if (!isInTable(state) || all(selectedRect(state))) return false
    return remove(state, dispatch)
  }
}

/** The commands of the table menu, by the menu's ids. */
export const TABLE_COMMANDS = {
  addRowBefore: addingAndMoving(addRowBefore, 'rowBefore'),
  addRowAfter: addingAndMoving(addRowAfter, 'rowAfter'),
  addColumnBefore: addingAndMoving(addColumnBefore, 'columnBefore'),
  addColumnAfter: addingAndMoving(addColumnAfter, 'columnAfter'),
  deleteRow: removingPart(deleteRow, (rect) => rect.top === 0 && rect.bottom === rect.map.height),
  deleteColumn: removingPart(deleteColumn, (rect) => rect.left === 0 && rect.right === rect.map.width),
  alignLeft: setColumnAlign('left'),
  alignCenter: setColumnAlign('center'),
  alignRight: setColumnAlign('right'),
  deleteTable,
} as const satisfies Record<string, Command>

export type TableCommandId = keyof typeof TABLE_COMMANDS

// ─────────────────────────────────────────────────────────────────────────────
// Plugins

/** prosemirror-tables' editing (cell selection, arrows, pasting cells, repairing a table's shape), on the person's changes only. */
function tableEditingOfPerson(): Plugin {
  const base = tableEditing({ allowTableNodeSelection: false })
  const append = base.spec.appendTransaction!
  return new Plugin({
    ...base.spec,
    appendTransaction(transactions, oldState, newState) {
      if (transactions.some(isSharedChange)) return null
      return append.call(base, transactions, oldState, newState)
    },
  })
}

/** The header-row and alignment fixes of the tables `state` holds that `before` did not (unchanged ones are skipped). */
export function normaliseTables(state: EditorState, before: ProseMirrorNode | null): Transaction | null {
  const { schema } = state
  const header = schema.nodes[N.specTableHeader]
  const body = schema.nodes[N.specTableCell]
  if (!header || !body) return null
  const old = new Set<ProseMirrorNode>()
  before?.forEach((node) => {
    if (node.type.name === N.specTable) old.add(node)
  })
  let tr: Transaction | null = null
  state.doc.forEach((table, offset) => {
    if (table.type.name !== N.specTable || old.has(table)) return
    // a column's alignment is the header cell's: the row that holds header cells (a row added above it has none yet)
    let head = table.firstChild
    table.forEach((row) => {
      if (head === table.firstChild && head?.firstChild?.type !== header && row.firstChild?.type === header) head = row
    })
    const aligns: unknown[] = []
    head?.forEach((cell) => aligns.push(cell.attrs.align ?? null))
    let rowPos = offset + 1
    table.forEach((row, _rowOffset, r) => {
      let cellPos = rowPos + 1
      row.forEach((cell, _cellOffset, c) => {
        const type = r === 0 ? header : body
        const align = aligns[c] ?? null
        if (cell.type !== type || cell.attrs.align !== align) {
          tr ??= state.tr
          tr.setNodeMarkup(cellPos, type, { ...cell.attrs, align })
        }
        cellPos += cell.nodeSize
      })
      rowPos += row.nodeSize
    })
  })
  return tr
}

const tableShapeKey = new PluginKey('specTableShape')

function tableShapePlugin(): Plugin {
  return new Plugin({
    key: tableShapeKey,
    appendTransaction(transactions, oldState, newState) {
      if (!transactions.some((tr) => tr.docChanged) || transactions.some(isSharedChange)) return null
      const tr = normaliseTables(newState, oldState.doc)
      return tr ? tr.setMeta('addToHistory', true) : null
    },
  })
}

/** A slice's inline content on one line: blocks and line breaks become single spaces. */
export function inlineSliceOf(slice: Slice, schema: Schema): Slice {
  const nodes: ProseMirrorNode[] = []
  let space = false
  const add = (node: ProseMirrorNode) => {
    if (space && nodes.length > 0) nodes.push(schema.text(' '))
    space = false
    nodes.push(node)
  }
  const visit = (fragment: Fragment) =>
    fragment.forEach((node) => {
      if (node.isText || node.type.name === N.image) add(node)
      else if (node.type.name === N.hardBreak) space = true
      else if (node.type.name === N.specMetaLine) add(schema.text(`${String(node.attrs.key)}: ${String(node.attrs.value)}`))
      else if (!node.isLeaf) {
        space = true
        visit(node.content)
        space = true
      }
    })
  visit(slice.content)
  return new Slice(Fragment.fromArray(nodes), 0, 0)
}

/** Whether a slice is cells copied from a table (prosemirror-tables pastes those over the cells). */
function isCellSlice(slice: Slice): boolean {
  let cells = false
  slice.content.forEach((node) => {
    if (node.type.name === N.specTableRow || node.type.name === N.specTable || isTableCell(node)) cells = true
  })
  return cells && slice.content.childCount > 0
}

const cellPasteKey = new PluginKey('specTableCellPaste')

/** A paste or a drop into one cell (not over a cell selection) is one line of inline content. */
function cellPastePlugin(): Plugin {
  return new Plugin({
    key: cellPasteKey,
    props: {
      transformPasted(slice, view) {
        const { selection } = view.state
        if (selection instanceof CellSelection || isCellSlice(slice)) return slice
        if (!isTableCell(selection.$from.parent) || !isTableCell(selection.$to.parent)) return slice
        let inline = true
        slice.content.forEach((node) => {
          if (!node.isInline || node.type.name === N.hardBreak) inline = false
        })
        return inline && slice.openStart === 0 && slice.openEnd === 0 ? slice : inlineSliceOf(slice, view.state.schema)
      },
    },
  })
}

/**
 * The table keys. Their priority puts them before the page's task keys (1000) and StarterKit's: Tab in a table moves
 * between cells, Enter never splits a cell.
 */
export const SpecTableKeys = Extension.create({
  name: 'specTableKeys',
  priority: 1100,
  addKeyboardShortcuts() {
    const run = (command: Command) => () => this.editor.isEditable && command(this.editor.state, this.editor.view.dispatch)
    return {
      Tab: run(tabInTable(1)),
      'Shift-Tab': run(tabInTable(-1)),
      Enter: run(enterInTable),
      ArrowDown: run(leaveTable('down', (dir) => this.editor.view.endOfTextblock(dir))),
      ArrowRight: run(leaveTable('right', (dir) => this.editor.view.endOfTextblock(dir))),
      ArrowUp: run(leaveTable('up', (dir) => this.editor.view.endOfTextblock(dir))),
      ArrowLeft: run(leaveTable('left', (dir) => this.editor.view.endOfTextblock(dir))),
      'Shift-Enter': run(lineBreakInCell),
      'Mod-Enter': run(lineBreakInCell),
      Backspace: run(deleteAtCellEdge(-1)),
      'Mod-Backspace': run(deleteAtCellEdge(-1)),
      Delete: run(deleteAtCellEdge(1)),
      'Mod-Delete': run(deleteAtCellEdge(1)),
    }
  },
})

/**
 * prosemirror-tables' editing, the header rule and the cell paste. Their low priority puts them after the page's own
 * paste handling (its size guard first): cells pasted over cells are refused like any paste when too large.
 */
export const SpecTableBehaviour = Extension.create({
  name: 'specTableBehaviour',
  priority: 50,
  addProseMirrorPlugins() {
    return [cellPastePlugin(), tableEditingOfPerson(), tableShapePlugin()]
  },
})

/** Everything an editor of the spec schema needs to edit tables. */
export const specTableEditing = (): AnyExtension[] => [SpecTableKeys, SpecTableBehaviour]
