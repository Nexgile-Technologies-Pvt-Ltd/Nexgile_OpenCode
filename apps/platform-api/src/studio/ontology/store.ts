/**
 * The business maps of Studio's projects in the database (ONT-6; migration 0358_studio_map.sql says what each column is for). The rules are
 * in service.ts and in `@nexgile/agent-ontology/entry`. Every function runs in the caller's organisation transaction.
 *
 * `content` and `about` go in and out as text: their columns are `json`, so the fields of an entry stay in the order of its file.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { EntryKind } from '@nexgile/agent-ontology'
import { aloneBecause, canonicalText, entryDigest, reviewRank, riskOf, type MapEntry, type RemovedEntry } from '@nexgile/agent-ontology/entry'
import { STUDIO_MAP_LIMITS as L, STUDIO_MAP_STATES, type StudioMapAlone, type StudioMapDecision, type StudioMapDecisionKind, type StudioMapItem, type StudioMapKey, type StudioMapReviewers, type StudioMapRisk, type StudioMapState } from '@nexgile/platform-client'
import type { Source } from '@nexgile/agent-spec/schema'
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { textList } from '../lists.ts'
import { person } from '../projects/store.ts'

/** Everything about an entry beside its content. */
export type About = Omit<MapEntry, 'kind' | 'content' | 'state'> & {
  /** Set while the entry is out: who took it out and when, and what a machine found there since. */
  removed?: Pick<RemovedEntry, 'at' | 'by' | 'foundAgain'>
  /** The documents of the sources that are kept here: from the name in `ref` to the file in Knowledge. */
  documents?: Record<string, string>
  /** The file says `state: approved`. That counts for nothing, but a person is told when nobody approved it here. */
  saysApproved?: true
  /**
   * The people whose words stand here and in no version of the package yet (`writers.ts`), by their ids: they are written into the version
   * that brings the words in. Missing for an entry of the package, and for one that waited outside before this was kept.
   */
  writers?: string[]
  /** Who put in each find that waits beside the entry, by its digest. */
  putBy?: Record<string, string>
}

/** An entry with its place in the project. `entry.state` is what it was before when the entry is out. */
export interface MapRow extends Pick<About, 'removed' | 'documents' | 'saysApproved' | 'writers' | 'putBy'> {
  entry: MapEntry
  inPackage: boolean
  revision: number
  digest: string | null
  /** The revision at which somebody last changed what the entry says: approvals from before do not count. */
  countsFrom: number
  updatedAt: Date
}

export const stateOf = (row: Pick<MapRow, 'entry' | 'removed'>): StudioMapState => (row.removed ? 'removed' : row.entry.state)

const clip = (text: string, characters: number): string => {
  const plain = text.toWellFormed().replaceAll('\0', '')
  return [...plain].length <= characters ? plain : [...plain].slice(0, characters).join('')
}

/** The digest of what an entry says, or null when it holds a value that no entry can have, such as a number with a point. */
export async function digestOf(entry: Pick<MapEntry, 'kind' | 'content'>): Promise<string | null> {
  try {
    canonicalText(entry.content)
  } catch {
    return null
  }
  return await entryDigest(entry)
}

const sourcesOf = ({ content: { source } }: MapEntry): Source[] => (Array.isArray(source) ? source : source ? [source] : []).filter((one) => typeof one === 'object' && one !== null)

/** `database orders`: the filter of the list, and what a person reads in it. */
const sourceName = (kind: unknown, ref: unknown): string => clip(`${String(kind)} ${String(ref)}`, 1_100)
export const sourceNames = (entry: MapEntry): string[] => [...new Set(sourcesOf(entry).map(({ kind, ref }) => sourceName(kind, ref)))].slice(0, 20)

// ── the map of a project ─────────────────────────────────────────────────────

export interface MapHead {
  version: number
  peopleForFinal: number
}

/** Holds the map of the project until the end of the transaction. The first look at a map makes its row. */
export async function lockMap(tx: OrgTx, projectId: string): Promise<MapHead> {
  await tx.named('studio.map.begin')`insert into studio_maps (org_id, project_id) values (${tx.orgId}, ${projectId}) on conflict do nothing`
  const [head] = await tx.named('studio.map.lock')<MapHead>`
    select version, people_for_final as "peopleForFinal" from studio_maps where org_id = ${tx.orgId} and project_id = ${projectId} for update`
  return head!
}

