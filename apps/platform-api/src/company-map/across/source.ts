/**
 * ONE-2 (#2442), ONE-1 (#2441): a source as one person may ask it, for the programs that look for key rules and for tables that hold the same things.
 *
 * There is one way to a source, `ask` (data-connections/ask.ts), and each question of these programs goes through it in the name of this person, as if they had typed it: their right to
 * the connection, closed tables, hidden columns, the limits for rows, bytes and the day, and the record of questions. Without a person nothing is asked.
 *
 * Of a table whose rows depend on the person (ACR-5) they get theirs, and what is worked out of them says what holds for those. So nothing that others read may have a count of them, only shares.
 *
 * A question can have keys of customers as its values. They go to the source and not into the record, where the statement stands without them.
 */
import type { Source } from '@nexgile/agent-ontology/across'
import { commonKeyQuestions, type CommonKeyQuestions } from '@nexgile/agent-ontology/checks'
import { ConnectionLost, type DatabaseReader, placeOf, SqlFailed, storedReader, tableKey, type SqlConnection, type TableDescription, type TableName, type WhyOf, wordsOfType, writtenType } from '@nexgile/agent-ontology/from-sql'
import { DATA_LIMITS, type DataReason } from '@nexgile/platform-client'
import { ask, type Asking } from '../../data-connections/ask.ts'
import { isCutShort } from '../../data-connections/catalogue.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { isAskedState } from '../../data-connections/seen.ts'
import { seesWhole } from '../../data-connections/rows-of-person.ts'
import { NEVER_IN_A_NAME } from '../../data-connections/statement/check.ts'
import { withValues } from '../../data-connections/statement/values.ts'
import { asksForRoutines, ROUTINES_SAID, routinesIn, type StoredRoutine } from '../../data-connections/routines.ts'
import * as store from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'

/** Whose rights count. */
export interface Reader {
  orgId: string
  userId: string
  /** They look after the connections (`data.manage`). */
  manages: boolean
  /** ACR-9: a program works with their rights, and they do not wait for it. It comes after the people at each source (data-connections/turns.ts). */
  isProgram?: boolean
}
export interface PersonSource extends Source {
  connectionId: string
  ask: CommonKeyQuestions
  /** For the drafts of its tables (DRF-1): what the catalogue says, and questions about values, which go the same way. */
  reader: DatabaseReader
  /** So many of its tables give this person only some of their rows. */
  ownRows: number
  /** DRF-2: for whoever looks where the company counts today. */
  counts: HowItCounts
}
export interface HowItCounts {
  system: store.ConnectionRow['system']
  /** Where a name without a schema is looked for. */
  schema: string | null
  /** How each view is made, by its `tableKey`. Null: the database does not say it to this account, or it was too long to keep. */
  views: ReadonlyMap<string, string | null>
  /** Tables of which this person gets only their own rows, as `schema.name`. A number over one of them is theirs, and nobody else may read it. */
  ownTables: ReadonlySet<string>
  /** How its procedures and functions are written, as far as the account may read it. Their text names what this person may not see, so it goes nowhere from there. */
  procedures(): Promise<StoredRoutine[]>
  /** One statement that only reads, asked as all the others are. */
  query(statement: string): Promise<Record<string, string | number | null>[]>
}

/** So long a question waits for a place while others of this person run. */
const PLACE_MS = 60_000

const WHY: Partial<Record<DataReason, ReturnType<WhyOf>>> = {
  time: 'too_slow', too_many_at_once: 'too_slow', no_table: 'gone', no_column: 'gone', no_right: 'no_right', hidden_column: 'no_right', look_at_view: 'no_right', lost_rule: 'no_right', database: 'failed',
}
/** Over a limit of the connection, which is no fault of the source. */
export const OVER_LIMITS: ReadonlySet<string> = new Set<DataReason>(['bytes', 'day', 'no_estimate', 'calls', 'too_large'])
const AWAY: ReadonlySet<DataReason> = new Set(['not_reachable', 'connection_lost', 'not_ready', 'stopped', 'hour', 'people_only'])
/** As PostgreSQL says it, which everybody here knows. */
const NO_LOGIN = '28000'
/** Null: nobody gets in any more, so nothing else has to be asked. Whatever our own check refuses it would refuse once more, so the question stays without an answer and the next one is asked. */
const whyOf = <O extends string>(code: string, over: O) => (OVER_LIMITS.has(code) ? over : WHY[code as DataReason] ?? (code === NO_LOGIN ? null : 'failed'))

