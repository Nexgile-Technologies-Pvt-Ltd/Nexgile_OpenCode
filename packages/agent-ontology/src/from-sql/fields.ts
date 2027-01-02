/** From the columns of a table to the fields of a business object. */
import { PACKAGE_LIMITS, fieldNameProblem, textProblem, type DataSchema, type KeptIn, type Rate, type Tax, type WrittenDay } from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { inLatin } from '@nexgile/agent-spec/writing'
import type { ColumnDescription, TableDescription } from './describe.ts'
import { speaksToModel } from '../orders.ts'
import type { ProposedRight } from './meanings.ts'
import { looksPersonal } from './personal.ts'

/** A field of an object as a draft has it: the shape, with where it lies. */
export type FieldDraft = DataSchema & {
  column?: string; written?: WrittenDay; tax?: Tax; kept_in?: KeptIn; rate?: Rate; unit?: string; unit_field?: string; personal?: boolean; ignore_changes?: boolean
  // for questions in plain language (meanings.ts)
  agents_may?: ProposedRight; also?: string[]; examples?: (string | number)[]; value_words?: { word: string; values: (string | number)[] }[]
}

export interface FieldsOfTable {
  fields: Record<string, FieldDraft>
  /** From the name of the column to the name of its field. A column that is not here was left out. */
  names: Map<string, string>
  leftOut: { column: string; why: 'binary' | 'unknown_type' | 'odd_name' | 'too_many' }[]
}

/** The shape of a column. Null when a package has no shape for it. */
export function shapeOf(column: ColumnDescription): (DataSchema & { written?: WrittenDay }) | null {
  const nullable = column.nullable ? { nullable: true } : {}
  const text = (more: object = {}): DataSchema => ({ type: 'string', ...more, ...nullable })
  // 0 and what is no day of the calendar are an empty field, also where the column itself always holds something
  if (column.written) return { type: 'string', format: 'date', written: column.written.as, nullable: true }
  switch (column.kind) {
    case 'text': {
      const all = column.choices && [...new Set(column.choices)]
      const choices = all?.filter((choice) => choice.trim() !== '' && textProblem(choice, 'many') === null && [...choice].length <= PACKAGE_LIMITS.value)
      if (choices && choices.length > 0 && choices.length === all!.length && choices.length <= PACKAGE_LIMITS.choices) return text({ enum: choices })
      return text(column.maxLength !== undefined && column.maxLength > 0 && column.maxLength <= PACKAGE_LIMITS.fileBytes ? { maxLength: column.maxLength } : {})
    }
    case 'integer': {
      const choices = column.choices && [...new Set(column.choices.map(Number))]
      return { type: 'integer', ...(choices && choices.length > 0 && choices.length <= PACKAGE_LIMITS.choices && choices.every(Number.isSafeInteger) ? { enum: choices } : {}), ...nullable }
    }
    // with more digits than an amount can have it is a text, so that a read loses none of them
    case 'decimal': return text(column.digits === undefined ? { format: 'decimal' } : { description: `A number with up to ${column.digits} digits behind the point.` })
    case 'boolean': return { type: 'boolean', ...nullable }
    case 'date': return text({ format: 'date' })
    case 'moment': return text({ format: 'date-time' })
    case 'time': return text({ format: 'time' })
    case 'uuid':
    case 'json': return text()
    case 'list': {
      const items = column.items === undefined || column.items === 'list' ? null : shapeOf({ name: '', kind: column.items, type: '', nullable: false, ...(column.choices ? { choices: column.choices } : {}) })
      return items === null ? null : { type: 'array', items, ...nullable }
    }
    case 'binary':
    case 'other': return null
  }
}

/**
 * A field of documents as nearly all of them have it. A question reads each value so, whatever it is there, and says "nothing" where it cannot be read so. A database of
 * documents does not hold them to one kind, so without this a single odd one would make a text of an amount.
 */
export const asUsual = (table: TableDescription): TableDescription => (table.columns.some(({ seen }) => seen?.mostly) ? { ...table, columns: table.columns.map((column) => (column.seen?.mostly ? { ...column, kind: column.seen.mostly } : column)) } : table)

/** A name that a field may have: the name of the column when that is one, or the nearest to it. `Größe (cm)` becomes `Groesse_cm`. */
export function fieldNameOf(column: string, taken: ReadonlySet<string>): string {
  let name = column
  if (fieldNameProblem(name) !== null) {
    const letters: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue' }
    name = inLatin(column)
      .normalize('NFC')
      .replace(/[äöüßÄÖÜ]/g, (letter) => letters[letter]!)
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, PACKAGE_LIMITS.fieldName - 5)
    if (/^\d/.test(name)) name = `n${name}`
    if (name === '') name = 'field'
    if (fieldNameProblem(name) !== null) name = `${name}_`
  }
  let free = name
  for (let number = 2; taken.has(free); number++) free = `${name.slice(0, PACKAGE_LIMITS.fieldName - 5)}_${number}`
  return free
}