export async function readHead(tx: OrgTx, projectId: string): Promise<MapHead | null> {
  const [head] = await tx.named('studio.map.head')<MapHead>`select version, people_for_final as "peopleForFinal" from studio_maps where org_id = ${tx.orgId} and project_id = ${projectId}`
  return head ?? null
}

export async function setHead(tx: OrgTx, projectId: string, to: Partial<MapHead>): Promise<void> {
  await tx.named('studio.map.set')`
    update studio_maps set version = coalesce(${to.version ?? null}::int, version), people_for_final = coalesce(${to.peopleForFinal ?? null}::smallint, people_for_final)
    where org_id = ${tx.orgId} and project_id = ${projectId}`
}

/** The files of the map that changed after version `after`: with their newest content, or null for a file that is gone. */
export function changedFiles(tx: OrgTx, projectId: string, after: number): Promise<Array<{ path: string; content: string | null }>> {
  return tx.named('studio.map.changed_files')<{ path: string; content: string | null }>`
    select f.path, max(f.content) filter (where f.to_version is null) as content from studio_files f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.path like 'ontology/%' and (f.from_version > ${after} or f.to_version > ${after})
    group by f.path order by f.path`
}

/** A new branch gets the map of the one that it is made from (BLD-8), with what people approved there. `version`: up to which of its own versions it is read. */
export async function copyRows(tx: OrgTx, from: string, to: string, version: number): Promise<void> {
  await tx.named('studio.map.copy')`
    insert into studio_maps (org_id, project_id, version, people_for_final) select org_id, ${to}, ${version}, people_for_final from studio_maps where org_id = ${tx.orgId} and project_id = ${from}`
  await tx.named('studio.map.copy_entries')`
    insert into studio_map_entries (org_id, project_id, kind, entry_id, in_package, state, revision, content, digest, about, counts_from, title, owner, risk, rank, alone, sources, updated_at)
    select org_id, ${to}, kind, entry_id, in_package, state, revision, content, digest, about, counts_from, title, owner, risk, rank, alone, sources, updated_at from studio_map_entries where org_id = ${tx.orgId} and project_id = ${from}`
  // the version of a decision is one of the other branch, where it changed the file
  await tx.named('studio.map.copy_decisions')`
    insert into studio_map_decisions (id, org_id, project_id, kind, entry_id, decision, digest, digest_after, revision, person_id, decided_at, note, version)
    select gen_random_uuid(), org_id, ${to}, kind, entry_id, decision, digest, digest_after, revision, person_id, decided_at, note, null from studio_map_decisions where org_id = ${tx.orgId} and project_id = ${from}`
}

// ── entries ──────────────────────────────────────────────────────────────────

interface EntryRow {
  kind: EntryKind
  inPackage: boolean
  state: StudioMapState
  revision: number
  content: string
  digest: string | null
  about: string
  countsFrom: number
  updatedAt: Date
}

function fromRow({ kind, state, content, about, ...row }: EntryRow): MapRow {
  const { removed, documents, saysApproved, writers, putBy, ...rest } = JSON.parse(about) as About
  const before = rest.approved === undefined ? 'draft' : rest.outdated === undefined ? 'approved' : 'outdated'
  return {
    ...row,
    entry: { kind, content: JSON.parse(content) as MapEntry['content'], state: state === 'removed' ? before : state, ...rest },
    ...(removed && { removed }),
    ...(documents && { documents }),
    ...(saysApproved && { saysApproved }),
    ...(writers && { writers }),
    ...(putBy && { putBy }),
  }
}

const entriesWith = (tx: OrgTx) => tx.fragment`
  e.kind, e.in_package as "inPackage", e.state, e.revision, e.content::text as content, e.digest, e.about::text as about, e.counts_from as "countsFrom", e.updated_at as "updatedAt"
  from studio_map_entries e`

export async function readEntry(tx: OrgTx, projectId: string, { kind, id }: StudioMapKey): Promise<MapRow | null> {
  const [row] = await tx.named('studio.map.entry')<EntryRow>`select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind = ${kind} and e.entry_id = ${id}`
  return row ? fromRow(row) : null
}

