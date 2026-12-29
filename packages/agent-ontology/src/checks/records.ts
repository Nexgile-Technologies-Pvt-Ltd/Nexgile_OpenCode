/**
 * An object of a service has no table. Its records are what the reads answered, and they are asked the same questions as the rows of a table.
 *
 * It is always a small part: what a list gives on one page, and a few that were asked for by their key.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '@nexgile/agent-spec/expr'
import type { EntryContent } from '../entry/entry.ts'
import type { ColumnKind, TableDescription } from '../from-sql/describe.ts'
import { namesIn } from './look.ts'
import type { Values } from './past.ts'
import { EXAMPLES, type RowQuestions, type Shown } from './rows.ts'

/** One answer of a read, with the records that it holds. */
export interface AnsweredRecords {
  /** The id of the read. */
  read: string
  /** The fields that the read says it gives, also when a record leaves one out. */
  fields: readonly string[]
  records: readonly Values[]
}

/** The records of an object as a table: only the fields that a read gives. */
export interface RecordTable {
  object: EntryContent
  table: TableDescription
  rows: RowQuestions
  /** Reads that gave them. */
  reads: string[]
}

/** Where the records of an object are in the answer of a read: the answer itself, or its one list. Null: it holds none. */
export function recordsIn(output: DataSchema, key: readonly string[]): { fields: string[]; of(answer: Json): Values[] } | null {
  /** The fields of a record, or null when it has no key or is something else. */
  const fieldsOf = (schema: DataSchema): string[] | null => (schema.type === 'object' && key.length > 0 && key.every((name) => Object.hasOwn(schema.properties, name)) ? Object.keys(schema.properties) : null)
  const list = (value: Json | undefined): Values[] => (Array.isArray(value) ? (value as Values[]).filter((one) => typeof one === 'object' && one !== null) : [])
  const own = fieldsOf(output)
  if (own) return { fields: own, of: (answer) => list([answer]) }
  if (output.type === 'array') { const fields = fieldsOf(output.items); return fields && { fields, of: list } }
  if (output.type !== 'object') return null
  const lists = Object.entries(output.properties).flatMap(([name, schema]) => { const fields = schema.type === 'array' ? fieldsOf(schema.items) : null; return fields ? [{ name, fields }] : [] })
  if (lists.length !== 1) return null
  const [{ name, fields }] = lists as [(typeof lists)[0]]
  return { fields, of: (answer) => list((answer as { [name: string]: Json } | null)?.[name]) }
}

function kindOf(shape: DataSchema | null | undefined): ColumnKind {
  if (shape?.type === 'integer' || shape?.type === 'boolean') return shape.type
  if (shape?.type === 'array') return 'list'
  if (shape?.type === 'object') return 'json'
  return shape?.format === 'date' || shape?.format === 'decimal' ? shape.format : shape?.format === 'date-time' ? 'moment' : 'text'
}
const textOf = (value: Json | undefined): string | null => (value === undefined || value === null || (typeof value === 'string' && value.trim() === '') ? null : typeof value === 'string' ? value : JSON.stringify(value))

/** Null: no read gave a record with the key of this object. */
export function recordTable(object: EntryContent, answers: readonly AnsweredRecords[]): RecordTable | null {
  const key = namesIn(object.key)
  const shapes = (object.fields ?? {}) as Record<string, DataSchema | null>
  const given = answers.map((answer) => ({ ...answer, fields: answer.fields.filter((name) => Object.hasOwn(shapes, name)) })).filter(({ fields, records }) => records.length > 0 && key.length > 0 && key.every((name) => fields.includes(name)))
  if (given.length === 0) return null
  // a list often gives less of each record than the read of one, and a field that nobody asked for is not empty
  const most = Math.max(...given.map(({ fields }) => fields.length))
  const fullest = given.filter(({ fields }) => fields.length === most)
  const columns = fullest[0]!.fields
  const keyIn = (record: Values) => key.map((name) => textOf(record[name]))
  const unique = new Map(fullest.filter(({ fields }) => fields.every((name) => columns.includes(name))).flatMap(({ records }) => records.map((record) => [JSON.stringify(keyIn(record)), record])))
  const rows = [...unique.values()]
  const table: TableDescription = {
    schema: '', name: object.title, kind: 'table', readable: true, rows: { count: rows.length, how: 'counted' }, primaryKey: null, uniqueKeys: [], foreignKeys: [],
    // a service leaves out a field that holds nothing, so an empty one is told and is no mistake of the entry
    columns: columns.map((name) => ({ name, kind: kindOf(shapes[name]), type: '', nullable: false })),
  }
  return {
    object: { ...object, fields: Object.fromEntries(columns.map((name) => [name, shapes[name]])) } as EntryContent,
    table, reads: [...new Set(given.map(({ read }) => read))], rows: questionsAbout(rows, given.map(({ records }) => records)),
  }
}

/** `rows`: each record once. `answers`: as they came, because a key that is there twice is only wrong within one answer. */
export function questionsAbout(rows: readonly Values[], answers: readonly (readonly Values[])[]): RowQuestions {
  return {
    fill: async ({ columns, times, today }) => {
      const values = new Map(columns.map((name) => [name, rows.map((row) => textOf(row[name]))]))
      const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
      const varied = columns.filter((name) => new Set(values.get(name)).size > 1)
      return {
        ok: true,
        value: {
          rows: rows.length, all: false, empty: columns.map((name) => values.get(name)!.filter((value) => value === null).length),
          same: varied.flatMap((one, index) => varied.slice(index + 1).filter((other) => values.get(one)!.every((value, row) => value === values.get(other)![row])).map((other): [string, string] => [one, other])),
          newest: times.map((name) => rows.flatMap((row) => textOf(row[name])?.slice(0, 10) ?? []).filter((day) => /^\d{4}-\d\d-\d\d$/.test(day) && day <= tomorrow).sort().at(-1) ?? null),
        },
      }
    },
    twice: async ({ columns, show }) => {
      const examples: Shown[] = []
      const seen = new Set<string>()
      let [again, twice, empty] = [0, 0, 0]
      for (const records of answers) {
        const groups = Map.groupBy(records, (record) => JSON.stringify(columns.map((name) => textOf(record[name]))))
        for (const [key, some] of groups) {
          seen.add(key)
          again += some.length - 1
          if ((JSON.parse(key) as Shown).includes(null)) empty += some.length
          else if (some.length > 1) { twice += some.length; examples.push(show.map((name) => textOf(some[0]![name]))) }
        }
      }
      return { ok: true, value: { rows: seen.size + again, all: false, twice, empty, examples: examples.slice(0, EXAMPLES) } }
    },
    // of a service, nobody has all records of the other side
    partners: async () => ({ ok: false, why: 'failed' }),
    // and nobody adds up records of which some are missing
    number: async () => ({ ok: false, why: 'failed' }),
  }
}
