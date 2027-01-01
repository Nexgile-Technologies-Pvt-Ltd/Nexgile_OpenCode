/**
 * WIS-5 (#2367): the notes on the tables and the words of a database, in the database of the platform (migration 0728_data_notes.sql says what the rows mean), and
 * which of them fit a question. A note is what somebody of the organisation says that a table or a word means. It never changes what may be asked.
 */
import { isSameWord, wordsOf } from '@nexgile/agent-ontology/sayings'
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { DataNoteAbout, DataNoteState, DataTableName, OnCompanyMap } from '@nexgile/platform-client'
import { textArray } from '../modules/directory/store.ts'

export interface NoteRow {
  id: string
  connectionId: string
  schema: string | null
  table: string | null
  term: string | null
  note: string
  state: DataNoteState
  person: { id: string | null; name: string | null }
  isFromAgent: boolean
  keptBy: { id: string; name: string | null } | null
  isAway: boolean
  others: number
  version: number
  createdAt: Date
  updatedAt: Date
  /** CMP-6: what became of it in the company map, for whoever asks. */
  map?: OnCompanyMap | undefined
}

export const aboutOf = ({ schema, table, term }: Pick<NoteRow, 'schema' | 'table' | 'term'>): DataNoteAbout => (term === null ? { schema: schema!, table: table! } : { term })
const partsOf = (about: DataNoteAbout) => ('term' in about ? { schema: null, table: null, term: about.term } : { schema: about.schema, table: about.table, term: null })

/** Its table is among those that a chat may ask. */
const isThere = (tx: OrgTx): SqlFragment => tx.fragment`
  (n.term is not null or exists (select 1 from data_tables t where t.org_id = n.org_id and t.connection_id = n.connection_id and t.schema_name = n.schema_name and t.name = n.table_name and t.state in ('seen', 'own_rows')))`
const subject = (tx: OrgTx): SqlFragment => tx.fragment`lower(coalesce(n.term, n.schema_name || '.' || n.table_name))`
const COLUMNS = (tx: OrgTx): SqlFragment => tx.fragment`
  n.id, n.connection_id as "connectionId", n.schema_name as schema, n.table_name as "table", n.term, n.note, n.state,
  jsonb_build_object('id', n.person_id, 'name', (select u.display_name from users u where u.id = n.person_id)) as person, n.is_from_agent as "isFromAgent",
  case when n.kept_by is null then null else jsonb_build_object('id', n.kept_by, 'name', (select u.display_name from users u where u.id = n.kept_by)) end as "keptBy", not ${isThere(tx)} as "isAway",
  (select count(*)::int from data_notes o where o.org_id = n.org_id and o.connection_id = n.connection_id and o.state = 'kept' and o.id <> n.id
    and lower(coalesce(o.term, o.schema_name || '.' || o.table_name)) = ${subject(tx)} and (o.term is null) = (n.term is null)) as others,
  n.version, n.created_at as "createdAt", n.updated_at as "updatedAt"`

/** `seesAll`: also the notes on tables that may not be seen, for whoever looks after the connection. */
export interface NotePage {
  seesAll: boolean
  query?: string
  state?: DataNoteState
  schema?: string
  table?: string
  after?: { subject: string; id: string }
  limit: number
}
const like = (word: string): string => `%${word.replace(/[\\%_]/g, '\\$&')}%`