/** Entries with their content: those of `keys`, or all of them. */
export async function readEntries(tx: OrgTx, projectId: string, keys: readonly StudioMapKey[] | null = null): Promise<MapRow[]> {
  const rows = await tx.named('studio.map.entries')<EntryRow>`
    select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.project_id = ${projectId}
      and (${keys === null} or (e.kind, e.entry_id) in (select k->>'kind', k->>'id' from jsonb_array_elements((${{ keys: keys ?? [] }}::jsonb)->'keys') k))
    order by e.kind, e.entry_id`
  return rows.map(fromRow)
}

/** What an agent calls out of this source: its reads and actions that are not out, with their content. */
export async function callsOfSource(tx: OrgTx, projectId: string, { kind, ref }: Pick<Source, 'kind' | 'ref'>): Promise<MapRow[]> {
  const rows = await tx.named('studio.map.calls_of_source')<EntryRow>`
    select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind in ('read', 'action') and e.state <> 'removed' and ${sourceName(kind, ref)} = any(e.sources)
    order by e.kind desc, e.entry_id`
  return rows.map(fromRow)
}

/** What every read and every action is called, also those that are out. */
export async function namesOfCalls(tx: OrgTx, projectId: string): Promise<{ read: Set<string>; action: Set<string> }> {
  const rows = await tx.named('studio.map.names_of_calls')<{ kind: 'read' | 'action'; id: string }>`
    select kind, entry_id as id from studio_map_entries where org_id = ${tx.orgId} and project_id = ${projectId} and kind in ('read', 'action')`
  const of = (kind: 'read' | 'action') => new Set(rows.filter((row) => row.kind === kind).map(({ id }) => id))
  return { read: of('read'), action: of('action') }
}

/** Those sources, the one with the most calls first. */
export async function sourcesOfCalls(tx: OrgTx, projectId: string, kinds: readonly Source['kind'][], limit: number): Promise<Array<{ kind: Source['kind']; ref: string; calls: number }>> {
  const rows = await tx.named('studio.map.sources_of_calls')<{ name: string; calls: number }>`
    select s.name, count(*)::int as calls from studio_map_entries e, unnest(e.sources) s(name)
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind in ('read', 'action') and e.state <> 'removed' and split_part(s.name, ' ', 1) = any(${textList(tx, kinds)})
    group by s.name order by count(*) desc, s.name limit ${limit}`
  return rows.map(({ name, calls }) => ({ kind: name.slice(0, name.indexOf(' ')) as Source['kind'], ref: name.slice(name.indexOf(' ') + 1), calls }))
}

/** What the map knows about the variants of these rules, also about those that are out. */
export async function readVariants(tx: OrgTx, projectId: string, rules: readonly string[]): Promise<MapRow[]> {
  if (rules.length === 0) return []
  const rows = await tx.named('studio.map.variants')<EntryRow>`
    select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind = 'variant' and split_part(e.entry_id, '.', 1) = any(${textList(tx, rules)})
    order by e.entry_id`
  return rows.map(fromRow)
}

/** The links that have one of these objects on each side. */
export async function linksAmong(tx: OrgTx, projectId: string, objects: readonly string[]): Promise<MapRow[]> {
  const rows = await tx.named('studio.map.links_among')<EntryRow>`
    select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind = 'link' and e.state <> 'removed'
      and e.content->'from'->>'object' = any(${textList(tx, objects)}) and e.content->'to'->>'object' = any(${textList(tx, objects)})`
  return rows.map(fromRow)
}

/** The words that say when the business year begins, or which days are working days: these change what a query counts. */
export async function wordsOfDays(tx: OrgTx, projectId: string): Promise<MapRow[]> {
  const rows = await tx.named('studio.map.words_of_days')<EntryRow>`
    select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind = 'word' and e.state <> 'removed'
      and (e.content->'business_year' is not null or e.content->'working_days' is not null)`
  return rows.map(fromRow)
}

