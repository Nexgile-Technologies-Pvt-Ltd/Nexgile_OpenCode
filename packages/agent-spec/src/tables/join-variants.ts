/** Two people changed the variants of the same table: cell by cell, as `joinDrafts` does it for the basis. What I wrote stays where both wrote. */
import type { BothChanged } from './join-drafts.ts'
import { type DraftRow, newRowIds, type TableDraft } from './draft.ts'
import { type ChangedDraft, differs, followBasis, type OwnRowDraft, type VariantDraft, type VariantsDraft } from './variant-draft.ts'

const NONE: VariantsDraft = { by: '', whenNone: 'basis', of: [] }
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)
const own = <Value>(fields: Readonly<Record<string, Value>>, name: string): Value | undefined => (Object.hasOwn(fields, name) ? fields[name] : undefined)

/** Another name that no variant has. */
export function freeVariantId(id: string, taken: ReadonlySet<string>): string {
  if (!taken.has(id)) return id
  for (let count = 2; ; count++) {
    const next = `${id.slice(0, 60)}-${count}`
    if (!taken.has(next)) return next
  }
}

export interface JoiningVariants {
  /** All three have the columns of the result and its names for the rows. */
  was: VariantsDraft | undefined
  ours: VariantsDraft | undefined
  now: VariantsDraft | undefined
  /** The ids of the rows that the basis had before both changed it. */
  wereIn: readonly string[]
  /** How many columns the table has. */
  columns: number
  /** The rows of the basis in all three versions, for those that one of the two took out. */
  rowsOfAll: readonly DraftRow[]
}

export function joinVariants(joined: TableDraft, { was, ours, now, wereIn, columns, rowsOfAll }: JoiningVariants, both: BothChanged[]): TableDraft {
  if (!ours && !now) return joined
  const [first, mine, theirs] = [was ?? NONE, ours ?? NONE, now ?? NONE]
  const pick = <Value>(old: Value, own: Value, other: Value, conflict: (theirs: Value) => void): Value => {
    if (isSame(own, old) || isSame(own, other)) return other
    if (!isSame(other, old)) conflict(other)
    return own
  }
  const text = (value: string | null) => value
  const about = (variant: string | undefined, part: NonNullable<BothChanged['part']>, said: string | null) => void both.push({ row: null, column: null, theirs: said, part, ...(variant !== undefined && { variant }) })

  const by = pick(first.by, mine.by, theirs.by, (other) => about(undefined, 'by', other))
  const whenNone = pick(first.whenNone, mine.whenNone, theirs.whenNone, (other) => about(undefined, 'when_none', other))
  const [old, others] = [first, theirs].map(({ of }) => new Map(of.map((one) => [one.id, one]))) as [Map<string, VariantDraft>, Map<string, VariantDraft>]
  const mines = new Map(mine.of.map((one) => [one.id, one]))
  const of: VariantDraft[] = []
  for (const other of theirs.of) {
    const [before, own] = [old.get(other.id), mines.get(other.id)]
    if (before && !own) {
      if (isSame(before, other)) continue
      // I took it out, and it says something else since then: it stays until somebody looks at it
      both.push({ variant: other.id, row: null, column: null, theirs: other.title })
    }
    of.push(own && before ? joinOne(before, own, other) : other)
  }
  const taken = new Set([...old.keys(), ...others.keys(), ...mines.keys()])
  for (const own of mine.of) {
    const [before, other] = [old.get(own.id), others.get(own.id)]
    if (other && (before || isSame(own, other))) continue
    if (before) {
      if (isSame(before, own)) continue
      both.push({ variant: own.id, row: null, column: null, theirs: null })
    }
    // both made a variant of this name, and these are two: whoever chooses the values sees them beside each other
    const id = other ? freeVariantId(own.id, taken) : own.id
    taken.add(id)
    of.push({ ...own, id })
  }
  const { draft } = followBasis({ ...joined, rows: rowsOfAll }, { ...joined, variants: { by, whenNone, of: withRowsOnce(of, joined.rows, new Set(wereIn), rowsOfAll) } })
  return draft

  function joinOne(before: VariantDraft, own: VariantDraft, other: VariantDraft): VariantDraft {
    const { id } = other
    if (isSame(own, before)) return other
    if (isSame(other, before)) return own
    const said = (part: 'title' | 'note' | 'owner') => pick(before[part], own[part], other[part], (theirs) => about(id, part, theirs))
    const names = [...new Set([...Object.keys(other.changed), ...Object.keys(own.changed)])]
    const changed = Object.fromEntries(names.flatMap((row) => {
      const joined = joinChanged(id, row, own_(before, row), own_(own, row), own_(other, row))
      return joined ? [[row, joined]] : []
    }))
    const isHalf = (one: VariantDraft['otherwise']): one is 'none' => one === 'none'
    const otherwise = [before, own, other].some((one) => isHalf(one.otherwise))
      ? pick(before.otherwise, own.otherwise, other.otherwise, (theirs) => both.push({ variant: id, row: 'otherwise', column: null, theirs: theirs === null || theirs === 'none' ? null : theirs.cells.map((cell) => cell ?? '').join(' | ') }))
      : joinChanged(id, 'otherwise', before.otherwise as ChangedDraft | null, own.otherwise as ChangedDraft | null, other.otherwise as ChangedDraft | null)
    return {
      id,
      title: said('title'),
      values: pick(before.values, own.values, other.values, (theirs) => about(id, 'values', theirs.join(', '))),
      note: said('note'),
      owner: said('owner'),
      changed,
      rows: joinRows(id, before.rows, own.rows, other.rows),
      without: joinedList(before.without, own.without, other.without),
      otherwise,
    }
  }

  function joinChanged(variant: string, row: string, before: ChangedDraft | null, own: ChangedDraft | null, other: ChangedDraft | null): ChangedDraft | null {
    const [a, b, c] = [before, own, other].map((one) => one ?? { cells: Array.from({ length: columns }, () => null), before: Array.from({ length: columns }, () => null), note: null }) as [ChangedDraft, ChangedDraft, ChangedDraft]
    const kept: (string | null)[] = []
    const cells = Array.from({ length: columns }, (_, column) => {
      const cell = pick(a.cells[column] ?? null, b.cells[column] ?? null, c.cells[column] ?? null, (theirs) => both.push({ variant, row, column, theirs: text(theirs) }))
      kept.push(cell === null ? null : ((cell === c.cells[column] ? c : b).before[column] ?? null))
      return cell
    })
    const note = pick(a.note, b.note, c.note, (theirs) => both.push({ variant, row, column: columns, theirs }))
    return note === null && cells.every((cell) => cell === null) ? null : { cells, before: kept, note }
  }

  function joinRows(variant: string, before: readonly OwnRowDraft[], own: readonly OwnRowDraft[], other: readonly OwnRowDraft[]): OwnRowDraft[] {
    const [was, mine, theirs] = [before, own, other].map((rows) => new Map(rows.map((row) => [row.id, row]))) as [Map<string, OwnRowDraft>, Map<string, OwnRowDraft>, Map<string, OwnRowDraft>]
    const rows: OwnRowDraft[] = []
    const all = new Set([...was.keys(), ...mine.keys(), ...theirs.keys()])
    for (const row of other) {
      const [first, ours] = [was.get(row.id), mine.get(row.id)]
      if (first && !ours) {
        if (isSame(first, row)) continue
        both.push({ variant, row: row.id, column: null, theirs: row.cells.join(' | ') })
      }
      if (!first || !ours) {
        rows.push(row)
        continue
      }
      const above = pick(first.before, ours.before, row.before, () => {})
      rows.push({
        id: row.id,
        cells: row.cells.map((cell, column) => pick(first.cells[column] ?? '', ours.cells[column] ?? '', cell, (theirs) => both.push({ variant, row: row.id, column, theirs }))),
        note: pick(first.note, ours.note, row.note, (theirs) => both.push({ variant, row: row.id, column: columns, theirs })),
        ...(above !== undefined && { before: above }),
      })
    }
    for (const row of own) {
      const [first, now] = [was.get(row.id), theirs.get(row.id)]
      if (now && (first || isSame(now, row))) continue
      if (first) {
        if (isSame(first, row)) continue
        both.push({ variant, row: row.id, column: null, theirs: null })
      }
      const [id] = now ? newRowIds(all, 1) : [row.id]
      all.add(id!)
      rows.push({ ...row, id: id! })
    }
    return rows
  }
}

