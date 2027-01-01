/**
 * The same company in one database that holds all tables, so that an answer over three sources can be held against it. What is worked out here in a plain program, and not by the planner: who
 * sees which rows, what a customer is, which day a time has by the clock of its source, and which rows have the same key.
 */
import { type AskableTable, type CheckedQuestion, type CheckedTable, type CommonKey, everyTableOf, saysWhichRow } from '@nexgile/agent-spec/asked'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import type { Columns } from '@nexgile/agent-spec/meanings'
import type { Part, Row, Together } from '../../src/join/index.ts'

const at = (table: string, field: string, fields: Columns): number => { const place = Object.keys(fields).indexOf(field); if (place < 0) throw new Error(`${table} has no ${field}.`); return place }
type Same = (value: string | null, word: string) => boolean
/** What each role sees, in the words of `world.ts` and worked out without them. A role of another company sees all. `same`: as the source compares two texts. */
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
  const sees = SEES[role]?.[table.id] ?? (() => true)
  const same: Same = anyCapitals.includes(table.connection) ? (value, word) => value?.toLowerCase() === word.toLowerCase() : (value, word) => value === word
  const times = names.map((name) => isTime(table.fields, name))
  return all[table.id]!.filter((row) => sees((field) => row[at(table.id, field, table.fields)] ?? null, same)).map((row) => row.map((value, place) => (times[place] ? byClock(value, table.zone ?? 'UTC') : value)))
}
/** The key of a row, and the key under which it counts: the one of its new number, where it got one. */
function keysOf({ id, fields }: AskableTable, { fields: names, rule, moved }: CommonKey): { own: (row: Row) => string | null; counts: (row: Row) => string | null } {
  const makerOf = (of: readonly string[]) => { const [make, places] = [commonKeyMaker(of, rule, numbersOf(fields, of)), of.map((field) => at(id, field, fields))]; return (row: Row) => make(places.map((place) => row[place] ?? null)) }
  const [own, news] = [makerOf(names), moved === undefined ? () => null : makerOf([moved])]
  return { own, counts: (row) => news(row) ?? own(row) }
}
/** Whether the one row counts and not the other, both with this key. Where the map does not say it, the first one stays. */
function whichCounts({ id, key, fields }: AskableTable, { moved, firstBy }: CommonKey, own: (row: Row) => string | null): (one: Row, other: Row, made: string) => boolean {
  if (moved === undefined && firstBy === undefined) return () => false
  const rank = (row: Row, made: string): string[] => [own(row) === made ? '0' : '1', (firstBy === undefined ? '' : row[at(id, firstBy, fields)]) ?? '~']
  const places = key.map((name) => at(id, name, fields))
  return (one, other, made) => {
    for (const [mine, theirs] of rank(one, made).map((word, place) => [word, rank(other, made)[place]!] as const)) if (mine !== theirs) return mine < theirs
    for (const place of places) {
      const [mine, theirs] = [one[place] ?? null, other[place] ?? null]
      if (mine === theirs) continue
      if (mine === null || theirs === null) return theirs === null
      return fields[key[places.indexOf(place)]!]!.type === 'integer' ? Number(mine) < Number(theirs) : mine < theirs
    }
    return false
  }
}
/** Of these rows those that count: one for each key, and each one without a key. */
function thoseThatCount(table: AskableTable, key: CommonKey, all: readonly Row[]): { rows: Row[]; byKey: Map<string, Row>; counts: (row: Row) => string | null } {
  const { own, counts } = keysOf(table, key)
  const before = whichCounts(table, key, own)
  const byKey = new Map<string, Row>()
  for (const row of all) { const made = counts(row); const known = made === null ? undefined : byKey.get(made); if (made !== null && (known === undefined || before(row, known, made))) byKey.set(made, row) }
  return { byKey, counts, rows: all.filter((row) => { const made = counts(row); return made === null || byKey.get(made) === row }) }
}
function thingRows({ id, fields, thing }: AskableTable, all: Readonly<Record<string, readonly Row[]>>, role: string, anyCapitals: readonly string[], keysOfParts: readonly string[]): Row[] {
  const parts = thing!.parts.map(({ name, table, key }) => {
    const seen = rowsOf(table, all, role, anyCapitals)
    const { rows, byKey, counts } = thoseThatCount(table, key, seen)
    return { name, table, byKey, keyOf: counts, rows: saysWhichRow(key) ? rows : seen }
  })
  const from = Object.keys(fields).map((field) => { const { part, field: own } = thing!.from[field]!; const which = parts.findIndex(({ name }) => name === part); return [which, at(id, own, parts[which]!.table.fields)] as const })
  return parts[0]!.rows.map((row) => {
    const key = parts[0]!.keyOf(row)
    const rows = parts.map((part, which) => (which === 0 ? row : key === null ? undefined : part.byKey.get(key)))
    return [...from.map(([which, place]) => rows[which]?.[place] ?? null), ...keysOfParts.map((name) => (rows[parts.findIndex((part) => part.name === name)] ? key : null))]
  })
}

