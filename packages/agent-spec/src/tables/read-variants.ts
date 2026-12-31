/** From the texts of the variants to what the file says of them, for `readDraft`. Only what a variant says itself is read: the rest is the basis. */
import { canonical } from '../changes/values.ts'
import type { ObjectData } from '../schema/data.ts'
import type { Cell } from '../schema/rows.ts'
import type { Rule, Row, Table } from '../schema/rules.ts'
import { type ChangedRow, type Variant, type Variants, VariantSchema } from '../schema/variants.ts'
import type { ProblemPath } from '../schema/problems.ts'
import type { Json } from '../schema/values.ts'
import { readCondition, readResult } from './cell-text.ts'
import type { TableColumn } from './columns.ts'
import type { CellMistake, DraftRow, TableDraft } from './draft.ts'
import { choiceOf } from './variants.ts'
import { type ChangedDraft, textOfOwn, type VariantDraft, viewOf } from './variant-draft.ts'

/** What is wrong with a variant as a whole, or with how it is chosen (`variant: null`). */
export interface VariantMistake {
  variant: string | null
  about: 'by' | 'id' | 'title' | 'values' | 'note' | 'owner' | 'rows'
  message: string
}

/** A condition with a mistake: the check of the table then takes its row as one that may fit. */
export const UNKNOWN: Cell = { expr: '' }

export interface ReadingVariants {
  /** What stands in the file, under the names of now. */
  file: Pick<Rule, 'input' | 'output' | 'table'>
  input: ObjectData
  draft: TableDraft
  columns: readonly TableColumn[]
  /** The columns whose cells mean the same as in the file. */
  kept: ReadonlySet<TableColumn>
  /** The basis as it was read. */
  basis: Pick<Table, 'rows' | 'otherwise'>
  /** Reads a row that has a text in each cell. */
  readRow(row: DraftRow, place: number, old: Row | undefined, mistakes: CellMistake[]): Row
}

const own = <Value>(fields: Readonly<Record<string, Value>> | undefined, name: string): Value | undefined => (fields && Object.hasOwn(fields, name) ? fields[name] : undefined)
const sideOf = ({ kind }: TableColumn): 'when' | 'then' => (kind === 'input' ? 'when' : 'then')

/** The place of a row in the view of each variant, for the cells that are wrong. */
export function placesIn(draft: TableDraft, id: string): (row: string) => number | 'otherwise' {
  const places = new Map(viewOf(draft, id).rows.map((row, place) => [row.id, place]))
  return (row) => (row === 'otherwise' ? row : (places.get(row) ?? 0))
}

export function readVariants(reading: ReadingVariants): { variants: Variants | undefined; cells: CellMistake[]; mistakes: VariantMistake[] } {
  const { file, input, draft, basis } = reading
  const [cells, mistakes]: [CellMistake[], VariantMistake[]] = [[], []]
  const { variants } = draft
  // the field alone says nothing: a table without a variant is one without them
  if (!variants || variants.of.length === 0) return { variants: undefined, cells, mistakes }
  if (variants.by === '') mistakes.push({ variant: null, about: 'by', message: 'Say which field of the input chooses the variant.' })
  const old = new Map((file.table?.variants?.of ?? []).map((one) => [one.id, one]))
  const rows = new Map(basis.rows.map((row) => [row.id, row]))
  const of = variants.of.map((variant): Variant => {
    const was = old.get(variant.id)
    const found: CellMistake[] = []
    const made = readVariant(reading, variant, was, rows, placesIn(draft, variant.id), found)
    const { values, wrong } = valuesFrom(variant, input, variants.by)
    if (wrong !== null) mistakes.push({ variant: variant.id, about: 'values', message: wrong })
    const { state, approved, ...before } = was ?? { state: 'draft' as const }
    const next = { ...made, values }
    // nobody approved what is different now
    const isSame = was !== undefined && canonical(next as unknown as Json) === canonical(before as unknown as Json)
    const whole: Variant = isSame ? was : { ...inOrderOf(before, next), state: 'draft' }
    const { error } = VariantSchema.safeParse({ ...whole, cells: undefined, rows: undefined, otherwise: undefined, values: wrong === null ? values : ['-'] })
    for (const { path: [part], message } of error?.issues ?? []) {
      const about = part === 'id' || part === 'title' || part === 'note' || part === 'owner' || part === 'values' ? part : 'rows'
      if (!mistakes.some((one) => one.variant === variant.id && one.about === about)) mistakes.push({ variant: variant.id, about, message: about === 'title' && variant.title.trim() === '' ? 'Give the variant a name.' : message })
    }
    cells.push(...found)
    return whole
  })
  const names = file.table?.variants
  return { variants: { by: variants.by, ...((variants.whenNone === 'refuse' || names?.when_none !== undefined) && { when_none: variants.whenNone }), of }, cells, mistakes }
}