const own_ = ({ changed }: VariantDraft, row: string): ChangedDraft | null => own(changed, row) ?? null

/** What one of the two added is in, and what one of them took out is not. */
function joinedList(before: readonly string[], own: readonly string[], other: readonly string[]): string[] {
  const [was, mine, theirs] = [new Set(before), new Set(own), new Set(other)]
  return [...new Set([...other, ...own])].filter((one) => (was.has(one) ? mine.has(one) && theirs.has(one) : true))
}

/** Each row stands once: in the basis, or as a row that only the variant has. */
function withRowsOnce(of: readonly VariantDraft[], rows: readonly DraftRow[], wereIn: ReadonlySet<string>, all: readonly DraftRow[]): VariantDraft[] {
  const basis = new Map(rows.map((row) => [row.id, row]))
  const taken = new Set([...basis.keys(), ...all.map(({ id }) => id), ...of.flatMap((one) => one.rows.map(({ id }) => id))])
  return of.map((variant) => {
    if (!variant.rows.some(({ id }) => basis.has(id) || Object.hasOwn(variant.changed, id))) return variant
    const changed = { ...variant.changed }
    const own = variant.rows.flatMap((row): OwnRowDraft[] => {
      const more = changed[row.id]
      const whole = more ? { ...row, cells: row.cells.map((cell, index) => more.cells[index] ?? cell), note: more.note ?? row.note } : row
      if (more) delete changed[row.id]
      const now = basis.get(row.id)
      if (!now) return [whole]
      if (wereIn.has(row.id)) {
        // one of the two took it out of the basis, so it became one of the variant, and now it is in the basis again
        const change = { ...differs(now.cells, whole.cells, undefined), note: whole.note === now.note || whole.note === '' ? null : whole.note }
        if (change.note !== null || change.cells.some((cell) => cell !== null)) changed[row.id] = change
        return []
      }
      // somebody gave a row of the basis the name of a row that only this variant has
      const id = newRowIds(taken, 1)[0]!
      taken.add(id)
      return [{ ...whole, id }]
    })
    return { ...variant, changed, rows: own }
  })
}