/** By what they are about, so that all notes on the same thing stand together. */
export async function pageOfNotes(tx: OrgTx, connectionId: string, { seesAll, query, state, schema, table, after, limit }: NotePage): Promise<Array<NoteRow & { subject: string }>> {
  const words = (query ?? '').split(/\s+/).filter(Boolean).slice(0, 10).map(like)
  const rows = await tx.named('data.notes_page')<NoteRow & { subject: string }>`
    select ${COLUMNS(tx)}, ${subject(tx)} as subject from data_notes n
    where n.org_id = ${tx.orgId} and n.connection_id = ${connectionId} and (${seesAll} or ${isThere(tx)}) and (${state ?? null}::text is null or n.state = ${state ?? null}::text)
      and (${schema ?? null}::text is null or n.schema_name = ${schema ?? null}::text) and (${table ?? null}::text is null or n.table_name = ${table ?? null}::text)
      and (coalesce(n.term, n.schema_name || '.' || n.table_name) || ' ' || n.note || ' ' || coalesce((select u.display_name from users u where u.id = n.person_id), '')) ilike all (${textArray(words)}::text[])
      and (${after?.subject ?? null}::text is null or (${subject(tx)}, n.id) > (${after?.subject ?? null}::text, ${after?.id ?? null}::uuid))
    order by ${subject(tx)}, n.id limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

export async function countNotes(tx: OrgTx, connectionId: string, seesAll: boolean): Promise<Record<DataNoteState, number>> {
  const [row] = await tx.named('data.notes_count')<{ kept: number; proposed: number }>`
    select count(*) filter (where n.state = 'kept')::int as kept, count(*) filter (where n.state = 'proposed')::int as proposed from data_notes n
    where n.org_id = ${tx.orgId} and n.connection_id = ${connectionId} and (${seesAll} or ${isThere(tx)})`
  return { ...row! }
}

export async function noteById(tx: OrgTx, connectionId: string, id: string, o: { lock?: boolean } = {}): Promise<NoteRow | null> {
  if (o.lock) await tx.named('data.note_lock')`select 1 from data_notes where org_id = ${tx.orgId} and connection_id = ${connectionId} and id = ${id} for update`
  const [row] = await tx.named('data.note')<NoteRow>`select ${COLUMNS(tx)} from data_notes n where n.org_id = ${tx.orgId} and n.connection_id = ${connectionId} and n.id = ${id}`
  return row ? { ...row } : null
}

export interface NewNote {
  id: string
  connectionId: string
  about: DataNoteAbout
  note: string
  state: DataNoteState
  personId: string
  workspaceId?: string
  sessionId?: string
  at: Date
}
export async function insertNote(tx: OrgTx, { id, connectionId, about, note, state, personId, workspaceId, sessionId, at }: NewNote): Promise<void> {
  const { schema, table, term } = partsOf(about)
  await tx.named('data.note_in')`
    insert into data_notes (org_id, id, connection_id, schema_name, table_name, term, note, state, person_id, is_from_agent, workspace_id, session_id, created_at, updated_at)
    values (${tx.orgId}, ${id}, ${connectionId}, ${schema}, ${table}, ${term}, ${note}, ${state}, ${personId}, ${workspaceId !== undefined}, ${workspaceId ?? null}, ${sessionId ?? null}, ${at}, ${at})`
}

export async function updateNote(tx: OrgTx, id: string, to: { about: DataNoteAbout; note: string; state: DataNoteState; keptBy: string | null; at: Date }): Promise<void> {
  const { schema, table, term } = partsOf(to.about)
  await tx.named('data.note_update')`
    update data_notes set schema_name = ${schema}, table_name = ${table}, term = ${term}, note = ${to.note}, state = ${to.state}, kept_by = ${to.keptBy}, version = version + 1, updated_at = ${to.at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export const deleteNote = (tx: OrgTx, id: string) => tx.named('data.note_out')`delete from data_notes where org_id = ${tx.orgId} and id = ${id}`

/** The same words about the same thing, kept or proposed: they are not proposed once more. */
export async function sameNote(tx: OrgTx, connectionId: string, about: DataNoteAbout, note: string): Promise<{ id: string; state: DataNoteState } | null> {
  const { schema, table, term } = partsOf(about)
  const [row] = await tx.named('data.note_same')<{ id: string; state: DataNoteState }>`
    select id, state from data_notes where org_id = ${tx.orgId} and connection_id = ${connectionId} and lower(note) = lower(${note})
      and lower(term) is not distinct from lower(${term}::text) and schema_name is not distinct from ${schema}::text and table_name is not distinct from ${table}::text
    order by state, id limit 1`
  return row ? { ...row } : null
}

export interface KeptNote extends DataNoteParts {
  id: string
  note: string
  person: string | null
  at: Date
  /** CMP-6: it stands in the company map, as this entry (`word/active-customer`), for which `person` is responsible. */
  entry?: string
  /** What a word of the map stands for (`thing customer`): "customer" and "Kunde" say the same. */
  stands?: string
  /** The notes that it is given for, by their ids. */
  of?: string[]
  /** Somebody wrote something else about the same, and its text says so. */
  isDisputed?: true
  /** Of the company map: one source of each of these lists has to answer, by their keys there. */
  needs?: readonly (readonly string[])[]
  /** CMP-8: it was approved and gives no answer now. This is why, and its text says it too. */
  stopped?: string
}
interface DataNoteParts {
  schema: string | null
  table: string | null
  term: string | null
  /** Other words for the same. */
  also?: readonly string[]
  /** It is not about this database: about the whole company, or about another source that the person may ask. */
  scope?: 'company' | 'elsewhere' | undefined
}
/** What people have kept about the tables that may be asked and about words. A proposed note is given to nobody's agent. */
export async function keptNotes(tx: OrgTx, connectionId: string): Promise<KeptNote[]> {
  const rows = await tx.named('data.notes_kept')<KeptNote>`
    select n.id, n.schema_name as schema, n.table_name as "table", n.term, n.note, (select u.display_name from users u where u.id = case when n.kept_by is null then n.person_id else n.kept_by end) as person, n.updated_at as at from data_notes n
    where n.org_id = ${tx.orgId} and n.connection_id = ${connectionId} and n.state = 'kept' and ${isThere(tx)} order by n.updated_at desc, n.id desc`
  return rows.map((row) => ({ ...row }))
}

// ── which notes fit ─────────────────────────────────────────────────────────

const holds = (words: readonly string[], word: string): boolean => words.some((one) => isSameWord(one, word))

/**
 * Whether a note belongs to a question. A word does when all of its parts are in the question, in any order: "how many customers are active" is about "active
 * customer". A table does when the question is asked of it, or when a word of its name is in the question, so "never use orders_old" comes to a question about orders.
 */
export function fits({ schema, table, term, also = [] }: DataNoteParts, { words, tables }: { words: readonly string[]; tables: readonly DataTableName[] }): boolean {
  if (term !== null) {
    return [term, ...also].some((one) => { const parts = wordsOf(one); return parts.length > 0 && parts.every((part) => holds(words, part)) })
  }
  if (tables.some((one) => one.schema === schema && one.name === table)) return true
  const parts = wordsOf(table!)
  return parts.some((part) => (part.length >= 4 || parts.length === 1) && holds(words, part))
}

/** More words of the whole company than these are given only to a question that has them. */
const FEW = 20
/**
 * The notes for a question, those that fit first. The others follow as long as there is room: a question may name the same thing with another word, or in another language. What the company map
 * says about the whole company comes last of these, and only when it is little; what it says about another source comes only when it fits.
 */
export function notesFor<T extends DataNoteParts>(notes: readonly T[], { question = '', tables = [], words = wordsOf(question), most = Number.POSITIVE_INFINITY }: { question?: string; words?: readonly string[]; tables?: readonly DataTableName[]; most?: number }): Array<T & { fits: boolean }> {
  const marked = notes.map((note) => ({ ...note, fits: fits(note, { words, tables }) }))
  const others = marked.filter((note) => !note.fits)
  const isFew = notes.filter(({ scope }) => scope === 'company').length <= FEW
  return [...marked.filter((note) => note.fits), ...others.filter(({ scope }) => scope === undefined), ...others.filter(({ scope }) => isFew && scope === 'company')].slice(0, most)
}
