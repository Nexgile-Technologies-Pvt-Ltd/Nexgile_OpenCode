/**
 * ONE-3 (#2443): the records of one side of a match, read from their source.
 *
 * There is one way to a source, `ask` (data-connections/ask.ts), and a list goes through it in portions, as a person could ask for it page by page: the rights of whoever wants
 * the match, hidden columns, the limits for rows, bytes and the day, and the record of questions count for each portion. Nothing here makes one of them larger.
 *
 * A portion begins at a place of the order and not behind the key of the one before: the statements stand in the record of questions, where no key of a customer belongs. Each
 * portion takes the last record of the one before once more, and when that is another one by now, the list moved and is read again from its beginning.
 *
 * The rows go into `RowsForMatch`, from there into the closed process, and nowhere else.
 */
import type { Field, MatchRow, RowsForMatch } from '@nexgile/data-across/match'
import { FIELDS } from '@nexgile/data-across/match'
import { DATA_LIMITS, type DataReason } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { writtenType } from '@nexgile/agent-ontology/from-sql'
import { whyNoAnswer } from '../../data-connections/answers.ts'
import { ask, estimate } from '../../data-connections/ask.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { seesWhole } from '../../data-connections/rows-of-person.ts'
import { ofApps, WRITING } from '../../data-connections/statement/systems.ts'
import { valueOf } from '../../data-connections/statement/values.ts'
import * as store from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'
import { NoMatch } from './why.ts'

/** Whose rights count. */
export interface Reader {
  orgId: string
  userId: string
  /** They look after the connections (`data.manage`). */
  manages: boolean
  /** ACR-9: a program works with their rights, and they do not wait for it. It comes after the people at each source (data-connections/turns.ts). */
  isProgram?: boolean
}
export interface ListOf {
  connectionId: string
  /** What the map calls it, such as "Clients of Support". */
  title: string
  /** As the map writes it: `sales.customers`. */
  table: string
  /** Columns. */
  key: readonly string[]
  fields: ReadonlyArray<{ as: Field; columns: readonly string[] }>
  /** The column that says when a record was changed last. */
  changed: string | null
}
export interface OpenList {
  list: ListOf
  /** What people call its connection. */
  source: string
  system: store.ConnectionRow['system']
  /** Rows that the connection gives in one answer. */
  portion: number
  /** What one person may read there in a day. */
  dayBytes: number
  from: string
  keys: string[]
  /** What the source calls the type of each of them. */
  keyTypes: string[]
  /** What is asked for behind the keys, in the order of `FIELDS`. */
  columns: string[]
  /** For each of `FIELDS`, the places of its columns in a row of the answer. */
  places: ReadonlyArray<{ of: readonly number[]; between: string }>
  changed: { column: string; type: string } | null
}
/** What a list said of itself before it was read. None of it is a value of a record, but the time of the last change. */
export interface ListState {
  rows: number
  /** The last change, as the source writes it, and how many records have it or a later one. Null: nobody can say what is new. */
  newest: { at: string; rows: number } | null
}

/** So long a portion waits while other questions of this person run. */
const PLACE_MS = 60_000
/** A list that moves while it is read begins again so often. */
const TRIES = 3
/** Questions for one list: 200,000 records in portions of 500. */
export const MOST_QUESTIONS = 500
/** Rows that a database may send in one answer come also when each of them is long. */
const SMALLEST_PORTION = 50
/** A longer one is no name and no address, and the match leaves it out. */
const MOST_LETTERS = 1_000
/** Several phones and several addresses are read one by one. Parts of a name or a street are one text. */
const SEVERAL: ReadonlySet<Field> = new Set(['phone', 'mail'])