/**
 * The question as it was asked, about all tables in one place. Nothing was put down into a source, and no key went from one to the other. `anyCapitals`: of these connections big and small letters
 * are the same in a text, but not in a key that goes from one source to another.
 */
export function inOneDatabase(questions: readonly CheckedQuestion[], tables: readonly AskableTable[], all: Readonly<Record<string, readonly Row[]>>, role: string, anyCapitals: readonly string[] = []): Together {
  const byId = new Map(tables.map((table) => [table.id, table]))
  const made = new Map<string, Array<{ name: string; key: CommonKey }>>()
  /** The keys of things, by the part whose number stands for them: which row stands for a thing, its parts say. */
  const ofThings = new Map<string, string[]>()
  const keyIn = (table: string, key: CommonKey): string => {
    const { thing } = byId.get(table)!
    const from = key.fields.map((field) => thing?.from[field])
    const part = thing?.parts.find((one) => one.key.fields.length === from.length && one.key.fields.every((field, place) => from[place]!.part === one.name && from[place]!.field === field))
    if (part) { ofThings.set(table, [...new Set([...(ofThings.get(table) ?? []), part.name])]); return `key_of_${part.name}` }
    const known = made.get(table) ?? []
    const same = known.find((one) => JSON.stringify(one.key) === JSON.stringify(key))
    if (same) return same.name
    const name = `common_key_${known.length}`
    made.set(table, [...known, { name, key }])
    return name
  }
  /** Of a table whose rows name a record of a part: the common key of that record, as one more field. */
  const records = new Map<string, Array<{ name: string; fields: string[]; thing: string; part: string; theirs: string[] }>>()
  /** A ticket names a record of Support, and belongs to the customer that has the same key as this record, whichever of two records it is. */
  const byRecord = (one: CheckedTable, on: NonNullable<CheckedTable['on']>, idOf: (as: string) => string): CheckedTable => {
    const other = on.pairs[0]![1].split('.')[0]!
    const sides = [{ as: one.as, paths: on.pairs.map(([own]) => own) }, { as: other, paths: on.pairs.map(([, theirs]) => theirs) }].map(({ as, paths }) => ({ as, table: byId.get(idOf(as))!, fields: paths.map((path) => path.split('.')[1]!) }))
    const [whole, naming] = sides[0]!.table.thing ? [sides[0]!, sides[1]!] : [sides[1]!, sides[0]!]
    const from = whole.fields.map((field) => whole.table.thing?.from[field])
    const part = whole.table.thing?.parts.find(({ name, key }, place) => name === from[0]?.part && (place > 0 || saysWhichRow(key)))
    if (!part || naming.table.thing || naming.table.connection !== part.table.connection || from.some((found) => found?.part !== part.name) || !part.table.key.every((name) => from.some((found) => found!.field === name))) return one
    const known = records.get(naming.table.id) ?? []
    const added = { name: `record_${known.length}`, fields: naming.fields, thing: whole.table.id, part: part.name, theirs: from.map((found) => found!.field) }
    const same = known.find((old) => JSON.stringify({ ...old, name: '' }) === JSON.stringify({ ...added, name: '' })) ?? added
    if (same === added) records.set(naming.table.id, [...known, added])
    const lead = whole.table.thing!.parts[0]!
    const key = keyIn(whole.table.id, { fields: whole.table.key, rule: lead.key.rule })
    const pair = [`${naming.as}.${same.name}`, `${whole.as}.${key}`] as const
    return { ...one, on: { pairs: [naming === sides[0] ? pair : [pair[1], pair[0]]], only: on.only } }
  }
  /** Tables with one row for each key: the row that stands for a thing. */
  const single = new Map<string, { table: AskableTable; key: CommonKey }>()
  const singleOf = (id: string, key: CommonKey): string => {
    const known = [...single].find(([, one]) => one.table.id === id && JSON.stringify(one.key) === JSON.stringify(key))
    if (known) return known[0]
    const name = `${id}_one_${single.size}`
    single.set(name, { table: byId.get(id)!, key })
    byId.set(name, { ...byId.get(id)!, id: name })
    return name
  }
  const asks = questions.map((asked): CheckedQuestion => {
    const once = (one: CheckedTable): CheckedTable => { const key = one.once ?? (one.on?.isOne ? one.on.keys?.own : undefined); return key === undefined || byId.get(one.id)!.thing ? one : { ...one, id: singleOf(one.id, key) } }
    const question = { ...asked, tables: asked.tables.map(once), ...(asked.chosen && { chosen: asked.chosen.map((one) => ({ ...one, tables: one.tables.map(once) })) }) }
    const idOf = (as: string): string => everyTableOf(question).find((one) => one.as === as)!.id
    const byKey = (one: CheckedTable): CheckedTable => {
      if (one.on && !one.on.keys) return byRecord(one, one.on, idOf)
      if (!one.on?.keys) return one
      const other = one.on.pairs[0]![1].split('.')[0]!
      return { ...one, on: { pairs: [[`${one.as}.${keyIn(one.id, one.on.keys.own)}`, `${other}.${keyIn(idOf(other), one.on.keys.other)}`]], only: one.on.only } }
    }
    return { ...question, tables: question.tables.map(byKey), ...(question.chosen && { chosen: question.chosen.map((one) => ({ ...one, tables: one.tables.map(byKey) })) }) }
  })
  const used = new Set(asks.flatMap((one) => everyTableOf(one).map(({ id }) => id)))
  const parts = [...byId.values()].filter(({ id }) => used.has(id)).map((table): Part => {
    const more = (records.get(table.id) ?? []).map(({ name, fields, thing, part: partName, theirs }) => {
      const part = byId.get(thing)!.thing!.parts.find((one) => one.name === partName)!
      const { counts } = keysOf(part.table, part.key)
      const keyOf = new Map(rowsOf(part.table, all, role, anyCapitals).map((row) => [JSON.stringify(theirs.map((field) => row[at(part.table.id, field, part.table.fields)] ?? null)), counts(row)]))
      const places = fields.map((field) => at(table.id, field, table.fields))
      return { name, of: (row: Row) => keyOf.get(JSON.stringify(places.map((place) => row[place] ?? null))) ?? null }
    })
    const ofParts = ofThings.get(table.id) ?? []
    const from = single.get(table.id)
    const own = table.thing ? thingRows(table, all, role, anyCapitals, ofParts) : from ? thoseThatCount(from.table, from.key, rowsOf(from.table, all, role, anyCapitals)).rows : rowsOf(table, all, role, anyCapitals)
    const keys = (made.get(table.id) ?? []).map(({ name, key }) => ({ field: name, of: key.fields, rule: key.rule, ...(key.moved !== undefined && { moved: key.moved }) }))
    return {
      id: table.id, name: table.title, fields: { ...table.fields, ...Object.fromEntries([...ofParts.map((name) => `key_of_${name}`), ...more.map(({ name }) => name), ...keys.map(({ field }) => field)].map((field) => [field, { type: 'string' as const }])) }, zone: 'UTC', seen: null,
      rows: [more.length === 0 ? own : own.map((row) => [...row, ...more.map((one) => one.of(row))])], keys,
      anyCapitals: new Set(Object.keys(table.fields).filter((field) => anyCapitals.includes(connectionOf(table, field)))),
    }
  })
  return { parts, asks, asker: { id: 'u-1', email: 'mia@acme.test' } }
}
