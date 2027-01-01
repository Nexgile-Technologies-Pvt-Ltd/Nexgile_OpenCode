/**
 * Units inside an organisation, in the database (ORG-3; migration 0476_org_units.sql says what the rows mean). The rules are in service.ts and
 * people.ts. Every function runs in the caller's organisation transaction, where a person finds only the units that they see.
 */
import { forNobody, sqlState, type OrgTx, type SqlFragment } from '@nexgile/db'
import {
  STUDIO_PROJECT_RIGHTS, STUDIO_UNIT_LIMITS as L, STUDIO_UNIT_RUNS, studioRightHolds, type StudioProjectRight, type StudioUnit, type StudioUnitHas, type StudioUnitOfThing, type StudioUnitRef, type StudioUnitRuns, type StudioUnitSight,
} from '@nexgile/platform-client'
import { runsStudio } from '../access/store.ts'
import { uuidList } from '../lists.ts'

/** Whose unit is at the top has the whole organisation above it. */
export type UnitId = string | null

export interface UnitRow {
  id: string
  name: string
  parentId: UnitId
  /** From the top down, with itself. */
  path: string[]
  may: number
  runs: number
  createdAt: Date
}

export const mayOf = (row: Pick<UnitRow, 'may'>): StudioProjectRight => STUDIO_PROJECT_RIGHTS[row.may - 1]!
export const runsOf = (row: Pick<UnitRow, 'runs'>): StudioUnitRuns => STUDIO_UNIT_RUNS[row.runs]!
export const unitJson = (row: UnitRow): StudioUnit => ({ id: row.id, name: row.name, parentId: row.parentId, may: mayOf(row), runs: runsOf(row) })

const unitsWith = (tx: OrgTx, userId: string) => tx.fragment`
  u.id, u.name::text as name, u.parent_id as "parentId", to_jsonb(u.path) as path, r.may::int as may, r.runs::int as runs, u.created_at as "createdAt"
  from org_units u join org_unit_rights(${tx.orgId}, ${userId}) r on r.unit_id = u.id`

export const listUnits = (tx: OrgTx, userId: string): Promise<UnitRow[]> =>
  tx.named('studio.units.list')<UnitRow>`select ${unitsWith(tx, userId)} where u.org_id = ${tx.orgId} order by lower(u.name::text), u.id limit ${L.units}`

export async function findUnit(tx: OrgTx, userId: string, id: string): Promise<UnitRow | null> {
  const [row] = await tx.named('studio.units.get')<UnitRow>`select ${unitsWith(tx, userId)} where u.org_id = ${tx.orgId} and u.id = ${id}`
  return row ?? null
}

/** Whether what belongs to `below` is under `above`, or both are the same place. Null: the whole organisation, which is above every unit. */
export async function isUnder(tx: OrgTx, below: UnitId, above: UnitId): Promise<boolean> {
  if (above === null || below === above) return true
  return (await lineOf(tx, below)).includes(above)
}

/** The line of a unit from the top down to itself. Empty for the whole organisation. */
export async function lineOf(tx: OrgTx, id: UnitId): Promise<string[]> {
  if (id === null) return []
  const [row] = await forNobody(tx, () => tx.named('studio.units.path')<{ path: string[] }>`select to_jsonb(path) as path from org_units where org_id = ${tx.orgId} and id = ${id}`)
  return row?.path ?? []
}

/** The names of these units, in this order. */
export async function namesOf(tx: OrgTx, ids: readonly string[]): Promise<StudioUnitRef[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('studio.units.names')<StudioUnitRef>`select id, name::text as name from org_units where org_id = ${tx.orgId} and id = any(${uuidList(tx, ids)})`
  return ids.flatMap((id) => rows.find((row) => row.id === id) ?? [])
}

/**
 * The tree stays as it is until the end of the transaction. `change`: whoever changes it, one after the other in an organisation. `use`: whoever
 * puts something into a unit, all of them side by side.
 */
export async function holdTree(tx: OrgTx, to: 'change' | 'use'): Promise<void> {
  const key = `org-units:${tx.orgId}`
  if (to === 'change') await tx.named('studio.units.lock')`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`
  else await tx.named('studio.units.hold')`select pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`
}

/** Null: there is one of this name beside it already. The transaction can do nothing more then, so the caller throws. */
async function named<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work()
  } catch (error) {
    if (sqlState(error) === '23505') return null
    throw error
  }
}

export async function countUnits(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('studio.units.count')<{ n: number }>`select count(*)::int as n from org_units where org_id = ${tx.orgId}`
  return row!.n
}

