/**
 * Questions in plain language (DAT-5): the tree that the gateway has checked becomes the query of this database. What a column is called and what it holds
 * says the database itself, asked over a connection of the pool, and it is kept for a while.
 */
import { tablesOf, type TableAt } from '@nexgile/agent-ontology/checks'
import { ConnectionLost, SqlFailed, type DatabaseReader, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { hiddenIn, type KnownReaches, NotWritten, pipelineText, QUESTION_SQL, reachesOf, saidOfReach, sayWithoutZone, writePipeline, writeQuestion, type KeyEngine, type QuestionTable, type WrittenPipeline } from '@nexgile/agent-ontology/questions'
import { type CheckedQuestion, everyTableOf, saysHowLong, TooManyLines } from '@nexgile/agent-spec/asked'
import type { AskedDatabase, JsonObject } from '../../contracts/index.ts'
import { questionAnswer } from '../question-answer.ts'
import type { PipelineQuestion, Question, RawAnswer } from './driver.ts'
import { onlyFixedReads, SqlFailure } from './failure.ts'
import { type AskedOperation, type AskedTable, keysInWords } from './operation.ts'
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

  /** Rejects with a `SqlFailure`. `isKept`: nobody was asked for one of them just now, so it can have changed since. `unseen`: columns that none of the documents has that were looked at. */
  async of(tables: readonly AskedTable[], reader: () => DatabaseReader): Promise<{ tables: Map<string, TableDescription>; unseen: Map<string, string[]>; isKept: boolean }> {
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
        if (at.table !== null) return { id: table.id, table: at.table, columns: [] }
        if (at.unseen) return { id: table.id, ...at.unseen }
        throw new SqlFailure('refused', 'map_outdated', `The table of "${table.id}" is not as the business map describes it, so nobody can ask about it now. ${at.result.note ?? ''}`.trim())
      } catch (error) {
        // the next question looks again
        this.forget([table])
        throw notDescribed(error)
      }
    }))
    return { tables: new Map(found.map(({ id, table }) => [id, table])), unseen: new Map(found.map(({ id, columns }) => [id, columns])), isKept: missing.length < tables.length }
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

/**
 * What a question says when it names a field that no document had: a rare one, or one with another name by now. The database takes both for "nothing there" and does not
 * say so. A field that only a rule about rows names is not told.
 */
export function unseenIn({ asks, tables }: AskedOperation, unseen: ReadonlyMap<string, readonly string[]>): string[] {
  const named = new Set([...asks.keys.flatMap((key) => ('field' in key ? [key.field] : [])), ...referencesIn(asks)].map((name) => {
    const [as, ...field] = name.split('.')
    return `${everyTableOf(asks).find((one) => one.as === as)?.id}.${field.join('.')}`
  }))
  return tables.flatMap(({ id, fields }) => {
    const missing = Object.entries(fields).filter(([name, { column = name }]) => named.has(`${id}.${name}`) && unseen.get(id)?.includes(column)).map(([name]) => `"${name}"`)
    return missing.length === 0 ? [] : [`No document of "${id}" that was looked at has ${missing.join(' or ')}. Either few have it, or it has another name by now.`]
  })
}
const referencesIn = (part: unknown): string[] => {
  if (typeof part !== 'object' || part === null) return []
  const { root, path } = part as { root?: unknown; path?: readonly string[] }
  return root === 'row' && Array.isArray(path) ? [path.join('.')] : Object.values(part).flatMap(referencesIn)
}

/** What the answer of a question has to say about what the database hides. `said`: in the answer of a system that says it. Rejects an answer that is made of hidden values. */
export function hidingIn(asked: AskedOperation, described: ReadonlyMap<string, TableDescription>, said?: RawAnswer['hides']): string[] {
  const { refused, notes } = hiddenIn(asked.asks, tablesIn(asked, described), said)
  if (refused !== null) throw new SqlFailure('refused', 'values_hidden', refused)
  return notes
}

/** What the answer has to say about tables that end before the days of the question: one note for each. `isFile`: no job fills them. It never rejects. */
export async function endingIn({ asks, tables, asker, person }: Pick<AskedOperation, 'asks' | 'tables' | 'asker' | 'person'>, known: KnownReaches, ask: (small: CheckedQuestion) => Promise<Array<Array<string | null>>>, isFile = false): Promise<string[]> {
  const reaches = reachesOf(asks).flatMap((reach) => {
    const { place, key, fields, zone, seen, given } = tables.find(({ id }) => id === reach.id)!
    if (saysHowLong({ key, fields }, reach.field)) return []
    // the rules about rows can name the person, those of the map and those of the database
    const isPartly = seen.where !== null || person !== undefined
    return [{ ...reach, fields, zone: zone ?? 'UTC', key: [place, given, ...(isPartly ? [seen.where, asker] : [])], isPartly }]
  })
  return (await known.missingOf(reaches, asks.today, ask)).map(({ of, missing }) => saidOfReach(of, missing, { isPartly: of.isPartly, isFile }))
}