/** The links and the things that name one of these, each as `object/order`. A match that a part needs is named by its thing. */
export async function entriesBeside(tx: OrgTx, projectId: string, names: readonly string[]): Promise<MapRow[]> {
  if (names.length === 0) return []
  const idsOf = (kind: string) => textList(tx, names.flatMap((name) => (name.startsWith(`${kind}/`) ? [name.slice(kind.length + 1)] : [])))
  const [objects, things] = [idsOf('object'), idsOf('thing')]
  const isEnd = (side: SqlFragment) => tx.fragment`e.content->${side}->>'object' = any(${objects}) or e.content->${side}->>'thing' = any(${things})`
  const rows = await tx.named('studio.map.beside')<EntryRow>`
    select ${entriesWith(tx)} where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.state <> 'removed' and (
      (e.kind = 'link' and (${isEnd(tx.fragment`'from'`)} or ${isEnd(tx.fragment`'to'`)}))
      or (e.kind = 'thing' and exists (select 1 from json_each(case when json_typeof(e.content->'in') = 'object' then e.content->'in' end) part where part.value->>'object' = any(${objects}))))`
  return rows.map(fromRow)
}

const nameOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** Every entry whose first source is this one: what it is called, and where it stands there. */
export async function entriesOfSource(tx: OrgTx, projectId: string, { kind, ref }: Pick<Source, 'kind' | 'ref'>): Promise<Array<StudioMapKey & { title: string; state: StudioMapState; place: string | null; connection: string | null }>> {
  const rows = await tx.named('studio.map.of_source')<{ kind: EntryKind; id: string; title: string; state: StudioMapState; source: unknown; connection: unknown }>`
    select e.kind, e.entry_id as id, e.title, e.state, e.content->'source' as source, e.content->'connection' as connection
    from studio_map_entries e where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and ${sourceName(kind, ref)} = any(e.sources)
    order by e.kind, e.entry_id`
  return rows.flatMap(({ source, connection, ...row }) => {
    const first = (Array.isArray(source) ? source[0] : source) as Partial<Source> | null
    return first?.kind === kind && first.ref === ref ? [{ ...row, place: nameOrNull(first.place), connection: nameOrNull(connection) }] : []
  })
}

/** What a caller writes: the revision counts up by itself. `restart`: what people approved before does not count any more. */
export type NewRow = Omit<MapRow, 'revision' | 'digest' | 'updatedAt' | 'countsFrom'> & { restart?: true }

const PART = 200

function aboutText({ entry, removed, documents, saysApproved, writers, putBy }: NewRow): string {
  const { kind: _kind, content: _content, state: _state, ...rest } = entry
  const waiting = Object.entries(putBy ?? {}).filter(([digest]) => entry.proposals?.some((one) => one.digest === digest))
  return JSON.stringify({
    ...rest, ...(removed && { removed }), ...(documents && { documents }), ...(saysApproved && { saysApproved }), ...(writers && { writers: [...new Set(writers)] }), ...(waiting.length > 0 && { putBy: Object.fromEntries(waiting) }),
  } satisfies About)
}

/**
 * Writes what is known about entries that say the same as before, such as the time of the last checks. Their revision stays, so somebody who
 * has one of them open can still decide about it.
 */
export async function writeAbout(tx: OrgTx, projectId: string, rows: readonly NewRow[]): Promise<void> {
  for (let start = 0; start < rows.length; start += PART) {
    const part = rows.slice(start, start + PART).map((row) => ({ kind: row.entry.kind, id: row.entry.content.id, about: aboutText(row) }))
    await tx.named('studio.map.write_about')`
      update studio_map_entries e set about = r.about::json from jsonb_to_recordset((${{ rows: part }}::jsonb)->'rows') as r(kind text, id text, about text)
      where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind = r.kind and e.entry_id = r.id`
  }
}

