/** The library of decision tables in the database (FLW-4; migration 0548_studio_decision_tables.sql says what the rows mean). Every function runs in the caller's organisation transaction. */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_DECISION_TABLE_LIMITS as L, type StudioDecisionTableInfo, type StudioDecisionTableOwner, type StudioDecisionTableUse, type StudioDecisionTableVersion } from '@nexgile/platform-client'
import { textList } from '../lists.ts'
import { person } from '../projects/store.ts'
import type { TableWords } from './reading.ts'

type State = StudioDecisionTableVersion['state']

export interface TableRow extends TableWords {
  id: string
  name: string
  /** The one that projects take, or while there is none the newest. */
  version: number
  state: State
  newest: number
  newestState: State
  ownerId: string | null
  ownerName: string | null
  ownerRole: string | null
  writtenBy: string | null
  writtenByName: string | null
  writtenAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  t.id, t.name, t.version, v.state, n.version as newest, n.state as "newestState", v.title, v.about, v.fits, v.rows, v.inputs, v.outputs,
  t.owner_id as "ownerId", o.display_name as "ownerName", t.owner_role as "ownerRole", v.written_by as "writtenBy", w.display_name as "writtenByName", v.written_at as "writtenAt"
  from studio_decision_tables t
    join studio_decision_table_versions v on v.org_id = t.org_id and v.table_id = t.id and v.version = t.version
    join lateral (select version, state from studio_decision_table_versions l where l.org_id = t.org_id and l.table_id = t.id order by l.version desc limit 1) n on true
    left join users o on o.id = t.owner_id left join users w on w.id = v.written_by`

export const listTables = (tx: OrgTx): Promise<TableRow[]> => tx.named('studio.decision_tables.list')<TableRow>`select ${COLUMNS(tx)} where t.org_id = ${tx.orgId} order by lower(v.title), t.id`

export async function findTable(tx: OrgTx, id: string): Promise<TableRow | null> {
  const [row] = await tx.named('studio.decision_tables.find')<TableRow>`select ${COLUMNS(tx)} where t.org_id = ${tx.orgId} and t.id = ${id}`
  return row ?? null
}

/** Holds the table until the end of the transaction: `change` alone, or `use` together with others who take it. */
export async function lockTable(tx: OrgTx, id: string, to: 'change' | 'use'): Promise<TableRow | null> {
  const [held] = to === 'change'
    ? await tx.named('studio.decision_tables.lock')`select 1 from studio_decision_tables where org_id = ${tx.orgId} and id = ${id} for update`
    : await tx.named('studio.decision_tables.hold')`select 1 from studio_decision_tables where org_id = ${tx.orgId} and id = ${id} for share`
  // read once it is held: a version that somebody wrote or approved meanwhile counts
  return held ? findTable(tx, id) : null
}

/** The names of all tables. One new table at a time, so that two of them do not get the same name, or both be the last. */
export async function namesInUse(tx: OrgTx): Promise<Map<string, string>> {
  await tx.named('studio.decision_tables.room_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-decision-tables:${tx.orgId}`}, 0))`
  return new Map((await tx.named('studio.decision_tables.names')<{ id: string; name: string }>`select id, name from studio_decision_tables where org_id = ${tx.orgId}`).map(({ id, name }) => [name, id]))
}

export interface NewVersion {
  version: number
  words: TableWords
  /** As JSON. */
  rule: string
  note: string
  userId: string
  at: Date
}

export async function insertTable(tx: OrgTx, id: string, name: string, owner: { id: string | null; role: string | null }, v: NewVersion): Promise<void> {
  await tx.named('studio.decision_tables.insert')`
    insert into studio_decision_tables (id, org_id, name, version, owner_id, owner_role, created_by, created_at)
    values (${id}, ${tx.orgId}, ${name}, ${v.version}, ${owner.id}, ${owner.role}, ${v.userId}, ${v.at})`
  await insertVersion(tx, id, v)
}

async function insertVersion(tx: OrgTx, id: string, { version, words, rule, note, userId, at }: NewVersion): Promise<void> {
  await tx.named('studio.decision_tables.insert_version')`
    insert into studio_decision_table_versions (org_id, table_id, version, title, about, fits, rows, inputs, outputs, rule, state, note, written_by, written_at)
    values (${tx.orgId}, ${id}, ${version}, ${words.title}, ${words.about}, ${words.fits}, ${words.rows}, ${words.inputs}, ${words.outputs}, (${rule}::text)::json, 'waits', ${note}, ${userId}, ${at})`
}

/** Writes the next version, which waits. Leaves the newest `keep` ones, the one that projects take, and those that a project has. */
export async function addVersion(tx: OrgTx, { id, name, version, state }: Pick<TableRow, 'id' | 'name' | 'version' | 'state'>, v: NewVersion, keep: number): Promise<void> {
  await insertVersion(tx, id, v)
  // while projects can take none yet, the newest one is shown
  if (state !== 'open') await tx.named('studio.decision_tables.advance')`update studio_decision_tables set version = ${v.version} where org_id = ${tx.orgId} and id = ${id}`
  if (v.version <= keep) return
  // a project that is shut to the person has its version too
  const used = (await forNobody(tx, () => inProjects(tx, [name]))).map((one) => one.version)
  await tx.named('studio.decision_tables.forget')`
    delete from studio_decision_table_versions where org_id = ${tx.orgId} and table_id = ${id} and version <= ${v.version - keep}
      and version <> ${state === 'open' ? version : v.version} and version <> all(${`{${[...new Set(used)].join(',')}}`}::int[])`
}

export async function setDecided(tx: OrgTx, id: string, version: number, { state, userId, at, reason }: { state: 'open' | 'refused'; userId: string; at: Date; reason: string }): Promise<void> {
  await tx.named('studio.decision_tables.decide')`
    update studio_decision_table_versions set state = ${state}, decided_by = ${userId}, decided_at = ${at}, reason = ${reason} where org_id = ${tx.orgId} and table_id = ${id} and version = ${version}`
  if (state === 'open') await tx.named('studio.decision_tables.open')`update studio_decision_tables set version = ${version} where org_id = ${tx.orgId} and id = ${id}`
}

export async function setOwner(tx: OrgTx, id: string, owner: { id: string | null; role: string | null }): Promise<void> {
  await tx.named('studio.decision_tables.set_owner')`update studio_decision_tables set owner_id = ${owner.id}, owner_role = ${owner.role} where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteTable(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.decision_tables.delete')`delete from studio_decision_tables where org_id = ${tx.orgId} and id = ${id}`
}

