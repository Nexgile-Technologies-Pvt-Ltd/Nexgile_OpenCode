/** Which lists of an answer read best as a table: entries that all have the same few values, such as cells with what stood there before and now. */
import type { DataSchema } from '@nexgile/agent-spec/schema'

/** More columns than that are too narrow beside the list of actions. */
const MOST_COLUMNS = 7
/** A short list in an entry, such as the people of a group, stands in one cell. */
const MOST_IN_CELL = 20
const MOST_VALUES_EACH = 3

type Entry = Readonly<Record<string, unknown>>
export interface Records {
  /** What the schema calls the list, or null when the whole answer is one. */
  title: string | null
  /** The schema of one entry. */
  schema: DataSchema
  entries: Entry[]
  /** The names of the values that stand in columns, in the order of the schema. */
  columns: string[]
  /** Those that every entry has with the same value: they are said once. */
  same: string[]
}

const isGroup = (value: unknown): value is Entry => typeof value === 'object' && value !== null && !Array.isArray(value)
const isNothing = (value: unknown): boolean => value === null || value === undefined

/** Nothing stands there, or an empty list. */
export const isEmpty = (value: unknown): boolean => isNothing(value) || (Array.isArray(value) && value.length === 0)
const isPlain = (value: unknown): boolean => typeof value !== 'object' || value === null
/** The entries of a short list, each with its values: "Mia Member" and "member@acme.test". Null: this is no such list. */
export function shortList(value: unknown): string[][] | null {
  if (!Array.isArray(value) || value.length > MOST_IN_CELL) return null
  const all = value.map((one): unknown[] => (isGroup(one) ? Object.values(one) : [one]))
  if (all.some((values) => values.length > MOST_VALUES_EACH || !values.every(isPlain))) return null
  return all.map((values) => values.filter((one) => !isNothing(one)).map(String))
}

function recordsOf(schema: DataSchema, value: unknown, title: string | null): Records | null {
  if (schema.type !== 'array' || schema.items.type !== 'object' || !Array.isArray(value) || value.length === 0) return null
  const entries = value.filter(isGroup)
  // a long list or a group inside of an entry has no room in a cell
  if (entries.length !== value.length || entries.some((entry) => Object.values(entry).some((one) => !isPlain(one) && shortList(one) === null))) return null
  const names = [...new Set([...Object.keys(schema.items.properties), ...entries.flatMap((entry) => Object.keys(entry))])]
  const used = names.filter((name) => entries.some((entry) => Object.hasOwn(entry, name) && !isEmpty(entry[name])))
  const isSame = (name: string): boolean => entries.length > 1 && entries.every((entry) => Object.hasOwn(entry, name) && entry[name] === entries[0]![name])
  const different = used.filter((name) => !isSame(name))
  // two entries that are the same in everything stay two lines
  const columns = different.length === 0 ? used : different
  return columns.length < 2 || columns.length > MOST_COLUMNS ? null : { title, schema: schema.items, entries, columns, same: used.filter((name) => !columns.includes(name)) }
}

const groupOf = (lines: Array<[string, unknown]>): Entry | null => (lines.length === 0 ? null : Object.fromEntries(lines))

/**
 * The tables of an answer, and what is left of it for lines: `rest` stands above the tables. What the schema names after a table that has lines before it stands
 * below (`after`): how many issues were moved, which ones, and then everything about the sprint. An answer that begins with its table has all lines above it.
 */
export function tablesIn(schema: DataSchema, value: unknown): { tables: Records[]; rest: unknown; after: unknown } {
  const whole = recordsOf(schema, value, null)
  if (whole) return { tables: [whole], rest: null, after: null }
  if (schema.type !== 'object' || !isGroup(value)) return { tables: [], rest: value, after: null }
  const tables = new Map(Object.entries(schema.properties).flatMap(([name, one]) => {
    const found = Object.hasOwn(value, name) ? recordsOf(one, value[name], one.title ?? name) : null
    return found ? [[name, found] as const] : []
  }))
  const lines = Object.entries(value).filter(([name]) => !tables.has(name))
  const names = Object.keys(schema.properties)
  const table = names.findIndex((name) => tables.has(name))
  const isAfter = ([name]: [string, unknown]): boolean => table !== -1 && (!names.includes(name) || names.indexOf(name) > table)
  const above = lines.filter((line) => !isAfter(line))
  const [rest, after] = above.length === 0 ? [lines, []] : [above, lines.filter(isAfter)]
  return { tables: [...tables.values()], rest: groupOf(rest), after: groupOf(after) }
}
