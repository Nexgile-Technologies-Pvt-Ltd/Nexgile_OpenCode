/**
 * The company map in the database (CMP-1; migration 0775_company_map.sql says what each column is for). The rules are in service.ts and in `@nexgile/agent-ontology/entry`, who
 * sees what in access.ts. Every function runs in the caller's organisation transaction.
 *
 * Whoever writes holds the row of the map (`lockMap`), so two writes come one after the other, and `changed` counts them in that order.
 *
 * What counts is in `company_map_texts`, and only `countFrom` puts a text there. Whoever gives an answer, or something to an agent, reads it with `counting.ts`.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { aloneBecause, canonicalText, contentTextOrNull, keepsOf, meaningText, proposedContent, reviewRank, riskOf, textDigest, type Approved, type EntryContent, type MapEntry, type RemovedEntry } from '@nexgile/agent-ontology/entry'
import {
  COMPANY_MAP_OWNER_GONE as GONE, COMPANY_MAP_STATES, type CompanyMapDecision, type CompanyMapDecisionKind, type CompanyMapItem, type CompanyMapKey, type CompanyMapKind, type CompanyMapState, type CompanyMapVersionMark, type StudioMapAlone, type StudioMapRisk,
} from '@nexgile/platform-client'
import { textList } from '../studio/lists.ts'
import { digestOf } from '../studio/ontology/store.ts'
import { person } from '../studio/projects/store.ts'
import { folded, foldedIn, holdsWords } from '../text-search/looked-for.ts'
import { closedAmong, closedNames, closedNeeds, DATABASE, isOpenName, isVisible, isVisibleHere, isVisibleName, isWhole, seesDrafts, tableOf, type MapTable, type OpenSources, type Viewer } from './access.ts'
import { asNodes, closureOf, isGroup, keyOfName, leansOn, nameOf, namesIn, ownNeeds, partsBehind, sourceNames, tablesBehind, type Node } from './needs.ts'
import { notePapers } from './papers/store.ts'
import { memberName } from './people.ts'
import { newVersion } from './quality/gate-store.ts'

/** An entry as `@nexgile/agent-ontology/entry` has it, with the kinds that go across sources. */
export type CompanyEntry = Omit<MapEntry, 'kind'> & { kind: CompanyMapKind }
/** For the functions of that package, which take every kind alike. */
export const asEntry = (entry: CompanyEntry): MapEntry => entry as MapEntry
export const fromEntry = (entry: MapEntry): CompanyEntry => entry as CompanyEntry

export interface GivenFrom {
  project: string
  writers: readonly string[]
}

/** Everything about an entry beside its content. */
type About = Omit<MapEntry, 'kind' | 'content' | 'state'> & {
  /** Set while the entry is out: who took it out and when, and what a machine found there since. */
  removed?: Pick<RemovedEntry, 'at' | 'by' | 'foundAgain'>
  /** The documents of the sources that are kept here: from the name in `ref` to the file in Knowledge. */
  documents?: Record<string, string>
  /** Everybody who wrote a part of the text since it was approved last, by their ids. None of them approves it. */
  writers?: string[]
  /** Everybody who approved the text that counts, in the order in which they did. */
  approvers?: string[]
  /** Who put in each find that waits beside the entry, by its digest. */
  putBy?: Record<string, string>
  /** From which project of Studio somebody gave it, and everybody who wrote it there: the entry itself, and by its digest each find that waits beside it (CMP-5). */
  from?: GivenFrom
  given?: Record<string, GivenFrom>
  /** Somebody wants it out of the map, and nobody has decided yet. `by`: their id, and null when its file is not in the code any more. */
  leaving?: { by: string | null; at: string; note: string }
  /** What the code of the organisation said about it last (files/kept.ts). */
  inCode?: InCode
}
/** `text`: everything that stands in its file, under `digest` as an entry, and under `waits` while it waits beside another text. `gone`: the code has no such file any more. */
export type InCode = { at: string; content: EntryContent; digest: string; waits: string } | { at: string; gone: true }

/** An entry as it is written now. `entry.state` is what it was before when the entry is out. */
export interface MapRow extends Pick<About, 'removed' | 'documents' | 'writers' | 'approvers' | 'putBy' | 'from' | 'given' | 'leaving' | 'inCode'> {
  entry: CompanyEntry
  area: string | null
  revision: number
  digest: string
  /** The revision at which somebody last changed what the entry says: approvals from before do not count. */
  countsFrom: number
  needs: readonly string[]
  sources: readonly string[]
  /** It counts as it is written, and a change waits beside it that this person may see. Without a person: any. */
  proposed: boolean
  updatedAt: Date
}

/** A text that counts, or that counted and is outdated. */
export interface TextRow extends Pick<About, 'documents'> {
  kind: CompanyMapKind
  content: EntryContent
  state: 'approved' | 'outdated'
  approved: Approved
  /** Everybody who wrote it, and everybody who approved it. */
  writers: readonly string[]
  approvers: readonly string[]
  checks?: MapEntry['checks']
  outdated?: MapEntry['outdated']
  area: string | null
  fromVersion: number
  revision: number
  digest: string
  needs: readonly string[]
  sources: readonly string[]
  updatedAt: Date
}

export const stateOf = (row: Pick<MapRow, 'entry' | 'removed'>): CompanyMapState => (row.removed ? 'removed' : row.entry.state)
/** An approved text of it is in use, whatever is written now. */
export const countsNow = ({ entry, removed }: Pick<MapRow, 'entry' | 'removed'>): boolean => !removed && (entry.state === 'approved' || entry.inUse !== undefined)
export const keyOfRow = ({ entry }: Pick<MapRow, 'entry'>): CompanyMapKey => ({ kind: entry.kind, id: entry.content.id })

const clip = (text: string, characters: number): string => {
  const plain = text.toWellFormed().replaceAll('\0', '')
  return [...plain].length <= characters ? plain : [...plain].slice(0, characters).join('')
}
export const titleOf = ({ title, id }: EntryContent): string => clip(typeof title === 'string' ? title : '', 400).trim() || id

/** How a search reads a text: small letters, and one way to write each of them. */
const plainWords = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ')
/** What a search looks in: the name, the id, the description, and every other word that people say for it. */
export function wordsOf(content: EntryContent): string {
  const also = [content.also, content.other_words, content.words, isGroup(content.questions) ? content.questions.also : undefined].flatMap((list) => (Array.isArray(list) ? list.filter((word) => typeof word === 'string') : []))
  return clip(plainWords([content.title, content.id, ...also, content.description].filter((part) => typeof part === 'string').join('\n')), 8_000)
}

// ── the map of an organisation ───────────────────────────────────────────────

export interface MapHead {
  version: number
  /** When it was made. Null while nothing has counted yet. */
  versionAt: Date | null
  /** The number of the last write. */
  changes: number
  peopleForFinal: number
  /** Other AI tools are let in (USE-8). */
  otherTools: boolean
}

const headColumns = (tx: OrgTx) => tx.fragment`version, version_at as "versionAt", changes::float8 as changes, people_for_final as "peopleForFinal", other_tools as "otherTools"`

/** Holds the map until the end of the transaction. The first write makes its row. */
export async function lockMap(tx: OrgTx): Promise<MapHead> {
  await tx.named('company_map.begin')`insert into company_maps (org_id) values (${tx.orgId}) on conflict do nothing`
  const [head] = await tx.named('company_map.lock')<MapHead>`select ${headColumns(tx)} from company_maps where org_id = ${tx.orgId} for update`
  return head!
}

export async function readHead(tx: OrgTx): Promise<MapHead> {
  const [head] = await tx.named('company_map.head')<MapHead>`select ${headColumns(tx)} from company_maps where org_id = ${tx.orgId}`
  return head ?? { version: 0, versionAt: null, changes: 0, peopleForFinal: 2, otherTools: true }
}

export async function setSettings(tx: OrgTx, { peopleForFinal, otherTools }: Pick<MapHead, 'peopleForFinal' | 'otherTools'>): Promise<void> {
  await tx.named('company_map.settings')`update company_maps set people_for_final = ${peopleForFinal}, other_tools = ${otherTools} where org_id = ${tx.orgId}`
}

/** One write of the map: its number, and the version that it makes when something counts that did not before, or not any more. */
export interface Write {
  at: Date
  changed: number
  version: number
  /** Something changed about what counts. */
  isVersion: boolean
}
/** A version is named by its moment, so the next one is made a millisecond later at least, also when the clock of this server is behind that of another one. */
export const beginWrite = (head: MapHead, now: number): Write => ({ at: new Date(Math.max(now, (head.versionAt?.getTime() ?? 0) + 1)), changed: head.changes + 1, version: head.version + 1, isVersion: false })

/** After the last row of a write. `by`: who decided, `decision`: what, `entries`: about how many. */
export async function endWrite(tx: OrgTx, write: Write, { by, decision, entries, note }: { by: string | null; decision: string; entries: number; note: string }): Promise<number | null> {
  await tx.named('company_map.wrote')`update company_maps set changes = ${write.changed}, version = ${write.isVersion ? write.version : tx.fragment`version`}, version_at = ${write.isVersion ? write.at : tx.fragment`version_at`} where org_id = ${tx.orgId}`
  await tx.named('company_map.tell')`select pg_notify('company_map_changed', ${tx.orgId})`
  if (!write.isVersion) return null
  await tx.named('company_map.new_version')`
    insert into company_map_versions (org_id, version, decision, made_by, made_at, entries, note) values (${tx.orgId}, ${write.version}, ${decision}, ${by}, ${write.at}, ${entries}, ${note})`
  const [said] = await tx.named('company_map.says_new')<{ isNew: boolean }>`select exists (select 1 from company_map_texts where org_id = ${tx.orgId} and from_version = ${write.version} and state = 'approved') as "isNew"`
  await newVersion(tx, { version: write.version, at: write.at, by, saysNew: said!.isNew })
  return write.version
}

/**
 * The version that answers come out of (PRV-2, quality/gate.ts): the newest one, or the one before it while that waits to be measured, or came out worse. `waits`: a newer one is there. Whoever gives
 * an answer takes this one, and whoever shows the map or writes in it takes `readHead`.
 */
export async function headThatCounts(tx: OrgTx): Promise<Pick<MapHead, 'version' | 'versionAt'> & { waits: boolean }> {
  const [head] = await tx.named('company_map.head_that_counts')<{ version: number; versionAt: Date | null; waits: boolean }>`
    select case when g.org_id is null then m.version else g.counts_version end as version, case when g.org_id is null then m.version_at else v.made_at end as "versionAt", g.org_id is not null as waits
    from company_maps m left join company_map_gates g on g.org_id = m.org_id and g.counts_version < m.version left join company_map_versions v on v.org_id = m.org_id and v.version = g.counts_version where m.org_id = ${tx.orgId}`
  return head ? { ...head } : { version: 0, versionAt: null, waits: false }
}