/** The table that the map means. Of two with its name, the one in the schema where the connection is at home. */
export async function tableOf(tx: OrgTx, row: store.ConnectionRow, { table }: Pick<ListOf, 'table'>) {
  const tables = await store.tablesCalled(tx, row.id, table, 2, { orNotSet: true })
  return (tables.length === 2 ? tables.find(({ schema }) => schema === row.cataloguePlace?.schema) : tables[0]) ?? null
}
/** What keeps somebody from a list as a whole. `some_rows`: they may ask it, and get only some of its rows (ACR-5). Null: nothing. `table` null: whatever was read there. */
export async function closedFor(tx: OrgTx, reader: Reader, { connectionId, table }: { connectionId: string; table: string | null }): Promise<'no_source' | 'some_rows' | null> {
  const row = await store.connectionFor(tx, connectionId, reader)
  if (!row) return 'no_source'
  if (row.rowRules.by === 'everyone') return null
  const named = table === null ? null : await tableOf(tx, row, { table })
  // one that is not there or not open is told by whoever reads it
  return table !== null && named === null ? null : seesWhole(row.rowRules, named, reader) ? null : 'some_rows'
}

/** Looks whether the map still fits what the source shows, before anything is asked. Throws `NoMatch`. */
export async function openList(env: DataEnv, reader: Reader, list: ListOf): Promise<OpenList> {
  const { row, table } = await env.db.withOrg(reader.orgId, async (tx) => {
    const row = await store.connectionFor(tx, list.connectionId, reader)
    return { row, table: row && (await tableOf(tx, row, list)) }
  }, { name: 'company_map.match_table' })
  if (!row) throw new NoMatch('no_source', { list: list.title })
  if (!table) throw new NoMatch('no_table', { list: list.title, table: list.table })
  if (list.key.length === 0) throw new NoMatch('no_key', { list: list.title })

  const { quoted } = WRITING[row.system]
  const column = (name: string) => {
    const found = table.columns.find((one) => one.name === name) ?? table.columns.find((one) => one.name.toLowerCase() === name.toLowerCase())
    if (!found) throw new NoMatch('no_column', { list: list.title, column: name })
    // one that is shown in part would be compared as if it were whole
    if (Object.hasOwn(table.hidden, found.name)) throw new NoMatch('hidden_column', { list: list.title, column: name })
    return found
  }
  const keyColumns = list.key.map(column)
  const keys = keyColumns.map(({ name }) => quoted(name))
  const columns: string[] = []
  const places = FIELDS.map((field) => ({
    between: SEVERAL.has(field) ? ', ' : ' ',
    of: (list.fields.find(({ as }) => as === field)?.columns ?? []).map((name) => {
      const text = quoted(column(name).name)
      const at = columns.indexOf(text)
      return keys.length + (at >= 0 ? at : columns.push(text) - 1)
    }),
  }))
  const changed = list.changed === null ? null : column(list.changed)
  return {
    list, source: row.name, system: row.system, portion: row.limits.rows, dayBytes: row.limits.personDayBytes, from: `${quoted(table.schema)}.${quoted(table.name)}`, keys, keyTypes: keyColumns.map(({ type }) => type), columns, places,
    changed: changed && { column: quoted(changed.name), type: changed.type },
  }
}

// ── asking ───────────────────────────────────────────────────────────────────

const AGAIN_SMALLER: ReadonlySet<DataReason> = new Set(['too_large'])

/** Null: the answer was too large. */
async function askFor(env: DataEnv, reader: Reader, { list, source }: OpenList, what: string, statement: string, signal: AbortSignal, { recorded, waitsMs = PLACE_MS }: { recorded?: string; waitsMs?: number } = {}): Promise<Array<Array<string | null>> | null> {
  const title = `Match: ${list.title.slice(0, DATA_LIMITS.titleChars - what.length - 10)}, ${what}`
  let asked
  try {
    asked = await ask(env, { ...reader, connectionId: list.connectionId, questionId: Bun.randomUUIDv7(), workspaceId: null, sessionId: null, title, statement, ...(recorded !== undefined && { recorded }), waitsForPlaceMs: waitsMs }, signal)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'not_found') throw new NoMatch('no_source', { list: list.title })
    throw error
  }
  const { question, answer } = asked
  if (answer) return answer.rows as Array<Array<string | null>>
  signal.throwIfAborted()
  if (question.reason !== null && AGAIN_SMALLER.has(question.reason)) return null
  const said = question.message ?? 'The question was asked, and its answer was lost on the way.'
  throw new NoMatch(question.reason === null || whyNoAnswer(question.reason) === 'away' ? 'away' : 'not_asked', { list: list.title, source, said }, { connectionId: list.connectionId, reason: question.reason })
}

