/**
 * Two people changed the same table: what each of them changed is put together, cell by cell. Where both wrote something else into the same
 * cell, `mine` stays and the cell is listed with what the other person wrote, so that a person decides.
 */
import { givesList } from '../schema/fits.ts'
import { changeColumn, isSameColumn, newNames, type NewNames, removeColumn, renameRow, rowsWithNames, type TableColumn, withNewFields } from './columns.ts'
import { newRowIds, type DraftRow, type TableDraft } from './draft.ts'
import { joinVariants } from './join-variants.ts'
import { FROM_BASIS, renamedInVariants, withCellsIn } from './variant-draft.ts'

export interface DraftSide {
  columns: readonly TableColumn[]
  draft: TableDraft
}

export interface BothChanged {
  /** The id of the row, "otherwise" for all other cases, or null for how the table is read when several rows fit. */
  row: string | null
  /** The place in the columns of the result, `columns.length` for the note, or null for the whole row. */
  column: number | null
  /** What the other person wrote, and of values one on each line. Null: they took the row, or the variant, out. */
  theirs: string | null
  /** It is about this variant, and not about the basis. Without a row and a part: about the whole variant. */
  variant?: string
  /** What of the variant it is, or how the variants are chosen when no variant is named. */
  part?: 'title' | 'values' | 'note' | 'owner' | 'by' | 'when_none'
}

export interface JoinedDraft {
  /** With the columns of `theirs`, and what I changed in them. */
  draft: TableDraft
  both: BothChanged[]
  /** Columns that both changed, and names that somebody else has given meanwhile. What the other person wrote holds there. */
  gaveWay: string[]
}

const same = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((text, index) => text === other[index])
const isSameRow = (one: DraftRow, other: DraftRow): boolean => one.note === other.note && same(one.cells, other.cells)
const keyOf = ({ kind, name }: TableColumn): string => `${kind} ${name}`

