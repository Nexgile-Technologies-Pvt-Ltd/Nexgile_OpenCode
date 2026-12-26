/**
 * What a database says now about the tables, columns and queries that entries of the business map rest on (ONT-7). It asks the catalogue
 * alone, over one connection of those that reads use, and never reads a row.
 */
import { findNeeded, tablesNeeded, type DatabaseNeed, type DatabaseNow, type QueryAnswer, type QueryColumn } from '@nexgile/agent-ontology/evidence'
import { ConnectionLost, placeOf, postgresReader, sqlServerReader, type ColumnKind as DescribedKind, type SqlConnection } from '@nexgile/agent-ontology/from-sql'
import type { JsonObject } from '../../contracts/index.ts'
import type { Session } from './driver.ts'
import { SqlFailure } from './failure.ts'
import { operationOf, questionOf } from './question.ts'
import type { SqlSettings } from './settings.ts'
import type { ColumnKind, SimpleKind } from './values.ts'

export interface DatabaseQuestions {
  needs: readonly DatabaseNeed[]
  /** The reads whose query a person wrote, by any name that the caller has for them. */
  queries: ReadonlyArray<{ name: string; operation: JsonObject }>
}

export type DatabaseLook = { ok: true; now: DatabaseNow; queries: ReadonlyMap<string, QueryAnswer> } | { ok: false; code: string; message: string }

/** As a column of a table is described, so that both are judged in one way. The second word is only there where it says more. */
const DESCRIBED: Record<SimpleKind, [DescribedKind, string?]> = {
  text: ['text'], padded: ['text'], integer: ['integer'], decimal: ['decimal'], money: ['decimal', 'money'], float: ['decimal', 'measured number'], boolean: ['boolean'], date: ['date'], time: ['time'], clock: ['time'], moment: ['moment', 'date-time'], local_moment: ['moment', 'date-time without a zone'], json: ['json'], json_text: ['json'], binary: ['binary'],
}
function described(name: string, kind: ColumnKind): QueryColumn {
  const [is, type = is] = DESCRIBED[typeof kind === 'object' ? kind.list : kind]
  return typeof kind === 'object' ? { name, kind: 'list', items: is, type: `list of ${type}` } : { name, kind: is, type }
}

/** The database does not know something in the text of the query any more, or a column of it is of a sort that does not fit there. */
const GONE = new Set(['no_table', 'no_column', 'bad_query'])
/** Nobody is read for: the text alone is looked at. */
const NOBODY = 'nobody'

export async function lookWith(session: Session, system: SqlSettings['system'], name: string, { needs, queries }: DatabaseQuestions, signal: AbortSignal): Promise<{ now: DatabaseNow; queries: Map<string, QueryAnswer> }> {
  const connection: SqlConnection = { query: (text, values) => session.catalog(text, values, signal) }
  const reader = (system === 'sqlserver' ? sqlServerReader : postgresReader)(connection, name)
  const now: DatabaseNow = { engine: reader.engine, tables: [], described: new Map() }
  if (needs.some(({ tables }) => tables.length > 0)) {
    now.tables = await reader.list()
    now.found = await findNeeded(reader, needs)
    const { tables, notRead } = await reader.describe(tablesNeeded(needs, now))
    now.notRead = new Map(notRead.map(({ table, message }) => [placeOf(table), message]))
    now.described = new Map(tables.map((table) => [placeOf(table), table]))
  }
  const answers = new Map<string, QueryAnswer>()
  for (const query of queries) answers.set(query.name, await answerTo(session, query.operation, signal))
  return { now, queries: answers }
}

async function answerTo(session: Session, operation: JsonObject, signal: AbortSignal): Promise<QueryAnswer> {
  try {
    const known = operationOf(operation)
    const { question } = questionOf(known, { input: {}, forPerson: known.person === undefined ? null : NOBODY })
    return { kind: 'columns', columns: (await session.describe(question, signal)).map(({ name, kind }) => described(name, kind)) }
  } catch (error) {
    if (!(error instanceof SqlFailure)) throw error
    // what is wrong with the connection is no answer about the query
    if (!session.usable) throw new ConnectionLost(error.message, { cause: error })
    return GONE.has(error.code) ? { kind: 'gone', message: error.message, isTable: error.code === 'no_table' } : { kind: 'not_read', message: error.message }
  }
}