/** A version as somebody gets it. Its number only for who sees all of them: for anybody else the gaps would say how often something changed that is not for them. */
export const markOf = (open: OpenSources, { version, at }: { version: number; at: Date }): CompanyMapVersionMark => ({ at: at.toISOString(), number: open.all ? version : null })

/** The last version, up to that of `head`, in which something changed that this person may see. */
export async function seenVersion(tx: OrgTx, open: OpenSources, head: Pick<MapHead, 'version' | 'versionAt'>): Promise<CompanyMapVersionMark | null> {
  if (head.versionAt === null) return null
  if (open.all) return markOf(open, { version: head.version, at: head.versionAt })
  const last = (column: SqlFragment) => tx.fragment`(
    select ${column} from company_map_texts x where x.org_id = ${tx.orgId} and ${column} <= ${head.version} and not (x.needs && (select needs from closed)) order by ${column} desc limit 1)`
  const [row] = await tx.named('company_map.seen_version')<{ version: number; at: Date }>`
    with closed as materialized (select ${closedNeeds(tx, open, 'texts')} as needs)
    select v.version, v.made_at as at from company_map_versions v where v.org_id = ${tx.orgId} and v.version = greatest(${last(tx.fragment`x.from_version`)}, ${last(tx.fragment`x.to_version`)})`
  return row ? markOf(open, row) : null
}

// ── entries ──────────────────────────────────────────────────────────────────

interface EntryRow {
  kind: CompanyMapKind
  state: CompanyMapState
  revision: number
  content: string
  digest: string
  about: string
  area: string | null
  countsFrom: number
  needs: string[]
  sources: string[]
  proposed: boolean
  updatedAt: Date
}

function fromRow({ kind, state, content, about, ...row }: EntryRow): MapRow {
  const { removed, documents, writers, approvers, putBy, from, given, leaving, inCode, ...rest } = JSON.parse(about) as About
  const before = rest.approved === undefined ? 'draft' : rest.outdated === undefined ? 'approved' : 'outdated'
  return {
    ...row, entry: { kind, content: JSON.parse(content) as EntryContent, state: state === 'removed' ? before : state, ...rest },
    ...(removed && { removed }), ...(documents && { documents }), ...(writers && { writers }), ...(approvers && { approvers }), ...(putBy && { putBy }), ...(from && { from }), ...(given && { given }), ...(leaving && { leaving }), ...(inCode && { inCode }),
  }
}

/** Whether it counts as it is written, and a change waits beside it that this person may see. */
const isProposed = (tx: OrgTx, open: OpenSources | undefined, e: SqlFragment): SqlFragment => tx.fragment`(${e}.state = 'approved' and ${e}.beside is not null and ${!open || open.all ? tx.fragment`true` : tx.fragment`exists (
  select 1 from jsonb_array_elements(${e}.beside) p where ${isVisibleHere(tx, open, tx.fragment`array(select jsonb_array_elements_text(p->'own'))`)} and not exists (
    select 1 from jsonb_array_elements_text(p->'names') name join company_map_entries n on n.org_id = ${tx.orgId} and n.kind = split_part(name, '/', 1) and n.entry_id = substr(name, strpos(name, '/') + 1)
    where not ${isVisibleHere(tx, open, tx.fragment`n.needs`)}))`})`
const entriesWith = (tx: OrgTx, open?: OpenSources) => tx.fragment`
  e.kind, e.state, e.revision, e.content::text as content, e.digest, e.about::text as about, e.area, e.counts_from as "countsFrom", to_jsonb(e.needs) as needs, to_jsonb(e.sources) as sources, ${isProposed(tx, open, tx.fragment`e`)} as proposed, e.updated_at as "updatedAt"
  from company_map_entries e`
const amongKeys = (tx: OrgTx, keys: readonly CompanyMapKey[], row: SqlFragment) => tx.fragment`(${row}.kind, ${row}.entry_id) in (select k->>'kind', k->>'id' from jsonb_array_elements((${{ keys: keys.map(({ kind, id }) => ({ kind, id })) }}::jsonb)->'keys') k)`

/** An entry as it is written now, or null when this person does not see it. Without `open`: for a program that decides itself what it tells. */
export async function readEntry(tx: OrgTx, { kind, id }: CompanyMapKey, open?: OpenSources): Promise<MapRow | null> {
  const [row] = await tx.named('company_map.entry')<EntryRow>`
    select ${entriesWith(tx, open)} where e.org_id = ${tx.orgId} and e.kind = ${kind} and e.entry_id = ${id} and ${open ? isVisibleHere(tx, open, tx.fragment`e.needs`) : tx.fragment`true`}`
  return row ? fromRow(row) : null
}

/** Entries with their content: those of `keys`, or all of them. */
export async function readEntries(tx: OrgTx, keys: readonly CompanyMapKey[] | null, open?: OpenSources): Promise<MapRow[]> {
  if (keys?.length === 0) return []
  const rows = await tx.named('company_map.entries')<EntryRow>`
    select ${entriesWith(tx, open)} where e.org_id = ${tx.orgId} and ${keys === null ? tx.fragment`true` : amongKeys(tx, keys, tx.fragment`e`)}
      and ${open ? isVisible(tx, open, 'entries', tx.fragment`e.needs`) : tx.fragment`true`}
    order by e.kind, e.entry_id`
  return rows.map(fromRow)
}

/** The objects that name one of these sources, by its key, and are not out. */
export async function objectsOfSources(tx: OrgTx, keys: readonly string[], open: OpenSources): Promise<MapRow[]> {
  if (keys.length === 0) return []
  const rows = await tx.named('company_map.objects_of_sources')<EntryRow>`
    select ${entriesWith(tx, open)} where e.org_id = ${tx.orgId} and e.kind = 'object' and e.state <> 'removed' and e.sources && ${textList(tx, keys.map((key) => `${DATABASE}${key}`))} and ${isVisible(tx, open, 'entries', tx.fragment`e.needs`)}
    order by e.entry_id`
  return rows.map(fromRow)
}

/** The entries of which something counts, and those about which the code of the organisation said something (files/kept.ts), in the order of `number-turnover`. `written`: also what does not count yet. */
export async function keysInCode(tx: OrgTx, open: OpenSources, { after, written, limit }: { after: string | null; written: boolean; limit: number }): Promise<CompanyMapKey[]> {
  const nameIn = (row: SqlFragment) => tx.fragment`(${row}.kind || '-' || ${row}.entry_id) collate "C"`
  return tx.named('company_map.in_code')<CompanyMapKey>`
    select k.kind, k.id from (
      select t.kind, t.entry_id as id, ${nameIn(tx.fragment`t`)} as name from company_map_texts t
      where t.org_id = ${tx.orgId} and t.to_version is null and ${isVisible(tx, open, 'texts', tx.fragment`t.needs`)} and ${after === null ? tx.fragment`true` : tx.fragment`${nameIn(tx.fragment`t`)} > ${after}`}
      union
      select e.kind, e.entry_id as id, ${nameIn(tx.fragment`e`)} as name from company_map_entries e
      where ${written} and e.org_id = ${tx.orgId} and e.state <> 'removed' and e.about->'inCode' is not null and ${isVisible(tx, open, 'entries', tx.fragment`e.needs`)}
        and ${after === null ? tx.fragment`true` : tx.fragment`${nameIn(tx.fragment`e`)} > ${after}`}) k
    order by k.name limit ${limit}`
}

/** The links that have one of these objects on each side, and are not out. */
export async function linksAmong(tx: OrgTx, objects: readonly string[], open: OpenSources): Promise<MapRow[]> {
  if (objects.length === 0) return []
  const rows = await tx.named('company_map.links_among')<EntryRow>`
    select ${entriesWith(tx, open)} where e.org_id = ${tx.orgId} and e.kind = 'link' and e.state <> 'removed' and ${isVisible(tx, open, 'entries', tx.fragment`e.needs`)}
      and e.content->'from'->>'object' = any(${textList(tx, objects)}) and e.content->'to'->>'object' = any(${textList(tx, objects)})`
  return rows.map(fromRow)
}

/** The words that say when the business year begins, or which days are working days, and are not out: these change what a query counts. */
export async function wordsOfDays(tx: OrgTx, open: OpenSources): Promise<MapRow[]> {
  const rows = await tx.named('company_map.words_of_days')<EntryRow>`
    select ${entriesWith(tx, open)} where e.org_id = ${tx.orgId} and e.kind = 'word' and e.state <> 'removed' and ${isVisible(tx, open, 'entries', tx.fragment`e.needs`)}
      and (e.content->'business_year' is not null or e.content->'working_days' is not null)`
  return rows.map(fromRow)
}

/** The entries that name one of these, as they are written now or as they count, as far as this person sees them. An entry that is written now names what its approved text names, too. */
export async function namersOf(tx: OrgTx, open: OpenSources, table: MapTable, names: readonly string[]): Promise<Array<{ key: CompanyMapKey; names: string[] }>> {
  if (names.length === 0) return []
  const rows = await tx.named('company_map.namers')<{ kind: CompanyMapKind; id: string; names: string[] }>`
    select x.kind, x.entry_id as id, to_jsonb(x.names) as names from ${tableOf(tx, table)} x
    where x.org_id = ${tx.orgId} and ${table === 'entries' ? tx.fragment`x.state <> 'removed'` : tx.fragment`x.to_version is null`} and x.names && ${textList(tx, names)} and ${isVisible(tx, open, table, tx.fragment`x.needs`)}
    order by x.kind, x.entry_id`
  return rows.map(({ kind, id, names: all }) => ({ key: { kind, id }, names: all }))
}

/** The links and the things that name one of these (`object/order`), and are not out. A match that a part needs is named by its thing. */
export async function entriesBeside(tx: OrgTx, names: readonly string[], open: OpenSources): Promise<MapRow[]> {
  if (names.length === 0) return []
  const rows = await tx.named('company_map.beside')<EntryRow>`
    select ${entriesWith(tx, open)} where e.org_id = ${tx.orgId} and e.kind in ('link', 'thing') and e.state <> 'removed' and ${isVisible(tx, open, 'entries', tx.fragment`e.needs`)} and e.names && ${textList(tx, names)}`
  return rows.map(fromRow)
}

/**
 * The entries of these kinds that may go by one of these words, and are not out. It finds more than that: a word can have another ending, and the words of an entry hold its description too, so
 * whoever asks looks at the names themselves.
 */