/** Every field in the order that it has in the file. */
function inOrderOf<Of extends object>(before: object, next: Of): Of {
  const names = [...new Set([...Object.keys(before), ...Object.keys(next)])]
  return Object.fromEntries(names.flatMap((name) => (Object.hasOwn(next, name) ? [[name, (next as Record<string, unknown>)[name]]] : []))) as Of
}

/** The values as the field that chooses has them. */
function valuesFrom({ values }: VariantDraft, input: ObjectData, by: string): { values: (string | number | boolean)[]; wrong: string | null } {
  const texts = values.map((text) => text.normalize('NFC').trim()).filter((text) => text !== '')
  if (texts.length === 0) return { values: [], wrong: 'Write at least one value for which this variant holds.' }
  const type = by === '' ? undefined : choiceOf({ input }, by)?.type
  if (type === 'integer') {
    const wrong = texts.find((text) => !/^-?\d{1,15}$/.test(text))
    return { values: texts.map(Number), wrong: wrong === undefined ? null : `"${wrong}" is no whole number.` }
  }
  if (type === 'boolean') {
    const read = texts.map((text) => (/^(?:true|yes)$/i.test(text) ? true : /^(?:false|no)$/i.test(text) ? false : null))
    return { values: read.map((one) => one === true), wrong: read.includes(null) ? 'Write "yes" or "no".' : null }
  }
  return { values: texts, wrong: null }
}

