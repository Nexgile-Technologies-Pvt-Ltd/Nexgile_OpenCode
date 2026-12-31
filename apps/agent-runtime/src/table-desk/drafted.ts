/**
 * A look at a database of the area, for an administrator who wants to say what its tables mean (KNW-6, docs/agents/questions.md#in-the-console): which there
 * are, and a first description of some of them. The program reads names, kinds and how often a field is missing. No value of a row leaves it, no model is
 * asked, and nothing is kept: the description goes into the map of a project in Studio, where people approve it.
 */
import { EMPTY_MAP } from '@nexgile/agent-ontology/entry'
import { ConnectionLost, draftAsFarAsItGoes, placeDrafts, placeOf, SqlFailed, type SeenInDocuments, type TableName } from '@nexgile/agent-ontology/from-sql'
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { TABLES_LIMITS as L, type TablesListed } from '@nexgile/agent-spec/studio-link'
import { listTables } from '../studio-tables.ts'

type Database = Awaited<ReturnType<Connectors['catalogueOf']>>

/** So many tables of one look get a description. A list in documents is one of them. */
export const MOST_DRAFTED = 50
/** One look, with everything that it asks: a person waits for it. */
export const LOOK_MS = 90_000
const DESCRIBE_AT_ONCE = 10
const BY = { kind: 'program', name: 'from-sql' } as const

export interface EntryDrafted {
  kind: string
  content: JsonObject
  open?: Array<{ kind: string; text: string }>
}
export interface Drafted {
  /** As in the file of a map: objects, links and numbers. */
  entries: EntryDrafted[]
  /** Of a database of documents: out of how many each table was described, and what was noticed there. A field that each of them has with one kind of value is not here. */
  seen: Array<{ place: string; documents: number; fields: Record<string, Omit<SeenInDocuments, 'documents'>> }>
  leftOut: Array<{ place: string; why: string; message: string | null }>
  /** Nobody got to these, because the database stopped answering. */
  missed: string[]
  broke: string | null
}

export const listOf = (database: Database): Promise<TablesListed> => listTables(database)

export async function draftOf({ reader }: Database, tables: readonly TableName[], now: Date, signal: AbortSignal): Promise<Drafted> {
  const { drafts, missed, broke } = await draftAsFarAsItGoes({ reader, tables: [...tables], questions: true, exampleValues: false, describeAtOnce: DESCRIBE_AT_ONCE, signal })
  const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, BY, now.toISOString(), { ask: reader.name })
  return {
    entries: map.entries.slice(0, L.finds).map(({ kind, content, open }) => ({ kind, content: content as JsonObject, ...(open && { open: open.slice(0, 200).map((point) => ({ ...point })) }) })),
    seen: drafts.tables.flatMap((table) => (table.looked === undefined ? [] : [{
      place: placeOf(table), documents: table.looked,
      fields: Object.fromEntries(table.columns.flatMap(({ name, seen }) => (seen ? [[name, { missing: seen.missing, others: seen.others, ...(seen.mostly && { mostly: seen.mostly }) }]] : []))),
    }])),
    leftOut: drafts.leftOut.map(({ name, why, message }) => ({ place: placeOf(name), why, message: message ?? null })),
    missed: missed.map(placeOf),
    broke,
  }
}

/** What the database, the settings of the connection or its secret said in place of an answer, in words that name no value. Null: it is a mistake of the program. */
export function whyNotRead(error: unknown): string | null {
  if (error instanceof ConnectionLost || error instanceof SqlFailed) return error.message
  if (error instanceof Error && error.name === 'SqlFailure') return error.message
  if (error instanceof DOMException && error.name === 'TimeoutError') return `The database did not answer everything within ${LOOK_MS / 1_000} seconds. Choose fewer tables.`
  return null
}