export async function entriesCalled(tx: OrgTx, words: readonly string[], kinds: readonly CompanyMapKind[], open: OpenSources, most = 200): Promise<MapRow[]> {
  const patterns = words.map((word) => plainWords(word).split(/[^\p{L}\p{N}]+/u).filter((part) => part !== '').map((part) => part.slice(0, Math.max(2, part.length - 3)))).filter((parts) => parts.length > 0)
    .map((parts) => `%${parts.join('%')}%`)
  if (patterns.length === 0) return []
  const rows = await tx.named('company_map.called')<EntryRow>`
    select ${entriesWith(tx, open)} where e.org_id = ${tx.orgId} and e.kind = any(${textList(tx, kinds)}) and e.state <> 'removed' and ${isVisible(tx, open, 'entries', tx.fragment`e.needs`)}
      and e.words like any(${textList(tx, patterns)})
    order by char_length(e.title), e.kind, e.entry_id limit ${most}`
  return rows.map(fromRow)
}

/** Every id of these kinds that is there or was once. An id that somebody took out is never given to another entry. */
export async function idsOf(tx: OrgTx, kinds: readonly CompanyMapKind[], like: string): Promise<Set<string>> {
  const rows = await tx.named('company_map.ids')<{ id: string }>`select entry_id as id from company_map_entries where org_id = ${tx.orgId} and kind = any(${textList(tx, kinds)}) and starts_with(entry_id, ${like})`
  return new Set(rows.map(({ id }) => id))
}

/** The entries that name one of these (`object/order`), as somebody gets the map: as they are written now, or the texts that count. Those that are not for them come too, for their number alone. */
export async function entriesNaming(tx: OrgTx, viewer: Viewer, open: OpenSources, names: readonly string[]): Promise<Array<CompanyMapKey & { title: string; names: string[]; isVisible: boolean }>> {
  if (names.length === 0) return []
  const table: MapTable = seesDrafts(viewer) ? 'entries' : 'texts'
  const rows = await tx.named('company_map.naming')<CompanyMapKey & { title: string; names: string[]; isVisible: boolean }>`
    select x.kind, x.entry_id as id, x.title, array(select n from unnest(x.names) n where n = any(${textList(tx, names)}) order by n) as names, ${isVisible(tx, open, table, tx.fragment`x.needs`)} as "isVisible"
    from ${tableOf(tx, table)} x where x.org_id = ${tx.orgId} and ${table === 'entries' ? tx.fragment`x.state <> 'removed'` : tx.fragment`x.to_version is null`} and x.names && ${textList(tx, names)} order by x.title, x.kind, x.entry_id`
  return rows.map((row) => ({ ...row }))
}

/** Of these contents: those that counted once, and those that somebody rejected as a draft. Each as `number/turnover sha256:…`. */
export async function knownContents(tx: OrgTx, contents: ReadonlyArray<CompanyMapKey & { digest: string }>): Promise<{ counted: ReadonlySet<string>; rejected: ReadonlySet<string> }> {
  const found = { counted: new Set<string>(), rejected: new Set<string>() }
  for (const part of inParts(contents)) {
    const wanted = tx.fragment`select w->>'kind' as kind, w->>'id' as id, w->>'digest' as digest from jsonb_array_elements((${{ part: part.map(({ kind, id, digest }) => ({ kind, id, digest })) }}::jsonb)->'part') w`
    const rows = await tx.named('company_map.known_contents')<{ name: string; counted: boolean }>`
      with wanted as (${wanted})
      select w.kind || '/' || w.id || ' ' || w.digest as name, true as counted from wanted w where exists (select 1 from company_map_texts t where t.org_id = ${tx.orgId} and t.kind = w.kind and t.entry_id = w.id and t.digest = w.digest)
      union all
      select w.kind || '/' || w.id || ' ' || w.digest, false from wanted w where exists (select 1 from company_map_decisions d where d.org_id = ${tx.orgId} and d.kind = w.kind and d.entry_id = w.id and d.decision = 'reject' and d.digest = w.digest)`
    for (const { name, counted } of rows) (counted ? found.counted : found.rejected).add(name)
  }
  return found
}

/** How many entries the map has. What somebody took out takes no room. */
export async function countEntries(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('company_map.count')<{ n: number }>`select count(*)::int as n from company_map_entries where org_id = ${tx.orgId} and state <> 'removed'`
  return row!.n
}

/**
 * PRV-2: of the entries that somebody has decided on and that no person wrote first, so many were approved as they were drafted. Who gets no drafts hears of none here either: for them only what
 * counts is counted, as in the list.
 */
export async function countProposals(tx: OrgTx, viewer: Viewer, open: OpenSources): Promise<{ right: number; of: number }> {
  const seen = seesDrafts(viewer)
    ? tx.fragment`select e.kind, e.entry_id from company_map_entries e where e.org_id = ${tx.orgId} and ${isVisibleHere(tx, open, tx.fragment`e.needs`)}`
    : tx.fragment`select t.kind, t.entry_id from company_map_texts t where t.org_id = ${tx.orgId} and t.to_version is null and ${isVisibleHere(tx, open, tx.fragment`t.needs`)}`
  const [row] = await tx.named('company_map.proposals_right')<{ right: number; of: number }>`
    select count(*)::int as of, (count(*) filter (where first.decision = 'approve'))::int as right
    from (${seen}) e cross join lateral (
      select d.decision from company_map_decisions d where d.org_id = ${tx.orgId} and d.kind = e.kind and d.entry_id = e.entry_id and d.decision in ('approve', 'reject', 'change', 'take_out') order by d.decided_at, d.id limit 1
    ) first
    where not exists (select 1 from company_map_decisions w where w.org_id = ${tx.orgId} and w.kind = e.kind and w.entry_id = e.entry_id and w.decision = 'write')`
  return { ...row! }
}

/** What a caller writes: the revision counts up by itself. `restart`: what people approved before does not count any more. */
export type NewRow = Omit<MapRow, 'revision' | 'digest' | 'updatedAt' | 'countsFrom' | 'needs' | 'sources' | 'proposed'> & { restart?: true }

const PART = 200
/** What waits beside an entry and says what the entry says now is nothing that somebody has to decide: somebody wrote it by hand meanwhile, or went back to it. */
function withoutAgreed(row: NewRow): NewRow {
  const { proposals, ...entry } = row.entry
  if (!proposals) return row
  const now = contentTextOrNull(entry.content)
  const left = proposals.filter((one) => now === null || contentTextOrNull(proposedContent(one, entry.content)) !== now)
  return left.length === proposals.length ? row : { ...row, entry: { ...entry, ...(left.length > 0 && { proposals: left }) } }
}

const inParts = <T>(rows: readonly T[]): T[][] => Array.from({ length: Math.ceil(rows.length / PART) }, (_, part) => rows.slice(part * PART, (part + 1) * PART))

function aboutText({ entry, removed, documents, writers, approvers, putBy, from, given, leaving, inCode }: NewRow): string {
  const { kind: _kind, content: _content, state: _state, ...rest } = entry
  const waits = <T>(by: Record<string, T> | undefined): Record<string, T> | null => {
    const waiting = Object.entries(by ?? {}).filter(([digest]) => entry.proposals?.some((one) => one.digest === digest))
    return waiting.length > 0 ? Object.fromEntries(waiting) : null
  }
  const [put, projects] = [waits(putBy), waits(given)]
  return JSON.stringify({
    ...rest, ...(removed && { removed }), ...(documents && { documents }), ...(writers && writers.length > 0 && { writers: [...new Set(writers)] }), ...(approvers && approvers.length > 0 && { approvers }), ...(put && { putBy: put }), ...(from && { from }), ...(projects && { given: projects }), ...(leaving && !removed && { leaving }), ...(inCode && { inCode }),
  } satisfies About)
}

/** What the columns say that are made out of the content: for the list, for a search, and for who may see it. */
function columnsOf(entry: CompanyEntry, objects: ReadonlyMap<string, Node>) {
  const { kind, content } = entry
  // who reads a draft reads what it changes too, so whoever may not ask a source of the text that counts sees neither
  const both = [content, ...(entry.inUse ? [entry.inUse.content] : [])]
  return {
    title: titleOf(content), owner: typeof content.owner === 'string' ? clip(content.owner, 400) : null, risk: riskOf(asEntry(entry)), rank: reviewRank(asEntry(entry)), alone: aloneBecause(asEntry(entry)),
    words: wordsOf(content), names: namesOf(kind, both, objects), ...placesOf(kind, both, objects),
  }
}
/** The sources that an entry lies in, and what it needs by itself to be seen. `contents`: what is written, and then the text in use. */
const placesOf = (kind: CompanyMapKind, contents: readonly EntryContent[], objects: ReadonlyMap<string, Node>): { sources: string[]; own: string[] } =>
  ({ sources: sourceNames(kind, contents[0]!, objects), own: [...new Set(contents.flatMap((one) => ownNeeds(kind, one, objects)))].sort() })
/** What each change that waits beside the entry rests on by itself: whoever may see one of them is told that there is one. */
function besideOf({ kind, proposals = [] }: CompanyEntry): { own: string[]; names: string[] }[] | null {
  const rests = proposals.map(({ content }) => ({ own: [...ownNeeds(kind, content)].sort(), names: [...new Set([...namesIn(kind, content), ...leansOn(kind, content)].map(nameOf))].sort() }))
  return rests.length === 0 ? null : [...new Map(rests.map((one) => [JSON.stringify(one), one])).values()]
}

const namesOf = (kind: CompanyMapKind, contents: readonly EntryContent[], known: ReadonlyMap<string, Node>): string[] =>
  [...new Set(contents.flatMap((one) => [...namesIn(kind, one, known), ...tablesBehind(kind, one, known), ...leansOn(kind, one)].map(nameOf)))]

/** The columns of an object, for the queries that name it. */
const fieldsOf = (tx: OrgTx, kind: SqlFragment, content: SqlFragment) => tx.fragment`case when ${kind} = 'object' and json_typeof(${content}->'fields') = 'object' then (select jsonb_agg(lower(f)) from json_object_keys(${content}->'fields') f) end as fields`
/** What a thing says, for the numbers over it. */
const thingOf = (tx: OrgTx, kind: SqlFragment, content: SqlFragment) => tx.fragment`case when ${kind} = 'thing' then ${content} end as thing`
type NodeRow = Omit<Node, 'fields' | 'thing'> & { name: string; fields: string[] | null; thing: EntryContent | null }

