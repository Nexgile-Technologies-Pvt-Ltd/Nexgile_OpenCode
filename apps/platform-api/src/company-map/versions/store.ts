/**
 * The versions of the company map and the uses of its entries in the database (CMP-7; migration 0791_company_map_versions.sql). Every function runs in the caller's organisation
 * transaction. What somebody may see is looked at in each statement, as everywhere in the map (access.ts): a version in which only other things changed is none for them.
 */
import { isSameForProjects, type SharedEntry, type SharedKind } from '@nexgile/agent-spec/library'
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { CompanyMapBecame, CompanyMapKey, CompanyMapUsePart, CompanyMapVersionMark } from '@nexgile/platform-client'
import { isOpenOrg } from '../../authz/halted.ts'
import { textList } from '../../studio/lists.ts'
import { closedNeeds, type OpenSources } from '../access.ts'
import { keyOfName } from '../needs.ts'
import { headThatCounts, markOf } from '../store.ts'

// ── which version ────────────────────────────────────────────────────────────

export interface VersionAt {
  version: number
  at: Date
}

/** The version that counted at this moment. Null: nothing did yet. */
export async function versionAt(tx: OrgTx, moment: string): Promise<VersionAt | null> {
  const [row] = await tx.named('company_map.version_at')<VersionAt>`select version, made_at as at from company_map_versions where org_id = ${tx.orgId} and made_at <= ${moment} order by made_at desc limit 1`
  return row ? { ...row } : null
}

/** A version by its number. */
export async function versionRow(tx: OrgTx, version: number): Promise<VersionAt | null> {
  const [row] = await tx.named('company_map.version_by_number')<VersionAt>`select version, made_at as at from company_map_versions where org_id = ${tx.orgId} and version = ${version}`
  return row ? { ...row } : null
}

/** When each of these versions was made. */
export async function momentsOf(tx: OrgTx, versions: readonly number[]): Promise<Map<number, string>> {
  const all = [...new Set(versions)]
  const rows = all.length === 0 ? [] : await tx.named('company_map.moments')<VersionAt>`
    select version, made_at as at from company_map_versions where org_id = ${tx.orgId} and version = any(array(select value::int from jsonb_array_elements_text((${{ all }}::jsonb)->'all')))`
  return new Map(rows.map(({ version, at }) => [version, at.toISOString()]))
}

/** The conditions that this person does not fulfil, for a statement that asks it of many texts: `closed` stands before its other parts. */
const closedFirst = (tx: OrgTx, open: OpenSources): SqlFragment => (open.all ? tx.fragment`closed as (select null::text[] as needs)` : tx.fragment`closed as materialized (select ${closedNeeds(tx, open, 'texts')} as needs)`)
const isSeen = (tx: OrgTx, open: OpenSources, needs: SqlFragment): SqlFragment => (open.all ? tx.fragment`true` : tx.fragment`not (${needs} && (select closed.needs from closed))`)

/** The last version of `version` or before it in which something changed that this person may see, for each of these moments, by the moment as it was given. */
export async function marksAt(tx: OrgTx, open: OpenSources, moments: readonly string[]): Promise<Map<string, CompanyMapVersionMark>> {
  const all = [...new Set(moments)]
  if (all.length === 0) return new Map()
  const last = (column: SqlFragment) => tx.fragment`(
    select ${column} from company_map_texts x where x.org_id = ${tx.orgId} and ${column} <= there.version and ${isSeen(tx, open, tx.fragment`x.needs`)} order by ${column} desc limit 1)`
  const rows = await tx.named('company_map.marks')<VersionAt & { moment: string }>`
    with ${closedFirst(tx, open)}, asked as (select m from unnest(${textList(tx, all)}) m)
    select asked.m as moment, v.version, v.made_at as at from asked
      join lateral (select w.version from company_map_versions w where w.org_id = ${tx.orgId} and w.made_at <= asked.m::timestamptz order by w.made_at desc limit 1) there on true
      join company_map_versions v on v.org_id = ${tx.orgId} and v.version = ${open.all ? tx.fragment`there.version` : tx.fragment`greatest(${last(tx.fragment`x.from_version`)}, ${last(tx.fragment`x.to_version`)})`}`
  return new Map(rows.map(({ moment, ...version }) => [moment, markOf(open, version)]))
}

// ── the list of versions ─────────────────────────────────────────────────────

export interface VersionRow extends VersionAt {
  made: string
  byId: string | null
  byName: string | null
  note: string
}