/** False: the name is taken beside it. */
export async function insertUnit(tx: OrgTx, u: { id: string; name: string; above: UnitRow | null; userId: string; at: Date }): Promise<boolean> {
  const made = await named(() => tx.named('studio.units.insert')`
    insert into org_units (id, org_id, parent_id, path, name, created_by, created_at, updated_at)
    values (${u.id}, ${tx.orgId}, ${u.above?.id ?? null}, ${uuidList(tx, [...(u.above?.path ?? []), u.id])}, ${u.name}, ${u.userId}, ${u.at}, ${u.at})`)
  return made !== null
}

export async function renameUnit(tx: OrgTx, id: string, name: string, at: Date): Promise<boolean> {
  return (await named(() => tx.named('studio.units.rename')`update org_units set name = ${name}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`)) !== null
}

/** Levels below a unit: 0 when nothing is below it. */
export async function levelsBelow(tx: OrgTx, { id, path }: Pick<UnitRow, 'id' | 'path'>): Promise<number> {
  const [row] = await tx.named('studio.units.depth')<{ n: number }>`select max(cardinality(path))::int - ${path.length} as n from org_units where org_id = ${tx.orgId} and ${id} = any(path)`
  return row!.n
}

/** Puts a unit with all below it under another one, or to the top. False: the name is taken there. */
export async function moveUnit(tx: OrgTx, unit: Pick<UnitRow, 'id' | 'path'>, to: Pick<UnitRow, 'id' | 'path'> | null, at: Date): Promise<boolean> {
  const moved = await named(() => tx.named('studio.units.move')`
    update org_units set path = ${uuidList(tx, to?.path ?? [])} || path[${unit.path.length}::int:], parent_id = case when id = ${unit.id} then ${to?.id ?? null}::uuid else parent_id end, updated_at = ${at}
    where org_id = ${tx.orgId} and ${unit.id} = any(path)`)
  return moved !== null
}

export async function deleteUnit(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.units.delete')`delete from org_units where org_id = ${tx.orgId} and id = ${id}`
}

/** The units directly below, by name. */
export const unitsUnder = (tx: OrgTx, id: string): Promise<Array<{ id: string; name: string; path: string[] }>> =>
  tx.named('studio.units.under')`select id, name::text as name, to_jsonb(path) as path from org_units where org_id = ${tx.orgId} and parent_id = ${id} order by lower(name::text), id`

// ── what belongs to them ─────────────────────────────────────────────────────

/** The unit of a Runtime, a text or an entry of the store as its row has it. `may`: the right of the reader there. */
export interface InUnit {
  unitId: UnitId
  unitName: string | null
  unitMay: number | null
}
/** To select them, after `unitJoin`, which takes the column that holds the unit. */
export const unitColumns = (tx: OrgTx) => tx.fragment`unit.id as "unitId", unit.name::text as "unitName", in_unit.may::int as "unitMay"`
export const unitJoin = (tx: OrgTx, column: SqlFragment) => tx.fragment`left join org_units unit on unit.org_id = ${tx.orgId} and unit.id = ${column} left join org_unit_rights(${tx.orgId}, studio_reader()) in_unit on in_unit.unit_id = unit.id`
export const unitOfThing = ({ unitId, unitName, unitMay }: InUnit): { unit?: StudioUnitOfThing } => (unitId && unitMay ? { unit: { id: unitId, name: unitName!, may: mayOf({ may: unitMay }) } } : {})
/** Whether the reader has this right on it. On what belongs to the whole organisation the role alone counts. */
export const mayInUnit = ({ unitId, unitMay }: InUnit, needs: StudioProjectRight): boolean => unitId === null || (unitMay !== null && studioRightHolds(mayOf({ may: unitMay }), needs))

/** What can belong to a unit. */
export type Thing = 'project' | 'runtime' | 'text' | 'store'
const tableOf = (tx: OrgTx, thing: Thing) =>
  thing === 'project' ? tx.fragment`studio_projects` : thing === 'runtime' ? tx.fragment`studio_runtimes` : thing === 'text' ? tx.fragment`studio_texts` : tx.fragment`studio_store_entries`
/** What is no thing of its own: a project that somebody deleted, and the row that stands for our Runtime in an organisation. */
const isThere = (tx: OrgTx, thing: Thing) => (thing === 'project' ? tx.fragment`deleted_at is null` : thing === 'runtime' ? tx.fragment`stands_for is null` : tx.fragment`true`)

/** `all`: a unit with everything below it. Else what belongs to the unit itself. */
const within = (tx: OrgTx, id: string, all: boolean) => (all ? tx.fragment`(select b.id from org_units b where b.org_id = ${tx.orgId} and ${id} = any(b.path))` : tx.fragment`(${id}::uuid)`)