/** The graph of one of the two tables: what each entry needs by itself, and which ones it names. An entry of which nothing counts stands there as it is written now. */
async function readNodes(tx: OrgTx, table: MapTable, names: readonly string[]): Promise<Map<string, Node>> {
  const keys = names.map(keyOfName)
  if (keys.length === 0) return new Map()
  const [written, counting] = [tx.fragment`e`, tx.fragment`t`]
  const rows = table === 'entries'
    ? await tx.named('company_map.nodes')<NodeRow>`
        select e.kind || '/' || e.entry_id as name, to_jsonb(e.own) as own, to_jsonb(e.names) as names, ${fieldsOf(tx, tx.fragment`e.kind`, tx.fragment`e.content`)}, ${thingOf(tx, tx.fragment`e.kind`, tx.fragment`e.content`)} from company_map_entries e where e.org_id = ${tx.orgId} and ${amongKeys(tx, keys, written)}`
    : await tx.named('company_map.nodes_counting')<NodeRow>`
        select e.kind || '/' || e.entry_id as name, to_jsonb(coalesce(t.own, e.own)) as own, to_jsonb(coalesce(t.names, e.names)) as names, ${fieldsOf(tx, tx.fragment`e.kind`, tx.fragment`coalesce(t.content, e.content)`)}, ${thingOf(tx, tx.fragment`e.kind`, tx.fragment`coalesce(t.content, e.content)`)}
        from company_map_entries e left join company_map_texts t on t.org_id = e.org_id and t.kind = e.kind and t.entry_id = e.entry_id and t.to_version is null and ${amongKeys(tx, keys, counting)}
        where e.org_id = ${tx.orgId} and ${amongKeys(tx, keys, written)}`
  return new Map(rows.map(({ name, fields, thing, ...node }) => [name, { ...node, ...(fields && { fields }), ...(thing && { thing }) }]))
}

/**
 * What parts of things, queries of examples and formulas of numbers name: a part is in the source of its object, a word in a query can be a column, and a field of a thing is in one of its
 * objects. Entries that come in together know each other.
 */
async function objectsOf(tx: OrgTx, table: MapTable, entries: ReadonlyArray<{ kind: CompanyMapKind; content: EntryContent }>): Promise<Map<string, Node>> {
  const overThings = entries.filter(({ kind, content }) => kind === 'example' || (kind === 'number' && typeof content.thing === 'string'))
  const here = asNodes(entries.filter(({ kind }) => kind === 'object' || kind === 'thing'))
  const known = await readNodes(tx, table, [...new Set([...entries.filter(({ kind }) => kind === 'thing' || kind === 'match'), ...overThings].flatMap(({ kind, content }) => namesIn(kind, content)).map(nameOf))])
  for (const [name, node] of here) known.set(name, node)
  const more = [...new Set(overThings.flatMap(({ kind, content }) => partsBehind(kind, content, known)))].filter((name) => !known.has(name))
  for (const [name, node] of await readNodes(tx, table, more)) known.set(name, node)
  return known
}

/** The entries that this one names, as far as they are open, and what `namesIn` has to know to say which these are: for a query over a thing also the columns of its objects. */
export async function readNamed(tx: OrgTx, kind: CompanyMapKind, content: EntryContent, open: OpenSources): Promise<{ rows: MapRow[]; known: Map<string, Node> }> {
  const rows = await readEntries(tx, namesIn(kind, content), open)
  const known = asNodes(rows.map(({ entry }) => entry))
  if (kind === 'example') for (const [name, node] of asNodes((await readEntries(tx, partsBehind(kind, content, known).filter((name) => !known.has(name)).map(keyOfName), open)).map(({ entry }) => entry))) known.set(name, node)
  return { rows, known }
}

/** What the objects need that the parts of things are of, to say which parts somebody sees. */
export const nodesOfObjects = (tx: OrgTx, table: MapTable, names: readonly string[]): Promise<Map<string, Node>> => readNodes(tx, table, [...new Set(names)])

/** In `needs_before` of a row that was not there before: nobody has seen it. No source has this key. */
const NEW = '{*}'

/**
 * Works out again what these entries need, and every entry that names one of them, also over others in between. An entry that needs something else than before is told as
 * changed. `names`: the entries whose own needs or names are others now.
 */
async function spreadNeeds(tx: OrgTx, write: Write, tables: readonly MapTable[], names: readonly string[]): Promise<void> {
  if (names.length === 0) return
  const reached = await tx.named('company_map.touched')<{ name: string }>`
    with recursive edges as materialized (
      select x.kind || '/' || x.entry_id as name, unnest(x.names) as names from company_map_entries x where x.org_id = ${tx.orgId}
      union select x.kind || '/' || x.entry_id, unnest(x.names) from company_map_texts x where x.org_id = ${tx.orgId} and x.to_version is null),
    touched(name) as (select unnest(${textList(tx, names)}) collate "C" union select e.name collate "C" from touched t join edges e on e.names = t.name)
    select name from touched`
  for (const table of tables) {
    const now = table === 'entries' ? tx.fragment`true` : tx.fragment`x.to_version is null`
    const rows = await tx.named('company_map.needs')<{ name: string; own: string[]; names: string[]; needs: string[] }>`
      select x.kind || '/' || x.entry_id as name, to_jsonb(x.own) as own, to_jsonb(x.names) as names, to_jsonb(x.needs) as needs from ${tableOf(tx, table)} x
      where x.org_id = ${tx.orgId} and ${now} and x.kind || '/' || x.entry_id = any(${textList(tx, reached.map(({ name }) => name))})`
    const known = new Map<string, Node | null>(rows.map(({ name, own, names: others }) => [name, { own, names: others }]))
    const read = async (wanted: readonly string[]) => {
      const unread = wanted.filter((name) => !known.has(name))
      const found = await readNodes(tx, table, unread)
      for (const name of unread) known.set(name, found.get(name) ?? null)
      return new Map(wanted.flatMap((name) => { const node = known.get(name); return node ? [[name, node] as const] : [] }))
    }
    const next: Array<{ kind: string; id: string; needs: string[] }> = []
    for (const row of rows) {
      const needs = await closureOf(row, read)
      if (JSON.stringify(needs) !== JSON.stringify(row.needs)) next.push({ ...keyOfName(row.name), needs })
    }
    for (const part of inParts(next)) {
      await tx.named('company_map.write_needs')`
        update ${tableOf(tx, table)} x set needs = r.needs, needs_before = case when x.needs_before = ${NEW} and ${table === 'entries' ? tx.fragment`x.revision = 1 and x.changed = ${write.changed}` : tx.fragment`x.from_version = ${write.version}`} then x.needs_before else x.needs end, changed = ${write.changed}
        from (select r->>'kind' as kind, r->>'id' as id, array(select jsonb_array_elements_text(r->'needs')) as needs from jsonb_array_elements((${{ part }}::jsonb)->'part') r) r
        where x.org_id = ${tx.orgId} and x.kind = r.kind and x.entry_id = r.id and ${now}`
    }
  }
}

/**
 * A field of a thing counts in another object when the thing says so, or when the object has other fields. The numbers that name it are in other sources then, and are for other people.
 * Gives those that name other entries than before.
 */
async function renameNumbers(tx: OrgTx, table: MapTable, changed: ReadonlyArray<{ kind: CompanyMapKind; content: EntryContent }>): Promise<string[]> {
  const names = changed.filter(({ kind }) => kind === 'thing' || kind === 'object').map(({ kind, content }) => nameOf({ kind, id: content.id }))
  if (names.length === 0) return []
  const isNow = table === 'entries' ? tx.fragment`x.state <> 'removed'` : tx.fragment`x.to_version is null`
  const rows = await tx.named('company_map.numbers_of_things')<{ id: string; names: string[]; content: string; inUse: string | null }>`
    with things as materialized (
      select unnest(${textList(tx, names)}) as name union select x.kind || '/' || x.entry_id from ${tableOf(tx, table)} x where x.org_id = ${tx.orgId} and ${isNow} and x.kind = 'thing' and x.names && ${textList(tx, names)})
    select x.entry_id as id, to_jsonb(x.names) as names, x.content::text as content, ${table === 'entries' ? tx.fragment`(x.about->'inUse'->'content')::text` : tx.fragment`null`} as "inUse" from ${tableOf(tx, table)} x
    where x.org_id = ${tx.orgId} and ${isNow} and x.kind = 'number' and x.content->>'thing' is not null and x.names && array(select name from things)`
  const numbers = rows.map(({ id, names: before, content, inUse }) => ({ id, before, contents: [content, ...(inUse === null ? [] : [inUse])].map((text) => JSON.parse(text) as EntryContent) }))
  const known = await objectsOf(tx, table, numbers.flatMap(({ contents }) => contents.map((content) => ({ kind: 'number' as const, content }))))
  const next = numbers.flatMap(({ id, before, contents }) => { const now = namesOf('number', contents, known); return now.toSorted().join('\n') === before.toSorted().join('\n') ? [] : [{ id, names: now }] })
  for (const part of inParts(next)) {
    await tx.named('company_map.rename_numbers')`
      update ${tableOf(tx, table)} x set names = r.names from (select r->>'id' as id, array(select jsonb_array_elements_text(r->'names')) as names from jsonb_array_elements((${{ part }}::jsonb)->'part') r) r
      where x.org_id = ${tx.orgId} and ${isNow} and x.kind = 'number' and x.entry_id = r.id`
  }
  return next.map(({ id }) => `number/${id}`)
}

/**
 * A part of a thing lies where its object lies. When somebody writes that the object is in another source, the thing is for other people, and nobody has to write it again for that: whoever may ask
 * none of its sources any more would go on reading its name, and whoever may ask one now would not find it. Gives those that need something else than before.
 */
async function moveThings(tx: OrgTx, table: MapTable, changed: readonly CompanyMapKey[]): Promise<string[]> {
  const names = changed.filter(({ kind }) => kind === 'object').map(nameOf)
  if (names.length === 0) return []
  const isNow = table === 'entries' ? tx.fragment`true` : tx.fragment`x.to_version is null`
  const found = await tx.named('company_map.things_over')<{ kind: CompanyMapKind; id: string; own: string[]; sources: string[]; content: string; inUse: string | null }>`
    select x.kind, x.entry_id as id, to_jsonb(x.own) as own, to_jsonb(x.sources) as sources, x.content::text as content, ${table === 'entries' ? tx.fragment`(x.about->'inUse'->'content')::text` : tx.fragment`null`} as "inUse"
    from ${tableOf(tx, table)} x where x.org_id = ${tx.orgId} and ${isNow} and x.kind in ('thing', 'match') and x.names && ${textList(tx, names)}`
  const rows = found.map(({ content, inUse, ...row }) => ({ ...row, contents: [content, ...(inUse === null ? [] : [inUse])].map((text) => JSON.parse(text) as EntryContent) }))
  const objects = await objectsOf(tx, table, rows.flatMap(({ kind, contents }) => contents.map((content) => ({ kind, content }))))
  const next = rows.flatMap(({ kind, id, own, sources, contents }) => {
    const now = placesOf(kind, contents, objects)
    const isOther = JSON.stringify(now.own) !== JSON.stringify(own)
    return isOther || JSON.stringify(now.sources) !== JSON.stringify(sources) ? [{ kind, id, ...now, isOther }] : []
  })
  for (const part of inParts(next)) {
    await tx.named('company_map.move_things')`
      update ${tableOf(tx, table)} x set own = r.own, sources = r.sources from (
        select r->>'kind' as kind, r->>'id' as id, array(select jsonb_array_elements_text(r->'own')) as own, array(select jsonb_array_elements_text(r->'sources')) as sources from jsonb_array_elements((${{ part }}::jsonb)->'part') r) r
      where x.org_id = ${tx.orgId} and ${isNow} and x.kind = r.kind and x.entry_id = r.id`
  }
  return next.filter(({ isOther }) => isOther).map(nameOf)
}