// ── versions ─────────────────────────────────────────────────────────────────

interface VersionRow {
  version: number
  state: State
  note: string
  writtenBy: string | null
  writtenByName: string | null
  writtenAt: Date
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: Date | null
  reason: string
}
export const versionJson = (v: VersionRow): StudioDecisionTableVersion => ({
  version: v.version, state: v.state, note: v.note, writtenBy: person(v.writtenBy, v.writtenByName), writtenAt: v.writtenAt.toISOString(), decidedBy: person(v.decidedBy, v.decidedByName), decidedAt: v.decidedAt?.toISOString() ?? null, reason: v.reason,
})

/** The newest one first. */
export const versionsOf = (tx: OrgTx, id: string): Promise<VersionRow[]> =>
  tx.named('studio.decision_tables.versions')<VersionRow>`
    select v.version, v.state, v.note, v.written_by as "writtenBy", w.display_name as "writtenByName", v.written_at as "writtenAt", v.decided_by as "decidedBy", d.display_name as "decidedByName", v.decided_at as "decidedAt", v.reason
    from studio_decision_table_versions v left join users w on w.id = v.written_by left join users d on d.id = v.decided_by
    where v.org_id = ${tx.orgId} and v.table_id = ${id} order by v.version desc`

/** The rule of a version, as JSON. */
export async function ruleOf(tx: OrgTx, id: string, version: number): Promise<string | null> {
  const [row] = await tx.named('studio.decision_tables.rule')<{ rule: string }>`select rule::text as rule from studio_decision_table_versions where org_id = ${tx.orgId} and table_id = ${id} and version = ${version}`
  return row?.rule ?? null
}

/** Everybody who wrote a version after `after`, up to `version`. */
export async function writersOf(tx: OrgTx, id: string, version: number, after: number): Promise<string[]> {
  const rows = await tx.named('studio.decision_tables.writers')<{ id: string }>`
    select distinct written_by as id from studio_decision_table_versions where org_id = ${tx.orgId} and table_id = ${id} and version > ${after} and version <= ${version} and written_by is not null`
  return rows.map(({ id: writer }) => writer)
}

// ── projects that have one ───────────────────────────────────────────────────

