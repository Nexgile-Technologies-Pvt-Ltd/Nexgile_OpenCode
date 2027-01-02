/**
 * CMP-6 (#2438): the notes on databases and the terms of Specs beside the company map, and what became of each (migration 0807_company_map_notes.sql says what the rows mean).
 *
 * Nothing of a note or a term is copied: every statement here reads them where they stand. Who sees which one goes by the rules of its own place, in the statement itself: a note by its
 * database and its table, a term by its project. An entry that somebody may not see is not there for them, so what became of their note says nothing of it.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { CompanyMapKey, CompanyMapKind, CompanyNoteReason, CompanyNoteState } from '@nexgile/platform-client'
import { isOpenOrg } from '../../authz/halted.ts'
import type { Standing } from '../../authz/policy.ts'
import { isOpenFor } from '../../data-connections/store.ts'
import { textArray } from '../../modules/directory/store.ts'
import { wholeProjectCondition } from '../../specs/authz.ts'
import { uuidList } from '../../studio/lists.ts'
import { askerOf, asksSources, isVisible, tableOf, type OpenSources, type Viewer } from '../access.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

export type From = 'note' | 'term'
export type Became = 'entry' | 'differs' | 'chosen' | 'own' | 'none'

/** Its table is among those that may be asked (data-connections/notes.ts). */
const isTableThere = (tx: OrgTx): SqlFragment => tx.fragment`
  (n.term is not null or exists (select 1 from data_tables d where d.org_id = n.org_id and d.connection_id = n.connection_id and d.schema_name = n.schema_name and d.name = n.table_name and d.state in ('seen', 'own_rows')))`
/** A project that everybody of the organisation may read: what a program reads for everybody comes from no other. */
const isProjectOpen = (tx: OrgTx): SqlFragment => tx.fragment`(t.project_id is null or exists (select 1 from spec_projects o where o.org_id = t.org_id and o.id = t.project_id and o.visibility = 'organisation' and o.kind not in ('org_knowledge', 'private') and o.archived_at is null))`
const person = (tx: OrgTx, id: SqlFragment): SqlFragment => tx.fragment`case when ${id} is null then null else jsonb_build_object('id', ${id}, 'name', (select u.display_name from users u where u.id = ${id})) end`

/** Why a program does not read it now, or null: it does. */
const whyNotNote = (tx: OrgTx): SqlFragment => tx.fragment`case when n.state <> 'kept' then 'not_kept' when not ${isTableThere(tx)} then 'hidden' end`
const whyNotTerm = (tx: OrgTx): SqlFragment => tx.fragment`case when t.state <> 'agreed' then 'not_agreed' when not ${isProjectOpen(tx)} then 'private' end`

/** The columns of both, so that the rest of a statement needs not know which of the two it has. `m`: what became of it, `e`: the entry that it belongs to. */
const ofNotes = (tx: OrgTx): SqlFragment => tx.fragment`
  'note'::text as "from", n.id, n.version as "saidVersion", n.term as word, n.schema_name as schema, n.table_name as "table", n.note as text, '[]'::jsonb as also, '[]'::jsonb as avoid, null::text as language,
  coalesce(n.kept_by, n.person_id) as "writerId", null::uuid as "ownerId", n.updated_at as "saidAt", n.connection_id as "placeId", null::text as "placeKey", ${whyNotNote(tx)} as "whyNot"`
const ofTerms = (tx: OrgTx): SqlFragment => tx.fragment`
  'term'::text as "from", t.id, t.revision as "saidVersion", t.term as word, null::text as schema, null::text as "table", t.meaning as text, to_jsonb(t.allowed) as also, to_jsonb(t.avoid) as avoid, t.language,
  coalesce(t.updated_by, t.created_by) as "writerId", t.owner_user_id as "ownerId", t.updated_at as "saidAt", t.project_id as "placeId", (select o.key from spec_projects o where o.org_id = t.org_id and o.id = t.project_id) as "placeKey", ${whyNotTerm(tx)} as "whyNot"`
