/**
 * What a database hides from the account of a connection by a rule of its own (docs/cloud/data-rows.md): it shows only some rows of a table, or puts a 0 or "xxxx" in the place of a value. Its answer
 * says neither, so a count is too small and a sum is a plain 0. The Runtime asks for it before an agent uses a table (docs/agents/databases.md), and a question of Cowork and of the company map asks
 * for it in the same words, for the tables that it reads.
 *
 * What somebody hid here, under Settings, Databases, is another thing: no statement reaches such a column (statement/check.ts).
 */
import type { HiddenIn } from '@nexgile/agent-ontology/from-sql'
import { type DataSystem, isDataApp } from '@nexgile/platform-client'
import { databaseHides, databaseMayHide, databaseShows } from '@nexgile/shared/databases/answer-notes'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { DataEnv } from './env.ts'
import type { Turned } from './sessions.ts'
import { readsOf, readyToRead, type Use } from './statement/reads.ts'
import type { SystemKind } from './statement/systems.ts'

export type HiddenThere = HiddenIn
export const NOTHING_HIDDEN: HiddenThere = { someRows: false, masked: [] }

export interface SaidOfHidden {
  /** Why it cannot be asked. Null: it can. */
  refused: string | null
  notes: string[]
}

const chunksOf = <T>(all: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, at) => all.slice(at * size, (at + 1) * size))
const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** The system says it after each question by itself. Before the question it says nothing. */
export const saysItAfter = (system: DataSystem): boolean => system === 'bigquery'
/** It says it in a few milliseconds, so it is asked before a question. A warehouse takes a second or two for it, and there it is what the last check found. */
export const saysItAtOnce = (system: DataSystem): boolean => system === 'postgresql' || system === 'sqlserver'

/** So many tables are looked at with a check, so many at a time, and for so long at most. What is not known then says the question itself, where the system says it at once. */
const LOOKED = { tables: 5_000, atOnce: 50, ms: 30_000 } as const
/** With the check: what the database hides in these tables. The ones that are asked about come first, because a warehouse says it for one table after the other. */
export async function whatIsHidden<T extends { schema: string; name: string }>(env: Pick<DataEnv, 'sessions' | 'log'>, open: Turned, tables: readonly T[], signal: AbortSignal): Promise<Map<T, HiddenThere>> {
  const { id, place: { system } } = open
  const found = new Map<T, HiddenThere>()
  if (isDataApp(system) || saysItAfter(system)) return found
  const within = AbortSignal.any([signal, AbortSignal.timeout(LOOKED.ms)])
  let looked = 0
  try {
    for (const part of chunksOf(tables.slice(0, LOOKED.tables), LOOKED.atOnce)) {
      const there = await env.sessions.hides(open, part.map(({ schema, name }) => [schema, name]), within)
      for (const [at, table] of part.entries()) if (there[at]!.someRows || there[at]!.masked.length > 0) found.set(table, there[at]!)
      looked += part.length
    }
  } catch (error) {
    signal.throwIfAborted()
    env.log.warn('What a database hides could not be asked', { event: 'data_hides_unknown', connection_id: id, system, looked, tables: tables.length, code: error instanceof SqlFailure ? error.code : 'unknown' })
  }
  return found
}

const NAMED = 5
const some = (names: readonly string[], of: string): string => (names.length <= NAMED ? listed(names) : `${names.slice(0, NAMED).join(', ')} and ${(names.length - NAMED).toLocaleString('en-US')} more ${of}`)
/** The same for whoever looks at the check. `isMeant`: each person gets their own rows there by this rule, as somebody chose it here (ACR-5). */
export function saidWithCheck(tables: ReadonlyArray<{ schema: string; name: string; hides?: HiddenThere | null; isMeant: boolean }>): string[] {
  const rows = tables.flatMap(({ schema, name, hides, isMeant }) => (hides?.someRows && !isMeant ? [`${schema}.${name}`] : []))
  const [sure, maybe] = [false, true].map((isMaybe) => tables.flatMap(({ name, hides }) => (hides?.masked ?? []).flatMap((column) => ((column.masked === 'maybe') === isMaybe ? [`${name}.${column.name}`] : [])))) as [string[], string[]]
  return [
    ...(rows.length === 0 ? [] : [`The database shows this account only some rows of ${some(rows, 'tables')}, by a rule of its own. A number counts only those.`]),
    ...(sure.length === 0 ? [] : [`The database does not show this account what stands in ${some(sure, 'columns')}, and gives something else in its place, such as 0 or "xxxx". No number is made of it.`]),
    ...(maybe.length === 0 ? [] : [`The database can give this account something else than what stands in ${some(maybe, 'columns')}, such as 0 or "xxxx", and does not say whether it does.`]),
  ]
}