/** Writes entries, new ones and those that are there. */
export async function writeEntries(tx: OrgTx, projectId: string, rows: readonly NewRow[], at: Date): Promise<void> {
  for (let start = 0; start < rows.length; start += PART) {
    const part = await Promise.all(
      rows.slice(start, start + PART).map(async (row) => {
        const { entry, inPackage, restart, removed } = row
        const { kind, content, state } = entry
        return {
          kind, entry_id: content.id, in_package: inPackage, state: removed ? 'removed' : state, content: JSON.stringify(content), digest: await digestOf(entry), about: aboutText(row),
          restart: restart === true, title: clip(String(content.title ?? ''), 400).trim() || content.id, owner: typeof content.owner === 'string' ? clip(content.owner, 400) : null,
          risk: riskOf(entry), rank: reviewRank(entry), alone: aloneBecause(entry), sources: sourceNames(entry),
        }
      }),
    )
    await tx.named('studio.map.write')`
      insert into studio_map_entries (org_id, project_id, kind, entry_id, in_package, state, content, digest, about, title, owner, risk, rank, alone, sources, updated_at)
      select ${tx.orgId}, ${projectId}, r.kind, r.entry_id, r.in_package, r.state, r.content::json, r.digest, r.about::json, r.title, r.owner, r.risk, r.rank, r.alone,
        array(select jsonb_array_elements_text(r.sources)), ${at}
      from jsonb_to_recordset((${{ rows: part }}::jsonb)->'rows') as r(kind text, entry_id text, in_package boolean, state text, content text, digest text, about text, restart boolean, title text, owner text,
        risk text, rank smallint, alone text, sources jsonb)
      on conflict (org_id, project_id, kind, entry_id) do update set in_package = excluded.in_package, state = excluded.state, revision = studio_map_entries.revision + 1, content = excluded.content,
        digest = excluded.digest, about = excluded.about, title = excluded.title, owner = excluded.owner, risk = excluded.risk, rank = excluded.rank, alone = excluded.alone,
        sources = excluded.sources, updated_at = excluded.updated_at`
    const restarted = part.filter((row) => row.restart).map(({ kind, entry_id: id }) => ({ kind, id }))
    if (restarted.length > 0) {
      await tx.named('studio.map.restart')`
        update studio_map_entries e set counts_from = e.revision from jsonb_to_recordset((${{ rows: restarted }}::jsonb)->'rows') as r(kind text, id text)
        where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind = r.kind and e.entry_id = r.id`
    }
  }
}

// ── the list ─────────────────────────────────────────────────────────────────

export interface ListFilter {
  states: readonly StudioMapState[]
  kind: EntryKind | null
  risk: StudioMapRisk | null
  /** `none`: without an owner. */
  owner: string | null
  source: string | null
  search: string
}

/** The last entry of the page before. */
export interface ListPlace {
  rank: number
  title: string
  kind: EntryKind
  id: string
}

interface ItemRow {
  kind: EntryKind
  id: string
  title: string
  state: StudioMapState
  risk: StudioMapRisk
  rank: number
  alone: StudioMapAlone | null
  owner: string | null
  sources: string[]
  inPackage: boolean
  revision: number
  digest: string | null
  updatedAt: Date
}

const filtered = (tx: OrgTx, projectId: string, f: ListFilter) => tx.fragment`
  e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.state = any(${textList(tx, f.states)})
  and (${f.kind}::text is null or e.kind = ${f.kind}) and (${f.risk}::text is null or e.risk = ${f.risk})
  and (${f.owner}::text is null or case when ${f.owner}::text = 'none' then e.owner is null else e.owner = ${f.owner} end)
  and (${f.source}::text is null or ${f.source}::text = any(e.sources))
  and (${f.search === ''} or e.title ~ ${lookedForIn(f.search)} or e.entry_id ~ ${lookedForIn(f.search)})`

export const itemJson = ({ rank: _rank, updatedAt, ...row }: ItemRow): StudioMapItem => ({ ...row, updatedAt: updatedAt.toISOString() })

/** One page: the riskiest entries first, then by title. */
export function listEntries(tx: OrgTx, projectId: string, filter: ListFilter, after: ListPlace | null, limit: number): Promise<ItemRow[]> {
  return tx.named('studio.map.list')<ItemRow>`
    select e.kind, e.entry_id as id, e.title, e.state, e.risk, e.rank, e.alone, e.owner, to_jsonb(e.sources) as sources, e.in_package as "inPackage", e.revision, e.digest, e.updated_at as "updatedAt"
    from studio_map_entries e where ${filtered(tx, projectId, filter)}
      and (${after === null} or (e.rank, e.title, e.kind, e.entry_id) > (${after?.rank ?? 0}::smallint, ${after?.title ?? ''}, ${after?.kind ?? ''}, ${after?.id ?? ''} collate "C"))
    order by e.rank, e.title, e.kind, e.entry_id limit ${limit}`
}

export async function countFiltered(tx: OrgTx, projectId: string, filter: ListFilter): Promise<number> {
  const [row] = await tx.named('studio.map.list_count')<{ n: number }>`select count(*)::int as n from studio_map_entries e where ${filtered(tx, projectId, filter)}`
  return row!.n
}