const notesWith = (tx: OrgTx): SqlFragment => tx.fragment`data_notes n left join company_map_notes m on m.org_id = n.org_id and m.note_id = n.id`
const termsWith = (tx: OrgTx): SqlFragment => tx.fragment`spec_terms t left join company_map_notes m on m.term_id = t.id`
const ofRow = (tx: OrgTx): SqlFragment => tx.fragment`
  m.id as "rowId", m.became, m.reason, m.kind, m.entry_id as "entryId", m.place, m.differs_by as by, m.read_version as "readVersion", m.entry_digest as "entryDigest", m.by_model as "byModel", m.read_at as "readAt",
  m.decided_by as "decidedBy", m.decided_at as "decidedAt", m.asked_by as "askedBy", m.asked_at as "askedAt", m.version`

interface Said {
  from: From
  id: string
  /** The version of a note, the revision of a term. */
  saidVersion: number
  /** What it is about: a word, or a table. */
  word: string | null
  schema: string | null
  table: string | null
  text: string
  also: string[]
  avoid: string[]
  language: string | null
  writerId: string | null
  ownerId: string | null
  saidAt: Date
  /** Its database or its project. Null: a term of the organisation. */
  placeId: string | null
  placeKey: string | null
}
interface OfRow {
  rowId: string | null
  became: Became | null
  kind: CompanyMapKind | null
  entryId: string | null
  place: string | null
  by: string | null
  readVersion: number | null
  entryDigest: string | null
  byModel: string | null
  readAt: Date | null
  decidedBy: string | null
  decidedAt: Date | null
  askedBy: string | null
  askedAt: Date | null
  version: number | null
}

// ── for the program ─────────────────────────────────────────────────────────

/** One that is to be read. */
export interface DueRow extends Said, OfRow {
  /** Of a note: the key that the map has for its database. Null: that one is in no list of sources yet, and the note waits for it. */
  sourceKey: string | null
  /** The digest of the entry that it belongs to, as that says it now: of the text that counts, or of the draft while nothing counts. Null: it belongs to none, or that one is out. */
  nowDigest: string | null
}

/** What an entry says for everybody: while a change waits beside what counts, the text that counts. So nobody settles a contradiction by writing a draft that somebody has to approve first. */
const digestNow = (tx: Pick<Tx, 'fragment'>): SqlFragment => tx.fragment`case when e.counts and e.state <> 'approved'
  then (select c.digest from company_map_texts c where c.org_id = e.org_id and c.kind = e.kind and c.entry_id = e.entry_id and c.to_version is null) else e.digest end`
/** Nobody compared the two. After a day it is tried again, because a model may be there by then. */
const AGAIN_AFTER = '1 day'
/** It was never read, it was changed since, or its entry says something else than when the two were compared. */
const isDue = (tx: Pick<Tx, 'fragment'>, version: SqlFragment, at: Date): SqlFragment => tx.fragment`
  (m.id is null or m.read_version <> ${version}
    or (m.became in ('differs', 'chosen') and e.state is not null and e.state <> 'removed' and (case when m.became = 'chosen' then e.state = 'approved' else m.entry_digest is distinct from ${digestNow(tx)} end))
    or (m.became = 'differs' and m.differs_by is null and m.by_model is null and m.read_at < ${at}::timestamptz - ${AGAIN_AFTER}::interval))`
const entryOf = (tx: Pick<Tx, 'fragment'>): SqlFragment => tx.fragment`join company_map_entries e on e.org_id = m.org_id and e.kind = m.kind and e.entry_id = m.entry_id`
const sourceKeyOfNote = (tx: OrgTx): SqlFragment => tx.fragment`(select k.key from company_source_ways w join company_source_keys k on k.org_id = w.org_id and k.source_id = w.source_id where w.org_id = n.org_id and w.connection_id = n.connection_id)`

