/**
 * The ways of an organisation in the database (BLD-9; migration 0749_studio_ways.sql says what each column is for). The rules are in service.ts, and what a step
 * asks for before something comes into it in conditions.ts. Every function runs in the caller's organisation transaction.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_WAY_LIMITS as L, type StudioPerson, type StudioWayStep, type StudioStepBranch, type StudioStepPlace } from '@nexgile/platform-client'
import { standingOfEveryRow } from '../../authz/own-roles.ts'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { uuidList } from '../lists.ts'
import { findBranch } from '../branches/store.ts'
import { person } from '../projects/store.ts'

export interface StepPlace {
  runtimeId: string
  area: string
}
/** One step as it is kept. Of the people: null for one whose account is gone. */
export interface StepRow {
  id: string
  name: string
  branch: StudioStepBranch
  needs: { tests: boolean; second: boolean; people: Array<string | null>; title: string | null; judge: number | null }
  places: StepPlace[]
}
export interface WayRow {
  id: string
  name: string
  isDefault: boolean
  version: number
  steps: StepRow[]
  changedBy: string | null
  changedByName: string | null
  changedAt: Date
  projects: number
  /** And those that the reader does not see; 0 unless it was asked for. */
  unseen: number
}

const waysWith = (tx: OrgTx) => tx.fragment`
  y.id, y.name, y.is_default as "isDefault", y.version, y.steps, y.changed_by as "changedBy", u.display_name as "changedByName", y.changed_at as "changedAt",
  (select count(*)::int from studio_projects p left join studio_project_ways w on w.org_id = p.org_id and w.project_id = p.id
    where p.org_id = y.org_id and p.branch_of is null and p.deleted_at is null and case when w.project_id is null then y.is_default else w.way_id = y.id end) as projects
  from studio_ways y left join users u on u.id = y.changed_by`

/** The default one first, then by name. `countsAll`: for somebody who may delete one, it counts also the projects that they do not see. */
export async function listWays(tx: OrgTx, countsAll = false): Promise<WayRow[]> {
  const read = () => tx.named('studio.ways.list')<Omit<WayRow, 'unseen'>>`select ${waysWith(tx)} where y.org_id = ${tx.orgId} order by y.is_default desc, lower(y.name), y.id`
  const ways = await read()
  const all = new Map(ways.length === 0 || !countsAll ? [] : (await forNobody(tx, read)).map(({ id, projects }) => [id, projects]))
  return ways.map((way) => ({ ...way, unseen: Math.max(0, (all.get(way.id) ?? 0) - way.projects) }))
}

/** Every change of a way waits for the one before it, so that only one is the default. */
export async function holdWays(tx: OrgTx): Promise<void> {
  await tx.named('studio.ways.hold')`select pg_advisory_xact_lock(hashtextextended('studio_ways:' || ${tx.orgId}, 0))`
}

export async function insertWay(tx: OrgTx, way: Pick<WayRow, 'id' | 'name' | 'isDefault' | 'steps'>, by: string | null, at: Date): Promise<void> {
  if (way.isDefault) await noDefault(tx)
  await tx.named('studio.ways.insert')`
    insert into studio_ways (org_id, id, name, is_default, steps, made_by, made_at, changed_by, changed_at) values (${tx.orgId}, ${way.id}, ${way.name}, ${way.isDefault}, (${{ all: way.steps }}::jsonb)->'all', ${by}, ${at}, ${by}, ${at})`
}
export async function updateWay(tx: OrgTx, way: Pick<WayRow, 'id' | 'name' | 'isDefault' | 'steps'>, by: string | null, at: Date): Promise<void> {
  if (way.isDefault) await noDefault(tx)
  await tx.named('studio.ways.update')`
    update studio_ways set name = ${way.name}, is_default = ${way.isDefault}, steps = (${{ all: way.steps }}::jsonb)->'all', version = version + 1, changed_by = ${by}, changed_at = ${at} where org_id = ${tx.orgId} and id = ${way.id}`
}
const noDefault = (tx: OrgTx) => tx.named('studio.ways.no_default')`update studio_ways set is_default = false where org_id = ${tx.orgId} and is_default`

export async function deleteWay(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.ways.delete')`delete from studio_ways where org_id = ${tx.orgId} and id = ${id}`
}

