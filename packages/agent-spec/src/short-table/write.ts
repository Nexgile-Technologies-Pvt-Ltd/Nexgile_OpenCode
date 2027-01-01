import type { Json } from '../expr/values.ts'
import { inQuotes, MAX_DEPTH, writeName, writeText } from './signs.ts'

type Item = { [key: string]: Json }
/** A field of all rows. `inner`: it is an object with the same fields in each row. */
interface Column {
  name: string
  inner: Column[] | null
}

/** Why a value has no short form: half a character that no text can hold, or more levels than anybody reads. */
export class NoShortForm extends Error {}

const isObject = (value: Json): value is Item => typeof value === 'object' && value !== null && !Array.isArray(value)
const isPlain = (value: Json): value is string | number | boolean | null => typeof value !== 'object' || value === null
const indent = (depth: number): string => '  '.repeat(depth)

/** The value in the short form (TOON 4.4): the names of the fields of a list once, then a line for each row. The same value always gives the same text. */
export function writeShort(value: Json): string {
  // at the very beginning of a text, this sign would be taken for its mark
  if (typeof value === 'string' && value.startsWith('\ufeff') && value.isWellFormed()) return inQuotes(value)
  if (isPlain(value)) return plain(value)
  const lines: string[] = []
  if (Array.isArray(value)) list('', '', value, 0, lines)
  else if (rowsOf(Object.values(value))) object('', '', value, 0, lines)
  else fields(value, 0, lines)
  return lines.join('\n')
}

/**
 * The fields that all of these have, when they are similar enough to stand in one table: each one an object with the same names, and in each
 * field only plain values, or only objects that are similar in the same way. Null: they are not.
 */
export function columnsOf(rows: readonly Json[], depth = 0): Column[] | null {
  const [first] = rows
  if (first === undefined || !isObject(first)) return null
  const names = Object.keys(first)
  if (names.length === 0 || depth > MAX_DEPTH) return null
  for (const row of rows) if (!isObject(row) || Object.keys(row).length !== names.length || !names.every((name) => Object.hasOwn(row, name))) return null
  const columns: Column[] = []
  for (const name of names) {
    const cells = rows.map((row) => (row as Item)[name]!)
    const inner = cells.every(isPlain) ? null : columnsOf(cells, depth + 1)
    if (inner === null && !cells.every(isPlain)) return null
    columns.push({ name, inner })
  }
  return columns
}

/** An object of similar objects is a table whose rows have names. */
const rowsOf = (values: readonly Json[]): Column[] | null => (values.length < 2 ? null : columnsOf(values))

const head = (columns: readonly Column[]): string => `{${columns.map(({ name, inner }) => `${checked(name)}${inner ? head(inner) : ''}`).join(',')}}`
const cellsOf = (row: Item, columns: readonly Column[]): string[] => columns.flatMap(({ name, inner }) => (inner ? cellsOf(row[name] as Item, inner) : [plain(row[name] as string)]))

function plain(value: string | number | boolean | null): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value === 0 ? 0 : value) : 'null'
  if (typeof value !== 'string') return String(value)
  if (!value.isWellFormed()) throw new NoShortForm('A text holds half a character')
  return writeText(value)
}

const checked = (name: string): string => {
  if (!name.isWellFormed()) throw new NoShortForm('A name holds half a character')
  return writeName(name)
}

function fields(value: Item, depth: number, lines: string[], lead = indent(depth)): void {
  if (depth > MAX_DEPTH) throw new NoShortForm(`The values go more than ${MAX_DEPTH} deep into each other`)
  let before = lead
  for (const [name, one] of Object.entries(value)) {
    field(before, checked(name), one, depth, lines)
    before = indent(depth)
  }
}

/** `depth`: that of the field. What is in it stands one deeper. */
function field(lead: string, name: string, value: Json, depth: number, lines: string[]): void {
  if (isPlain(value)) lines.push(`${lead}${name}: ${plain(value)}`)
  else if (!Array.isArray(value)) object(lead, name, value, depth, lines)
  else if (value.length === 0) lines.push(`${lead}${name}: []`)
  else list(lead, name, value, depth, lines)
}

function object(lead: string, name: string, value: Item, depth: number, lines: string[]): void {
  const entries = Object.entries(value)
  const columns = rowsOf(entries.map(([, one]) => one))
  if (!columns) {
    lines.push(`${lead}${name}:`)
    return fields(value, depth + 1, lines)
  }
  lines.push(`${lead}${name}[${entries.length}:]${head(columns)}:`)
  for (const [entry, row] of entries) lines.push(`${indent(depth + 1)}${checked(entry)}: ${cellsOf(row as Item, columns).join(',')}`)
}

function list(lead: string, name: string, items: readonly Json[], depth: number, lines: string[], isItem = false): void {
  if (items.length === 0) return void lines.push(isItem ? `${lead}[0]:` : `${lead}[]`)
  const start = `${lead}${name}[${items.length}]`
  if (items.every(isPlain)) return void lines.push(`${start}: ${items.map(plain).join(',')}`)
  // a table begins only at a field or at the beginning
  const columns = isItem ? null : columnsOf(items)
  if (columns) {
    lines.push(`${start}${head(columns)}:`)
    for (const row of items) lines.push(`${indent(depth + 1)}${cellsOf(row as Item, columns).join(',')}`)
    return
  }
  if (depth > MAX_DEPTH) throw new NoShortForm(`The values go more than ${MAX_DEPTH} deep into each other`)
  lines.push(`${start}:`)
  const mark = `${indent(depth + 1)}- `
  for (const item of items) {
    if (isPlain(item)) lines.push(`${mark}${plain(item)}`)
    else if (Array.isArray(item)) list(mark, '', item, depth + 1, lines, true)
    else if (Object.keys(item).length === 0) lines.push(`${indent(depth + 1)}-`)
    else fields(item, depth + 2, lines, mark)
  }
}