/** What is to be read now, the oldest first, so that of two that say something else the one that was there first becomes the entry. */
export async function dueSayings(tx: OrgTx, { at, limit, among }: { at: Date; limit: number; among?: readonly string[] }): Promise<DueRow[]> {
  const only = (id: SqlFragment): SqlFragment => (among ? tx.fragment`${id} = any(${uuidList(tx, among)})` : tx.fragment`true`)
  const rows = await tx.named('company_notes.due')<DueRow>`
    select * from (
      select ${ofNotes(tx)}, ${ofRow(tx)}, ${sourceKeyOfNote(tx)} as "sourceKey", case when e.state <> 'removed' then ${digestNow(tx)} end as "nowDigest", n.created_at as "madeAt"
      from ${notesWith(tx)} left ${entryOf(tx)} where n.org_id = ${tx.orgId} and ${only(tx.fragment`n.id`)} and ${whyNotNote(tx)} is null and ${sourceKeyOfNote(tx)} is not null and ${isDue(tx, tx.fragment`n.version`, at)}
      union all
      select ${ofTerms(tx)}, ${ofRow(tx)}, null, case when e.state <> 'removed' then ${digestNow(tx)} end, t.created_at
      from ${termsWith(tx)} left ${entryOf(tx)} where t.org_id = ${tx.orgId} and ${only(tx.fragment`t.id`)} and ${whyNotTerm(tx)} is null and ${isDue(tx, tx.fragment`t.revision`, at)}
    ) s order by s."madeAt", s.id limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

/** The organisations in which something is to be read. */
export async function organisationsToRead(tx: Tx, at: Date): Promise<string[]> {
  const rows = await tx.named('company_notes.orgs')<{ id: string }>`
    select id from (
      select n.org_id as id from data_notes n left join company_map_notes m on m.org_id = n.org_id and m.note_id = n.id left ${entryOf(tx)}
      where n.state = 'kept' and ${isDue(tx, tx.fragment`n.version`, at)} and exists (select 1 from company_source_ways w where w.org_id = n.org_id and w.connection_id = n.connection_id)
        and (n.term is not null or exists (select 1 from data_tables d where d.org_id = n.org_id and d.connection_id = n.connection_id and d.schema_name = n.schema_name and d.name = n.table_name and d.state in ('seen', 'own_rows')))
      union
      select t.org_id from spec_terms t left join company_map_notes m on m.term_id = t.id left ${entryOf(tx)}
      where t.state = 'agreed' and ${isDue(tx, tx.fragment`t.revision`, at)}
        and (t.project_id is null or exists (select 1 from spec_projects o where o.org_id = t.org_id and o.id = t.project_id and o.visibility = 'organisation' and o.kind not in ('org_knowledge', 'private') and o.archived_at is null))
    ) due where ${isOpenOrg(tx, tx.fragment`due.id`)} order by id`
  return rows.map(({ id }) => id)
}

/** Whether a job of this kind waits or runs for the organisation. */
export async function isOnItsWay(tx: OrgTx, kind: string): Promise<boolean> {
  return (await tx.named('company_notes.on_its_way')`select 1 from jobs where org_id = ${tx.orgId} and kind = ${kind} and status in ('queued', 'running') limit 1`).length > 0
}
/** Which of these people are still here. */
export async function membersAmong(tx: OrgTx, ids: readonly string[]): Promise<Set<string>> {
  const rows = ids.length === 0 ? [] : await tx.named('company_notes.members')<{ id: string }>`select user_id as id from memberships where org_id = ${tx.orgId} and user_id = any(${uuidList(tx, ids)})`
  return new Set(rows.map(({ id }) => id))
}
export async function takenPlaces(tx: OrgTx): Promise<Set<string>> {
  return new Set((await tx.named('company_notes.places')<{ place: string }>`select place from company_map_notes where org_id = ${tx.orgId}`).map(({ place }) => place))
}

export interface NewRow extends Pick<Said, 'from' | 'id' | 'saidVersion'> {
  rowId: string | null
  became: Became
  reason: CompanyNoteReason | null
  key: CompanyMapKey | null
  place: string
  by: string | null
  entryDigest: string | null
  byModel: string | null
  /** What somebody decided or asked about it before does not hold for other words. */
  isNews: boolean
}
/** `decidedBy`: a person said so, and no program read it (USE-5). */
export async function keepRead(tx: OrgTx, rows: readonly NewRow[], at: Date, decidedBy: string | null = null): Promise<void> {
  if (rows.length === 0) return
  const given = rows.map(({ from, id, saidVersion, rowId, key, ...row }) => ({
    ...row, id: rowId ?? Bun.randomUUIDv7(), note: from === 'note' ? id : null, term: from === 'term' ? id : null, kind: key?.kind ?? null, entry: key?.id ?? null, read: saidVersion,
  }))
  await tx.named('company_notes.keep')`
    insert into company_map_notes as m (org_id, id, note_id, term_id, became, reason, kind, entry_id, place, differs_by, read_version, entry_digest, by_model, read_at)
    select ${tx.orgId}::uuid, x.id, x.note, x.term, x.became, x.reason, x.kind, x.entry, x.place, x.by, x.read, x."entryDigest", x."byModel", ${at}::timestamptz
    from jsonb_to_recordset(${JSON.stringify(given)}::text::jsonb) as x(id uuid, note uuid, term uuid, became text, reason text, kind text, entry text, place text, by text, read int, "entryDigest" text, "byModel" text)
    on conflict (org_id, id) do update set became = excluded.became, reason = excluded.reason, kind = excluded.kind, entry_id = excluded.entry_id, place = excluded.place, differs_by = excluded.differs_by,
      read_version = excluded.read_version, entry_digest = excluded.entry_digest, by_model = excluded.by_model, read_at = excluded.read_at, version = m.version + 1`
  const news = rows.filter(({ rowId, isNews }) => rowId !== null && isNews).map(({ rowId }) => rowId!)
  if (news.length > 0) await tx.named('company_notes.forget')`update company_map_notes set decided_by = null, decided_at = null, asked_by = null, asked_at = null where org_id = ${tx.orgId} and id = any(${uuidList(tx, news)})`
  if (decidedBy !== null) await tx.named('company_notes.decided')`update company_map_notes set decided_by = ${decidedBy}, decided_at = ${at} where org_id = ${tx.orgId} and id = any(${uuidList(tx, given.map(({ id }) => id))})`
}

// ── for a person ────────────────────────────────────────────────────────────

/** One as somebody sees it. */
export interface SeenRow extends Said, OfRow {
  state: CompanyNoteState
  why: CompanyNoteReason | null
  /** What is known of it as it is written now. Null: no program has read it, or not since it or its entry was changed. */
  known: Exclude<CompanyNoteState, 'none' | 'unread'> | 'out' | 'closed' | null
  placeName: string | null
  writer: { id: string; name: string | null } | null
  rank: number
  subject: string
}
export interface Seer {
  viewer: Viewer & { standing: Standing }
  open: OpenSources
}
export interface SaidFilter {
  state?: CompanyNoteState
  entry?: CompanyMapKey
  query?: string
  /** One of them, by the id of its row. */
  row?: string
}
export interface SaidPlace { rank: number; subject: string; id: string }

/** What is to be decided comes first. */
const RANKS = { differs: 0, proposed: 1, own: 2, taken_over: 3, none: 4, unread: 5 } as const satisfies Record<CompanyNoteState, number>

/** Every note and every term that this person may read, with what became of it as far as they may see that. */
const seen = (tx: OrgTx, { viewer, open }: Seer): SqlFragment => {
  const asker = askerOf(viewer)
  // a note is for who may ask its database, and whoever may ask none at all reads none, also of one that is open for everybody
  const mayAsk = asker.manages || asksSources(viewer)
  /**
   * What was changed since a program read it is not read yet: what was found, decided and asked about the words before says nothing of the new ones, and of one that is taken over only the rest can change. The
   * same goes for two that said something else when one of them was the entry as it was written before. Where no program reads it any more, it stays like that, with the reason.
   */
  const stateAnd = (version: SqlFragment, whyNot: SqlFragment): SqlFragment => tx.fragment`
    case when m.became is null or m.became = 'none' or (m.read_version <> ${version} and not (m.became = 'entry' and coalesce(e.counts, false))) then null
      when e.state is null or e.state = 'removed' then 'out' when not (${isVisible(tx, open, 'entries', tx.fragment`e.needs`)}) then 'closed'
      when (m.became = 'differs' and m.entry_digest is distinct from ${digestNow(tx)}) or (m.became = 'chosen' and e.state = 'approved' and ${whyNot} is not null) then null
      when m.became = 'entry' then case when e.counts then 'taken_over' else 'proposed' end when m.became = 'chosen' then 'proposed' else m.became end as known`
  return tx.fragment`(
    select s.*, case when s.known in ('out', 'closed') then 'none' when s.known is not null then s.known when s."whyNot" is not null or (s.became = 'none' and s."readVersion" = s."saidVersion") then 'none' else 'unread' end as state,
      case when s.known = 'out' then 'turned_down' when s.known is not null then null else coalesce(s."whyNot", case when s."readVersion" = s."saidVersion" then s.reason end) end as why, coalesce(s.word, s.schema || '.' || s."table") as about
    from (
      select ${ofNotes(tx)}, ${ofRow(tx)}, c.name as "placeName", ${stateAnd(tx.fragment`n.version`, whyNotNote(tx))} from ${notesWith(tx)} join data_connections c on c.org_id = n.org_id and c.id = n.connection_id left ${entryOf(tx)}
      where n.org_id = ${tx.orgId} and ${mayAsk} and ${isOpenFor(tx, asker)} and (${asker.manages} or ${isTableThere(tx)})
      union all
      select ${ofTerms(tx)}, ${ofRow(tx)}, p.name, ${stateAnd(tx.fragment`t.revision`, whyNotTerm(tx))} from ${termsWith(tx)} left join spec_projects p on p.org_id = t.org_id and p.id = t.project_id
        left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${viewer.userId}::uuid left ${entryOf(tx)}
      where t.org_id = ${tx.orgId} and (t.project_id is null or (p.archived_at is null and ${wholeProjectCondition(tx, viewer.standing)}))
    ) s)`
}
const rankOf = (tx: OrgTx): SqlFragment => tx.fragment`(${JSON.stringify(RANKS)}::text::jsonb ->> s.state)::int`
const matches = (tx: OrgTx, { state, entry, query, row }: SaidFilter): SqlFragment => tx.fragment`
  (${state ?? null}::text is null or s.state = ${state ?? null}::text) and (${row ?? null}::uuid is null or s."rowId" = ${row ?? null}::uuid)
  and (${entry?.id ?? null}::text is null or (s.state in ('proposed', 'taken_over', 'differs', 'own') and s.kind = ${entry?.kind ?? null}::text and s."entryId" = ${entry?.id ?? null}::text))
  and ${holdsWords(tx, tx.fragment`concat_ws(' ', s.about, s.text, s."placeName")`, query)}`

export async function pageOfSaid(tx: OrgTx, seer: Seer, filter: SaidFilter, { after, limit }: { after: SaidPlace | null; limit: number }): Promise<SeenRow[]> {
  const rows = await tx.named('company_notes.page')<SeenRow>`
    select s.*, ${person(tx, tx.fragment`s."writerId"`)} as writer, ${rankOf(tx)} as rank, lower(s.about) as subject from ${seen(tx, seer)} s
    where ${matches(tx, filter)} and (${after?.id ?? null}::uuid is null or (${rankOf(tx)}, lower(s.about), s.id) > (${after?.rank ?? null}::int, ${after?.subject ?? null}::text, ${after?.id ?? null}::uuid))
    order by ${rankOf(tx)}, lower(s.about), s.id limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
export async function countSaid(tx: OrgTx, seer: Seer, filter: Omit<SaidFilter, 'state'>): Promise<Record<CompanyNoteState, number>> {
  const rows = await tx.named('company_notes.count')<{ state: CompanyNoteState; n: number }>`select s.state, count(*)::int as n from ${seen(tx, seer)} s where ${matches(tx, filter)} group by 1`
  const counted = { differs: 0, proposed: 0, own: 0, taken_over: 0, none: 0, unread: 0 }
  for (const { state, n } of rows) counted[state] = n
  return counted
}
/** By the id of its row, held for a decision. Null: it is not there, or not for them. */
export async function saidById(tx: OrgTx, seer: Seer, id: string): Promise<SeenRow | null> {
  await tx.named('company_notes.lock')`select 1 from company_map_notes where org_id = ${tx.orgId} and id = ${id} for update`
  return (await pageOfSaid(tx, seer, { row: id }, { after: null, limit: 1 }))[0] ?? null
}

export async function decideRow(tx: OrgTx, id: string, { became, entryDigest, by, at }: { became: 'entry' | 'chosen' | 'own'; entryDigest: string | null; by: string; at: Date }): Promise<void> {
  await tx.named('company_notes.decide')`
    update company_map_notes set became = ${became}, entry_digest = coalesce(${entryDigest}::text, entry_digest), decided_by = ${by}, decided_at = ${at}, version = version + 1 where org_id = ${tx.orgId} and id = ${id}`
}
export async function askedAbout(tx: OrgTx, id: string, { by, at }: { by: string; at: Date }): Promise<void> {
  await tx.named('company_notes.asked')`update company_map_notes set asked_by = ${by}, asked_at = ${at}, version = version + 1 where org_id = ${tx.orgId} and id = ${id}`
}

// ── for agents, and for the notes and terms themselves ──────────────────────

/** What became of these, where it is about an entry that this person may see. */
export interface Belongs {
  id: string
  became: Exclude<Became, 'none'>
  kind: CompanyMapKind
  entryId: string
  by: string | null
  isCompared: boolean
  /** Nobody is to go by the entry any more. */
  isOutdated: boolean
}
const belongsOf = async (tx: OrgTx, open: OpenSources, which: SqlFragment, id: SqlFragment): Promise<Map<string, Belongs>> => {
  const rows = await tx.named('company_notes.standing')<Belongs>`
    select ${id} as id, m.became, m.kind, m.entry_id as "entryId", m.differs_by as by, (m.differs_by is not null or m.by_model is not null) as "isCompared", e.state = 'outdated' as "isOutdated"
    from company_map_notes m ${entryOf(tx)} where m.org_id = ${tx.orgId} and ${which} and m.became <> 'none' and e.state <> 'removed' and ${isVisible(tx, open, 'entries', tx.fragment`e.needs`)}`
  return new Map(rows.map((row) => [row.id, { ...row }]))
}
/** By the id of the note. */
export const standingOfNotes = (tx: OrgTx, open: OpenSources, connectionId: string): Promise<Map<string, Belongs>> =>
  belongsOf(tx, open, tx.fragment`m.note_id in (select n.id from data_notes n where n.org_id = ${tx.orgId} and n.connection_id = ${connectionId})`, tx.fragment`m.note_id`)
/** By the id of the term. */
export const standingOfTerms = (tx: OrgTx, open: OpenSources, ids: readonly string[]): Promise<Map<string, Belongs>> =>
  ids.length === 0 ? Promise.resolve(new Map()) : belongsOf(tx, open, tx.fragment`m.term_id = any(${uuidList(tx, ids)})`, tx.fragment`m.term_id`)

export async function sourceKeyOf(tx: OrgTx, connectionId: string): Promise<string | null> {
  const [row] = await tx.named('company_notes.source_key')<{ key: string }>`
    select k.key from company_source_ways w join company_source_keys k on k.org_id = w.org_id and k.source_id = w.source_id where w.org_id = ${tx.orgId} and w.connection_id = ${connectionId}`
  return row?.key ?? null
}
/** Which of these tables (`sales.orders`) an agent may hear of, each with its two names apart. */
export async function tablesSeen(tx: OrgTx, connectionId: string, names: readonly string[]): Promise<Map<string, { schema: string; table: string }>> {
  const rows = names.length === 0 ? [] : await tx.named('company_notes.tables_seen')<{ schema: string; table: string }>`
    select d.schema_name as schema, d.name as "table" from data_tables d where d.org_id = ${tx.orgId} and d.connection_id = ${connectionId} and d.state in ('seen', 'own_rows') and d.schema_name || '.' || d.name = any(${textArray(names)}::text[])`
  return new Map(rows.map(({ schema, table }) => [`${schema}.${table}`, { schema, table }]))
}

export interface WordRow extends CompanyMapKey { title: string; also: string[] | null }
/** The words of the map that somebody sees, without their texts: a word first, then a number, then a thing that is called so. `written`: also those of drafts. */
export async function wordsOfMap(tx: OrgTx, open: OpenSources, written: boolean): Promise<WordRow[]> {
  const table = written ? 'entries' : 'texts'
  const rows = await tx.named('company_notes.words')<WordRow>`
    select x.kind, x.entry_id as id, x.title, x.content->'also' as also from ${tableOf(tx, table)} x
    where x.org_id = ${tx.orgId} and x.kind in ('word', 'number', 'thing') and ${written ? tx.fragment`x.state <> 'removed'` : tx.fragment`x.to_version is null and x.state = 'approved'`} and ${isVisible(tx, open, table, tx.fragment`x.needs`)}
    order by case x.kind when 'word' then 0 when 'number' then 1 else 2 end, x.entry_id`
  return rows.map((row) => ({ ...row }))
}
/** What is kept of a term, whoever may see it: the caller has asked whether the person may change the term (USE-5). */
export async function rowOfTerm(tx: OrgTx, termId: string): Promise<{ id: string; place: string } | null> {
  const [row] = await tx.named('company_notes.row_of_term')<{ id: string; place: string }>`select id, place from company_map_notes where org_id = ${tx.orgId} and term_id = ${termId} for update`
  return row ? { ...row } : null
}