/** The way that a project goes. `chosen` null: nobody chose, so it is the default. */
export async function wayOf(tx: OrgTx, mainId: string): Promise<{ chosen: { wayId: string | null } | null; way: Pick<WayRow, 'id' | 'name' | 'steps'> | null }> {
  const [row] = await tx.named('studio.ways.of_project')<{ isChosen: boolean; wayId: string | null; id: string | null; name: string; steps: StepRow[] }>`
    select w.project_id is not null as "isChosen", w.way_id as "wayId", y.id, y.name, y.steps from (select 1) one
      left join studio_project_ways w on w.org_id = ${tx.orgId} and w.project_id = ${mainId}
      left join studio_ways y on y.org_id = ${tx.orgId} and y.id = studio_way_of(${tx.orgId}, ${mainId})`
  const { isChosen, wayId, id, name, steps } = row!
  return { chosen: isChosen ? { wayId } : null, way: id === null ? null : { id, name, steps } }
}

/** `wayId` undefined: whatever is the default. */
export async function chooseWay(tx: OrgTx, projectId: string, wayId: string | null | undefined, by: string | null, at: Date): Promise<void> {
  if (wayId === undefined) await tx.named('studio.ways.choose_default')`delete from studio_project_ways where org_id = ${tx.orgId} and project_id = ${projectId}`
  else
    await tx.named('studio.ways.choose')`
      insert into studio_project_ways (org_id, project_id, way_id, set_by, set_at) values (${tx.orgId}, ${projectId}, ${wayId}, ${by}, ${at})
      on conflict (org_id, project_id) do update set way_id = excluded.way_id, set_by = excluded.set_by, set_at = excluded.set_at`
}

/** Which step a branch is. Its number in the way, from 0. */
export function stepOf(steps: readonly StepRow[], branch: { name: string; isMain: boolean }): number {
  const nth = steps.findIndex(({ branch: of }) => (of.kind === 'main' ? branch.isMain : of.kind === 'named' && of.name.toLowerCase() === branch.name.toLowerCase()))
  return Math.max(0, nth)
}

/** The people of these steps who are still in the organisation, and the areas as their Runtimes said them last. A Runtime that the person does not see has no name. */
export async function aboutSteps(tx: OrgTx, steps: readonly StepRow[], since: Date): Promise<(step: StepRow) => StudioWayStep> {
  const wanted = [...new Set(steps.flatMap(({ needs }) => needs.people.filter((id) => id !== null)))]
  const people = new Map(
    wanted.length === 0 ? [] : (await tx.named('studio.ways.people')<{ id: string; name: string | null }>`
      select u.id, u.display_name as name from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = any(${uuidList(tx, wanted)}) and (m.ends_at is null or m.ends_at > now())`
    ).map(({ id, name }): [string, StudioPerson] => [id, person(id, name)!]),
  )
  const areas = new Map((steps.some(({ places }) => places.length > 0) ? await placesToChoose(tx, since) : []).map((place) => [`${place.runtimeId} ${place.area}`, place]))
  const names = new Map([...areas.values()].map(({ runtimeId, name }) => [runtimeId, name]))
  return ({ id, name, branch, needs, places }) => {
    const still = needs.people.flatMap((one) => (one === null ? [] : (people.get(one) ?? [])))
    return {
      id, name, branch,
      needs: { ...needs, people: still, gone: needs.people.length - still.length },
      places: places.map(({ runtimeId, area }) => areas.get(`${runtimeId} ${area}`) ?? { runtimeId, area, name: names.get(runtimeId) ?? null, isTest: null, isThere: false }),
    }
  }
}

/** The areas of connected Runtimes that this person sees. */
export function placesToChoose(tx: OrgTx, since: Date): Promise<StudioStepPlace[]> {
  return tx.named('studio.ways.places')<StudioStepPlace>`
    select r.id as "runtimeId", r.name, a.value->>'id' as area, (a.value->>'isTest')::boolean as "isTest", coalesce(r.last_seen_at, r.paired_at) >= ${since} as "isThere"
    from studio_runtimes r cross join lateral jsonb_array_elements(r.said->'areas') a
    where r.org_id = ${tx.orgId} and r.public_key is not null and r.stands_for is null order by lower(r.name), r.id, area limit 500`
}