/** What a unit has, as far as the reader of the transaction sees it. */
export async function whatIn(tx: OrgTx, id: string, all: boolean): Promise<StudioUnitHas> {
  const units = within(tx, id, all)
  const [row] = await tx.named('studio.units.has')<StudioUnitHas>`
    select (select count(*)::int from org_units where org_id = ${tx.orgId} and ${id} = any(path) and id <> ${id}) as units,
      (select count(*)::int from studio_projects where org_id = ${tx.orgId} and unit_id in ${units} and branch_of is null and deleted_at is null) as projects,
      (select count(*)::int from studio_runtimes where org_id = ${tx.orgId} and unit_id in ${units} and stands_for is null) as runtimes,
      (select count(*)::int from studio_texts where org_id = ${tx.orgId} and unit_id in ${units}) as texts,
      (select count(*)::int from studio_store_entries where org_id = ${tx.orgId} and unit_id in ${units}) as "storeEntries"`
  return row!
}

/** Chats that hear of the findings of the unit itself. */
export async function countChatsOf(tx: OrgTx, id: string): Promise<number> {
  const [row] = await tx.named('studio.units.chats')<{ n: number }>`select count(*)::int as n from studio_finding_chats where org_id = ${tx.orgId} and unit_id = ${id}`
  return row!.n
}

/** The projects of a unit itself that the reader sees, by title. */
export const projectsIn = (tx: OrgTx, id: string): Promise<Array<{ id: string; title: string }>> =>
  tx.named('studio.units.projects_in')`select id, title from studio_projects where org_id = ${tx.orgId} and unit_id = ${id} and branch_of is null and deleted_at is null order by lower(title), id`

/** Its projects that are not deleted, also those that the reader does not see. */
export async function countProjectsIn(tx: OrgTx, id: string, all: boolean): Promise<number> {
  const [row] = await forNobody(tx, () => tx.named('studio.units.projects')<{ n: number }>`
    select count(*)::int as n from studio_projects where org_id = ${tx.orgId} and unit_id in ${within(tx, id, all)} and branch_of is null and deleted_at is null`)
  return row!.n
}

/** A package belongs to the project from which it was released last, first to one that was released for real work. */
const packages = (tx: OrgTx) => tx.fragment`
  select distinct on (r.package) r.package, p.unit_id from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
  where r.org_id = ${tx.orgId} and r.state in ('published', 'taken_back') order by r.package, r.for_tests, r.published_at desc, r.id desc`

/** The unit of each released package that belongs to one, by its name. All of them, for whoever asks without a reader. */
export async function packagesOfUnits(tx: OrgTx): Promise<Map<string, string>> {
  const rows = await tx.named('studio.units.packages')<{ package: string; unitId: string }>`select p.package, p.unit_id as "unitId" from (${packages(tx)}) p where p.unit_id is not null`
  return new Map(rows.map((row) => [row.package, row.unitId]))
}

/**
 * What the Runtimes of a unit and below it cost since `from`, with what the packages of its projects cost in other Runtimes. Null: all Runtimes
 * of the organisation. What is told to the Runtimes counts in the same way (for-runtimes.ts).
 */
export async function costOf(tx: OrgTx, id: UnitId, from: string): Promise<{ costUsd: string; isCostPartly?: true }> {
  const units = id === null ? null : within(tx, id, true)
  const [row] = await forNobody(tx, () => tx.named('studio.units.cost')<{ usd: string; isPartly: boolean | null }>`
    select trim_scale(coalesce(sum(n.cost_usd), 0))::text as usd, bool_or('cost' = any(n.kept_back) and n.cost_usd = 0) as "isPartly" from studio_runtime_numbers n join studio_runtimes t on t.org_id = n.org_id and t.id = n.runtime_id
    where n.org_id = ${tx.orgId} and n.day >= ${from}::date
      and ${units ? tx.fragment`(t.unit_id in ${units} or n.package in (select p.package from (${packages(tx)}) p where p.unit_id in ${units}))` : tx.fragment`true`}`)
  return { costUsd: row!.usd, ...(row!.isPartly && { isCostPartly: true }) }
}

/** The unit of something. Undefined: there is no such thing for the reader. The row is held until the end of the transaction. */
export async function holdThing(tx: OrgTx, thing: Thing, id: string): Promise<UnitId | undefined> {
  const [row] = await tx.named('studio.units.hold_thing')<{ unitId: UnitId }>`
    select unit_id as "unitId" from ${tableOf(tx, thing)} where org_id = ${tx.orgId} and id = ${id} and ${isThere(tx, thing)} for no key update`
  return row?.unitId
}

export async function placeThing(tx: OrgTx, thing: Thing, id: string, to: UnitId): Promise<void> {
  await tx.named('studio.units.place')`update ${tableOf(tx, thing)} set unit_id = ${to} where org_id = ${tx.orgId} and id = ${id}`
}