/** Writes entries, new ones and those that are there. */
export async function writeEntries(tx: OrgTx, write: Write, sent: readonly NewRow[]): Promise<void> {
  if (sent.length === 0) return
  const rows = sent.map(withoutAgreed)
  // what is written comes last: whoever names one of them names that
  const objects = await objectsOf(tx, 'entries', rows.flatMap(({ entry }) => [...(entry.inUse ? [{ kind: entry.kind, content: entry.inUse.content }] : []), entry]))
  const spread: string[] = []
  for (const part of inParts(rows)) {
    const values = await Promise.all(part.map(async (row) => {
      const { entry, restart, removed, area } = row
      const digest = await digestOf(asEntry(entry))
      if (digest === null) throw new Error(`${entry.kind}/${entry.content.id} holds a value that no entry can have`)
      return {
        kind: entry.kind, entry_id: entry.content.id, state: removed ? 'removed' : entry.state, content: JSON.stringify(entry.content), digest, about: aboutText(row), restart: restart === true, area,
        counts: countsNow({ entry, removed }), leaving: !removed && row.leaving !== undefined, beside: besideOf(entry), ...columnsOf(entry, objects),
      }
    }))
    // `name`: what stands there is new, or needs something else by itself than before
    const changed = await tx.named('company_map.write')<{ name: string }>`
      with r as (
        select r.*, array(select jsonb_array_elements_text(r.sources)) as source_list, array(select jsonb_array_elements_text(r.names)) as name_list, array(select jsonb_array_elements_text(r.own)) as own_list
        from jsonb_to_recordset((${{ values }}::jsonb)->'values') as r(kind text, entry_id text, state text, content text, digest text, about text, restart boolean, area text, counts boolean, leaving boolean, beside jsonb, title text, owner text, risk text,
          rank smallint, alone text, sources jsonb, words text, names jsonb, own jsonb)),
      before as (select e.kind, e.entry_id, e.own, e.names from company_map_entries e join r on r.kind = e.kind and r.entry_id = e.entry_id where e.org_id = ${tx.orgId}),
      written as (
        insert into company_map_entries as e (org_id, kind, entry_id, state, content, digest, about, area, counts, leaving, beside, title, owner, risk, rank, alone, sources, words, names, own, needs_before, changed, updated_at)
        select ${tx.orgId}, r.kind, r.entry_id, r.state, r.content::json, r.digest, r.about::json, r.area, r.counts, r.leaving, r.beside, r.title, r.owner, r.risk, r.rank, r.alone, r.source_list, r.words, r.name_list, r.own_list, ${NEW}, ${write.changed}, ${write.at} from r
        on conflict (org_id, kind, entry_id) do update set state = excluded.state, revision = e.revision + 1, content = excluded.content, digest = excluded.digest, about = excluded.about, area = excluded.area, counts = excluded.counts, leaving = excluded.leaving, beside = excluded.beside,
          title = excluded.title, owner = excluded.owner, risk = excluded.risk, rank = excluded.rank, alone = excluded.alone, sources = excluded.sources, words = excluded.words, names = excluded.names, own = excluded.own,
          changed = excluded.changed, updated_at = excluded.updated_at,
          counts_from = case when (select r.restart from r where r.kind = e.kind and r.entry_id = e.entry_id) then e.revision + 1 else e.counts_from end
        returning e.kind, e.entry_id)
      select r.kind || '/' || r.entry_id as name from r join written w on w.kind = r.kind and w.entry_id = r.entry_id left join before b on b.kind = r.kind and b.entry_id = r.entry_id
      where b.kind is null or b.own <> r.own_list or b.names <> r.name_list`
    spread.push(...changed.map(({ name }) => name))
  }
  const written = rows.map(({ entry }) => entry)
  await notePapers(tx, rows.flatMap(({ documents = {} }) => Object.entries(documents)))
  const keys = rows.map(keyOfRow)
  // a text that counts can name an entry of which nothing counts yet
  const others = [await renameNumbers(tx, 'entries', written), await renameNumbers(tx, 'texts', written), await moveThings(tx, 'entries', keys), await moveThings(tx, 'texts', keys)]
  await spreadNeeds(tx, write, ['entries', 'texts'], [...spread, ...others.flat()])
}

/** Writes what is known about entries that say the same as before, such as who has checked them. Their revision stays, so somebody who has one open can still decide. */
export async function writeAbout(tx: OrgTx, rows: readonly NewRow[]): Promise<void> {
  for (const part of inParts(rows)) {
    const values = part.map((row) => ({ ...keyOfRow(row), about: aboutText(row) }))
    await tx.named('company_map.write_about')`
      update company_map_entries e set about = r.about::json from jsonb_to_recordset((${{ values }}::jsonb)->'values') as r(kind text, id text, about text) where e.org_id = ${tx.orgId} and e.kind = r.kind and e.entry_id = r.id`
  }
}
/** What the code said is no longer said by anybody: these are entries like the others. */
export async function forgetCode(tx: OrgTx): Promise<void> {
  await tx.named('company_map.forget_code')`update company_map_entries set about = (about::jsonb - 'inCode')::json where org_id = ${tx.orgId} and about->'inCode' is not null`
}

/** Somebody approved these entries, and somebody else still has to: an open page reads them again. */
export async function touch(tx: OrgTx, write: Write, keys: readonly CompanyMapKey[]): Promise<void> {
  if (keys.length > 0) await tx.named('company_map.touch')`update company_map_entries e set changed = ${write.changed} where e.org_id = ${tx.orgId} and ${amongKeys(tx, keys, tx.fragment`e`)}`
}

// ── the texts that count ─────────────────────────────────────────────────────

interface TextAbout {
  approved: Approved
  writers?: readonly string[]
  approvers?: readonly string[]
  documents?: Record<string, string>
  checks?: MapEntry['checks']
  outdated?: MapEntry['outdated']
}
type TextDbRow = Omit<TextRow, 'content' | 'approved' | 'writers' | 'approvers' | 'documents' | 'checks' | 'outdated'> & { content: string; about: string }

const fromText = ({ content, about, ...row }: TextDbRow): TextRow => {
  const { writers, approvers, ...rest } = JSON.parse(about) as TextAbout
  return { ...row, content: JSON.parse(content) as EntryContent, writers: writers ?? [], approvers: approvers ?? [], ...rest }
}
const textsWith = (tx: OrgTx) => tx.fragment`
  t.kind, t.state, t.content::text as content, t.about::text as about, t.area, t.from_version as "fromVersion", t.revision, t.digest, to_jsonb(t.needs) as needs, to_jsonb(t.sources) as sources, t.updated_at as "updatedAt" from company_map_texts t`

/** What somebody without the right to write sees of an entry, or null. */
export async function readText(tx: OrgTx, { kind, id }: CompanyMapKey, open?: OpenSources): Promise<TextRow | null> {
  const [row] = await tx.named('company_map.text')<TextDbRow>`
    select ${textsWith(tx)} where t.org_id = ${tx.orgId} and t.kind = ${kind} and t.entry_id = ${id} and t.to_version is null and ${open ? isVisibleHere(tx, open, tx.fragment`t.needs`) : tx.fragment`true`}`
  return row ? fromText(row) : null
}

/**
 * The same for several, or for all. `today`: only those that count on this day. `version`: what counted in this version of the map, so that what belongs to one number is read, also while
 * somebody approves. `stillCounts`: of an earlier version only what may still give numbers today. A newer version that waits is not in force, and what it stops is stopped all the same: an entry that
 * was outdated since then, and one that somebody took out by itself. `sources`: only those that rest on one of them, by themselves or through an entry that they name. `state`: only these.
 * `onlyDays`: of the words only those that say when the business year of the company begins or which days are working days: no other word changes a query, and a company has hundreds.
 */
export async function readTexts(tx: OrgTx, open: OpenSources, { keys = null, kinds = null, sources = null, today, version, stillCounts = false, state = null, onlyDays = false }: { keys?: readonly CompanyMapKey[] | null; kinds?: readonly CompanyMapKind[] | null; sources?: readonly string[] | null; today?: string; version?: number; stillCounts?: boolean; state?: TextRow['state'] | null; onlyDays?: boolean } = {}): Promise<TextRow[]> {
  if (keys?.length === 0) return []
  const rows = await tx.named('company_map.texts')<TextDbRow>`
    select ${textsWith(tx)} where t.org_id = ${tx.orgId} and ${isVisible(tx, open, 'texts', tx.fragment`t.needs`)}
      and ${version === undefined ? tx.fragment`t.to_version is null` : tx.fragment`t.from_version <= ${version} and (t.to_version is null or t.to_version > ${version})`}
      and ${stillCounts && version !== undefined ? isNotStopped(tx, version) : tx.fragment`true`}
      and ${keys === null ? tx.fragment`true` : amongKeys(tx, keys, tx.fragment`t`)} and ${kinds === null ? tx.fragment`true` : tx.fragment`t.kind = any(${textList(tx, kinds)})`}
      and ${sources === null ? tx.fragment`true` : tx.fragment`exists (select 1 from unnest(t.needs) condition where string_to_array(condition, '|') && ${textList(tx, sources)})`}
      and ${state === null ? tx.fragment`true` : tx.fragment`t.state = ${state}`} and ${onlyDays ? tx.fragment`(t.kind <> 'word' or t.content->'business_year' is not null or t.content->'working_days' is not null)` : tx.fragment`true`}
      and ${today === undefined ? tx.fragment`true` : tx.fragment`t.state = 'approved' and coalesce(t.valid_from <= ${today}::date, true) and coalesce(t.valid_until >= ${today}::date, true)`}
    order by t.kind, t.entry_id`
  return rows.map(fromText)
}