/** `before` and `theirs` are as they stand in two versions of the file. `mine` is what I made of `before`. */
export function joinDrafts(before: DraftSide, mine: TableDraft, theirs: DraftSide): JoinedDraft {
  const gaveWay: string[] = []
  const changed = withFreeNames(before, mine, theirs, gaveWay)
  const names = newNames(rowsAsRule(before), changed)
  // what I took out may have had a name that something else has now
  const [old, others] = [named(withoutNames(before, names), names), named(theirs, names)]
  const columns = joinColumns(old.columns, changed.columns ?? old.columns, others.columns, changed.columns !== undefined, gaveWay)
  const both: BothChanged[] = []
  const mineAre = changed.columns ?? before.columns
  /** The cells in the columns that the table gets. A column that one of the three does not know is empty there. */
  const placed = (own: readonly TableColumn[]) => {
    const places = columns.map((column) => own.findIndex((one) => isSameColumn(one, column)))
    return (cells: readonly string[]): string[] => places.map((place) => cells[place] ?? '')
  }
  const [fromOld, fromMine, fromOthers] = [placed(old.columns), placed(mineAre), placed(others.columns)]
  /** A column that one of the three does not know is as in the basis. */
  const variantsIn = ({ variants }: TableDraft, move: (cells: readonly string[]) => string[], known: readonly TableColumn[]) => {
    const isKnown = columns.map((column) => known.some((one) => isSameColumn(one, column)))
    return withCellsIn(variants, (cells, of) => (of === 'row' ? move(cells) : move(cells).map((cell, index) => (isKnown[index] ? cell : FROM_BASIS))))
  }
  /** In a column that I took out, or that I do not know yet, what the other person wrote holds. */
  const isMine = columns.map((column) => mineAre.some((one) => isSameColumn(one, column)))
  const rowsOf = ({ rows }: Pick<TableDraft, 'rows'>, move: (cells: readonly string[]) => readonly string[]) => new Map(rows.map((row) => [row.id, { ...row, cells: move(row.cells) }]))
  const [was, own, other] = [rowsOf(old.draft, fromOld), rowsOf(changed, fromMine), rowsOf(others.draft, fromOthers)]

  const one = (row: string, column: number, first: string, ours: string, now: string): string => {
    if (ours === first || ours === now || isMine[column] === false) return now
    if (now !== first) both.push({ row, column, theirs: now })
    return ours
  }
  const joined = (id: string, first: readonly string[], ours: readonly string[], now: readonly string[]) => columns.map((_, column) => one(id, column, first[column] ?? '', ours[column]!, now[column]!))

  // Both gave a new row the same name, and these are two rows
  const renamed = new Map<string, string>()
  const twice = [...own].filter(([id, row]) => !was.has(id) && other.has(id) && !isSameRow(row, other.get(id)!)).map(([id]) => id)
  const ofVariants = [before.draft, mine, theirs.draft].flatMap(({ variants }) => variants?.of.flatMap((one) => one.rows.map(({ id }) => id)) ?? [])
  newRowIds([...was.keys(), ...own.keys(), ...other.keys(), ...ofVariants], twice.length).forEach((id, index) => renamed.set(twice[index]!, id))

  const rows = new Map<string, DraftRow>()
  for (const [id, row] of other) {
    const [first, ours] = [was.get(id), renamed.has(id) ? undefined : own.get(id)]
    if (first && !ours) {
      if (isSameRow(first, row)) continue
      // I took it out, and it says something else since then: it stays until somebody looks at it
      both.push({ row: id, column: null, theirs: row.cells.join(' | ') })
    }
    rows.set(id, first && ours ? { ...row, cells: joined(id, first.cells, ours.cells, row.cells), note: one(id, columns.length, first.note, ours.note, row.note) } : row)
  }
  for (const [id, { was: _was, ...row }] of own) {
    if (other.has(id) && !renamed.has(id)) continue
    const first = was.get(id)
    if (first) {
      if (isSameRow(first, row)) continue
      both.push({ row: id, column: null, theirs: null })
    }
    const name = renamed.get(id) ?? id
    rows.set(name, { ...row, id: name })
  }

  const fits = mine.fits === before.draft.fits ? theirs.draft.fits : mine.fits
  if (mine.fits !== before.draft.fits && theirs.draft.fits !== before.draft.fits && mine.fits !== theirs.draft.fits) both.push({ row: null, column: null, theirs: theirs.draft.fits })
  // a list and a number of rows are said beside the columns
  const whole = (givesList(fits) || fits === 'count') && mine.whole
  const isAsTheirs = !whole && columns.length === theirs.columns.length && columns.every((column, index) => isSaidAlike(column, theirs.columns[index]!) && (column.was ?? column.name) === theirs.columns[index]!.name)
  const [wereIn, areMine, areIn] = [old.draft.rows.map(({ id }) => id), changed.rows.map(({ id }) => renamed.get(id) ?? id), others.draft.rows.map(({ id }) => id)]
  const all = new Map([...rows, ...[...was, ...own, ...other].flatMap(([id, row]) => (rows.has(id) || renamed.has(id) ? [] : [[id, row] as const]))])
  const variants = {
    was: variantsIn(old.draft, fromOld, old.columns),
    ours: renamedInVariants(variantsIn(changed, fromMine, mineAre), renamed),
    now: variantsIn(others.draft, fromOthers, others.columns),
    wereIn,
    columns: columns.length,
    rowsOfAll: inOrder(all, wereIn, areMine, areIn),
  }
  return {
    draft: joinVariants({
      fits,
      rows: inOrder(rows, wereIn, areMine, areIn),
      otherwise: otherwiseOf(old.draft.otherwise && fromOld(old.draft.otherwise), changed.otherwise && fromMine(changed.otherwise), others.draft.otherwise && fromOthers(others.draft.otherwise)),
      ...(!isAsTheirs && { columns }),
      ...(whole && { whole }),
    }, variants, both),
    both,
    gaveWay,
  }

  function otherwiseOf(first: readonly string[] | null, ours: readonly string[] | null, now: readonly string[] | null): readonly string[] | null {
    const isEqual = (a: readonly string[] | null, b: readonly string[] | null) => (a && b ? same(a, b) : a === b)
    if (isEqual(ours, first)) return now
    if (isEqual(ours, now) || isEqual(now, first)) return ours
    if (ours && now) return joined('otherwise', first ?? [], ours, now)
    both.push({ row: 'otherwise', column: null, theirs: now && now.join(' | ') })
    return ours
  }
}

// --- Columns and names ------------------------------------------------------------------------------------------------------------------

const rowsAsRule = ({ columns, draft }: DraftSide) => {
  const side = (of: TableColumn['kind']) => ({ type: 'object' as const, properties: Object.fromEntries(columns.filter(({ kind }) => kind === of).map(({ name, schema }) => [name, schema])) })
  return { input: side('input'), output: side('output'), table: { rows: draft.rows.map(({ id }) => ({ id, when: {}, then: {} })) } }
}

/**
 * My draft without the new names that something else has in the version of the other person: it gets its old name back. When they gave the
 * same thing the same name, nothing is in the way.
 */