/** `受注日` becomes `field_3`, and `заказ` becomes `zakaz`: a name has Latin letters alone, so what the column is called is its title until somebody finds a better one. */
const OTHER_LETTERS = /(?=\p{L})\P{Script=Latin}/u
function titleOf(column: string): { title?: string } {
  const title = [...withoutStrange(column)].slice(0, PACKAGE_LIMITS.title).join('').trim()
  return OTHER_LETTERS.test(title) && textProblem(title, 'one') === null && !speaksToModel(title) ? { title } : {}
}

/** A comment that speaks to a model and not to people. No model gets to see it, and the draft of the table says so. */
export const isOrder = (comment: string | undefined): boolean => comment !== undefined && speaksToModel(withoutStrange(comment.toWellFormed()))

/** A comment of the database as a description: one that a package may hold, or nothing. */
export function descriptionFrom(comment: string | undefined): { description?: string } {
  // A comment is a text of somebody else. Signs that nobody can see, and that turn or hide a part of it, do not come along
  const text = comment === undefined ? undefined : withoutStrange(comment.toWellFormed().replace(/\r\n?/g, '\n')).trim()
  // An agent reads the description
  if (!text || isOrder(comment)) return {}
  const letters = [...text]
  return { description: letters.length <= PACKAGE_LIMITS.description ? text : `${letters.slice(0, PACKAGE_LIMITS.description - 1).join('')}…` }
}

/** In a list inside of documents, a field of its items is called as it is there: `lines[].sku` is `sku`, unless the document has a `sku` too. */
function ownNamesIn({ list, columns }: Pick<TableDescription, 'list' | 'columns'>): (column: string) => string {
  if (!list) return (column) => column
  const ends = new Map(columns.map(({ name }): [string, string] => [name, name.split('[].').at(-1)!.replace(/\[\]$/, '')]))
  const often = Map.groupBy(ends.values(), (name) => name)
  return (column) => (often.get(ends.get(column)!)?.length === 1 ? ends.get(column)! : column.replaceAll('[]', ''))
}

/** Columns that a program writes about the row, and that decide nothing. */
const CHANGES_ALL_THE_TIME = /^(?:(?:last_?)?(?:updated|modified|changed|synced|seen|refreshed)(?:_?(?:at|on|date|time|ts|when))?|row_?version|xmin|etl_.*|sync_.*|update_?(?:time|date|stamp)|(?:aenderungs|änderungs)_?(?:datum|zeit))$/i

/**
 * The fields of a table. A table with more columns than an object may have keeps the ones that somebody will ask for: `first` (keys and
 * links), then those that are always filled or explained, then the others, each in the order of the table.
 */
export function fieldsOf(table: TableDescription, first: ReadonlySet<string>, limit: number = PACKAGE_LIMITS.fields): FieldsOfTable {
  const leftOut: FieldsOfTable['leftOut'] = []
  const possible = table.columns.flatMap((column) => {
    const shape = shapeOf(column)
    const odd = textProblem(column.name, 'one') !== null
    if (shape !== null && !odd) return [{ column, shape }]
    leftOut.push({ column: column.name, why: odd ? 'odd_name' : column.kind === 'binary' ? 'binary' : 'unknown_type' })
    return []
  })
  const weight = ({ column }: { column: ColumnDescription }) => (first.has(column.name) ? 0 : !column.nullable || column.comment !== undefined ? 1 : 2)
  const chosen = possible.length <= limit ? possible : [...possible].sort((a, b) => weight(a) - weight(b)).slice(0, limit)
  const kept = new Set(chosen.map(({ column }) => column.name))
  const fields: Record<string, FieldDraft> = {}
  const names = new Map<string, string>()
  const ownName = ownNamesIn(table)
  // A column with a good name keeps it, whatever another one would become: `a_b` before `a b`
  const taken = new Set(possible.filter(({ column }) => fieldNameProblem(ownName(column.name)) === null && kept.has(column.name)).map(({ column }) => ownName(column.name)))
  for (const { column, shape } of possible) {
    if (!kept.has(column.name)) { leftOut.push({ column: column.name, why: 'too_many' }); continue }
    const own = ownName(column.name)
    const name = fieldNameProblem(own) === null ? own : fieldNameOf(own, taken)
    taken.add(name)
    names.set(column.name, name)
    fields[name] = {
      ...shape,
      ...(name === own ? {} : titleOf(own)),
      ...descriptionFrom(column.comment),
      ...(name === column.name ? {} : { column: column.name }),
      ...(looksPersonal(table, column) ? { personal: true } : {}),
      ...(CHANGES_ALL_THE_TIME.test(column.name) ? { ignore_changes: true } : {}),
    }
  }
  return { fields, names, leftOut }
}