/** How many entries the map has. What somebody took out is only kept so that no program brings it in again, and takes no room. */
export const countEntries = (tx: OrgTx, projectId: string): Promise<number> =>
  countFiltered(tx, projectId, { states: STUDIO_MAP_STATES.filter((state) => state !== 'removed'), kind: null, risk: null, owner: null, source: null, search: '' })

export interface Facets {
  states: Record<StudioMapState, number>
  kinds: Array<{ value: EntryKind; count: number }>
  risks: Array<{ value: StudioMapRisk; count: number }>
  owners: Array<{ value: string | null; count: number }>
  sources: Array<{ value: string; count: number }>
}

/** How many entries there are of each: the states over the whole map, everything else in the chosen states. */
export async function facetsOf(tx: OrgTx, projectId: string, states: readonly StudioMapState[]): Promise<Facets> {
  const rows = await tx.named('studio.map.facets')<{ facet: string; value: string | null; count: number }>`
    with chosen as (select e.kind, e.risk, e.owner, e.sources from studio_map_entries e where ${filtered(tx, projectId, { states, kind: null, risk: null, owner: null, source: null, search: '' })})
    select 'state' as facet, state as value, count(*)::int as count from studio_map_entries where org_id = ${tx.orgId} and project_id = ${projectId} group by state
    union all select 'kind', kind, count(*)::int from chosen group by kind
    union all select 'risk', risk, count(*)::int from chosen group by risk
    union all (select 'owner', owner, count(*)::int from chosen group by owner order by 3 desc, 2 limit 50)
    union all (select 'source', source, count(*)::int from chosen, unnest(sources) source group by source order by 3 desc, 2 limit 50)`
  const of = <T extends string | null>(facet: string) => rows.filter((row) => row.facet === facet).map(({ value, count }) => ({ value: value as T, count }))
  const counted = new Map(of<StudioMapState>('state').map(({ value, count }) => [value, count]))
  const all = (state: StudioMapState) => counted.get(state) ?? 0
  return {
    states: { draft: all('draft'), tested: all('tested'), approved: all('approved'), outdated: all('outdated'), removed: all('removed') },
    kinds: of('kind'), risks: of('risk'), owners: of('owner'), sources: of('source'),
  }
}

// ── decisions ────────────────────────────────────────────────────────────────

export interface NewDecision {
  key: StudioMapKey
  decision: StudioMapDecisionKind
  digest: string | null
  digestAfter?: string | null
  /** The revision of the entry that the person saw. */
  revision: number
  /** Null: their account was deleted. */
  personId: string | null
  at: Date
  note: string
  version: number | null
}

export async function insertDecisions(tx: OrgTx, projectId: string, decisions: readonly NewDecision[]): Promise<void> {
  const rows = decisions.map((d) => ({
    id: Bun.randomUUIDv7(), kind: d.key.kind, entry_id: d.key.id, decision: d.decision, digest: d.digest, digest_after: d.digestAfter ?? null, revision: d.revision, person_id: d.personId, decided_at: d.at.toISOString(), note: d.note, version: d.version,
  }))
  await tx.named('studio.map.decide')`
    insert into studio_map_decisions (id, org_id, project_id, kind, entry_id, decision, digest, digest_after, revision, person_id, decided_at, note, version)
    select r.id, ${tx.orgId}, ${projectId}, r.kind, r.entry_id, r.decision, r.digest, r.digest_after, r.revision, r.person_id, r.decided_at, r.note, r.version
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as r(id uuid, kind text, entry_id text, decision text, digest text, digest_after text, revision int, person_id uuid, decided_at timestamptz, note text, version int)`
}

/** The last approval of each of these contents before `until`, unless somebody decided about the entry after it (BLD-9). */
export async function approvalsBefore(tx: OrgTx, projectId: string, entries: ReadonlyArray<StudioMapKey & { digest: string }>, until: Date): Promise<Array<StudioMapKey & { digest: string; personId: string | null; at: Date; note: string }>> {
  if (entries.length === 0) return []
  return tx.named('studio.map.approvals_before')`
    select r.kind, r.id, r.digest, d.person_id as "personId", d.decided_at as at, d.note from jsonb_to_recordset((${{ entries }}::jsonb)->'entries') as r(kind text, id text, digest text)
      join lateral (select person_id, decided_at, note from studio_map_decisions d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = r.kind and d.entry_id = r.id and d.decision = 'approve' and d.digest = r.digest and d.decided_at <= ${until}
        order by d.decided_at desc, d.id desc limit 1) d on true
    where not exists (select 1 from studio_map_decisions l where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.kind = r.kind and l.entry_id = r.id and l.decision <> 'approve' and l.decided_at > ${until})`
}

