/**
 * The same company in one database that holds all tables, so that an answer over three sources can be held against it. What is worked out here in a plain program, and not by the planner: who
 * sees which rows, what a customer is, which day a time has by the clock of its source, and which rows have the same key.
 */
import { type AskableTable, type CheckedQuestion, type CheckedTable, type CommonKey, everyTableOf } from '@nexgile/agent-spec/asked'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import type { Columns } from '@nexgile/agent-spec/meanings'
import type { Part, Row, Together } from '../../src/join/index.ts'

const at = (table: string, field: string, fields: Columns): number => { const place = Object.keys(fields).indexOf(field); if (place < 0) throw new Error(`${table} has no ${field}.`); return place }
type Same = (value: string | null, word: string) => boolean
/** What each role sees, in the words of `world.ts` and worked out without them. `same`: as the source compares two texts. */
const SEES: Readonly<Record<string, Readonly<Record<string, (value: (field: string) => string | null, same: Same) => boolean>>>> = {
  boss: {},
  support: {},
  sales: { account: (value, same) => !same(value('region'), 'West') && value('number') !== null, invoice: (value, same) => !same(value('state'), 'waiting'), client: (value, same) => !same(value('language'), 'fr') },
}
/** A time of UTC by the clock of a place. */
function byClock(time: string | null, zone: string): string | null {
  if (time === null) return null
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(`${time.replace(' ', 'T')}Z`)).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}
const isTime = (fields: Columns, name: string): boolean => { const field = fields[name]!; return field.type === 'string' && field.format === 'date-time' }
const numbersOf = (fields: Columns, names: readonly string[]): Set<string> => new Set(names.filter((name) => { const field = fields[name]!; return field.type === 'integer' || (field.type === 'string' && field.format === 'decimal') }))

const connectionOf = ({ connection, thing }: AskableTable, field: string): string => (thing ? thing.parts.find(({ name }) => name === thing.from[field]!.part)!.table.connection : connection)

/** The rows of a table that this role sees, with its times by its own clock. */
function rowsOf(table: AskableTable, all: Readonly<Record<string, readonly Row[]>>, role: string, anyCapitals: readonly string[]): Row[] {
  const names = Object.keys(table.fields)
  const sees = SEES[role]![table.id] ?? (() => true)
  const same: Same = anyCapitals.includes(table.connection) ? (value, word) => value?.toLowerCase() === word.toLowerCase() : (value, word) => value === word
  const times = names.map((name) => isTime(table.fields, name))
  return all[table.id]!.filter((row) => sees((field) => row[at(table.id, field, table.fields)] ?? null, same)).map((row) => row.map((value, place) => (times[place] ? byClock(value, table.zone ?? 'UTC') : value)))
}
function thingRows({ id, fields, thing }: AskableTable, all: Readonly<Record<string, readonly Row[]>>, role: string, anyCapitals: readonly string[]): Row[] {
  const parts = thing!.parts.map(({ name, table, key }) => {
    const make = commonKeyMaker(key.fields, key.rule, numbersOf(table.fields, key.fields))
    const places = key.fields.map((field) => at(table.id, field, table.fields))
    return { name, table, rows: rowsOf(table, all, role, anyCapitals).map((row) => ({ row, key: make(places.map((place) => row[place] ?? null)) })) }
  })
  const from = Object.keys(fields).map((field) => { const { part, field: own } = thing!.from[field]!; const which = parts.findIndex(({ name }) => name === part); return [which, at(id, own, parts[which]!.table.fields)] as const })
  return parts[0]!.rows.map(({ row, key }) => {
    const rows = parts.map((part, which) => (which === 0 ? row : key === null ? undefined : part.rows.find((one) => one.key === key)?.row))
    return from.map(([which, place]) => rows[which]?.[place] ?? null)
  })
}

/**
 * The question as it was asked, about all tables in one place. Nothing was put down into a source, and no key went from one to the other. `anyCapitals`: of these connections big and small letters
 * are the same in a text, but not in a key that goes from one source to another.
 */
export function inOneDatabase(questions: readonly CheckedQuestion[], tables: readonly AskableTable[], all: Readonly<Record<string, readonly Row[]>>, role: string, anyCapitals: readonly string[] = []): Together {
  const made = new Map<string, Array<{ name: string; key: CommonKey }>>()
  const keyIn = (table: string, key: CommonKey): string => {
    const known = made.get(table) ?? []
    const same = known.find((one) => JSON.stringify(one.key) === JSON.stringify(key))
    if (same) return same.name
    const name = `common_key_${known.length}`
    made.set(table, [...known, { name, key }])
    return name
  }
  const asks = questions.map((question): CheckedQuestion => {
    const idOf = (as: string): string => everyTableOf(question).find((one) => one.as === as)!.id
    const byKey = (one: CheckedTable): CheckedTable => {
      if (!one.on?.keys) return one
      const other = one.on.pairs[0]![1].split('.')[0]!
      return { ...one, on: { pairs: [[`${one.as}.${keyIn(one.id, one.on.keys.own)}`, `${other}.${keyIn(idOf(other), one.on.keys.other)}`]], only: one.on.only } }
    }
    return { ...question, tables: question.tables.map(byKey), ...(question.chosen && { chosen: question.chosen.map((one) => ({ ...one, tables: one.tables.map(byKey) })) }) }
  })
  const used = new Set(asks.flatMap((one) => everyTableOf(one).map(({ id }) => id)))
  const parts = tables.filter(({ id }) => used.has(id)).map((table): Part => {
    const keys = (made.get(table.id) ?? []).map(({ name, key }) => ({ field: name, of: key.fields, rule: key.rule }))
    return {
      id: table.id, name: table.title, fields: { ...table.fields, ...Object.fromEntries(keys.map(({ field }) => [field, { type: 'string' as const }])) }, zone: 'UTC', seen: null,
      rows: [(table.thing ? thingRows : rowsOf)(table, all, role, anyCapitals)], keys,
      anyCapitals: new Set(Object.keys(table.fields).filter((field) => anyCapitals.includes(connectionOf(table, field)))),
    }
  })
  return { parts, asks, asker: { id: 'u-1', email: 'mia@acme.test' } }
}