// ── values of the steps ──────────────────────────────────────────────────────

export interface ValuePlace {
  id: string
  file: string
  path: string[]
  addedBy: string | null
  addedByName: string | null
  addedAt: Date
}

export function listValues(tx: OrgTx, mainId: string): Promise<ValuePlace[]> {
  return tx.named('studio.step_values.list')<ValuePlace>`
    select v.id, v.file, v.path, v.added_by as "addedBy", u.display_name as "addedByName", v.added_at as "addedAt" from studio_step_values v left join users u on u.id = v.added_by
    where v.org_id = ${tx.orgId} and v.project_id = ${mainId} order by v.file, v.path::text, v.id limit ${L.values}`
}
export async function insertValue(tx: OrgTx, mainId: string, value: { id: string; file: string; path: readonly string[] }, by: string | null, at: Date): Promise<void> {
  await tx.named('studio.step_values.insert')`
    insert into studio_step_values (org_id, id, project_id, file, path, added_by, added_at) values (${tx.orgId}, ${value.id}, ${mainId}, ${value.file}, (${{ path: value.path }}::jsonb)->'path', ${by}, ${at})`
}
export async function deleteValue(tx: OrgTx, mainId: string, id: string): Promise<boolean> {
  return (await tx.named('studio.step_values.delete')`delete from studio_step_values where org_id = ${tx.orgId} and project_id = ${mainId} and id = ${id} returning 1`).length > 0
}

// ── what the ways need of others ─────────────────────────────────────────────

/** The newest release that came from each of these branches, is signed and was not taken back. */
export async function releasesOf(tx: OrgTx, branches: readonly string[]): Promise<Map<string, { id: string; version: string; at: Date }>> {
  if (branches.length === 0) return new Map()
  const rows = await tx.named('studio.ways.releases')<{ branch: string; id: string; version: string; at: Date }>`
    select distinct on (r.project_id) r.project_id as branch, r.id, r.version, r.published_at as at from studio_releases r
    where r.org_id = ${tx.orgId} and r.project_id = any(${uuidList(tx, branches)}) and r.state = 'published' and not r.for_tests order by r.project_id, r.published_at desc, r.id desc`
  return new Map(rows.map(({ branch, ...release }) => [branch, release]))
}

/** Members who may release the organisation's projects, as far as no project says something else about them. */
export async function whoMayRelease(tx: OrgTx, most: number): Promise<StudioPerson[]> {
  const rows = await tx.named('studio.ways.may_release')<{ id: string; name: string | null; who: Standing }>`
    select m.user_id as id, u.display_name as name, ${standingOfEveryRow(tx)} as who from memberships m join users u on u.id = m.user_id
    where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) order by lower(coalesce(u.display_name, '')), u.id`
  return rows.filter(({ who }) => memberAllows(who, 'studio.release.approve')).slice(0, most).map(({ id, name }) => person(id, name)!)
}

/**
 * The areas that get a release of this branch: those of its step, or of the release that is signed again. Null: every Runtime that may have the project. One that is only for tests goes to
 * the areas for tests alone, because no other one takes it.
 */
export async function placesOfRelease(tx: OrgTx, projectId: string, { forTests, againOf = null }: { forTests: boolean; againOf?: string | null | undefined }): Promise<StepPlace[] | null> {
  if (againOf !== null) {
    const [was] = await tx.named('studio.ways.places_again')<{ places: StepPlace[] | null }>`select places from studio_releases where org_id = ${tx.orgId} and id = ${againOf}`
    return was?.places ?? null
  }
  const branch = await findBranch(tx, projectId)
  const { way } = branch ? await wayOf(tx, branch.mainId) : { way: null }
  const places = way ? way.steps[stepOf(way.steps, branch!)]!.places : []
  const isTest = forTests && places.length > 0 ? new Map((await placesToChoose(tx, new Date(0))).map((place) => [`${place.runtimeId} ${place.area}`, place.isTest])) : null
  const fit = places.filter(({ runtimeId, area }) => !isTest || isTest.get(`${runtimeId} ${area}`) === true)
  return fit.length === 0 ? null : fit
}