/** Versions before `before`, the last one first, in which something changed that this person may see: of all entries, or of one. */
export async function versionRows(tx: OrgTx, open: OpenSources, { before, entry, limit }: { before: string | null; entry: CompanyMapKey | null; limit: number }): Promise<VersionRow[]> {
  const changedIn = (column: SqlFragment) => tx.fragment`exists (select 1 from company_map_texts x where x.org_id = ${tx.orgId} and ${column} = v.version and ${isSeen(tx, open, tx.fragment`x.needs`)}
    ${entry === null ? tx.fragment`` : tx.fragment`and x.kind = ${entry.kind} and x.entry_id = ${entry.id}`})`
  const rows = await tx.named('company_map.versions')<VersionRow>`
    with ${closedFirst(tx, open)}
    select v.version, v.made_at as at, v.decision as made, v.made_by as "byId", u.display_name as "byName", v.note from company_map_versions v left join users u on u.id = v.made_by
    where v.org_id = ${tx.orgId} and (${before}::timestamptz is null or v.made_at < ${before}::timestamptz)
      and ${open.all && entry === null ? tx.fragment`true` : tx.fragment`(${changedIn(tx.fragment`x.from_version`)} or ${changedIn(tx.fragment`x.to_version`)})`}
    order by v.version desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

/** What became of a text, out of the one before (`o`) and the one after (`n`) as somebody sees them: one that is not for them is not there. */
const became = (tx: OrgTx, [o, n]: readonly [SqlFragment, SqlFragment]): SqlFragment => tx.fragment`
  case when ${n}.kind is null then 'gone' when ${n}.state = 'outdated' then 'outdated' when ${o}.kind is null then 'new' else 'changed' end`

export interface ChangedIn extends CompanyMapKey {
  version: number
  title: string
  became: CompanyMapBecame
}
/** What changed in each of these versions. `hides`: something more did that is not for this person. */
export async function changedIn(tx: OrgTx, open: OpenSources, versions: readonly number[], limit: number): Promise<Map<number, { entries: ChangedIn[]; total: number; hides: boolean; things: string[] }>> {
  const found = new Map(versions.map((version) => [version, { entries: [] as ChangedIn[], total: 0, hides: false, things: [] as string[] }]))
  if (versions.length === 0) return found
  const among = tx.fragment`array(select jsonb_array_elements_text((${{ versions }}::jsonb)->'versions')::int)`
  const side = (column: SqlFragment) => tx.fragment`select x.kind, x.entry_id, x.title, x.state, ${column} as version, ${isSeen(tx, open, tx.fragment`x.needs`)} as seen from company_map_texts x where x.org_id = ${tx.orgId} and ${column} = any(${among})`
  const rows = await tx.named('company_map.changed_in')<ChangedIn & { total: number; hides: boolean; place: number | null; isThing: boolean }>`
    with ${closedFirst(tx, open)}, o as materialized (${side(tx.fragment`x.to_version`)}), n as materialized (${side(tx.fragment`x.from_version`)}),
    hidden as (select version from o where not seen union select version from n where not seen),
    pairs as (
      select coalesce(n.version, o.version) as version, coalesce(n.kind, o.kind) as kind, coalesce(n.entry_id, o.entry_id) as id, coalesce(n.title, o.title) as title, ${became(tx, [tx.fragment`o`, tx.fragment`n`])} as became
      from (select * from n where seen) n full join (select * from o where seen) o on o.version = n.version and o.kind = n.kind and o.entry_id = n.entry_id),
    placed as (select pairs.*, count(*) over (partition by version)::int as total, row_number() over (partition by version order by title, kind, id)::int as place from pairs)
    select p.version, p.kind, p.id, p.title, p.became, p.total, p.place, p.kind = 'thing' and p.became = 'changed' as "isThing", exists (select 1 from hidden h where h.version = p.version) as hides
    from placed p where p.place <= ${limit} or ${open.all ? tx.fragment`false` : tx.fragment`p.kind = 'thing'`} order by p.version desc, p.place`
  for (const { total, hides, place, isThing, ...entry } of rows) {
    const version = found.get(entry.version)!
    Object.assign(version, { total, hides })
    if (place! <= limit) version.entries.push(entry)
    if (isThing) version.things.push(entry.id)
  }
  return found
}

// ── two versions beside each other ───────────────────────────────────────────

export interface Difference extends CompanyMapKey {
  title: string
  became: CompanyMapBecame
  altersNumbers: boolean
}
export interface DifferencePlace {
  alters: boolean
  title: string
  kind: string
  id: string
}
export type Totals = Record<CompanyMapBecame, number>

/** What is different between two versions for this person, those that alter numbers first. Number 0 is before the first one. `among`: only these. `except`: entries of which they see no difference. */
export async function differences(
  tx: OrgTx, open: OpenSources, { from, to, entry, among, except, after, limit }: { from: number; to: number; entry: CompanyMapKey | null; among?: readonly string[]; except: readonly string[]; after: DifferencePlace | null; limit: number },
): Promise<{ page: Difference[]; total: Totals }> {
  const side = (version: number) => tx.fragment`
    select x.kind, x.entry_id, x.title, x.state, x.digest, coalesce(x.meaning, x.digest) as meaning from company_map_texts x
    where x.org_id = ${tx.orgId} and x.from_version <= ${version} and (x.to_version is null or x.to_version > ${version}) and ${isSeen(tx, open, tx.fragment`x.needs`)} ${entry === null ? tx.fragment`` : tx.fragment`and x.kind = ${entry.kind} and x.entry_id = ${entry.id}`}
      ${among === undefined ? tx.fragment`` : tx.fragment`and x.kind || '/' || x.entry_id = any(${textList(tx, among)})`}`
  const [o, n] = [tx.fragment`o`, tx.fragment`n`]
  const rows = await tx.named('company_map.differences')<Difference & { place: number | null; count: number }>`
    with ${closedFirst(tx, open)}, o as materialized (${side(from)}), n as materialized (${side(to)}),
    pairs as materialized (
      select coalesce(n.kind, o.kind) as kind, coalesce(n.entry_id, o.entry_id) as id, coalesce(n.title, o.title) as title, ${became(tx, [o, n])} as became,
        case when o.state = 'approved' and n.state = 'approved' then o.meaning <> n.meaning else coalesce(o.state = 'approved', false) or coalesce(n.state = 'approved', false) end as alters
      from n full join o on o.kind = n.kind and o.entry_id = n.entry_id
      where (o.digest is distinct from n.digest or o.state is distinct from n.state) and not (coalesce(n.kind, o.kind) || '/' || coalesce(n.entry_id, o.entry_id) = any(${textList(tx, except)}))),
    page as (
      select p.* from pairs p where ${after === null} or (not p.alters, p.title, p.kind, p.id) > (${!(after?.alters ?? false)}::boolean, ${after?.title ?? ''}, ${after?.kind ?? ''}, ${after?.id ?? ''} collate "C")
      order by not p.alters, p.title, p.kind, p.id limit ${limit})
    select kind, id, title, became, alters as "altersNumbers", row_number() over (order by not alters, title, kind, id)::int as place, 0 as count from page
    union all select '', '', '', became, false, null, count(*)::int from pairs group by became`
  const total: Totals = { new: 0, changed: 0, outdated: 0, gone: 0 }
  for (const row of rows) if (row.place === null) total[row.became] = row.count
  return { page: rows.filter(({ place }) => place !== null).sort((a, b) => a.place! - b.place!).map(({ place: _place, count: _count, ...row }) => row), total }
}

// ── who uses an entry ────────────────────────────────────────────────────────

export interface NewUse {
  part: CompanyMapUsePart
  id: string
  entries: readonly CompanyMapKey[]
  /** The moment of the version with which it works. Null: always with the one that counts. */
  version: string | null
  at: Date
  /** What it said before stays: for a place that asks one entry now and another one later. */
  adds: boolean
}

/** So often at most a place that asks again and again is written down with the time. */
const SAID_AGAIN = '1 hour'

export async function writeUse(tx: OrgTx, { part, id, entries, version, at, adds }: NewUse): Promise<void> {
  const names = [...new Set(entries.map(({ kind, id: entry }) => `${kind}/${entry}`))].sort()
  if (!adds) await tx.named('company_map.use_over')`
    delete from company_map_uses u where u.org_id = ${tx.orgId} and u.part = ${part} and u.target_id = ${id} and not (u.kind || '/' || u.entry_id = any(${textList(tx, names)}))`
  if (names.length === 0) return
  await tx.named('company_map.use')`
    insert into company_map_uses as u (org_id, part, target_id, kind, entry_id, version_at, used_at)
    select ${tx.orgId}, ${part}, ${id}, split_part(name, '/', 1), substr(name, strpos(name, '/') + 1), ${version}::timestamptz, ${at} from unnest(${textList(tx, names)}) name order by name
    on conflict (org_id, part, target_id, kind, entry_id) do update set version_at = excluded.version_at, used_at = excluded.used_at
      where u.version_at is distinct from excluded.version_at or u.used_at < excluded.used_at - ${SAID_AGAIN}::interval`
}

/** The copies that a place holds, each from the moment at which its text began to count (CMP-5). A copy of another map is none of this one. What it held before and holds no more is over. */
export async function writeCopies(tx: OrgTx, part: CompanyMapUsePart, id: string, copies: ReadonlyArray<CompanyMapKey & { at: string }>, at: Date): Promise<void> {
  const held = copies.length === 0 ? [] : await tx.named('company_map.copies_held')<{ name: string; at: Date }>`
    select t.kind || '/' || t.entry_id as name, v.made_at as at from jsonb_array_elements((${{ copies }}::jsonb)->'copies') c
      join company_map_texts t on t.org_id = ${tx.orgId} and t.kind = c->>'kind' and t.entry_id = c->>'id'
      join company_map_versions v on v.org_id = t.org_id and v.version = t.from_version and v.made_at = (c->>'at')::timestamptz`
  await tx.named('company_map.copies_over')`
    delete from company_map_uses u where u.org_id = ${tx.orgId} and u.part = ${part} and u.target_id = ${id} and not (u.kind || '/' || u.entry_id = any(${textList(tx, held.map(({ name }) => name))}))`
  if (held.length === 0) return
  await tx.named('company_map.copies')`
    insert into company_map_uses as u (org_id, part, target_id, kind, entry_id, version_at, used_at)
    select ${tx.orgId}, ${part}, ${id}, split_part(h->>'name', '/', 1), substr(h->>'name', strpos(h->>'name', '/') + 1), (h->>'at')::timestamptz, ${at} from jsonb_array_elements((${{ held: held.map((one) => ({ name: one.name, at: one.at.toISOString() })) }}::jsonb)->'held') h order by h->>'name'
    on conflict (org_id, part, target_id, kind, entry_id) do update set version_at = excluded.version_at, used_at = excluded.used_at where u.version_at is distinct from excluded.version_at`
}

/** The last moment at which these copies counted, by `name moment`. Null: this one counts still. A copy of a text that the map never had is not among them. */
export async function lastOfCopies(tx: OrgTx, copies: ReadonlyArray<CompanyMapKey & { at: string }>): Promise<Map<string, string | null>> {
  const rows = copies.length === 0 ? [] : await tx.named('company_map.last_of_copies')<{ name: string; last: Date | null }>`
    select (c->>'kind') || '/' || (c->>'id') || ' ' || (c->>'at') as name, e.made_at as last from jsonb_array_elements((${{ copies }}::jsonb)->'copies') c
      join company_map_texts t on t.org_id = ${tx.orgId} and t.kind = c->>'kind' and t.entry_id = c->>'id'
      join company_map_versions v on v.org_id = t.org_id and v.version = t.from_version and v.made_at = (c->>'at')::timestamptz
      left join company_map_versions e on e.org_id = t.org_id and e.version = t.to_version - 1`
  return new Map(rows.map(({ name, last }) => [name, last?.toISOString() ?? null]))
}

export async function deleteUses(tx: OrgTx, part: CompanyMapUsePart, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('company_map.uses_over')`delete from company_map_uses where org_id = ${tx.orgId} and part = ${part} and target_id = any(${textList(tx, ids)})`
}

export interface UseRow {
  part: CompanyMapUsePart
  id: string
  entries: CompanyMapKey[]
  /** The oldest of `moments`. */
  version: string | null
  /** With which version it works, for each of `entries` that it does not use as it counts. */
  moments: ReadonlyMap<string, string>
  usedAt: Date
}

/** The places that use one of these entries, whoever may see them, the last used first. */
export async function usesOf(tx: OrgTx, names: readonly string[]): Promise<UseRow[]> {
  if (names.length === 0) return []
  const rows = await tx.named('company_map.uses')<{ part: CompanyMapUsePart; id: string; names: Array<{ name: string; at: string | null }>; version: Date | null; usedAt: Date }>`
    select u.part, u.target_id as id, jsonb_agg(jsonb_build_object('name', u.kind || '/' || u.entry_id, 'at', u.version_at) order by u.kind, u.entry_id) as names, min(u.version_at) as version, max(u.used_at) as "usedAt" from company_map_uses u
    where u.org_id = ${tx.orgId} and u.kind || '/' || u.entry_id = any(${textList(tx, names)}) and u.kind = any(${textList(tx, [...new Set(names.map((name) => keyOfName(name).kind))])})
    group by u.part, u.target_id order by max(u.used_at) desc, u.part, u.target_id`
  return rows.map(({ names: entries, version, ...row }) => ({
    ...row, entries: entries.map(({ name }) => keyOfName(name)), version: version?.toISOString() ?? null, moments: new Map(entries.flatMap(({ name, at }) => (at === null ? [] : [[name, new Date(at).toISOString()]]))),
  }))
}

/** The entries with which one place works. */
export const usedBy = async (tx: OrgTx, part: CompanyMapUsePart, id: string): Promise<CompanyMapKey[]> =>
  [...(await tx.named('company_map.used_by')<CompanyMapKey>`select u.kind, u.entry_id as id from company_map_uses u where u.org_id = ${tx.orgId} and u.part = ${part} and u.target_id = ${id} order by u.kind, u.entry_id`)].map((row) => ({ ...row }))

/** Which version this place works with, by its id. For a page of the place that says so. */
export async function usedVersions(tx: OrgTx, part: CompanyMapUsePart, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = ids.length === 0 ? [] : await tx.named('company_map.used_versions')<{ id: string; version: Date }>`
    select u.target_id as id, min(u.version_at) as version from company_map_uses u where u.org_id = ${tx.orgId} and u.part = ${part} and u.target_id = any(${textList(tx, ids)}) and u.version_at is not null group by 1`
  return new Map(rows.map(({ id, version }) => [id, version.toISOString()]))
}

/** For each of these entries that counts now: itself and all that it names, also over others in between. */
export async function restsOn(tx: OrgTx, names: readonly string[]): Promise<Map<string, string[]>> {
  const rows = names.length === 0 ? [] : await tx.named('company_map.rests_on')<{ name: string; on: string[] }>`
    with recursive texts as materialized (select x.kind || '/' || x.entry_id as name, x.names from company_map_texts x where x.org_id = ${tx.orgId} and x.to_version is null),
    rests(name, on_name) as (select n, n from unnest(${textList(tx, names)}) n union select r.name, o from rests r join texts t on t.name = r.on_name cross join unnest(t.names) o)
    select name, jsonb_agg(on_name) as on from rests group by name`
  return new Map(rows.map(({ name, on }) => [name, on]))
}

/** The entries that name one of these, also over others in between, with these themselves: for everybody who hears of a change. */
export async function namedFrom(tx: OrgTx, names: readonly string[]): Promise<string[]> {
  const rows = names.length === 0 ? [] : await tx.named('company_map.named_from')<{ name: string }>`
    with recursive edges as materialized (select x.kind || '/' || x.entry_id as name, unnest(x.names) as names from company_map_texts x where x.org_id = ${tx.orgId} and x.to_version is null),
    touched(name) as (select n collate "C" from unnest(${textList(tx, names)}) n union select e.name from touched t join edges e on e.names = t.name)
    select name from touched`
  return rows.map(({ name }) => name)
}

/** `asked`: these entries, each with a moment, and `at`: which version counted at it. */
const atMoments = (tx: OrgTx, pairs: ReadonlyArray<{ name: string; moment: string }>): SqlFragment => tx.fragment`
  asked as (select r->>'name' as name, r->>'moment' as moment from jsonb_array_elements((${{ pairs }}::jsonb)->'pairs') r),
  at as materialized (select m.moment, (select v.version from company_map_versions v where v.org_id = ${tx.orgId} and v.made_at <= m.moment::timestamptz order by v.made_at desc limit 1) as version from (select distinct moment from asked) m)`

/** Which of these entries have another text now than the one that counted at each of these moments, as pairs `name moment`. `onlyWhatCounted`: not one that did not count at its moment. */
export async function changedAfter(tx: OrgTx, pairs: ReadonlyArray<{ name: string; moment: string }>, { onlyWhatCounted = false }: { onlyWhatCounted?: boolean } = {}): Promise<Set<string>> {
  if (pairs.length === 0) return new Set()
  const { version: counts } = await headThatCounts(tx)
  const rows = await tx.named('company_map.changed_after')<{ name: string; moment: string }>`
    with ${atMoments(tx, pairs)}
    select a.name, a.moment from asked a join at on at.moment = a.moment
      left join company_map_texts o on o.org_id = ${tx.orgId} and o.kind = split_part(a.name, '/', 1) and o.entry_id = substr(a.name, strpos(a.name, '/') + 1) and o.from_version <= at.version and (o.to_version is null or o.to_version > at.version)
      left join company_map_texts n on n.org_id = ${tx.orgId} and n.kind = split_part(a.name, '/', 1) and n.entry_id = substr(a.name, strpos(a.name, '/') + 1) and n.to_version is null
    where (o.digest is distinct from n.digest or o.state is distinct from n.state) and not (o.to_version > ${counts} and coalesce(n.from_version > ${counts} and n.state = 'approved', false))
      and (not ${onlyWhatCounted} or coalesce(o.state = 'approved', false))`
  return new Set(rows.map(({ name, moment }) => `${name} ${moment}`))
}

/** Of these pairs those whose text of now has nothing new for a project that holds a copy of the other one: who is responsible and who sees which rows is for each project to say. */
export async function sameForProjects(tx: OrgTx, pairs: ReadonlyArray<{ name: string; moment: string }>): Promise<Set<string>> {
  if (pairs.length === 0) return new Set()
  const { version: counts } = await headThatCounts(tx)
  const text = (at: SqlFragment) => tx.fragment`(select t.content::text from company_map_texts t where t.org_id = ${tx.orgId} and t.kind = split_part(a.name, '/', 1) and t.entry_id = substr(a.name, strpos(a.name, '/') + 1)
    and t.from_version <= ${at} and (t.to_version is null or t.to_version > ${at}) and t.state = 'approved')`
  const rows = await tx.named('company_map.same_for_projects')<{ name: string; moment: string; old: string | null; now: string | null }>`
    with ${atMoments(tx, pairs)} select a.name, a.moment, ${text(tx.fragment`at.version`)} as old, ${text(tx.fragment`${counts}`)} as now from asked a join at on at.moment = a.moment`
  return new Set(rows.flatMap(({ name, moment, old, now }) => (old !== null && now !== null && isSameForProjects(keyOfName(name).kind as SharedKind, JSON.parse(old) as SharedEntry, JSON.parse(now) as SharedEntry) ? [`${name} ${moment}`] : [])))
}

// ── who was told ─────────────────────────────────────────────────────────────

/** Organisations with a version of which nobody was told yet, and that has rested since `restsSince`, or waits since `waitsSince`. */
export const organisationsToTell = async (tx: Tx, { restsSince, waitsSince }: { restsSince: Date; waitsSince: Date }): Promise<string[]> => (await tx.named('company_map.to_tell')<{ id: string }>`
  select m.org_id as id from company_maps m where m.version > m.told_version and ${isOpenOrg(tx, tx.fragment`m.org_id`)} and not exists (select 1 from company_map_gates g where g.org_id = m.org_id and g.counts_version <= m.told_version) and (m.version_at <= ${restsSince}
    or exists (select 1 from company_map_versions v where v.org_id = m.org_id and v.version = m.told_version + 1 and v.made_at <= ${waitsSince}))
  order by m.version_at, m.org_id`).map(({ id }) => id)

export async function toldVersion(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('company_map.told')<{ told: number }>`select told_version as told from company_maps where org_id = ${tx.orgId}`
  return row?.told ?? 0
}

/** Who changed each of these entries last, in the versions after `from` up to `to`. Null: a program, or somebody who is gone. */
export async function changedBy(tx: OrgTx, names: readonly string[], { from, to }: { from: number; to: number }): Promise<Map<string, string | null>> {
  const rows = names.length === 0 ? [] : await tx.named('company_map.changed_by')<{ name: string; by: string | null }>`
    select distinct on (c.name) c.name, v.made_by as by from (
      select x.kind || '/' || x.entry_id as name, unnest(array[x.from_version, x.to_version]) as version from company_map_texts x
      where x.org_id = ${tx.orgId} and x.kind || '/' || x.entry_id = any(${textList(tx, names)}) and (x.to_version is null or x.to_version > ${from}) and x.from_version <= ${to}) c
    join company_map_versions v on v.org_id = ${tx.orgId} and v.version = c.version and v.version > ${from} and v.version <= ${to}
    order by c.name, c.version desc`
  return new Map(rows.map(({ name, by }) => [name, by]))
}