/** The file of a project whose first line of `version` is a number is a copy of the table with its name. */
interface InProject {
  name: string
  projectId: string
  title: string
  version: number
}
const NAME = (tx: OrgTx) => tx.fragment`substring(f.path from 16 for length(f.path) - 20)`
const VERSION = (tx: OrgTx) => tx.fragment`substring(f.content from '(?n)^version:[ \t]*([0-9]{1,5})[ \t]*$')::int`

export const inProjects = (tx: OrgTx, names: readonly string[]): Promise<InProject[]> =>
  tx.named('studio.decision_tables.in_projects')<InProject>`
    select * from (
      select p.id as "projectId", p.title, ${NAME(tx)} as name, ${VERSION(tx)} as version from studio_projects p
        join studio_files f on f.org_id = ${tx.orgId} and f.project_id = p.id and f.to_version is null and f.path = any(${textList(tx, names.map((name) => `ontology/rules/${name}.yaml`))})
      where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null) h
    where version is not null order by lower(title), "projectId"`

/**
 * The number of the first version of a new table. Projects keep their copy when a table is deleted, and only its name and its number say what it is a copy
 * of. So a new one with that name goes on after the numbers that any project has, also one that is not seen, a branch, and a deleted one. Numbers far above
 * are somebody's own.
 */
export async function firstVersion(tx: OrgTx, name: string): Promise<number> {
  const [row] = await forNobody(tx, () => tx.named('studio.decision_tables.first_version')<{ version: number }>`
    select coalesce(max(version) filter (where version <= ${L.versionNumber / 2}), 0) + 1 as version from (
      select ${VERSION(tx)} as version from studio_files f where f.org_id = ${tx.orgId} and f.to_version is null and f.path = ${`ontology/rules/${name}.yaml`}) h`)
  return row!.version
}

/** The same as numbers, for all tables of the library. Without the bounds of the folder the database reads every file of every project, because it knows a path only after the table. */
export const countsInProjects = (tx: OrgTx): Promise<Array<{ name: string; version: number; projects: number }>> =>
  tx.named('studio.decision_tables.count_in_projects')`
    select name, version, count(*)::int as projects from (
      select t.name, ${VERSION(tx)} as version from studio_decision_tables t
        join studio_files f on f.org_id = ${tx.orgId} and f.to_version is null and f.path >= 'ontology/rules/' and f.path < 'ontology/rules0' and f.path = 'ontology/rules/' || t.name || '.yaml'
      where t.org_id = ${tx.orgId} and (select p.branch_of is null and p.deleted_at is null from studio_projects p where p.org_id = ${tx.orgId} and p.id = f.project_id)) h
    where version is not null group by name, version`

/** The rules of a project that say a version, and those that the library has a table with the name of. */
export const rulesOf = (tx: OrgTx, projectId: string): Promise<Array<{ name: string; version: number | null; content: string }>> =>
  tx.named('studio.decision_tables.of_project')`
    select * from (
      select ${NAME(tx)} as name, ${VERSION(tx)} as version, f.content from studio_files f
      where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.to_version is null and f.path >= 'ontology/rules/' and f.path < 'ontology/rules0' and f.path like '%.yaml') h
    where version is not null or exists (select 1 from studio_decision_tables t where t.org_id = ${tx.orgId} and t.name = h.name)
    order by name`

export const useJson = ({ projectId, title, version }: InProject): StudioDecisionTableUse => ({ project: { id: projectId, title }, version })

const ownerOf = ({ ownerId, ownerName, ownerRole }: TableRow): StudioDecisionTableOwner | null => {
  const who = person(ownerId, ownerName)
  return ownerRole !== null ? { role: ownerRole } : who && { person: who }
}

/** `has`: the projects with a copy, of this table alone. A number that the library never gave comes from another library. */
export function tableJson(t: TableRow, has: ReadonlyArray<{ version: number; projects: number }>): StudioDecisionTableInfo {
  const version = t.state === 'open' ? t.version : null
  const count = (some: typeof has) => some.reduce((sum, { projects }) => sum + projects, 0)
  const mine = has.filter((one) => one.version <= t.newest)
  return {
    id: t.id, name: t.name, title: t.title, about: t.about, fits: t.fits, rows: t.rows, inputs: t.inputs, outputs: t.outputs,
    version, waiting: t.newestState === 'waits' ? t.newest : null, newest: t.newest, owner: ownerOf(t),
    projects: count(mine), older: version === null ? 0 : count(mine.filter((one) => one.version < version)),
    writtenBy: person(t.writtenBy, t.writtenByName), writtenAt: t.writtenAt.toISOString(),
  }
}