function withFreeNames(before: DraftSide, mine: TableDraft, theirs: DraftSide, gaveWay: string[]): TableDraft {
  let draft = mine
  const isInFile = ({ draft: { rows } }: DraftSide, id: string) => rows.some((row) => row.id === id)
  mine.rows.forEach(({ id, was }, place) => {
    if (was === undefined || !isInFile(before, was) || !isInFile(theirs, was) || !isInFile(theirs, id)) return
    const other = draft.rows.findIndex((row) => row.id === was)
    if (other >= 0) {
      // two rows that changed their names are told apart. A new row that got the old name of this one needs another name first.
      if (draft.rows[other]!.was !== undefined || mine.rows.some((row) => row.was === id)) return
      const [free] = newRowIds([...draft.rows, ...before.draft.rows, ...theirs.draft.rows].map((row) => row.id), 1)
      draft = renameRow(draft, other, free!)
      draft = { ...draft, rows: draft.rows.with(other, { id: free!, cells: draft.rows[other]!.cells, note: draft.rows[other]!.note }) }
    }
    gaveWay.push(id)
    draft = renameRow(draft, place, was)
  })
  for (const { kind, name, was, schema, isRequired } of mine.columns ?? []) {
    const isTheirs = (one: string) => theirs.columns.some((column) => isSameColumn(column, { kind, name: one }))
    if (was === undefined || was === name || !isTheirs(was) || !isTheirs(name)) continue
    gaveWay.push(name)
    const columns = draft.columns!
    const place = columns.findIndex((one) => isSameColumn(one, { kind, name }))
    const isFree = !columns.some((one) => isSameColumn(one, { kind, name: was }))
    draft = isFree ? changeColumn(columns, draft, place, { name: was, schema, isRequired }) : removeColumn(columns, draft, place)
  }
  return draft
}

function withoutNames({ columns, draft }: DraftSide, { input, output, rows }: NewNames): DraftSide {
  const isGone = (name: string, names: ReadonlyMap<string, string>) => !names.has(name) && [...names.values()].includes(name)
  const places = columns.flatMap(({ kind, name }, index) => (isGone(name, kind === 'input' ? input : output) ? [] : [index]))
  const placed = (cells: readonly string[]) => places.map((place) => cells[place] ?? '')
  return {
    columns: places.map((place) => columns[place]!),
    draft: { ...draft, rows: draft.rows.filter(({ id }) => !isGone(id, rows)).map((row) => ({ ...row, cells: placed(row.cells) })), otherwise: draft.otherwise && placed(draft.otherwise), ...(draft.variants && { variants: withCellsIn(draft.variants, placed)! }) },
  }
}

/** What stands in a version, with the names that I gave to its columns and rows. */
function named({ columns, draft }: DraftSide, { input, output, rows }: NewNames): DraftSide {
  if (input.size + output.size + rows.size === 0) return { columns, draft }
  const text = (cells: readonly string[]) => cells.map((cell) => withNewFields(cell, 'input', input))
  return {
    columns: columns.map((column) => {
      const to = (column.kind === 'input' ? input : output).get(column.name)
      return to === undefined ? column : { ...column, name: to, title: column.schema.title ?? to, was: column.name }
    }),
    draft: { ...draft, rows: rowsWithNames(draft.rows, rows).map((row) => ({ ...row, cells: text(row.cells) })), otherwise: draft.otherwise && text(draft.otherwise), ...(draft.variants && { variants: withCellsIn(renamedInVariants(draft.variants, rows), text)! }) },
  }
}

const isSaidAlike = (one: TableColumn, other: TableColumn): boolean => one.name === other.name && one.isRequired === other.isRequired && JSON.stringify([one.schema, one.order]) === JSON.stringify([other.schema, other.order])

function joinColumns(before: readonly TableColumn[], mine: readonly TableColumn[], theirs: readonly TableColumn[], isChanged: boolean, gaveWay: string[]): readonly TableColumn[] {
  if (!isChanged) return theirs
  const [was, own, other] = [before, mine, theirs].map((columns) => new Map(columns.map((column) => [keyOf(column), column]))) as [Map<string, TableColumn>, Map<string, TableColumn>, Map<string, TableColumn>]
  const columns = new Map<string, TableColumn>()
  for (const [key, column] of other) {
    const [first, ours] = [was.get(key), own.get(key)]
    const isTheirs = !first || !isSaidAlike(first, column)
    const isOurs = ours ? !first || !isSaidAlike(first, ours) : first !== undefined
    if (isOurs && isTheirs && !(ours && isSaidAlike(ours, column))) gaveWay.push(column.title)
    if (isOurs && !isTheirs) {
      if (ours) columns.set(key, { ...ours, was: column.was ?? column.name })
    } else columns.set(key, { ...column, was: column.was ?? column.name })
  }
  for (const [key, { was: _was, ...column }] of own) {
    if (other.has(key)) continue
    if (!was.has(key)) columns.set(key, column)
    else if (!isSaidAlike(was.get(key)!, column)) gaveWay.push(column.title)
  }
  const order = inOrder(columns, before.map(keyOf), mine.map(keyOf), theirs.map(keyOf))
  return [...order.filter(({ kind }) => kind === 'input'), ...order.filter(({ kind }) => kind === 'output')]
}

/** The order of the person who moved rows (or columns), and theirs when both did. A new row stays below the row that it was put under. */
function inOrder<One>(rows: ReadonlyMap<string, One>, was: readonly string[], mine: readonly string[], theirs: readonly string[]): One[] {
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