/** `t` counted in this version, and was not stopped since: no later text of it was outdated, and it did not end in a version that says nothing new. */
const isNotStopped = (tx: OrgTx, version: number): SqlFragment => tx.fragment`not exists (
  select 1 from company_map_texts later where later.org_id = t.org_id and later.kind = t.kind and later.entry_id = t.entry_id and later.from_version > ${version} and later.state = 'outdated')
  and not exists (
    select 1 from company_map_texts ended where ended.org_id = t.org_id and ended.kind = t.kind and ended.entry_id = t.entry_id and ended.to_version > ${version}
      and not exists (select 1 from company_map_texts next where next.org_id = t.org_id and next.kind = t.kind and next.entry_id = t.entry_id and next.from_version >= ended.to_version)
      and not exists (select 1 from company_map_texts said where said.org_id = t.org_id and said.from_version = ended.to_version and said.state = 'approved'))`

/** A text that counted from a moment on, and until which version. Null: it still does. */
export interface TextFrom {
  key: CompanyMapKey
  /** Null: it is not for this person. */
  text: TextRow | null
  until: number | null
}
/** The texts that began to count at these moments, as the copies of a project name them (CMP-5). One of another map, or of a moment at which nothing began, is not among them. */
export async function textsFrom(tx: OrgTx, open: OpenSources, asked: ReadonlyArray<CompanyMapKey & { at: string }>): Promise<TextFrom[]> {
  if (asked.length === 0) return []
  // `is true`: the texts are looked up in what was asked, in one pass. Joined with it, PostgreSQL compares each text with each place asked when it knows little of a map that is new: 1 s for 1,000 entries
  const rows = await tx.named('company_map.texts_from')<TextDbRow & { id: string; until: number | null; isSeen: boolean }>`
    with asked as materialized (
      select a.kind, a.id, (select v.version from company_map_versions v where v.org_id = ${tx.orgId} and v.made_at = a.at::timestamptz) as version
      from jsonb_to_recordset((${{ asked }}::jsonb)->'asked') as a(kind text, id text, at text))
    select t.entry_id as id, t.to_version as until, ${isVisible(tx, open, 'texts', tx.fragment`t.needs`)} as "isSeen", ${textsWith(tx)}
    where t.org_id = ${tx.orgId} and t.from_version = any(array(select distinct version from asked))
      and ((t.kind, t.entry_id, t.from_version) in (select kind, id, version from asked where version is not null)) is true
    order by t.kind, t.entry_id`
  return rows.map(({ id, until, isSeen, ...row }) => ({ key: { kind: row.kind, id }, until, text: isSeen ? fromText(row) : null }))
}

const dayIn = (valid: unknown, side: 'from' | 'until'): string | null => {
  const day = isGroup(valid) ? valid[side] : null
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null
}

/** Which of the texts that count, as far as this person sees them, name one of these entries (`object/invoice`): what rests on something that changed. */
export async function namingThese(tx: OrgTx, open: OpenSources, names: readonly string[]): Promise<Array<{ name: string; by: string }>> {
  if (names.length === 0) return []
  const rows = await tx.named('company_map.naming')<{ name: string; by: string }>`
    select n.name, x.kind || '/' || x.entry_id as by from company_map_texts x, unnest(x.names) n(name)
    where x.org_id = ${tx.orgId} and x.to_version is null and n.name = any(${textList(tx, names)}) and ${isVisible(tx, open, 'texts', tx.fragment`x.needs`)}`
  return rows.map((row) => ({ ...row }))
}

/** What counts of these entries from the version of this write on: another text, one that is outdated, or nothing any more (`text` null). */
export async function countFrom(tx: OrgTx, write: Write, texts: ReadonlyArray<{ key: CompanyMapKey; area: string | null; text: (TextAbout & { entry: CompanyEntry; state: 'approved' | 'outdated'; revision: number }) | null }>): Promise<void> {
  if (texts.length === 0) return
  write.isVersion = true
  const keys = texts.map(({ key }) => key)
  const t = tx.fragment`t`
  const ended = await tx.named('company_map.ends')<{ name: string; needs: string[] }>`
    update company_map_texts t set to_version = ${write.version}, changed = ${write.changed} where t.org_id = ${tx.orgId} and t.to_version is null and ${amongKeys(tx, keys, t)} returning t.kind || '/' || t.entry_id as name, to_jsonb(t.needs) as needs`
  const before = new Map(ended.map(({ name, needs }) => [name, needs]))
  const now = texts.flatMap(({ key, area, text }) => (text ? [{ key, area, text }] : []))
  const objects = await objectsOf(tx, 'texts', now.map(({ text }) => text.entry))
  for (const part of inParts(now)) {
    const values = await Promise.all(part.map(async ({ key, area, text: { entry, state, revision, ...about } }) => ({
      kind: key.kind, entry_id: key.id, state, revision, content: JSON.stringify(entry.content), digest: await digestOf(asEntry(entry)), meaning: await textDigest(meaningText(entry.kind, entry.content)), about: JSON.stringify(about), area,
      valid_from: dayIn(entry.content.valid, 'from'), valid_until: dayIn(entry.content.valid, 'until'), needs: before.get(nameOf(key)) ?? [], needs_before: before.get(nameOf(key)) ?? ['*'], ...columnsOf(entry, objects),
    })))
    await tx.named('company_map.counts')`
      insert into company_map_texts (org_id, kind, entry_id, from_version, state, revision, content, digest, meaning, about, area, valid_from, valid_until, title, owner, risk, rank, alone, sources, words, names, own, needs, needs_before, changed, updated_at)
      select ${tx.orgId}, r.kind, r.entry_id, ${write.version}, r.state, r.revision, r.content::json, r.digest, r.meaning, r.about::json, r.area, r.valid_from, r.valid_until, r.title, r.owner, r.risk, r.rank, r.alone,
        array(select jsonb_array_elements_text(r.sources)), r.words, array(select jsonb_array_elements_text(r.names)), array(select jsonb_array_elements_text(r.own)), array(select jsonb_array_elements_text(r.needs)),
        array(select jsonb_array_elements_text(r.needs_before)), ${write.changed}, ${write.at}
      from jsonb_to_recordset((${{ values }}::jsonb)->'values') as r(kind text, entry_id text, state text, revision int, content text, digest text, meaning text, about text, area text, valid_from date, valid_until date, title text, owner text, risk text,
        rank smallint, alone text, sources jsonb, words text, names jsonb, own jsonb, needs jsonb, needs_before jsonb)`
  }
  // also those of which nothing counts any more: for the entries that name them they are what is written now
  await spreadNeeds(tx, write, ['texts'], [...keys.map(nameOf), ...(await moveThings(tx, 'texts', keys)), ...(await renameNumbers(tx, 'texts', keys.map(({ kind, id }) => ({ kind, content: { id, title: '' } }))))])
}

/** The area of an entry is no part of its text, so it changes without an approval, for everybody at once. Whoever has the entry open can still decide about what they read. */
export async function setArea(tx: OrgTx, write: Write, keys: readonly CompanyMapKey[], area: string | null): Promise<void> {
  await tx.named('company_map.area')`update company_map_entries e set area = ${area}, changed = ${write.changed} where e.org_id = ${tx.orgId} and ${amongKeys(tx, keys, tx.fragment`e`)}`
  await tx.named('company_map.area_of_texts')`
    update company_map_texts t set area = ${area}, changed = ${write.changed} where t.org_id = ${tx.orgId} and t.to_version is null and ${amongKeys(tx, keys, tx.fragment`t`)}`
}

// ── the list ─────────────────────────────────────────────────────────────────

export interface ListFilter {
  states: readonly CompanyMapState[]
  /** Also those that count, and that somebody wants out or beside which a change waits. */
  waiting?: boolean
  kind: CompanyMapKind | null
  risk: StudioMapRisk | null
  /** `none`: nobody is responsible. */
  owner: string | null
  source: string | null
  area: string | null
  /** What the agent wrote in one piece of work, or one group of it. */
  draft: { id: string; group: string | null } | null
  search: string
}
export const NO_FILTER: Omit<ListFilter, 'states'> = { kind: null, risk: null, owner: null, source: null, area: null, draft: null, search: '' }

/** The last entry of the page before. */
export interface ListPlace {
  rank: number
  title: string
  kind: CompanyMapKind
  id: string
}

interface ItemRow {
  kind: CompanyMapKind
  id: string
  title: string
  state: CompanyMapState
  risk: StudioMapRisk
  rank: number
  alone: StudioMapAlone | null
  /** Of an entry as it is written now, while it waits: what is open about it, where it was found, and whether a check failed. */
  waits: { open: MapEntry['open'] | null; source: unknown; hasFailed: boolean; writers: string[] | null } | null
  owner: string | null
  ownerName: string | null
  ownerIsHere: boolean
  sources: string[]
  area: string | null
  counts: boolean
  leaving: boolean
  proposed: boolean
  revision: number
  digest: string
  updatedAt: Date
}

/** What a list takes of an entry as it is written now, and of a text that counts. `found`: whether it has what somebody looks for. Its words stay where they are, for they are most of a row. */
const ofEntry = (tx: OrgTx, found: SqlFragment) => tx.fragment`e.kind, e.entry_id, e.title, e.state, e.risk, e.rank, e.alone, e.owner, e.sources, e.area, e.counts, e.leaving, e.revision, e.digest, e.updated_at, ${found} as found`
const ofText = (tx: OrgTx, found: SqlFragment) => tx.fragment`e.kind, e.entry_id, e.title, e.state, e.risk, e.rank, e.alone, e.owner, e.sources, e.area, e.state = 'approved' as counts, false as leaving, e.revision, e.digest, e.updated_at, ${found} as found`
/** The same columns, of what was read before. */
const asRead = (tx: OrgTx) => tx.fragment`e.kind, e.entry_id, e.title, e.state, e.risk, e.rank, e.alone, e.owner, e.sources, e.area, e.counts, e.leaving, e.revision, e.digest, e.updated_at, e.found`

/**
 * The rows that this person sees: entries as they are written now for whoever writes or approves, and the texts that count for everybody else. Of an entry whose draft rests on a
 * source that somebody may not ask they see the text that counts, as everybody does. `first` stands before the other parts of the statement. A map has up to 20,000 entries, and each table is read
 * once: what is closed for this person is looked up in the rows that were read.
 */