/** Everything of one kind in a unit itself goes to another one, also what somebody deleted and can still bring back. */
export async function placeAll(tx: OrgTx, thing: Thing, from: string, to: UnitId): Promise<number> {
  return (await tx.named('studio.units.place_all')`update ${tableOf(tx, thing)} set unit_id = ${to} where org_id = ${tx.orgId} and unit_id = ${from} returning 1`).length
}

// ── who sees it ──────────────────────────────────────────────────────────────

/** A place of the tree: a unit with its line from the top, or null, the whole organisation. */
export type Place = Pick<UnitRow, 'id' | 'path'> | null

/**
 * The people `m.user_id` who see what belongs to `below` when it stands at the end of `line`: those with a place in a unit of the line, and
 * those with one below. `without`: a unit whose places are gone then.
 */
const seers = (tx: OrgTx, line: readonly string[], below: string, without: string | null) => tx.fragment`
  m.user_id in (
    with places as (
      select e.user_id, e.group_id, e.directory_group_id from org_unit_people e where e.org_id = ${tx.orgId} and e.unit_id is distinct from ${without}::uuid
        and (e.unit_id = any(${uuidList(tx, line)}) or e.unit_id in (select b.id from org_units b where b.org_id = ${tx.orgId} and ${below} = any(b.path))))
    select p.user_id from places p where p.user_id is not null
    union select g.user_id from places p join org_group_members g on g.org_id = ${tx.orgId} and g.group_id = p.group_id
    union select d.user_id from places p join org_directory_members dm on dm.org_id = ${tx.orgId} and dm.group_id = p.directory_group_id
      join org_directory_people d on d.org_id = ${tx.orgId} and d.id = dm.person_id and d.active and d.user_id is not null)`

/** Who sees something in one place and in another. For a unit that moves, `below` is the unit itself in both, and the line another one. */
export async function sightOf(tx: OrgTx, from: Seen, to: Seen): Promise<StudioUnitSight> {
  const sees = (place: Seen) => (place === null ? tx.fragment`true` : seers(tx, place.line, place.below, place.without ?? null))
  const [row] = await forNobody(tx, () => tx.named('studio.units.sight')<{ before: number; after: number; gain: number; lose: number; gainNames: string[] | null; loseNames: string[] | null }>`
    with people as (
      select coalesce(nullif(trim(u.display_name), ''), u.primary_email::text) as name, ${sees(from)} as before, ${sees(to)} as after
      from memberships m join users u on u.id = m.user_id
      where m.org_id = ${tx.orgId} and not ${runsStudio(tx)} and (m.ends_at is null or m.ends_at > now()))
    select count(*) filter (where before)::int as before, count(*) filter (where after)::int as after,
      count(*) filter (where after and not before)::int as gain, count(*) filter (where before and not after)::int as lose,
      (select to_jsonb(array_agg(g.name order by lower(g.name))) from (select name from people where after and not before order by lower(name) limit ${L.names}) g) as "gainNames",
      (select to_jsonb(array_agg(l.name order by lower(l.name))) from (select name from people where before and not after order by lower(name) limit ${L.names}) l) as "loseNames"
    from people`)
  const names = (list: string[] | null) => (list ?? []).map((name) => name.slice(0, 200))
  return {
    before: from === null ? null : row!.before, after: to === null ? null : row!.after,
    gain: { total: row!.gain, names: names(row!.gainNames) }, lose: { total: row!.lose, names: names(row!.loseNames) },
  }
}
export type Seen = { line: readonly string[]; below: string; without?: string } | null
/** What belongs to a place itself. */
export const seenAt = (place: Place): Seen => place && { line: place.path, below: place.id }

// ── the units of a person ────────────────────────────────────────────────────

/**
 * The units in which the person may change projects by a place of their own there, the highest of each line. For whoever runs the organisation
 * none: they have no place, and what they make belongs to the whole organisation unless they say otherwise.
 */
export async function workplacesOf(tx: OrgTx, userId: string): Promise<StudioUnitRef[]> {
  const rows = await tx.named('studio.units.workplaces')<StudioUnitRef>`
    select u.id, u.name::text as name from org_unit_rights(${tx.orgId}, ${userId}) r join org_units u on u.org_id = ${tx.orgId} and u.id = r.unit_id
    where r.may >= 2 and not exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} and ${runsStudio(tx)})
      and (u.parent_id is null or u.parent_id not in (select a.unit_id from org_unit_rights(${tx.orgId}, ${userId}) a where a.may >= 2))
    order by lower(u.name::text), u.id limit ${L.page}`
  return rows
}
