/**
 * Two people changed the same table: what each of them changed is put together, cell by cell. Where both wrote something else into the same
 * cell, `mine` stays and the cell is listed with what the other person wrote, so that a person decides.
 */
import { newRowIds, type DraftRow, type TableColumn, type TableDraft } from './draft.ts'

export interface DraftSide {
  columns: readonly TableColumn[]
  draft: TableDraft
}

export interface BothChanged {
  /** The id of the row, "otherwise" for all other cases, or null for how the table is read. */
  row: string | null
  /** The place in the columns of the result, `columns.length` for the note, or null for the whole row. */
  column: number | null
  /** What the other person wrote. Null: they took the row out. */
  theirs: string | null
}

export interface JoinedDraft {
  /** With the columns of `theirs`. */
  draft: TableDraft
  both: BothChanged[]
}

const same = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((text, index) => text === other[index])
const isSameRow = (one: DraftRow, other: DraftRow): boolean => one.note === other.note && same(one.cells, other.cells)

export function joinDrafts(before: DraftSide, mine: TableDraft, theirs: DraftSide): JoinedDraft {
  const { columns } = theirs
  const both: BothChanged[] = []
  /** The cells in the columns that the table has now. A column that only the other person knows is empty in the older two. */
  const placed = (cells: readonly string[]): string[] => columns.map(({ kind, name }) => cells[before.columns.findIndex((old) => old.kind === kind && old.name === name)] ?? '')
  const rowsOf = ({ rows }: TableDraft, move: (cells: readonly string[]) => readonly string[]) => new Map(rows.map((row) => [row.id, { ...row, cells: move(row.cells) }]))
  const [was, own, other] = [rowsOf(before.draft, placed), rowsOf(mine, placed), rowsOf(theirs.draft, (cells) => cells)]

  const one = (row: string, column: number, old: string, ours: string, others: string): string => {
    if (ours === old || ours === others) return others
    if (others !== old) both.push({ row, column, theirs: others })
    return ours
  }
  const joined = (id: string, old: readonly string[], ours: readonly string[], others: readonly string[]) => columns.map((_, column) => one(id, column, old[column] ?? '', ours[column]!, others[column]!))

  // Both gave a new row the same name, and these are two rows
  const renamed = new Map<string, string>()
  const twice = [...own].filter(([id, row]) => !was.has(id) && other.has(id) && !isSameRow(row, other.get(id)!)).map(([id]) => id)
  newRowIds([...was.keys(), ...own.keys(), ...other.keys()], twice.length).forEach((id, index) => renamed.set(twice[index]!, id))

  const rows = new Map<string, DraftRow>()
  for (const [id, row] of other) {
    const [old, ours] = [was.get(id), renamed.has(id) ? undefined : own.get(id)]
    if (old && !ours) {
      if (isSameRow(old, row)) continue
      // I took it out, and it says something else since then: it stays until somebody looks at it
      both.push({ row: id, column: null, theirs: row.cells.join(' | ') })
    }
    rows.set(id, old && ours ? { id, cells: joined(id, old.cells, ours.cells, row.cells), note: one(id, columns.length, old.note, ours.note, row.note) } : row)
  }
  for (const [id, row] of own) {
    if (other.has(id) && !renamed.has(id)) continue
    const old = was.get(id)
    if (old) {
      if (isSameRow(old, row)) continue
      both.push({ row: id, column: null, theirs: null })
    }
    const name = renamed.get(id) ?? id
    rows.set(name, { ...row, id: name })
  }

  return {
    draft: {
      fits: mine.fits === before.draft.fits ? theirs.draft.fits : mine.fits,
      rows: inOrder(rows, before.draft.rows.map(({ id }) => id), mine.rows.map(({ id }) => renamed.get(id) ?? id), theirs.draft.rows.map(({ id }) => id)),
      otherwise: otherwiseOf(before.draft.otherwise && placed(before.draft.otherwise), mine.otherwise && placed(mine.otherwise), theirs.draft.otherwise),
    },
    both,
  }

  function otherwiseOf(old: readonly string[] | null, ours: readonly string[] | null, others: readonly string[] | null): readonly string[] | null {
    const isEqual = (a: readonly string[] | null, b: readonly string[] | null) => (a && b ? same(a, b) : a === b)
    if (isEqual(ours, old)) return others
    if (isEqual(ours, others) || isEqual(others, old)) return ours
    if (ours && others) return joined('otherwise', old ?? [], ours, others)
    both.push({ row: 'otherwise', column: null, theirs: others && others.join(' | ') })
    return ours
  }
}

/** The order of the person who moved rows, and theirs when both did. A new row stays below the row that it was put under. */
function inOrder(rows: ReadonlyMap<string, DraftRow>, was: readonly string[], mine: readonly string[], theirs: readonly string[]): DraftRow[] {
  const isMoved = (order: readonly string[]) => {
    const here = new Set(order)
    const old = new Set(was)
    return !same(was.filter((id) => here.has(id)), order.filter((id) => old.has(id)))
  }
  const [first, second] = isMoved(mine) && !isMoved(theirs) ? [mine, theirs] : [theirs, mine]
  const order = first.filter((id) => rows.has(id))
  const has = new Set(order)
  second.forEach((id, index) => {
    if (has.has(id) || !rows.has(id)) return
    const above = second.slice(0, index).findLast((one) => has.has(one))
    order.splice(above === undefined ? 0 : order.indexOf(above) + 1, 0, id)
    has.add(id)
  })
  return order.map((id) => rows.get(id)!)
}