function seen(tx: OrgTx, viewer: Viewer, open: OpenSources, found: SqlFragment): { first: SqlFragment; rows: SqlFragment } {
  const proposed = isProposed(tx, open, tx.fragment`e`)
  const entries = tx.fragment`from company_map_entries e where e.org_id = ${tx.orgId}`
  const texts = tx.fragment`from company_map_texts e where e.org_id = ${tx.orgId} and e.to_version is null`
  if (open.all) return { first: tx.fragment``, rows: seesDrafts(viewer) ? tx.fragment`(select ${ofEntry(tx, found)}, ${proposed} as proposed ${entries})` : tx.fragment`(select ${ofText(tx, found)}, false as proposed ${texts})` }
  const openTexts = tx.fragment`select ${asRead(tx)}, false as proposed from of_texts e where not (e.needs && (select needs from closed_texts))`
  const readTexts = (only: SqlFragment) => tx.fragment`of_texts as materialized (select ${ofText(tx, found)}, e.needs ${texts} ${only}), closed_texts as materialized (select ${closedAmong(tx, open, tx.fragment`of_texts`)} as needs),`
  if (!seesDrafts(viewer)) return { first: readTexts(tx.fragment``), rows: tx.fragment`(${openTexts})` }
  return {
    first: tx.fragment`of_entries as materialized (select ${ofEntry(tx, found)}, e.beside, e.needs ${entries}), closed_entries as materialized (select ${closedAmong(tx, open, tx.fragment`of_entries`)} as needs),
      ${readTexts(tx.fragment`and (e.kind, e.entry_id) in (select w.kind, w.entry_id from of_entries w where w.needs && (select needs from closed_entries))`)}`,
    rows: tx.fragment`(select ${asRead(tx)}, ${proposed} as proposed from of_entries e where not (e.needs && (select needs from closed_entries)) union all ${openTexts})`,
  }
}
/** Every word of the search stands somewhere in the words of the entry. Of one with a sentence out of a document that this person may not open only the name is looked at, or a search would tell them the sentence. */
const searched = (tx: OrgTx, open: OpenSources, search: string): SqlFragment => {
  const words = open.closed.size === 0 ? tx.fragment`e.words` : tx.fragment`case when e.sources && ${closedNames(tx, open)} then lower(e.title) else e.words end`
  return holdsWords(tx, words, search)
}
/** The place of an entry in the list: the riskiest first. Whoever searches gets what is called so before what only speaks of it. A rank by itself is below 1,000. */
const listRank = (tx: OrgTx, search: string): SqlFragment => {
  const words = folded(search).trim()
  return words === '' ? tx.fragment`e.rank` : tx.fragment`(e.rank + case when ${foldedIn(tx, tx.fragment`e.title`)} = ${words} then 0 when ${holdsWords(tx, tx.fragment`e.title`, search)} then 1000 else 2000 end)::smallint`
}

/** `e.owner` names a person by their id, as everything does that was written in the map. An address in a file names nobody that we know. */
const isById = (tx: OrgTx): SqlFragment => tx.fragment`e.owner ~ '^person:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'`

/** What waits for a decision is a draft, something that somebody wants out, or something beside which a change waits. */
const inStates = (tx: OrgTx, { states, waiting }: Pick<ListFilter, 'states' | 'waiting'>): SqlFragment => tx.fragment`(e.state = any(${textList(tx, states)}) or (${waiting === true} and (e.leaving or e.proposed)))`
const ofKind = (tx: OrgTx, f: Pick<ListFilter, 'kind' | 'risk' | 'area'>): SqlFragment => tx.fragment`(${f.kind}::text is null or e.kind = ${f.kind}) and (${f.risk}::text is null or e.risk = ${f.risk})
  and (${f.area}::text is null or case when ${f.area}::text = 'none' then e.area is null else e.area = ${f.area} end)`
/** `is true` at the draft: what it wrote is put together once (drafting/view.ts, `writtenBy`). */
const filtered = (tx: OrgTx, open: OpenSources, f: ListFilter): SqlFragment => tx.fragment`
  e.found and ${inStates(tx, f)} and ${ofKind(tx, f)}
  and ${f.owner === null ? tx.fragment`true` : f.owner === 'none' ? tx.fragment`e.owner is null` : f.owner === GONE ? tx.fragment`(${isById(tx)} and e.owner not in (select 'person:' || m.user_id::text from memberships m where m.org_id = ${tx.orgId}))` : tx.fragment`e.owner = ${f.owner}`}
  and ${f.source === null ? tx.fragment`true` : isOpenName(open, f.source) ? tx.fragment`${f.source}::text = any(e.sources)` : tx.fragment`false`}
  and ${f.draft === null ? tx.fragment`true` : tx.fragment`((e.kind, e.entry_id) in (select d.kind, d.entry_id from company_draft_entries d where d.org_id = ${tx.orgId} and d.run_id = ${f.draft.id} and (${f.draft.group}::text is null or d.part = ${f.draft.group}))) is true`}`

export const itemJson = ({ rank: _rank, updatedAt, ownerName, ownerIsHere, sources, waits, ...row }: ItemRow, open: OpenSources, { isCut, isYours }: { isCut: boolean; isYours(writers: readonly string[] | null): boolean }): CompanyMapItem => ({
  ...row, keeps: !waits || row.state === 'removed' ? null : isYours(waits.writers) ? 'yours' : isCut ? 'more' : keepsOf({ ...waits, open: waits.open ?? undefined, state: row.state, risk: row.risk, alone: row.alone }), sources: sources.filter((name) => isOpenName(open, name)), ownerPerson: ownerIsHere && row.owner ? person(row.owner.slice('person:'.length), ownerName) : null, updatedAt: updatedAt.toISOString(),
})

export interface Facets {
  total: number
  states: Record<CompanyMapState, number>
  /** Approved ones that somebody wants out. */
  leaving: number
  /** Approved ones beside which a change waits, and that nobody wants out. */
  proposed: number
  kinds: Array<{ value: CompanyMapKind; count: number }>
  risks: Array<{ value: StudioMapRisk; count: number }>
  owners: Array<{ value: string | null; count: number; name?: string }>
  sources: Array<{ value: string; count: number }>
  areas: Array<{ value: string | null; count: number }>
}

/** The areas of the map that this person sees, those with the most entries first. */
export async function areasOf(tx: OrgTx, viewer: Viewer, open: OpenSources): Promise<string[]> {
  const { first, rows } = seen(tx, viewer, open, tx.fragment`true`)
  const areas = await tx.named('company_map.areas')<{ area: string }>`with ${first} every as (select e.area from ${rows} e where e.area is not null) select area from every group by area order by count(*) desc, area limit 100`
  return areas.map(({ area }) => area)
}

/**
 * One page, the riskiest entries first and then by title, and in a search what is called so first, with how many entries the filters leave and how many there are of each: the states over the whole map, everything else in
 * the chosen states. In one statement, so the numbers fit the page, and the rows that this person sees are read once. Entries that are alike in all of this are counted once for all the numbers.
 */
export async function listEntries(tx: OrgTx, viewer: Viewer, open: OpenSources, filter: ListFilter, after: ListPlace | null, limit: number): Promise<{ page: ItemRow[]; facets: Facets }> {
  // the words are looked at only where the filters that are quick leave something
  const found = filter.search === '' ? tx.fragment`true` : tx.fragment`case when ${ofKind(tx, filter)} then ${searched(tx, open, filter.search)} else false end`
  const { first, rows: all } = seen(tx, viewer, open, found)
  const rows = await tx.named('company_map.list')<{ facet: string; value: string | null; count: number; name: string | null; item: (Omit<ItemRow, 'updatedAt'> & { updatedAt: string }) | null }>`
    with ${first} every as materialized (select e.* from ${all} e),
    fits as materialized (select e.*, ${listRank(tx, filter.search)} as list_rank from every e where ${filtered(tx, open, filter)}),
    alike as materialized (select state, leaving, proposed, kind, risk, owner, area, sources, count(*) as n from every group by state, leaving, proposed, kind, risk, owner, area, sources),
    chosen as (select e.kind, e.risk, e.owner, e.area, e.sources, e.n from alike e where ${inStates(tx, filter)}),
    page as (
      select e.*, row_number() over (order by e.list_rank, e.title, e.kind, e.entry_id) as place from fits e
      where ${after === null} or (e.list_rank, e.title, e.kind, e.entry_id) > (${after?.rank ?? 0}::smallint, ${after?.title ?? ''}, ${after?.kind ?? ''}, ${after?.id ?? ''} collate "C")
      order by e.list_rank, e.title, e.kind, e.entry_id limit ${limit})
    select 'total' as facet, null as value, count(*)::int as count, null as name, null::json as item from fits
    union all select 'state', state, sum(n)::int, null, null from alike group by state
    union all select 'leaving', null, coalesce(sum(n), 0)::int, null, null from alike where leaving and state = 'approved'
    union all select 'proposed', null, coalesce(sum(n), 0)::int, null, null from alike where proposed and not leaving
    union all select 'kind', kind, sum(n)::int, null, null from chosen group by kind
    union all select 'risk', risk, sum(n)::int, null, null from chosen group by risk
    union all (select 'owner', case when m.user_id is null and ${isById(tx)} then ${GONE}::text else e.owner end, sum(e.count)::int, left(${memberName(tx)}, 200), null from (
        select owner, sum(n) as count from chosen group by owner union all select ${filter.owner}::text, 0 where ${filter.owner?.startsWith('person:') === true}) e
      left join memberships m on m.org_id = ${tx.orgId} and 'person:' || m.user_id::text = e.owner left join users u on u.id = m.user_id group by 2, 4
      order by bool_or(e.owner = ${filter.owner}) desc nulls last, 3 desc, 2 limit 50)
    union all (select 'area', area, sum(n)::int, null, null from chosen group by area order by 3 desc, 2 limit 50)
    union all (select 'source', source, sum(n)::int, null, null from chosen, unnest(sources) source where ${isVisibleName(tx, open, tx.fragment`source`)} group by source order by 3 desc, 2 limit 50)
    union all select 'item', null, e.place::int, null, json_build_object(
      'kind', e.kind, 'id', e.entry_id, 'title', e.title, 'state', e.state, 'risk', e.risk, 'rank', e.list_rank, 'alone', e.alone, 'owner', e.owner, 'ownerName', ${memberName(tx)}, 'ownerIsHere', m.user_id is not null,
      'sources', e.sources, 'area', e.area, 'counts', e.counts, 'leaving', e.leaving, 'proposed', e.proposed, 'revision', e.revision, 'digest', e.digest, 'updatedAt', e.updated_at,
      'waits', case when e.state in ('draft', 'tested', 'outdated') and w.digest = e.digest and w.revision = e.revision then json_build_object(
        'open', w.about->'open', 'writers', w.about->'writers', 'source', w.content->'source', 'hasFailed', exists (select 1 from json_array_elements(w.about->'checks'->'results') r where r->>'outcome' = 'failed')) end)
    from page e left join company_map_entries w on w.org_id = ${tx.orgId} and w.kind = e.kind and w.entry_id = e.entry_id left join memberships m on m.org_id = ${tx.orgId} and 'person:' || m.user_id::text = e.owner left join users u on u.id = m.user_id`
  const of = <T extends string | null>(facet: string) => rows.filter((row) => row.facet === facet).map(({ value, count }) => ({ value: value as T, count }))
  // whoever is looked for is among them, also with no entry in this state: their name stands in the filter
  const owners = rows.filter(({ facet }) => facet === 'owner').map(({ value, count, name }) => ({ value, count, ...(name !== null && { name }) })).sort((a, b) => b.count - a.count)
  const counted = new Map(of<CompanyMapState>('state').map(({ value, count }) => [value, count]))
  return {
    page: rows.filter(({ item }) => item !== null).sort((a, b) => a.count - b.count).map(({ item }) => ({ ...item!, updatedAt: new Date(item!.updatedAt) })),
    facets: {
      total: of('total')[0]!.count, states: Object.fromEntries(COMPANY_MAP_STATES.map((state) => [state, counted.get(state) ?? 0])) as Record<CompanyMapState, number>, leaving: of('leaving')[0]!.count, proposed: of('proposed')[0]!.count,
      kinds: of('kind'), risks: of('risk'), owners, sources: of('source'), areas: of('area'),
    },
  }
}

