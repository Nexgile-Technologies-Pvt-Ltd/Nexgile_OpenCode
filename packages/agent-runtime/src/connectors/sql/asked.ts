/**
 * Questions in plain language (DAT-5): the tree that the gateway has checked becomes the query of this database. What a column is called and what it holds
 * says the database itself, asked over a connection of the pool, and it is kept for a while.
 */
import { tablesOf, type TableAt } from '@nexgile/agent-ontology/checks'
import { ConnectionLost, SqlFailed, type DatabaseReader, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { factsOf } from '@nexgile/agent-spec/asked'
import type { QuestionAnswer } from '@nexgile/agent-spec/schema'
import { NotWritten, QUESTION_SQL, writeQuestion, type QuestionTable, type WrittenQuestion } from '@nexgile/agent-ontology/questions'
import type { AskedDatabase, Json, JsonObject } from '../../contracts/index.ts'
import type { Question, RawAnswer } from './driver.ts'
import { noQueries, SqlFailure } from './failure.ts'
import type { AskedOperation, AskedTable } from './operation.ts'
import { isOfDocuments, MOST_MEGABYTES, type SqlSettings } from './settings.ts'
import type { Allowed } from './stated.ts'
import { bytesOf } from './warehouse/asked.ts'

/** For so long nobody asks a second time what a table is like. */
const KNOWN_MS = 5 * 60_000
const MOST_KNOWN = 500

/** What one connection has said about its tables. */
export class KnownTables {
  private readonly known = new Map<string, { at: number; table: Promise<TableAt> }>()
  private readonly now: () => Date

  constructor(now: () => Date) {
    this.now = now
  }

  /** Rejects with a `SqlFailure`. `isKept`: nobody was asked for one of them just now, so it can have changed since. */
  async of(tables: readonly AskedTable[], reader: () => DatabaseReader): Promise<{ tables: Map<string, TableDescription>; isKept: boolean }> {
    const now = this.now().getTime()
    const missing = tables.filter((table) => { const known = this.known.get(keyOf(table)); return !known || now - known.at >= KNOWN_MS })
    if (missing.length > 0) {
      if (this.known.size + missing.length > MOST_KNOWN) this.known.clear()
      const all = tablesOf(reader(), missing.map(({ id, place, key, fields }) => ({ id, table: place, key: [...key], fields }) as never))
      for (const table of missing) this.known.set(keyOf(table), { at: now, table: all.then((found) => found.get(table.id)!) })
    }
    const found = await Promise.all(tables.map(async (table) => {
      try {
        const at = await this.known.get(keyOf(table))!.table
        if (at.table !== null) return [table.id, at.table] as const
        throw new SqlFailure('refused', 'map_outdated', `The table of "${table.id}" is not as the business map describes it, so nobody can ask about it now. ${at.result.note ?? ''}`.trim())
      } catch (error) {
        // the next question looks again
        this.forget([table])
        throw notDescribed(error)
      }
    }))
    return { tables: new Map(found), isKept: missing.length < tables.length }
  }

  forget(tables: readonly AskedTable[]): void {
    for (const table of tables) this.known.delete(keyOf(table))
  }
}
const keyOf = ({ id, place, key, fields }: AskedTable): string => JSON.stringify([id, place, key, fields])

function notDescribed(error: unknown): unknown {
  if (error instanceof ConnectionLost) return new SqlFailure('not_sent', 'connection_lost', error.message, true)
  return error instanceof SqlFailed ? new SqlFailure('refused', error.code === 'no_login' || error.code === 'too_many_rights' ? error.code : 'not_described', `The database could not say what its tables are like (code ${error.code}).`) : error
}

export interface MadeQuestion {
  question: Extract<Question, { kind: 'query' }>
  allowed: Allowed | null
  /** For the record. */
  asked: AskedDatabase
  read: WrittenQuestion['read']
  /** How many lines the answer has at the most. */
  limit: number
}

export function madeFor({ asks, tables, asker }: AskedOperation, described: ReadonlyMap<string, TableDescription>, settings: SqlSettings): MadeQuestion {
  if (isOfDocuments(settings)) throw noQueries('This database')
  const sql = QUESTION_SQL[settings.system]
  const limit = Math.min(asks.limit, settings.most_rows ?? Infinity)
  const byAlias = new Map(asks.tables.map(({ as, id }): [string, QuestionTable] => {
    const { fields, zone, seen } = tables.find((one) => one.id === id)!
    return [as, { alias: as, fields, table: described.get(id)!, clocks: { from: settings.time_zone ?? 'UTC', to: zone ?? 'UTC' }, seen: seen.where }]
  }))
  const mostBytes = mostBytesOf(settings)
  try {
    const { parts, values, read } = writeQuestion(sql, { ...asks, limit }, byAlias, { today: asks.today, person: asker })
    return {
      question: { kind: 'query', parts: parts.map((part) => (typeof part === 'number' ? { parameter: String(part) } : part)), values: new Map(values.map((value, at) => [String(at), value])) },
      asked: { system: settings.system, sql: parts.map((part) => (typeof part === 'number' ? sql.place(part + 1) : part)).join(''), values, mostBytes },
      allowed: mostBytes === null ? null : { mostBytes, tables: new Map([...byAlias].map(([as, { table }]) => [as, { schema: table.schema, name: table.name }])) },
      read,
      limit,
    }
  } catch (error) {
    if (error instanceof NotWritten) throw new SqlFailure('refused', 'bad_query', `This cannot be asked in this database. ${error.message}`)
    throw error
  }
}

/** Only a system that says before a question what it would read has such a limit. */
export const mostBytesOf = (settings: SqlSettings): number | null => (SAYS_BEFORE.has(settings.system) ? bytesOf((settings as { most_megabytes?: number }).most_megabytes ?? MOST_MEGABYTES) : null)
const SAYS_BEFORE: ReadonlySet<SqlSettings['system']> = new Set(['postgresql', 'mysql', 'mariadb', 'snowflake', 'bigquery'])

/** What a person can do about a question that takes too long or too much. */
export function smallerWords({ asks }: Pick<AskedOperation, 'asks'>): string {
  const ways = [asks.used.periods.length > 0 ? 'a shorter time' : 'a time, such as the last month', ...(asks.tables.length > 1 ? ['fewer tables at once'] : []), 'one group of rows instead of all of them']
  return `It gets smaller with ${ways.slice(0, -1).join(', with ')} or with ${ways.at(-1)!}.`
}

/** The answer as every question gives it: `QUESTION_OUTPUT` of the format. */
export function answerOf({ asks }: AskedOperation, { read }: MadeQuestion, { rows, more }: Pick<RawAnswer, 'rows' | 'more'>): JsonObject {
  const lines = rows.map((cells) => read(cells))
  const facts = factsOf(asks, lines, more)
  return {
    columns: asks.columns.map(({ title, kind, unit, number, how }) => ({ title, kind, ...(unit !== null && { unit }), ...(number !== null && { number }), ...(how !== null && { how }) })),
    rows: lines,
    ...(more && { more }),
    ...(facts.length > 0 && { facts }),
  } satisfies QuestionAnswer as unknown as JsonObject
}
