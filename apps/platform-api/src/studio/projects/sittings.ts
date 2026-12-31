/**
 * The sittings of a project (#1505, docs/agents/projects.md, "Sittings" and "Room for new versions").
 *
 * Each finished change on the canvas is a version of its own: that is right for undo and for two people at once, and it makes hundreds of
 * versions in an hour. A sitting is what one person changed in one go. The list of versions shows a sitting as one line, and a project that
 * is about to be full gives up versions from the middle of old sittings. Where that is not enough, one version is left of each hour, then of
 * each day and at last of each month (#1683), so that no project is ever full for good.
 *
 * Migrations 0369 and 0370 (studio_sittings, studio_version_words) and 0382_studio_version_periods.sql say what the columns hold. Every
 * function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_VERSION_MARKS, type StudioSitting, type StudioVersionMark } from '@nexgile/platform-client'
import { intList, textList } from '../lists.ts'
import { findVersions, versionJson } from './store.ts'

/** More than this between two versions, and the second one begins another sitting. */
export const SITTING_GAP_MINUTES = 10
/** Versions of a sitting that ended less long ago stay: a page that is still open may have changes on one of them. */
export const SITTING_IS_OLD_AFTER_MS = 24 * 60 * 60 * 1000
/** How many versions make room at a time, so that not every save has to look for some. */
const ROOM = 500

/**
 * What names a version, so that it stands on a line of its own. In Git it is where the branch and the pull request stand now, what came from
 * there, and the end of each merged pull request. A project that is connected has a commit for every single version, and all of those
 * would be no sittings any more.
 */
const named = (tx: OrgTx, projectId: string) => tx.fragment`
  select project_version as version, 'release' as mark from studio_releases where org_id = ${tx.orgId} and project_id = ${projectId}
  union select project_version, 'tests' from studio_test_reports where org_id = ${tx.orgId} and project_id = ${projectId} and project_version is not null
  union select version, 'git' from studio_git_commits where org_id = ${tx.orgId} and project_id = ${projectId} and read_commit is not null
  union select version, 'git' from studio_versions where org_id = ${tx.orgId} and project_id = ${projectId} and 'pull_request' = any(kept_for)
  union select (at.place->>'version')::int, 'git' from studio_git_links l cross join lateral (values (l.place), (l.request)) as at (place)
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and at.place->>'commit' is not null and at.place->>'together' is null
  union select version, 'lock' from studio_project_locks where org_id = ${tx.orgId} and project_id = ${projectId}`

/**
 * The versions of a project with the number of their line. A version begins a line when it or the one before stands alone, when another
 * person made it or the same one in another way, when the one before was compared with something or a person wrote words for it, and after a
 * pause. One that others were put into follows the one before it in the same sitting, however long that was before; but one that is left of an
 * hour, a day or a month has the changes of several sittings and stands alone.
 */
const linesOf = (tx: OrgTx, projectId: string) => tx.fragment`
  seen as (
    select v.version, v.made_by, v.created_by, v.token_id, v.created_at, v.stands_for, v.kept_for, v.restored_from is not null or 'period' = any(v.kept_for) or v.version in (select version from named) as alone
    from studio_versions v where v.org_id = ${tx.orgId} and v.project_id = ${projectId}),
  begun as (
    select seen.*, case
        when lag(version) over earlier is null or alone or lag(alone) over earlier or lag(kept_for) over earlier && array['comparison', 'words'] then 1
        when made_by <> lag(made_by) over earlier or created_by is distinct from lag(created_by) over earlier or token_id is distinct from lag(token_id) over earlier then 1
        when stands_for > 1 then 0
        when created_at - lag(created_at) over earlier > make_interval(mins => ${SITTING_GAP_MINUTES}) then 1
        else 0 end as begins
    from seen window earlier as (order by version)),
  lines as (select begun.*, sum(begins) over (order by version) as line from begun)`

interface Line {
  first: number
  last: number
  before: number | null
  startedAt: Date
  versions: number
  changes: number
  marks: StudioVersionMark[]
}