// ── what changed ─────────────────────────────────────────────────────────────

export interface ChangedRow {
  kind: CompanyMapKind
  id: string
  revision: number
  /** This person sees it now. */
  isVisible: boolean
  /** They saw it before it needed something else. */
  wasVisible: boolean
  /** A text that counted, and nothing came in its place. */
  isOver: boolean
  decision: CompanyMapDecisionKind | null
  by: string | null
}

/** What was written after the write `after`, in the order in which it came, as somebody sees it who gets drafts (`written`) or only what counts. */
export async function changedSince(tx: OrgTx, open: OpenSources, { after, written, limit }: { after: number; written: boolean; limit: number }): Promise<ChangedRow[]> {
  const sees = (needs: SqlFragment) => isVisibleHere(tx, open, needs)
  const x = tx.fragment`x`
  return tx.named('company_map.changed')<ChangedRow>`
    select x.kind, x.entry_id as id, x.revision, ${sees(tx.fragment`x.needs`)} as "isVisible", x.needs_before <> ${NEW} and ${sees(tx.fragment`x.needs_before`)} as "wasVisible", ${written ? tx.fragment`false` : tx.fragment`x.to_version is not null`} as "isOver",
      d.decision, d.person_id as by
    from ${tableOf(tx, written ? 'entries' : 'texts')} ${x}
      left join lateral (select d.decision, d.person_id from company_map_decisions d where d.org_id = x.org_id and d.kind = x.kind and d.entry_id = x.entry_id and d.changed = x.changed order by d.id desc limit 1) d on true
    where x.org_id = ${tx.orgId} and x.changed > ${after} ${written ? tx.fragment`` : tx.fragment`and (x.to_version is null or not exists (
      select 1 from company_map_texts n where n.org_id = x.org_id and n.kind = x.kind and n.entry_id = x.entry_id and n.to_version is null))`}
    order by x.changed, x.kind, x.entry_id limit ${limit}`
}

// ── decisions ────────────────────────────────────────────────────────────────

export interface NewDecision {
  key: CompanyMapKey
  decision: CompanyMapDecisionKind
  digest: string | null
  digestAfter?: string | null
  /** The revision of the entry that the person saw. */
  revision: number
  personId: string | null
  note: string
}

/** Writes who decided what, after the entries: a decision can be read by whoever sees what the entry rested on before it and after it. */
export async function insertDecisions(tx: OrgTx, write: Write, decisions: readonly NewDecision[], version: number | null, needsBefore: ReadonlyMap<string, readonly string[]> = new Map()): Promise<void> {
  for (const part of inParts(decisions)) {
    const values = part.map((d) => ({
      id: Bun.randomUUIDv7(), kind: d.key.kind, entry_id: d.key.id, decision: d.decision, digest: d.digest, digest_after: d.digestAfter ?? null, revision: d.revision, person_id: d.personId, note: d.note, needs: needsBefore.get(nameOf(d.key)) ?? [],
    }))
    await tx.named('company_map.decide')`
      insert into company_map_decisions (org_id, id, kind, entry_id, decision, digest, digest_after, revision, person_id, decided_at, note, version, changed, needs)
      select ${tx.orgId}, r.id, r.kind, r.entry_id, r.decision, r.digest, r.digest_after, r.revision, r.person_id, ${write.at}, r.note, ${version}, ${write.changed},
        array(select jsonb_array_elements_text(r.needs) union select unnest(e.needs) from company_map_entries e where e.org_id = ${tx.orgId} and e.kind = r.kind and e.entry_id = r.entry_id order by 1)
      from jsonb_to_recordset((${{ values }}::jsonb)->'values') as r(id uuid, kind text, entry_id text, decision text, digest text, digest_after text, revision int, person_id uuid, note text, needs jsonb)`
  }
}

interface DecisionRow {
  id: string
  decision: CompanyMapDecisionKind
  personId: string | null
  personName: string | null
  at: Date
  note: string
  digest: string | null
  version: number | null
  needs: string[]
}
const decisionJson = (open: OpenSources, { kind }: CompanyMapKey, { personId, personName, at, version, digest, needs, note, ...row }: DecisionRow): CompanyMapDecision => ({
  // what somebody wrote then can be about a part that was in it and is not for this person
  note: isWhole(open, needs) ? note : '',
  // the digest of a thing is that of the whole. Whoever does not see every source gets it of no thing, so that it does not tell in which one there is more
  ...row, digest: kind === 'thing' && !open.all ? null : digest, person: person(personId, personName), at: at.toISOString(), version: version === null ? null : markOf(open, { version, at }),
})

/** What was decided about an entry, the last one first. `before`: only what was decided before this one, `upTo`: up to this moment. `counts`: only what made a version. `approved`: only approvals of this content. */
export async function decisionsOf(
  tx: OrgTx, { kind, id }: CompanyMapKey, open: OpenSources, limit: number, { before, counts = false, approved, upTo }: { before?: string | undefined; counts?: boolean; approved?: string; upTo?: Date } = {},
): Promise<{ decisions: CompanyMapDecision[]; more: boolean }> {
  const ofEntry = tx.fragment`d.org_id = ${tx.orgId} and d.kind = ${kind} and d.entry_id = ${id}`
  const rows = await tx.named('company_map.decisions')<DecisionRow>`
    select d.id, d.decision, d.person_id as "personId", u.display_name as "personName", d.decided_at as at, d.note, d.digest, d.version, to_jsonb(d.needs) as needs from company_map_decisions d left join users u on u.id = d.person_id
    where ${ofEntry} and ${isVisibleHere(tx, open, tx.fragment`d.needs`)} ${counts ? tx.fragment`and d.version is not null` : tx.fragment``}
      ${before === undefined ? tx.fragment`` : tx.fragment`and (d.decided_at, d.id) < (select d.decided_at, d.id from company_map_decisions d where ${ofEntry} and d.id = ${before})`}
      ${approved === undefined ? tx.fragment`` : tx.fragment`and d.decision = 'approve' and d.digest = ${approved}`} ${upTo === undefined ? tx.fragment`` : tx.fragment`and d.decided_at <= ${upTo}`}
    order by d.decided_at desc, d.id desc limit ${limit + 1}`
  return { decisions: rows.slice(0, limit).map((row) => decisionJson(open, { kind, id }, row)), more: rows.length > limit }
}

export interface GivenApproval {
  personId: string
  name: string | null
  at: Date
}

/** Who has approved this content since the revision `from`: each person once, in the order in which they did. */
export function approvalsOf(tx: OrgTx, { kind, id }: CompanyMapKey, digest: string, from: number): Promise<GivenApproval[]> {
  return tx.named('company_map.approvals')<GivenApproval>`
    select d.person_id as "personId", u.display_name as name, min(d.decided_at) as at from company_map_decisions d join users u on u.id = d.person_id
    where d.org_id = ${tx.orgId} and d.kind = ${kind} and d.entry_id = ${id} and d.decision = 'approve' and d.digest = ${digest} and d.revision >= ${from}
    group by d.person_id, u.display_name order by 3, 1`
}

/** The open entries that this person has approved as they are, which wait for somebody else now: the riskiest first, as in the list. */
export async function approvedBy(tx: OrgTx, open: OpenSources, personId: string, limit: number): Promise<{ total: number; keys: CompanyMapKey[] }> {
  const rows = await tx.named('company_map.approved_by')<CompanyMapKey & { total: number }>`
    with theirs as materialized (
      select e.kind, e.entry_id, e.rank, e.title, e.needs from company_map_entries e join (
        select d.kind, d.entry_id, d.digest, max(d.revision) as revision from company_map_decisions d where d.org_id = ${tx.orgId} and d.person_id = ${personId} and d.decision = 'approve' group by 1, 2, 3) d
        on d.kind = e.kind and d.entry_id = e.entry_id and d.digest = e.digest and d.revision >= e.counts_from
      where e.org_id = ${tx.orgId} and e.state in ('draft', 'tested', 'outdated'))
    select e.kind, e.entry_id as id, count(*) over ()::int as total from theirs e where ${open.all ? tx.fragment`true` : tx.fragment`not (e.needs && ${closedAmong(tx, open, tx.fragment`theirs`)})`}
    order by e.rank, e.title, e.kind, e.entry_id limit ${limit}`
  return { total: rows[0]?.total ?? 0, keys: rows.map(({ kind, id }) => ({ kind, id })) }
}

/** How many entries this person approved since `from`. */
export async function approvedSince(tx: OrgTx, personId: string, from: Date): Promise<number> {
  const [row] = await tx.named('company_map.approved_since')<{ n: number }>`select count(*)::int as n from company_map_decisions where org_id = ${tx.orgId} and person_id = ${personId} and decision = 'approve' and decided_at > ${from}`
  return row!.n
}

/** The content as text, or null for one with a value that no entry can have, such as a number with a point. */
export const isContent = (content: unknown): boolean => {
  try {
    canonicalText(content)
    return true
  } catch {
    return false
  }
}

/** The people who use what changed were told of every version up to this one (versions/tell.ts). False: another worker was faster. */
export async function tellUpTo(tx: OrgTx, from: number, to: number): Promise<boolean> {
  const rows = await tx.named('company_map.tells_up_to')`update company_maps set told_version = ${to} where org_id = ${tx.orgId} and told_version = ${from} returning org_id`
  return rows.length > 0
}