function readVariant({ columns, kept, basis, readRow }: ReadingVariants, variant: VariantDraft, was: Variant | undefined, rows: ReadonlyMap<string, Row>, placeOf: (row: string) => number | 'otherwise', mistakes: CellMistake[]): Omit<Variant, 'state' | 'approved' | 'values'> {
  /** The value for a text of a changed cell. Undefined: it cannot be read, or nobody wrote one. */
  const valueOf = (column: TableColumn, text: string, known: readonly (Json | undefined)[]): { value: Json | undefined; mistake?: Pick<CellMistake, 'code' | 'message'> } => {
    if (kept.has(column)) {
      const same = known.find((value) => value !== undefined && textOfOwn(column, value) === text)
      if (same !== undefined) return { value: same }
    }
    const { name, schema, isRequired } = column
    if (column.kind === 'input') {
      const read = readCondition(name, text, schema)
      return read.ok ? { value: read.cell as Json } : { value: UNKNOWN as Json, mistake: read }
    }
    const read = readResult(text, schema)
    if (!read.ok) return { value: undefined, mistake: read }
    return read.value === undefined && isRequired ? { value: undefined, mistake: { code: 'empty', message: 'Every row has to give this result.' } } : { value: read.value ?? null }
  }
  const changeOf = (row: string, { cells, before, note }: ChangedDraft, old: Pick<ChangedRow, 'when' | 'then' | 'basis'> | undefined, now: Pick<Row, 'when' | 'then'>): ChangedRow => {
    const change: Required<Pick<ChangedRow, 'when' | 'then'>> & { basis: Required<NonNullable<ChangedRow['basis']>> } = { when: {}, then: {}, basis: { when: {}, then: {} } }
    columns.forEach((column, index) => {
      const [text, said, side] = [cells[index] ?? null, before[index] ?? null, sideOf(column)]
      if (text === null || (row === 'otherwise' && column.kind === 'input')) return
      const put = (to: Pick<ChangedRow, 'when' | 'then'>, value: Json) => void ((to[side] as Record<string, Json>)[column.name] = value)
      const { value, mistake } = valueOf(column, text, [own(old?.[side] as Record<string, Json> | undefined, column.name)])
      if (mistake) mistakes.push({ variant: variant.id, row: placeOf(row), column: index, severity: 'error', code: mistake.code, message: mistake.message })
      if (value !== undefined) put(change, value)
      if (said === null) return
      const basisNow = own(now[side] as Record<string, Json>, column.name) ?? null
      // the basis gave nothing there
      const kept = said === '' && column.kind === 'output' ? { value: null } : valueOf(column, said, [own(old?.basis?.[side] as Record<string, Json> | undefined, column.name), basisNow])
      if (!('mistake' in kept && kept.mistake) && kept.value !== undefined && value !== undefined) put(change.basis, kept.value)
    })
    const filled = <Of extends object>(of: Of): Of => Object.fromEntries(Object.entries(of).filter(([, value]) => typeof value !== 'object' || value === null || Object.keys(value as object).length > 0)) as Of
    const kept = filled(change.basis)
    const next = filled({ when: change.when, then: change.then, ...(note !== null && note.trim() !== '' && { note: note.trim() }), ...(Object.keys(kept).length > 0 && { basis: kept }) })
    return old ? inOrderOf(old, next) : next
  }

  const { otherwise } = variant
  const changed = Object.entries(variant.changed).map(([row, change]) => [row, changeOf(row, change, own(was?.cells, row), rows.get(row) ?? { when: {}, then: {} })] as const).filter(([, change]) => Object.keys(change).some((name) => name !== 'basis'))
  const ownRows = variant.rows.map(({ before, ...row }) => {
    const found: CellMistake[] = []
    const made = readRow(row, placeOf(row.id) as number, was?.rows?.find(({ id }) => id === row.id), found)
    mistakes.push(...found.map((one) => ({ ...one, variant: variant.id })))
    return { ...made, ...(before !== undefined && { before }) }
  })
  const other = otherwise === null || otherwise === 'none' ? null : changeOf('otherwise', otherwise, was?.otherwise ? { then: was.otherwise.then, ...(was.otherwise.basis && { basis: was.otherwise.basis }) } : undefined, { when: {}, then: basis.otherwise ?? {} })
  return {
    id: variant.id,
    title: variant.title.trim(),
    ...(variant.note.trim() !== '' && { note: variant.note.trim() }),
    ...(changed.length > 0 && { cells: Object.fromEntries(changed) }),
    ...(ownRows.length > 0 && { rows: ownRows }),
    ...(variant.without.length > 0 && { without: [...variant.without] }),
    ...(otherwise === 'none' ? { otherwise: null } : other?.then && { otherwise: { then: other.then, ...(other.basis?.then && { basis: { then: other.basis.then } }) } }),
    ...(variant.owner.trim() !== '' && { owner: variant.owner.trim() }),
    ...(was?.source !== undefined && { source: was.source }),
  } as Omit<Variant, 'state' | 'approved' | 'values'>
}

/** Where a mistake that the check of the rule found stands on the page. Null: it is one of the basis. */
export function placeOfVariant(draft: TableDraft, columns: readonly TableColumn[], [, , ...rest]: ProblemPath): { cell: Pick<CellMistake, 'variant' | 'row' | 'column'> } | { about: Pick<VariantMistake, 'variant' | 'about'> } {
  const [part, index, inside, ...path] = rest
  if (part !== 'of' || typeof index !== 'number') return { about: { variant: null, about: 'by' } }
  const variant = draft.variants!.of[index]!
  const cell = (row: string, side: unknown, name: unknown) => {
    const column = columns.findIndex((one) => one.name === name && sideOf(one) === side)
    return column < 0 ? { about: { variant: variant.id, about: 'rows' as const } } : { cell: { variant: variant.id, row: placesIn(draft, variant.id)(row), column } }
  }
  if (inside === 'cells') return cell(String(path[0]), path[1], path[2])
  if (inside === 'rows' && typeof path[0] === 'number') return path[1] === 'id' ? { cell: { variant: variant.id, row: placesIn(draft, variant.id)(variant.rows[path[0]]!.id), column: 'id' } } : cell(variant.rows[path[0]]!.id, path[1], path[2])
  if (inside === 'otherwise') return cell('otherwise', path[0], path[1])
  return { about: { variant: variant.id, about: inside === 'values' ? 'values' : 'rows' } }
}