/** The newest sittings first, those before version `before` only. */
export async function listSittings(tx: OrgTx, projectId: string, before: number | null, limit: number): Promise<StudioSitting[]> {
  const lines = await tx.named('studio.sittings.list')<Line>`
    with named as (${named(tx, projectId)}), ${linesOf(tx, projectId)},
    page as (
      select min(version) as first, max(version) as last, min(created_at) as started, count(*)::int as versions, sum(stands_for)::int as changes from lines group by line
      having ${before}::int is null or max(version) < ${before}::int order by last desc limit ${limit})
    select p.first, p.last, p.started as "startedAt", p.versions, p.changes, (select max(version) from seen where version < p.first) as before,
      (select coalesce(json_agg(mark), '[]') from (select mark from named where version = p.last union select 'comparison' from seen where version = p.last and 'comparison' = any(kept_for)) m) as marks
    from page p order by p.last desc`
  const versions = new Map((await findVersions(tx, projectId, lines.map(({ last }) => last))).map((row) => [row.version, row]))
  return lines.map(({ last, startedAt, marks, ...line }) => ({
    ...line, last: versionJson(versions.get(last)!), startedAt: startedAt.toISOString(), marks: STUDIO_VERSION_MARKS.filter((mark) => marks.includes(mark)),
  }))
}

/**
 * Why a version stays. `period`: it is what is left of an hour, a day or a month, so it is in no sitting any more. `entry`: the last one in
 * which an entry of the map stood that somebody took out.
 */
export type KeptFor = 'comparison' | 'step' | 'pull_request' | 'words' | 'period' | 'entry' | 'branch'

/** From now on something has a link to these versions, so none of them goes. Writes nothing when that is known already. */
export async function keepVersions(tx: OrgTx, projectId: string, versions: readonly number[], why: KeptFor): Promise<void> {
  await tx.named('studio.versions.keep')`
    update studio_versions set kept_for = array_append(kept_for, ${why}) where org_id = ${tx.orgId} and project_id = ${projectId} and not ${why} = any(kept_for)
      and version = any(${intList(tx, versions)})`
}

/** The version that has the changes of `version` now; null when no such version was ever there. */
export async function putInto(tx: OrgTx, projectId: string, version: number): Promise<number | null> {
  const [row] = await tx.named('studio.versions.put_into')<{ into: number | null }>`
    select min(version) as into from studio_versions where org_id = ${tx.orgId} and project_id = ${projectId} and version > ${version}`
  return row!.into
}