/** Throws `not_found` for a source that is not there and for one that this person may not ask: nobody learns which of the two it is. */
export async function sourceOfPerson(env: DataEnv, reader: Reader, connectionId: string, { title, signal, onAsked, onRefused }: { title: string; signal: AbortSignal; onAsked?: () => void; /** There is no answer. `isAway`: the source is not reached now, and every further question would end the same. */ onRefused?: (why: DataReason | null, isAway: boolean) => void }): Promise<PersonSource> {
  if (!reader?.orgId || !reader.userId) throw new ApiError('forbidden', 'A source is asked in the name of a person. Nobody was named, so nothing was asked.')
  const found = await env.db.withOrg(reader.orgId, async (tx) => {
    const row = await store.connectionFor(tx, connectionId, reader)
    return row && { row, tables: (await store.allTables(tx, row.id))
      .filter(({ state }) => isAskedState(state))
      // how many rows a table has is a number about the rows of others too
      .map((table) => (table.state === 'own_rows' && !reader.manages ? { ...table, rows: null } : table)) }
  }, { name: 'company_map.source_of_person' })
  if (!found) throw new ApiError('not_found')
  const { row, tables } = found

  const asked = async (question: Pick<Asking, 'statement' | 'recorded' | 'ofCatalogue'>): Promise<{ rows: Record<string, unknown>[]; isCut: boolean }> => {
    onAsked?.()
    const { question: { reason, message }, answer } = await ask(env, {
      ...reader, ...question, connectionId, questionId: Bun.randomUUIDv7(), workspaceId: null, sessionId: null, title: title.slice(0, DATA_LIMITS.titleChars), waitsForPlaceMs: PLACE_MS,
    }, signal).catch((error: unknown) => {
      // the right to it was taken away since: the other sources go on
      throw error instanceof ApiError && error.code === 'not_found' ? new SqlFailed('no_right', 'This connection is not open for this person any more.') : error
    })
    signal.throwIfAborted()
    if (answer === null) {
      const failure = failureOf(reason, message)
      onRefused?.(reason, isAway(failure))
      throw failure
    }
    return { rows: answer.rows.map((values) => Object.fromEntries(answer.columns.map(({ name }, at) => [name, values[at] ?? null]))), isCut: answer.isCut }
  }
  const connection: SqlConnection = {
    query: async (text, values) => {
      const written = values.map(String)
      const { rows, isCut } = await asked({ statement: withValues(row.system, text, written), recorded: recordedOf(text, written.length) })
      // a part of an answer would be counted as if it were all of it
      if (isCut) throw new SqlFailed('too_large', 'The answer has more rows than this connection gives.')
      return rows
    },
  }
  // one that is given in part is read as it is now, without a sample: the first rows take its place
  const inPart = new Set(tables.filter(({ hidden, others, state }) => state === 'own_rows' || Object.keys(hidden).length > 0 || others.length > 0).map(tableKey))
  const described = tables.flatMap((table) => describeTable(table, row.system) ?? [])
  const firstRows = (table: TableName) => inPart.has(tableKey(table))
  return {
    connectionId, name: row.name, tables: described, ownRows: tables.filter(({ state }) => state === 'own_rows').length, firstRows,
    counts: {
      system: row.system, schema: row.cataloguePlace?.schema ?? null, views: new Map(tables.flatMap((table) => (table.kind === 'view' ? [[tableKey(table), isCutShort(table.definition) ? null : table.definition] as const] : []))),
      ownTables: new Set(tables.flatMap((table) => (seesWhole(row.rowRules, table, reader) ? [] : [placeOf(table)]))), query: (statement) => connection.query(statement, []) as Promise<Record<string, string | number | null>[]>,
      procedures: async () => (asksForRoutines(row.system) ? routinesIn(row.system, (await asked({ statement: ROUTINES_SAID, ofCatalogue: 'routines' })).rows) : []),
    },
    ask: commonKeyQuestions(connection, row.system, { most: row.limits.rows, whyOf: ({ code }) => whyOf(code, 'too_much') }),
    reader: storedReader(connection, {
      name: row.name, engine: row.system, tables: described, firstRows, whyOf: ({ code }) => whyOf(code, 'too_slow'),
      // what the database itself said stays with it: two columns that it cannot compare as they are is one of the things that it can be
      areDifferent: (error) => error instanceof SqlFailed && error.code === ('database' satisfies DataReason),
    }),
  }
}