const ZONED = /with time zone|^timestamptz|_(?:tz|ltz)\b|^datetimeoffset/i
/** A time as a source writes it, in the form that it reads again. Null: this is no time that can be written down. */
export function timeIn({ system }: Pick<OpenList, 'system'>, type: string, at: string): string | null {
  const { text } = WRITING[system]
  if (/^\d{1,19}$/.test(at)) return /^(?:big|small)?int|^number|^numeric|^decimal|^long/i.test(type) ? at : null
  const parts = /^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d(?::\d\d)?)(?:\.(\d{1,9}))?\s*(Z|UTC|[+-]\d\d(?::?\d\d)?)?)?$/i.exec(at.trim())
  if (!parts) return null
  const [, day, time = '00:00:00', part, zone] = parts
  if (/^date$/i.test(type)) return `cast(${text(day!)} as date)`
  const local = `${day} ${time.length === 5 ? `${time}:00` : time}${part === undefined ? '' : `.${part}`}`
  // BigQuery and Databricks call a time with its zone "timestamp", the others one without
  const isZoned = ZONED.test(type) || ((system === 'bigquery' || system === 'databricks') && /^timestamp$/i.test(type))
  const offset = zone === undefined || /^(?:z|utc)$/i.test(zone) ? '+00:00' : /^[+-]\d\d$/.test(zone) ? `${zone}:00` : zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`
  if (isZoned) return `cast(${text(system === 'sqlserver' ? `${local} ${offset}` : `${local}${offset}`)} as ${{ postgresql: 'timestamptz', redshift: 'timestamptz', snowflake: 'timestamp_tz', bigquery: 'timestamp', databricks: 'timestamp', sqlserver: 'datetimeoffset', ...ofApps('timestamptz') }[system]})`
  return `cast(${text(local)} as ${{ postgresql: 'timestamp', redshift: 'timestamp', snowflake: 'timestamp_ntz', bigquery: 'datetime', databricks: 'timestamp_ntz', sqlserver: 'datetime2', ...ofApps('timestamp') }[system]})`
}

const counted = (said: string | null | undefined): number | null => (said !== null && said !== undefined && /^\d+(?:\.0+)?$/.test(said) ? Number(said) : null)

/** How many records there are, and how many have changed since `since`. Asked before anything else, and before the records are read: what changes meanwhile is new the next time. */
export async function stateOf(env: DataEnv, reader: Reader, open: OpenList, signal: AbortSignal): Promise<ListState> {
  const broken = () => new NoMatch('not_asked', { list: open.list.title, source: open.source, said: 'The database did not say how many records there are.' })
  const all = await askFor(env, reader, open, 'how many', `select count(*) as n${open.changed ? `, max(${open.changed.column}) as newest` : ''} from ${open.from}`, signal)
  const rows = counted(all?.[0]?.[0])
  if (rows === null) throw broken()
  const at = all?.[0]?.[1] ?? null
  if (at === null) return { rows, newest: null }
  const later = await countChanged(env, reader, open, at, 'then or later', signal)
  // a time that does not find the record that it came from finds no other one either
  return { rows, newest: later === null || later === 0 ? null : { at, rows: later } }
}

/** How many records were changed at this time or later, or after it. Null: nobody can say. */
export async function countChanged(env: DataEnv, reader: Reader, open: OpenList, at: string, when: 'then or later' | 'later', signal: AbortSignal): Promise<number | null> {
  const time = open.changed && timeIn(open, open.changed.type, at)
  if (!time) return null
  const answer = await askFor(env, reader, open, 'what is new', `select count(*) as n from ${open.from} where ${open.changed!.column} ${when === 'later' ? '>' : '>='} ${time}`, signal).catch((error: unknown) => {
    // the form of the time was wrong for this column, so all records are read instead
    if (error instanceof NoMatch && error.reason === 'not_asked') return null
    throw error
  })
  return counted(answer?.[0]?.[0])
}

/** Throws before the first record is read when the whole list does not fit into the limits of the connection: rows of an answer, and what this person may still read there today. */
export async function fitsIntoLimits(env: DataEnv, reader: Reader, open: OpenList, rows: number, signal: AbortSignal): Promise<void> {
  const questions = Math.ceil(rows / Math.max(1, open.portion - 1))
  if (questions <= 1) return
  if (questions > MOST_QUESTIONS) throw new NoMatch('portions', { list: open.list.title, questions, most: MOST_QUESTIONS, rows: open.portion })
  const { statedBytes } = await estimate(env, { ...reader, connectionId: open.list.connectionId, workspaceId: null, sessionId: null, statement: portionOf(open, 0, open.portion, null) }, signal)
  if (statedBytes === null) return
  const today = await env.db.withOrg(reader.orgId, (tx) => store.readToday(tx, [open.list.connectionId], reader.userId, new Date(env.now())), { name: 'company_map.match_day' })
  const left = Math.max(0, open.dayBytes - (today.get(open.list.connectionId)?.bytes ?? 0))
  if (statedBytes * questions > left) throw new NoMatch('day', { list: open.list.title, bytes: statedBytes * questions, left, questions, rows: open.portion })
}

function portionOf({ system, from, keys, columns, changed }: OpenList, at: number, rows: number, since: string | null): string {
  const places = system === 'sqlserver' ? `offset ${at} rows fetch next ${rows} rows only` : `limit ${rows} offset ${at}`
  return `select ${[...keys, ...columns].join(', ')} from ${from}${since === null ? '' : ` where ${changed!.column} >= ${since}`} order by ${keys.join(', ')} ${places}`
}

/** One key as one text. Several columns are written so that no two keys become the same one. */
export const keyOf = (parts: ReadonlyArray<string | null>): string => (parts.some((part) => part === null || part === '') ? '' : parts.length === 1 ? parts[0]! : JSON.stringify(parts))
/** Back into the fields of the key, as the source wrote them. */
export const partsOfKey = (key: string, fields: number): string[] => (fields === 1 ? [key] : (JSON.parse(key) as string[]))

function rowOf({ keys, places }: OpenList, row: ReadonlyArray<string | null>): MatchRow {
  return [keyOf(row.slice(0, keys.length)), ...places.map(({ of, between }) => {
    const text = of.flatMap((at) => { const value = row[at]; return value === null || value === undefined || value.trim() === '' ? [] : [value.trim()] }).join(between)
    return text === '' || text.length > MOST_LETTERS ? null : text
  })]
}

export interface ReadOptions {
  /** More are refused, whatever the list said of itself before. */
  most: number
  /** Only what was changed at this time or later. */
  since?: string
  /** After each portion: so many records were read by now. */
  onRead?: (rows: number) => void
  /** The key of each record that is read. */
  onKey?: (key: string) => void
}

/** Reads the records into `into`. Throws `NoMatch`, and `into` is empty then. */
export async function readList(env: DataEnv, reader: Reader, open: OpenList, into: RowsForMatch, options: ReadOptions, signal: AbortSignal): Promise<void> {
  const { since } = options
  const from = since === undefined ? null : timeIn(open, open.changed?.type ?? '', since)
  if (since !== undefined && from === null) throw new TypeError('This list cannot be read from a time on.')
  try {
    for (let tries = 0; tries < TRIES; tries++) {
      into.forget()
      if (await readOnce(env, reader, open, into, from, options, signal)) return
    }
    throw new NoMatch('moves', { list: open.list.title })
  } catch (error) {
    into.forget()
    throw error
  }
}

/** False: the list moved while it was read. */
async function readOnce(env: DataEnv, reader: Reader, open: OpenList, into: RowsForMatch, since: string | null, { most, onRead, onKey }: ReadOptions, signal: AbortSignal): Promise<boolean> {
  let portion = open.portion
  let read = 0
  let last: string | null = null
  for (;;) {
    // the last record of the portion before comes once more, and has to be the same. Where one answer has one row, there is no place for it
    const again = last !== null && portion > 1 ? 1 : 0
    const rows = await askFor(env, reader, open, `records from ${read - again + 1}`, portionOf(open, read - again, portion, since), signal)
    if (rows === null) {
      if (portion <= SMALLEST_PORTION) throw new NoMatch('not_asked', { list: open.list.title, source: open.source, said: 'Its records are too long to be read.' })
      portion = Math.max(SMALLEST_PORTION, Math.floor(portion / 2))
      continue
    }
    const keyParts = (row: ReadonlyArray<string | null> | undefined): string => JSON.stringify(row?.slice(0, open.keys.length))
    if (again === 1 && keyParts(rows[0]) !== last) return false
    const fresh = rows.slice(again).map((row) => rowOf(open, row))
    into.add(fresh)
    if (onKey) for (const [key] of fresh) onKey(key)
    read += fresh.length
    onRead?.(read)
    if (read > most) throw new NoMatch('too_many', { list: open.list.title, rows: read, most })
    if (rows.length < portion) return true
    last = keyParts(rows.at(-1))
  }
}

// ── a few records, for somebody who looks (ONE-4) ────────────────────────────

/** Somebody sits in front of the page, so a question waits no longer for its place. */
const LOOK_WAITS_MS = 10_000

/** A part of a key as the source compares it: a number is a number, a text is a text, and everything else is compared by what the source writes for it. Null: no record has such a key. */
function isKeyPart({ system }: OpenList, column: string, type: string, value: string): string | null {
  const { kind } = writtenType(type, system)
  if (kind === 'integer') return /^-?\d{1,40}$/.test(value) ? `${column} = ${value}` : null
  return `${kind === 'text' ? column : WRITING[system].asText(column)} = ${valueOf(system, value)}`
}
/**
 * These records, as they are in their source now, by their keys; one that is not there any more is not in the answer. The keys go to the source and not into the record of questions, where
 * the statement stands without them. Throws `NoMatch`.
 */
export async function readRecords(env: DataEnv, reader: Reader, open: OpenList, keys: readonly string[], signal: AbortSignal): Promise<Map<string, MatchRow>> {
  const wanted = [...new Set(keys)].flatMap((key) => {
    const parts = partsOfKey(key, open.keys.length).map((value, at) => isKeyPart(open, open.keys[at]!, open.keyTypes[at]!, value))
    return parts.length === open.keys.length && parts.every((part) => part !== null) ? [`(${parts.join(' and ')})`] : []
  })
  const found = new Map<string, MatchRow>()
  // one row more for each key, because two records with one key are no record that a pair could mean
  const most = Math.max(1, Math.floor(open.portion / 2))
  for (let from = 0; from < wanted.length; from += most) {
    const some = wanted.slice(from, from + most)
    const statement = (where: string): string => `select ${[...open.keys, ...open.columns].join(', ')} from ${open.from} where ${where}`
    const recorded = `${statement(`${open.keys.join(', ')} in (…)`)}\n-- The keys of ${some.length === 1 ? 'one record were' : `${some.length} records were`} asked with it and are not written down here.`
    const rows = await askFor(env, reader, open, `${some.length} records to look at`, statement(some.join(' or ')), signal, { recorded, waitsMs: LOOK_WAITS_MS })
    if (rows === null) throw new NoMatch('not_asked', { list: open.list.title, source: open.source, said: 'These records are too long to be shown.' })
    const double = new Set<string>()
    for (const row of rows.map((one) => rowOf(open, one))) { if (found.has(row[0])) double.add(row[0]); found.set(row[0], row) }
    for (const key of double) found.delete(key)
  }
  return found
}