/** Who has decided about the words of this entry while it was outside the package. */
export async function decidedOutside(tx: OrgTx, projectId: string, { kind, id }: StudioMapKey): Promise<string[]> {
  const rows = await tx.named('studio.map.decided_outside')<{ id: string }>`
    select distinct person_id as id from studio_map_decisions where org_id = ${tx.orgId} and project_id = ${projectId} and kind = ${kind} and entry_id = ${id}
      and version is null and decision in ('change', 'give', 'take', 'bring_back') and person_id is not null order by 1`
  return rows.map((row) => row.id)
}

/** Whether some version of the project has this file, or had it. */
export async function wasInPackage(tx: OrgTx, projectId: string, path: string): Promise<boolean> {
  return (await tx.named('studio.map.was_in_package')`select 1 from studio_files where org_id = ${tx.orgId} and project_id = ${projectId} and path = ${path} limit 1`).length > 0
}

interface DecisionRow {
  id: string
  decision: StudioMapDecisionKind
  personId: string | null
  personName: string | null
  at: Date
  note: string
  digest: string | null
  version: number | null
}

const decisionJson = ({ personId, personName, at, ...row }: DecisionRow): StudioMapDecision => ({ ...row, person: person(personId, personName), at: at.toISOString() })

/**
 * What was decided about an entry, the last one first. `before`: only what was decided before this one. `approved`: only approvals of this
 * content.
 */
export async function decisionsOf(tx: OrgTx, projectId: string, { kind, id }: StudioMapKey, limit: number, { before, approved }: { before?: string; approved?: string } = {}): Promise<{ decisions: StudioMapDecision[]; more: boolean }> {
  const ofEntry = tx.fragment`d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = ${kind} and d.entry_id = ${id}`
  const rows = await tx.named('studio.map.decisions')<DecisionRow>`
    select d.id, d.decision, d.person_id as "personId", u.display_name as "personName", d.decided_at as at, d.note, d.digest, d.version
    from studio_map_decisions d left join users u on u.id = d.person_id
    where ${ofEntry}
      ${before === undefined ? tx.fragment`` : tx.fragment`and (d.decided_at, d.id) < (select d.decided_at, d.id from studio_map_decisions d where ${ofEntry} and d.id = ${before})`}
      ${approved === undefined ? tx.fragment`` : tx.fragment`and d.decision = 'approve' and d.digest = ${approved}`}
    order by d.decided_at desc, d.id desc limit ${limit + 1}`
  return { decisions: rows.slice(0, limit).map(decisionJson), more: rows.length > limit }
}

export interface GivenApproval {
  personId: string
  name: string | null
  /** Null for somebody who left the organisation. */
  email: string | null
  at: Date
}

/** Who has approved this content since the revision `from`: each person once, in the order in which they did. */
export function approvalsOf(tx: OrgTx, projectId: string, { kind, id }: StudioMapKey, digest: string, from: number): Promise<GivenApproval[]> {
  return tx.named('studio.map.approvals')<GivenApproval>`
    select d.person_id as "personId", u.display_name as name, u.primary_email::text as email, min(d.decided_at) as at from studio_map_decisions d left join users u on u.id = d.person_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = ${kind} and d.entry_id = ${id} and d.decision = 'approve' and d.digest = ${digest} and d.revision >= ${from}
      and d.person_id is not null
    group by d.person_id, u.display_name, u.primary_email order by 4, 1`
}