const refusedFor = (names: string): string =>
  `The database does not show this connection what stands in ${names}: it gives something else in its place, such as 0 or "xxxx". A number that is made of it would be wrong, so it was not given. Ask without it, or let whoever looks after the database give the account of this connection the right to see it.`

/** What a masked column does to the answer: as the Runtime takes it (`hiddenIn`). */
const isWrong = ({ isText, masked }: HiddenThere['masked'][number], use: ReadonlySet<Use>): boolean => masked !== 'maybe' && (use.has('made') || (use.has('shown') && !isText) || (use.has('compared') && masked === 'everywhere'))

/**
 * `tables`: what a statement reads, as it is called in the answer and as `schema.name`. `isSaid`: of this table the answer says already that only some rows are there, because each person gets their own by
 * the rules of the database (ACR-5).
 */
export async function saidOfHidden(system: SystemKind, statement: string, tables: ReadonlyArray<{ path: readonly string[]; there: HiddenThere; isSaid: boolean }>): Promise<SaidOfHidden> {
  const some = tables.filter(({ there, isSaid }) => there.someRows && !isSaid).map(({ path }) => path.slice(-2).join('.'))
  const notes = some.length === 0 ? [] : [databaseShows(some)]
  if (tables.every(({ there }) => there.masked.length === 0)) return { refused: null, notes }

  await readyToRead()
  const reads = readsOf(system, statement)
  const [wrong, shown, maybe] = [new Set<string>(), new Set<string>(), new Set<string>()]
  for (const { path, there } of tables) {
    const at = (reads?.tables ?? []).flatMap((written, place) => (isSame(path.slice(-written.length), written) ? [place] : []))
    for (const column of there.masked) {
      const name = `${path.at(-1)}.${column.name}`
      const use = new Set<Use>()
      // nobody here can read the statement, so each column that stands there can be this one
      if (reads === null) { if (isNamed(statement, column.name)) use.add('made') } else {
        for (const one of reads.columns) if (one.name.toLowerCase() === column.name.toLowerCase() && one.of.some((table) => at.includes(table))) for (const it of one.use) use.add(it)
        if (reads.wholeShown.some((table) => at.includes(table))) use.add('shown')
        else if (reads.whole.some((table) => at.includes(table)) && isNamed(statement, column.name)) use.add('made')
      }
      if (use.size === 0) continue
      if (isWrong(column, use)) wrong.add(name)
      else if (column.masked === 'maybe') maybe.add(name)
      else if (use.has('shown')) shown.add(name)
    }
  }
  return {
    refused: wrong.size === 0 ? null : refusedFor(listed([...wrong])),
    notes: [
      ...notes,
      ...(shown.size === 0 ? [] : [databaseHides([...shown])]),
      ...(maybe.size === 0 ? [] : [databaseMayHide([...maybe])]),
    ],
  }
}

/** The same of a system that says it after the question (BigQuery), and not of which table or value. */
export function saidAfter(hides: { rows: boolean; values: boolean } | undefined, names: readonly string[]): SaidOfHidden {
  return { refused: hides?.values ? refusedFor(`some of the columns of ${listed(names)}`) : null, notes: hides?.rows ? [databaseShows(names)] : [] }
}

const isSame = (one: readonly string[], other: readonly string[]): boolean => one.length === other.length && one.every((part, at) => part.toLowerCase() === other[at]!.toLowerCase())
const isNamed = (statement: string, column: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}_])${column.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(statement)