/** Of a question to documents a database has no text, so it goes there in a form of its own. */
type Made = { question: Extract<Question, { kind: 'query' }>; pipeline?: never; allowed: Allowed | null } | { question?: never; pipeline: PipelineQuestion; allowed: { mostBytes: number } }
export type MadeQuestion = Made & {
  /** For the record. */
  asked: AskedDatabase
  /** The lines of the answer out of what the database gave. */
  lines(rows: ReadonlyArray<ReadonlyArray<string | null>>): Array<Array<string | null>>
  /** How many lines the answer has at the most. */
  limit: number
  /** What it takes for granted, for whoever reads the answer. */
  takesForGranted: string[]
  /** It can be written in a plainer way too, for when this one does not get through or not to the end. */
  early?: WrittenPipeline['early'] | undefined
}

const tablesIn = ({ asks, tables }: AskedOperation, described: ReadonlyMap<string, TableDescription>, clock = 'UTC'): Map<string, QuestionTable> =>
  new Map(everyTableOf(asks).map(({ as, id }): [string, QuestionTable] => {
    const { fields, zone, seen } = tables.find((one) => one.id === id)!
    return [as, { alias: as, fields, table: described.get(id)!, clocks: { from: clock, to: zone ?? 'UTC' }, seen: seen.where }]
  }))

export function madeFor(asked: AskedOperation, described: ReadonlyMap<string, TableDescription>, settings: SqlSettings, isPlain = false): MadeQuestion {
  const { asks, asker, limit: usual, part } = asked
  if (settings.system === 'dynamodb') throw onlyFixedReads('DynamoDB')
  const limit = Math.min(asks.limit, settings.most_rows ?? Infinity)
  const byAlias = tablesIn(asked, described, settings.time_zone)
  const mostBytes = mostBytesOf(settings)
  const among = part?.among ?? null
  const usually = { today: asks.today, person: asker, most: Math.min(usual, settings.most_rows ?? Infinity) }
  // a database of documents has no such engine, and takes the keys as they are
  const asking = { ...usually, ...(among && { among: { ...among, engine: settings.system as KeyEngine } }) }
  try {
    if (isOfDocuments(settings)) {
      const made = writePipeline({ ...asks, limit }, byAlias, asking, { isPlain })
      const { collection, stages, first, others, names, counted, read, nothing, early } = made
      const { stages: shown, values, brief, way } = among ? writePipeline({ ...asks, limit }, byAlias, usually, { isPlain }) : made
      return {
        pipeline: { collection, stages, first, others, names, counted },
        asked: { system: settings.system, sql: `${pipelineText(collection, shown)}${among ? `\n${keysInWords(among)}` : ''}`, values, mostBytes, brief, way },
        allowed: { mostBytes: mostBytes! },
        lines: (rows) => (rows.length === 0 ? [nothing()] : rows.map((cells) => read(cells))).filter((line) => line !== null),
        limit,
        takesForGranted: [],
        early,
      }
    }
    const sql = QUESTION_SQL[settings.system]
    const { parts, values, read, shown = { parts, values }, early, withoutZone } = writeQuestion(sql, { ...asks, limit }, byAlias, asking, { isPlain })
    return {
      question: { kind: 'query', parts: parts.map((part) => (typeof part === 'number' ? { parameter: String(part) } : part)), values: new Map(values.map((value, at) => [String(at), value])) },
      asked: { system: settings.system, sql: shown.parts.map((part) => (typeof part === 'number' ? sql.place(part + 1) : part)).join(''), values: shown.values, mostBytes },
      allowed: mostBytes === null ? null : { mostBytes, tables: new Map([...byAlias].map(([as, { table }]) => [as, { schema: table.schema, name: table.name }])) },
      lines: (rows) => (early?.isOne && rows.length === 0 ? [[null]] : rows).map((cells) => read(cells)),
      limit,
      takesForGranted: settings.time_zone === undefined ? sayWithoutZone(withoutZone, new Map([...byAlias].map(([as, { fields }]) => [as, { title: everyTableOf(asks).find((one) => one.as === as)!.id, fields }]))) : [],
      early: early && { isWholeTo: early.isWhole ? null : 0 },
    }
  } catch (error) {
    if (error instanceof NotWritten) throw new SqlFailure('refused', 'bad_query', `This cannot be asked in this database. ${error.message}`)
    throw error
  }
}

/** Only a system that says before a question what it would read has such a limit. */
export const mostBytesOf = (settings: SqlSettings): number | null => (SAYS_BEFORE.has(settings.system) ? bytesOf((settings as { most_megabytes?: number }).most_megabytes ?? MOST_MEGABYTES) : null)
const SAYS_BEFORE: ReadonlySet<SqlSettings['system']> = new Set(['postgresql', 'mysql', 'mariadb', 'snowflake', 'bigquery', 'mongodb'])

export function answerOf({ asks }: AskedOperation, { lines }: MadeQuestion, { rows, more, next }: Pick<RawAnswer, 'rows' | 'more' | 'next'>): ReturnType<typeof questionAnswer> {
  try {
    return questionAnswer(asks, lines(rows), more, next && lines([next])[0])
  } catch (error) {
    throw error instanceof TooManyLines ? new SqlFailure('refused', 'too_many_rows', error.message) : error
  }
}