export async function countVersions(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('studio.versions.count')<{ n: number }>`select count(*)::int as n from studio_versions where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.n
}

interface Leaves {
  version: number
  /** The next version that stays, which gets its changes. */
  stays: number
}

/**
 * How a project makes room, one after the other: a way takes only what the ways before it have left, so whoever asks begins with the first
 * one each time. `sittings`: the middle of a sitting goes. The others leave the last version of each hour, day or month. The first three keep
 * all that something has a link to, only a decision about the map keeps its version against the first one alone: a map with thousands of
 * approvals has a version for each. `linked_days` keeps what a person wrote or merged, and `months` only what has to stay for good (`always`).
 */
export const WAYS_TO_MAKE_ROOM = ['sittings', 'hours', 'days', 'linked_days', 'months'] as const
export type WayToMakeRoom = (typeof WAYS_TO_MAKE_ROOM)[number]

const PERIODS: Record<Exclude<WayToMakeRoom, 'sittings'>, { per: 'hour' | 'day' | 'month'; keepsLinked: boolean; keptFor: readonly KeptFor[] }> = {
  hours: { per: 'hour', keepsLinked: true, keptFor: ['period'] },
  days: { per: 'day', keepsLinked: true, keptFor: ['period'] },
  linked_days: { per: 'day', keepsLinked: false, keptFor: ['period', 'comparison', 'step'] },
  months: { per: 'month', keepsLinked: false, keptFor: ['period', 'comparison', 'step', 'words', 'pull_request'] },
}

/**
 * What something still works with, or what the approval of a release is worked out from (releases/editors.ts): releases, reports, where Git
 * stands, both ends of a restoring, a version that an approval brought an entry of the map back with, orders that wait and drafts of the
 * assistant, and the version at which something was locked that still is. `also`: versions that the save which needs the room is about.
 */
const always = (tx: OrgTx, projectId: string, also: readonly number[]) => tx.fragment`
  select project_version as version from studio_releases where org_id = ${tx.orgId} and project_id = ${projectId}
  union select project_version from studio_test_reports where org_id = ${tx.orgId} and project_id = ${projectId}
  union select (at.place->>'version')::int from studio_git_links l cross join lateral (values (l.place), (l.request), (l.problem)) as at (place) where l.org_id = ${tx.orgId} and l.project_id = ${projectId}
  union select one.version from studio_versions v cross join lateral (values (v.version), (v.restored_from)) as one (version) where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.restored_from is not null
  union select f.version from (
      select path, from_version as version, max(to_version) over (partition by path order by from_version rows between unbounded preceding and 1 preceding) as gone from studio_files
      where org_id = ${tx.orgId} and project_id = ${projectId} and path like 'ontology/%') f
    where f.gone < f.version and exists (
      select 1 from studio_map_decisions d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.version = f.version and d.decision = 'approve' and f.path = 'ontology/' || d.kind || 's/' || d.entry_id || '.yaml')
  union select project_version from studio_runtime_orders where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('waiting', 'taken')
  union select version from studio_project_locks where org_id = ${tx.orgId} and project_id = ${projectId} and ended_at is null
  union select d.base_version from studio_drafts d join studio_chats c on c.org_id = d.org_id and c.id = d.chat_id where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
  union select jsonb_array_elements_text((${{ also }}::jsonb)->'also')::int`

/** What has a link to a version, or names it: whoever follows that is told which version has its changes now. */
const linked = (tx: OrgTx, projectId: string) => tx.fragment`
  select version from named
  union select based_on from studio_versions where org_id = ${tx.orgId} and project_id = ${projectId} and joined
  union select project_version from studio_runtime_orders where org_id = ${tx.orgId} and project_id = ${projectId}
  union select within from studio_git_commits where org_id = ${tx.orgId} and project_id = ${projectId}
  union select (m.note->>'version')::int from studio_chat_messages m join studio_chats c on c.org_id = m.org_id and c.id = m.chat_id where c.org_id = ${tx.orgId} and c.project_id = ${projectId}`

/** Each version of `goes` with the next one that stays. */
const leaving = (tx: OrgTx, projectId: string) => tx.fragment`
  all_of_them as (
    select v.version, g.version is not null as goes, min(v.version) filter (where g.version is null) over (order by v.version desc rows between unbounded preceding and 1 preceding) as stays
    from studio_versions v left join goes g on g.version = v.version where v.org_id = ${tx.orgId} and v.project_id = ${projectId})
  select version, stays from all_of_them where goes order by version`

/** The oldest versions that can go this way, without those that were made after `endedBefore`, or that belong to a sitting which ended after it. */
function whatCanGo(tx: OrgTx, projectId: string, endedBefore: Date, also: readonly number[], way: WayToMakeRoom): Promise<Leaves[]> {
  if (way === 'sittings') {
    return tx.named('studio.sittings.can_go')<Leaves>`
      with named as (${named(tx, projectId)}), ${linesOf(tx, projectId)},
      needed as (${always(tx, projectId, also)} union ${linked(tx, projectId)} union select version from studio_map_decisions where org_id = ${tx.orgId} and project_id = ${projectId}),
      placed as (select version, kept_for, min(version) over whole as first, max(version) over whole as last, max(created_at) over whole as ended from lines window whole as (partition by line)),
      goes as (
        select version from placed where version > first and version < last and ended < ${endedBefore} and kept_for = '{}' and version not in (select version from needed where version is not null)
        order by version limit ${ROOM}),
      ${leaving(tx, projectId)}`
  }
  const { per, keepsLinked, keptFor } = PERIODS[way]
  return tx.named('studio.versions.can_go')<Leaves>`
    with named as (${named(tx, projectId)}),
    needed as (${always(tx, projectId, also)} union select version from (${linked(tx, projectId)}) as l where ${keepsLinked}::boolean),
    placed as (
      select version, created_at, kept_for, min(version) over () as first, max(version) over (partition by date_trunc(${per}, created_at at time zone 'UTC')) as last
      from studio_versions where org_id = ${tx.orgId} and project_id = ${projectId}),
    goes as (
      select version from placed where version > first and version < last and created_at < ${endedBefore} and kept_for <@ ${textList(tx, keptFor)} and version not in (select version from needed where version is not null)
      order by version limit ${ROOM}),
    ${leaving(tx, projectId)}`
}

/**
 * An entry of the map that somebody took out can come back, and then those who had written it before count as its authors (releases/editors.ts).
 * So its file keeps one version to stand in, the last one before it was taken out: where all of them went into the version without the file,
 * nobody would know any more that it was there, and who wrote it could approve it later. One version does for many entries. It is marked, so
 * that it never stands in the way of others that can go.
 */
async function withoutLastOfEntries(tx: OrgTx, projectId: string, leaves: Leaves[]): Promise<Leaves[]> {
  const files = await tx.named('studio.files.taken_out')<{ from: number; out: number }>`
    select from_version as "from", to_version as out from (
      select from_version, to_version, lead(from_version) over (partition by path order by from_version) as again from studio_files where org_id = ${tx.orgId} and project_id = ${projectId} and path like 'ontology/%') f
    where to_version is not null and again is distinct from to_version and from_version = any(${intList(tx, leaves.map(({ version }) => version))}) order by to_version, from_version desc`
  let left = leaves
  const stay: number[] = []
  for (const { from, out } of files) {
    const of = left.find(({ version }) => version === from)
    if (!of || of.stays < out) continue
    const last = left.findLast(({ version }) => version < out)!.version
    stay.push(last)
    left = left.flatMap((one) => (one.version === last ? [] : [one.version < last && one.stays === of.stays ? { ...one, stays: last } : one]))
  }
  if (stay.length > 0) await keepVersions(tx, projectId, stay, 'entry')
  return left
}

/**
 * Puts old versions into the next one that stays, and says how many, and how many bytes of files went with them. That version gets everything
 * that they changed, as if it had been saved all at once, and knows how many it stands for and who wrote it. What stood only between two that
 * stay is gone. The caller holds the project and writes the audit row.
 */
export async function makeRoom(tx: OrgTx, projectId: string, endedBefore: Date, also: readonly number[], way: WayToMakeRoom = 'sittings'): Promise<{ versions: number; bytes: number }> {
  const oldest = await whatCanGo(tx, projectId, endedBefore, also, way)
  if (oldest.length === 0) return { versions: 0, bytes: 0 }
  const leaves = await withoutLastOfEntries(tx, projectId, oldest)
  // all of these stay from now on, so the ones after them are the oldest
  if (leaves.length === 0) return makeRoom(tx, projectId, endedBefore, also, way)
  const goes = intList(tx, leaves.map(({ version }) => version))
  const moved = tx.fragment`select version, stays from jsonb_to_recordset((${{ leaves }}::jsonb)->'leaves') as r(version int, stays int)`

  // a content that no version has which stays
  let gone = await tx.named('studio.files.leave')<{ sizeBytes: number }>`
    with moved as (${moved})
    delete from studio_files f using moved b where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.from_version = b.version
      and f.to_version is not null and coalesce((select e.stays from moved e where e.version = f.to_version), f.to_version) = b.stays
    returning f.size_bytes as "sizeBytes"`
  await tx.named('studio.files.move')`
    with moved as (${moved})
    update studio_files f set from_version = coalesce((select b.stays from moved b where b.version = f.from_version), f.from_version),
      to_version = coalesce((select e.stays from moved e where e.version = f.to_version), f.to_version)
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and (f.from_version in (select version from moved) or f.to_version in (select version from moved))`
  gone = [...gone, ...(await joinEqual(tx, projectId, [...new Set(leaves.map(({ stays }) => stays))]))]

  // the one that stays, or a joined one after it
  await tx.named('studio.versions.base_on')`
    update studio_versions v set based_on = (select max(b.version) from studio_versions b where b.org_id = v.org_id and b.project_id = v.project_id and b.version < v.based_on and b.version <> all(${goes}))
    where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.based_on = any(${goes}) and v.version <> all(${goes})`
  // whoever approved an entry of the map wrote nothing (releases/editors.ts), and who made the version that stays is known without this
  await tx.named('studio.versions.stand_for')`
    with moved as (${moved}),
    taken as materialized (
      select m.stays, sum(v.stands_for)::int as versions, jsonb_agg(to_jsonb(case when v.made_by = 'review' then v.written_by else array_append(v.written_by, v.created_by) end)) as writers from moved m
        join studio_versions v on v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.version = m.version group by m.stays)
    update studio_versions v set stands_for = v.stands_for + t.versions,
      changed_count = (select count(distinct f.path) from studio_files f where f.org_id = v.org_id and f.project_id = v.project_id and (f.from_version = v.version or f.to_version = v.version)),
      kept_for = case when ${way !== 'sittings'}::boolean and not 'period' = any(v.kept_for) then array_append(v.kept_for, 'period') else v.kept_for end,
      written_by = array(select unnest(v.written_by) union (
        select one::uuid from jsonb_array_elements(t.writers) as many, jsonb_array_elements_text(many) as one except select v.created_by where v.made_by <> 'review'))
    from taken t where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and v.version = t.stays`
  await tx.named('studio.versions.leave')`delete from studio_versions where org_id = ${tx.orgId} and project_id = ${projectId} and version = any(${goes})`
  const bytes = gone.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0)
  if (bytes > 0) await tx.named('studio.projects.free')`update studio_projects set stored_bytes = stored_bytes - ${bytes} where org_id = ${tx.orgId} and id = ${projectId}`
  return { versions: leaves.length, bytes }
}

/** Somebody changed a file and changed it back, and nothing between the two is left: the same content stands there twice in a row now. */
async function joinEqual(tx: OrgTx, projectId: string, at: readonly number[]): Promise<Array<{ sizeBytes: number }>> {
  const joined = await tx.named('studio.files.equal')<{ path: string; first: number; to: number | null }>`
    with standing as (
      select path, from_version, to_version, sha256, lag(to_version) over earlier as ended, lag(sha256) over earlier as was from studio_files
      where org_id = ${tx.orgId} and project_id = ${projectId} and path = any(array(
        select distinct path from studio_files where org_id = ${tx.orgId} and project_id = ${projectId} and from_version = any(${intList(tx, at)})))
      window earlier as (partition by path order by from_version)),
    runs as (select standing.*, sum(case when ended = from_version and was = sha256 then 0 else 1 end) over (partition by path order by from_version) as run from standing)
    select path, min(from_version) as first, case when bool_or(to_version is null) then null else max(to_version) end as "to" from runs group by path, run having count(*) > 1`
  if (joined.length === 0) return []
  const runs = tx.fragment`jsonb_to_recordset((${{ joined }}::jsonb)->'joined') as r(path text, first int, "to" int)`
  const gone = await tx.named('studio.files.leave_equal')<{ sizeBytes: number }>`
    delete from studio_files f using ${runs} where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.path = r.path and f.from_version > r.first and (r."to" is null or f.from_version < r."to")
    returning f.size_bytes as "sizeBytes"`
  await tx.named('studio.files.join_equal')`
    update studio_files f set to_version = r."to" from ${runs} where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.path = r.path and f.from_version = r.first`
  return gone
}