/** The open entries that this person has approved as they are, which wait for somebody else now: the riskiest first, as in the list. */
export async function approvedBy(tx: OrgTx, projectId: string, personId: string, limit: number): Promise<{ total: number; keys: StudioMapKey[] }> {
  const rows = await tx.named('studio.map.approved_by')<StudioMapKey & { total: number }>`
    select e.kind, e.entry_id as id, count(*) over ()::int as total from studio_map_entries e
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.state in ('draft', 'tested', 'outdated') and e.digest is not null and exists (
      select 1 from studio_map_decisions d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.person_id = ${personId} and d.decision = 'approve'
        and d.kind = e.kind and d.entry_id = e.entry_id and d.digest = e.digest and d.revision >= e.counts_from)
    order by e.rank, e.title, e.kind, e.entry_id limit ${limit}`
  return { total: rows[0]?.total ?? 0, keys: rows.map(({ kind, id }) => ({ kind, id })) }
}

/** How many entries this person approved here since `from`. */
export async function approvedSince(tx: OrgTx, projectId: string, personId: string, from: Date): Promise<number> {
  const [row] = await tx.named('studio.map.approved_since')<{ n: number }>`
    select count(*)::int as n from studio_map_decisions where org_id = ${tx.orgId} and project_id = ${projectId} and person_id = ${personId} and decision = 'approve' and decided_at > ${from}`
  return row!.n
}

interface BurstRow {
  personId: string | null
  at: Date
  /** Approvals at this moment, and within the time before it. */
  count: number
  within: number
  /** The first approval within that time. */
  began: Date
}

/** Who decided how much, those who approved the most first, with the times in which somebody approved very many entries very fast. */
export async function reviewersOf(tx: OrgTx, projectId: string): Promise<StudioMapReviewers['people']> {
  const people = await tx.named('studio.map.reviewers')<{ personId: string | null; name: string | null; approved: number; rejected: number; changed: number; first: Date; last: Date }>`
    select d.person_id as "personId", u.display_name as name, count(*) filter (where d.decision = 'approve')::int as approved, count(*) filter (where d.decision = 'reject')::int as rejected,
      count(*) filter (where d.decision in ('change', 'take', 'give'))::int as changed, min(d.decided_at) as first, max(d.decided_at) as last
    from studio_map_decisions d left join users u on u.id = d.person_id where d.org_id = ${tx.orgId} and d.project_id = ${projectId}
    group by d.person_id, u.display_name order by 3 desc, 7 desc, 1 limit 200`
  const moments = await tx.named('studio.map.fast')<BurstRow>`
    with moments as (
      select person_id, decided_at, count(*)::int as count from studio_map_decisions
      where org_id = ${tx.orgId} and project_id = ${projectId} and decision = 'approve' group by person_id, decided_at),
    counted as (
      select *, sum(count) over close::int as within, min(decided_at) over close as began
      from moments window close as (partition by person_id order by decided_at range between make_interval(secs => ${L.fastSeconds}) preceding and current row))
    select person_id as "personId", decided_at as at, count, within, began from counted where within >= ${L.fastApprovals} order by person_id, decided_at limit 5000`
  return people.map(({ personId, name, first, last, ...counts }) => ({
    person: person(personId, name), ...counts, first: first.toISOString(), last: last.toISOString(), fast: burstsOf(moments.filter((moment) => moment.personId === personId)),
  }))
}

/** Moments that follow each other within the time are one burst. It began with the first approval that counted for it. */
function burstsOf(moments: readonly BurstRow[]): StudioMapReviewers['people'][number]['fast'] {
  const bursts: Array<{ from: number; to: number; count: number }> = []
  for (const { at, count, within, began } of moments) {
    const last = bursts.at(-1)
    if (last && at.getTime() - last.to <= L.fastSeconds * 1_000) {
      last.to = at.getTime()
      last.count += count
    } else bursts.push({ from: began.getTime(), to: at.getTime(), count: within })
  }
  return bursts.slice(-20).map(({ from, to, count }) => ({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), count }))
}

/** Gives entries another id, with everything that people decided about them. The row and its content are written afterwards. */
export async function renameEntries(tx: OrgTx, projectId: string, names: ReadonlyArray<StudioMapKey & { to: string }>): Promise<void> {
  if (names.length === 0) return
  const rows = names.map(({ kind, id, to }) => ({ kind, id, to }))
  await tx.named('studio.map.rename')`
    update studio_map_entries e set entry_id = n."to" from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as n(kind text, id text, "to" text)
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.kind = n.kind and e.entry_id = n.id`
  await tx.named('studio.map.rename_decisions')`
    update studio_map_decisions d set entry_id = n."to" from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as n(kind text, id text, "to" text)
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = n.kind and d.entry_id = n.id`
}