/** The source is not reached now, or lets nobody in. Every further question would end the same, until somebody has repaired it. */
export const isAway = (error: unknown): boolean => error instanceof ConnectionLost || (error instanceof SqlFailed && error.code === NO_LOGIN)

function failureOf(reason: DataReason | null, message: string | null): Error {
  if (reason === null || AWAY.has(reason)) return new ConnectionLost(message ?? 'The question was asked, and its answer was lost on the way.')
  return new SqlFailed(reason === 'sign_in' ? NO_LOGIN : reason, message ?? 'The source gave no answer.')
}

const recordedOf = (text: string, values: number): string => (values === 0 ? text : `${text}\n-- ${values === 1 ? 'One value was' : `${values} values were`} asked with it and ${values === 1 ? 'is' : 'are'} not written down, because ${values === 1 ? 'it' : 'they'} can be a key of a record.`)

/** What the catalogue knows of a table, without the columns that are hidden. Null for a part of another table, and where nothing is left. */
export function describeTable({ schema, name, kind, about, rows, columns, hidden, primaryKey, references, isPartOf, state, hides }: store.TableRow, system: store.ConnectionRow['system']): TableDescription | null {
  const shown = columns.filter((column) => !Object.hasOwn(hidden, column.name))
  if (isPartOf.length > 0 || shown.length === 0) return null
  const has = new Set(shown.map((column) => column.name))
  // a rule by which each person gets their own rows is said as such (ACR-5)
  const masked = new Map(hides?.masked.map((column) => [column.name, column.masked]))
  return {
    schema, name, kind, ...(about ? { comment: about } : {}), ...(hides?.someRows && state !== 'own_rows' ? { someRowsOnly: true as const } : {}),
    columns: shown.map((column) => {
      const { kind: holds, items } = writtenType(column.type, system)
      const choices = wordsOfType(column.type)
      const length = holds === 'text' && !choices ? /\((\d{1,9})\)/.exec(column.type)?.[1] : undefined
      return { name: column.name, type: column.type, kind: holds, nullable: !primaryKey?.includes(column.name), ...(length === undefined ? {} : { maxLength: Number(length) }), ...(items && { items }), ...(choices && { choices }), ...(NEVER_IN_A_NAME.test(column.name) && { notAsked: true as const }), ...(column.about ? { comment: column.about } : {}), ...(masked.has(column.name) ? { masked: masked.get(column.name)! } : {}) }
    }),
    primaryKey: primaryKey !== null && primaryKey.length > 0 && primaryKey.every((column) => has.has(column)) ? primaryKey : null,
    uniqueKeys: [],
    foreignKeys: (references ?? []).filter((one) => one.columns.every((column) => has.has(column))).map((one) => ({ name: one.columns.join('_'), columns: [...one.columns], to: { ...one.to }, toColumns: [...one.toColumns] })),
    rows: rows === null ? { count: null, how: 'unknown' } : { count: rows, how: 'statistics' }, readable: true,
  }
}
