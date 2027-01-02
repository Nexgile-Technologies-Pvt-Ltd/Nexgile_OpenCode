/**
 * The releases of a programme (SGN-4.2, `programme_releases`). One names a release of each project (SCP-4): the project's
 * own Owners and Admins choose it and say when it is ready, at the version they saw, so that a later change of it asks
 * them again. That is their consent: the programme's Owners and Admins, who may have no role on the project, then freeze
 * every project's release in one transaction, or none, and are told which project stops it.
 *
 * What a reader is told: with a role on a project everything; without one its numbers and its release's name only while
 * the project publishes to the programme (after the freeze: when it did then), and always whether it is ready. An
 * archived project, and one left out of the release, has no numbers.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PROGRAMME_RELEASE_LIMITS,
  type CreateProgrammeReleaseBody,
  type NameProjectReleaseBody,
  type ProgrammeNumbers,
  type ProgrammeReadiness,
  type ProgrammeRelease,
  type ProgrammeReleaseProject,
  type ProgrammeReleaseView,
  type ProgrammeStop,
  type ProjectProgrammeRelease,
  type UpdateProgrammeReleaseBody,
} from '@nexgile/platform-client'
import { addNumbers } from '@nexgile/spec-model/programme-week'
import { memberStanding, type Who } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { combineRoles, specsActionsOf, type SpecsRole } from '../authz.ts'
import { freezeInTx, inFreezeTransaction, type FreezeEnv } from '../releases/freeze.ts'
import { checkScope } from '../releases/scope.ts'
import { lockReleases, readRelease, requirePlanned, requireRoom } from '../releases/store.ts'
import { limitReached, type SpecsChangeActor } from '../store.ts'
import { record, recordOwn, type ProgrammesContext } from './events.ts'
import { frozenNumbers, numbersOf } from './numbers.ts'
import { requireProgramme } from './store.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const L = PROGRAMME_RELEASE_LIMITS
const iso = (d: Date | null): string | null => (d ? new Date(d).toISOString() : null)

// ---- reading ----

interface ReleaseRow {
  id: string
  programmeId: string
  name: string
  date: string | null
  note: string
  state: 'planned' | 'frozen'
  version: number
  createdAt: Date
  createdByName: string | null
  frozenAt: Date | null
  frozenByName: string | null
  projects: number
  ready: number
}

/** SQL: where the project `pp` stands in the release `r`, by `rp` and `sr`. */
const readiness = (tx: OrgTx) => tx.fragment`case when sr.id is null then 'none' when sr.state = 'frozen' then 'frozen' when rp.ready_version = sr.version then 'ready' else 'named' end`
/** SQL: what the release `r` says about the project `pp.project_id`, and the project's own release while it is there. */
const said = (tx: OrgTx) => tx.fragment`
  left join programme_release_projects rp on rp.org_id = r.org_id and rp.release_id = r.id and rp.project_id = pp.project_id
  left join spec_releases sr on sr.org_id = r.org_id and sr.id = rp.project_release_id and sr.project_id = pp.project_id and sr.deleted_at is null`

function releaseRows(tx: OrgTx, programmeId: string, releaseId: string | null): Promise<ReleaseRow[]> {
  return tx.named('specs.programmes.releases')<ReleaseRow>`
    select r.id, r.programme_id as "programmeId", r.name, r.release_date::text as date, r.note, r.state, r.version, r.created_at as "createdAt",
      cu.display_name as "createdByName", r.frozen_at as "frozenAt", fu.display_name as "frozenByName", n.projects, n.ready
    from programme_releases r
    left join users cu on cu.id = r.created_by
    left join users fu on fu.id = r.frozen_by
    cross join lateral (
      select count(*)::int as projects, count(*)::int as ready from programme_release_projects f where f.org_id = r.org_id and f.release_id = r.id and f.numbers is not null and r.state = 'frozen'
      union all
      select count(*)::int, (count(*) filter (where ${readiness(tx)} in ('ready', 'frozen')))::int
      from programme_projects pp ${said(tx)} where pp.org_id = r.org_id and pp.programme_id = r.programme_id and not coalesce(rp.left_out, false) and r.state = 'planned'
      order by projects desc limit 1
    ) n
    where r.org_id = ${tx.orgId} and r.programme_id = ${programmeId} and (${releaseId}::uuid is null or r.id = ${releaseId}::uuid)
    order by r.state = 'frozen', case when r.state = 'planned' then r.release_date end nulls last, r.frozen_at desc nulls last, r.created_at desc, r.id desc`
}

const releaseJson = (r: ReleaseRow): ProgrammeRelease => ({
  id: r.id,
  programmeId: r.programmeId,
  name: r.name,
  date: r.date,
  note: r.note,
  state: r.state,
  version: r.version,
  createdAt: iso(r.createdAt)!,
  createdByName: r.createdByName?.slice(0, 200) ?? null,
  frozenAt: iso(r.frozenAt),
  frozenByName: r.frozenByName?.slice(0, 200) ?? null,
  projects: r.projects,
  ready: r.ready,
})

/** The planned ones first, by date, then the frozen ones, the newest first. */
export async function listProgrammeReleases(tx: OrgTx, programmeId: string): Promise<ProgrammeRelease[]> {
  return (await releaseRows(tx, programmeId, null)).map(releaseJson)
}

async function readRow(tx: OrgTx, programmeId: string, releaseId: string): Promise<ReleaseRow> {
  const [row] = await releaseRows(tx, programmeId, releaseId)
  if (!row) throw new ApiError('not_found')
  return row
}

export const readProgrammeRelease = async (tx: OrgTx, programmeId: string, releaseId: string): Promise<ProgrammeRelease> => releaseJson(await readRow(tx, programmeId, releaseId))

interface ProjectRow {
  id: string | null
  name: string
  key: string | null
  visibility: 'private' | 'organisation' | null
  projectRole: SpecsRole | null
  archived: boolean
  leftOut: boolean
  publishes: boolean
  readiness: ProgrammeReadiness
  releaseId: string | null
  releaseName: string | null
  releaseDate: string | null
  releaseFrozenAt: Date | null
  numbers: ProgrammeNumbers | null
  listed: NonNullable<ProgrammeReleaseProject['listed']> | null
}

const plannedProjects = (tx: OrgTx, releaseId: string, userId: string) => tx.named('specs.programmes.release_projects')<ProjectRow>`
  select p.id, p.name, p.key, p.visibility, pm.role as "projectRole", p.archived_at is not null as archived, coalesce(rp.left_out, false) as "leftOut", pp.publishes,
    ${readiness(tx)} as readiness, sr.id as "releaseId", sr.name as "releaseName", sr.release_date::text as "releaseDate", sr.frozen_at as "releaseFrozenAt", null::jsonb as numbers, null::jsonb as listed
  from programme_releases r
  join programme_projects pp on pp.org_id = r.org_id and pp.programme_id = r.programme_id
  join spec_projects p on p.org_id = pp.org_id and p.id = pp.project_id
  ${said(tx)}
  left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
  where r.org_id = ${tx.orgId} and r.id = ${releaseId}
  order by ${nameOrder(tx, tx.fragment`p.name`)}, p.id`

const frozenProjects = (tx: OrgTx, releaseId: string, userId: string) => tx.named('specs.programmes.frozen_projects')<ProjectRow>`
  select p.id, coalesce(rp.project_name, p.name) as name, p.key, p.visibility, pm.role as "projectRole", p.archived_at is not null as archived, rp.left_out as "leftOut", coalesce(rp.published, false) as publishes,
    case when rp.numbers is null then 'none' else 'frozen' end as readiness, sr.id as "releaseId", rp.project_release_name as "releaseName", sr.release_date::text as "releaseDate", sr.frozen_at as "releaseFrozenAt", rp.numbers, rp.listed
  from programme_release_projects rp
  left join spec_projects p on p.org_id = rp.org_id and p.id = rp.project_id
  left join spec_releases sr on sr.org_id = rp.org_id and sr.id = rp.project_release_id and sr.deleted_at is null
  left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
  where rp.org_id = ${tx.orgId} and rp.release_id = ${releaseId} and (rp.numbers is not null or (rp.left_out and p.id is not null))
  order by ${nameOrder(tx, tx.fragment`coalesce(rp.project_name, p.name)`)}, rp.id`

/** A project's line for a reader who is this in the organisation; `live` are the numbers of now of a planned release. */
function projectLine(r: ProjectRow, who: Who, live: ReadonlyMap<string, ProgrammeNumbers> | null): ProgrammeReleaseProject {
  const role = r.id === null ? null : combineRoles(who, r.projectRole, r.visibility!)
  const told = role !== null || r.publishes
  const numbers = !told || r.leftOut ? null : live ? (r.archived ? null : (live.get(r.id!) ?? null)) : r.numbers
  // an archived project has no pages, whoever asks
  const open = role !== null && !r.archived
  return {
    id: r.id,
    name: r.name,
    key: open ? r.key : null,
    myRole: open ? role : null,
    archived: r.archived,
    leftOut: r.leftOut,
    readiness: r.readiness,
    release: told && r.releaseName !== null ? { id: open ? r.releaseId : null, name: r.releaseName, date: r.releaseDate, frozenAt: iso(r.releaseFrozenAt) } : null,
    numbers,
    ...(open && r.listed ? { listed: r.listed } : {}),
    mayName: live !== null && open && specsActionsOf(role, who).includes('project.manage'),
  }
}

/** The release with every project as `userId` may know it. */
export async function programmeReleaseView(tx: OrgTx, programmeId: string, releaseId: string, userId: string, now: number, mayManage: boolean): Promise<ProgrammeReleaseView> {
  const who = await memberStanding(tx, userId)
  const release = await readRow(tx, programmeId, releaseId)
  const planned = release.state === 'planned'
  const rows = await (planned ? plannedProjects : frozenProjects)(tx, releaseId, userId)
  const live = planned ? await numbersOf(tx, rows.filter((r) => !r.archived && !r.leftOut).map((r) => r.id!), now) : null
  const projects = rows.map((r) => projectLine(r, who, live))
  const counted = projects.flatMap((p) => (p.numbers ? [p.numbers] : []))
  return { release: releaseJson(release), at: planned ? new Date(now).toISOString() : iso(release.frozenAt)!, projects, totals: addNumbers(counted), counted: counted.length, mayManage }
}

// ---- changing ----

/** One change of a programme's releases and projects at a time: the programme's row is held, then the release's. */
async function requirePlannedRelease(tx: OrgTx, programmeId: string, releaseId: string, version: number | null): Promise<{ name: string }> {
  await requireProgramme(tx, programmeId, { forUpdate: true })
  const [row] = await tx.named('specs.programmes.release_lock')<{ state: string; version: number; name: string }>`
    select state, version, name from programme_releases where org_id = ${tx.orgId} and programme_id = ${programmeId} and id = ${releaseId} for update`
  if (!row) throw new ApiError('not_found')
  if (row.state === 'frozen') throw new ApiError('release_frozen')
  if (version !== null && row.version !== version)
    throw new ApiError('version_conflict', 'The release was changed since you opened it.', { details: { current: await readProgrammeRelease(tx, programmeId, releaseId) } })
  return row
}

async function requireFreeName(tx: OrgTx, programmeId: string, name: string, except: string | null): Promise<void> {
  const taken = await tx.named('specs.programmes.release_name')`
    select 1 from programme_releases where org_id = ${tx.orgId} and programme_id = ${programmeId} and lower(name) = lower(${name}) and (${except}::uuid is null or id <> ${except}::uuid)`
  if (taken.length > 0) throw new ApiError('release_name_taken', 'Another release of the programme has this name.', { details: { name } })
}

export async function createProgrammeRelease(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, body: CreateProgrammeReleaseBody): Promise<ProgrammeRelease> {
  await requireProgramme(tx, programmeId, { forUpdate: true })
  const [{ n }] = (await tx.named('specs.programmes.release_count')<{ n: number }>`select count(*)::int as n from programme_releases where org_id = ${tx.orgId} and programme_id = ${programmeId}`) as [{ n: number }]
  if (n >= L.perProgramme) throw limitReached(c, 'programme_releases_per_programme', L.perProgramme)
  await requireFreeName(tx, programmeId, body.name, null)
  const id = Bun.randomUUIDv7()
  const at = new Date(c.now())
  await tx.named('specs.programmes.release_insert')`
    insert into programme_releases (id, org_id, programme_id, name, release_date, note, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${programmeId}, ${body.name}, ${body.date ?? null}::date, ${body.note ?? ''}, ${actor.userId}, ${at}, ${at})`
  await recordOwn(tx, c, actor, programmeId, 'specs.programme_release.created', 'programme_release', id, { release_id: id })
  return readProgrammeRelease(tx, programmeId, id)
}

const FIELDS = ['name', 'date', 'note'] as const

export async function updateProgrammeRelease(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, releaseId: string, body: UpdateProgrammeReleaseBody): Promise<ProgrammeRelease> {
  await requirePlannedRelease(tx, programmeId, releaseId, body.version)
  const was = await readProgrammeRelease(tx, programmeId, releaseId)
  const next = { name: body.name ?? was.name, date: body.date === undefined ? was.date : body.date, note: body.note ?? was.note }
  const fields = FIELDS.filter((f) => next[f] !== was[f])
  if (fields.length === 0) return was
  if (fields.includes('name')) await requireFreeName(tx, programmeId, next.name, releaseId)
  await tx.named('specs.programmes.release_update')`
    update programme_releases set name = ${next.name}, release_date = ${next.date}::date, note = ${next.note}, version = version + 1, updated_at = ${new Date(c.now())}
    where org_id = ${tx.orgId} and id = ${releaseId}`
  await recordOwn(tx, c, actor, programmeId, 'specs.programme_release.updated', 'programme_release', releaseId, { release_id: releaseId, fields })
  return readProgrammeRelease(tx, programmeId, releaseId)
}

/** Deletes a planned release; a frozen one is the record of what was handed over and stays (409 `release_frozen`). */
export async function deleteProgrammeRelease(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, releaseId: string): Promise<void> {
  const { name } = await requirePlannedRelease(tx, programmeId, releaseId, null)
  await tx.named('specs.programmes.release_delete')`delete from programme_releases where org_id = ${tx.orgId} and id = ${releaseId}`
  await recordOwn(tx, c, actor, programmeId, 'specs.programme_release.deleted', 'programme_release', releaseId, { release_id: releaseId }, name)
}

async function requireInProgramme(tx: OrgTx, programmeId: string, projectId: string): Promise<void> {
  const rows = await tx.named('specs.programmes.release_in')`select 1 from programme_projects where org_id = ${tx.orgId} and programme_id = ${programmeId} and project_id = ${projectId}`
  if (rows.length === 0) throw new ApiError('not_found')
}

/** Leaves a project out of the release, or takes it in again. */
export async function leaveOut(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, programmeId: string, releaseId: string, projectId: string, leftOut: boolean): Promise<void> {
  await requirePlannedRelease(tx, programmeId, releaseId, null)
  await requireInProgramme(tx, programmeId, projectId)
  const changed = await tx.named('specs.programmes.release_leave_out')`
    insert into programme_release_projects as rp (id, org_id, release_id, project_id, left_out, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${releaseId}, ${projectId}, ${leftOut}, ${new Date(c.now())})
    on conflict (org_id, release_id, project_id) do update set left_out = excluded.left_out, updated_at = excluded.updated_at where rp.left_out <> excluded.left_out
    returning (xmax <> 0 or left_out) as changed`
  if (changed[0]?.changed) await record(tx, c, actor, 'programme', { programmeId, projectId }, 'specs.programme_release.left_out', { release_id: releaseId, left_out: leftOut }, { type: 'programme_release', id: releaseId })
}

// ---- what a project says ----

function ofProjectRows(tx: OrgTx, projectId: string, releaseId: string | null) {
  return tx.named('specs.programmes.releases_of_project')<Omit<ProjectProgrammeRelease, 'projectRelease'> & { prId: string | null; prName: string | null; prVersion: number | null }>`
    select r.id, r.programme_id as "programmeId", r.name, r.release_date::text as date, coalesce(rp.left_out, false) as "leftOut", ${readiness(tx)} as readiness,
      sr.id as "prId", sr.name as "prName", sr.version as "prVersion"
    from programme_projects pp
    join spec_projects g on g.org_id = pp.org_id and g.id = pp.programme_id and g.archived_at is null
    join programme_releases r on r.org_id = pp.org_id and r.programme_id = pp.programme_id and r.state = 'planned'
    ${said(tx)}
    where pp.org_id = ${tx.orgId} and pp.project_id = ${projectId} and (${releaseId}::uuid is null or r.id = ${releaseId}::uuid)
    order by ${nameOrder(tx, tx.fragment`g.name`)}, g.id, r.release_date nulls last, r.created_at desc, r.id desc`
}

/** The planned releases of every programme the project is in. */
export async function releasesOfProject(tx: OrgTx, projectId: string, releaseId: string | null = null): Promise<ProjectProgrammeRelease[]> {
  return (await ofProjectRows(tx, projectId, releaseId)).map(({ prId, prName, prVersion, ...r }) => ({ ...r, projectRelease: prId === null ? null : { id: prId, name: prName!, version: prVersion! } }))
}

/** The project's people name its release for the programme's, and say that it is ready, or take that back. */
export async function nameProjectRelease(tx: OrgTx, c: ProgrammesContext, actor: SpecsChangeActor, projectId: string, releaseId: string, body: NameProjectReleaseBody): Promise<ProjectProgrammeRelease> {
  const [listed] = await releasesOfProject(tx, projectId, releaseId)
  if (!listed) throw new ApiError('not_found')
  await requirePlannedRelease(tx, listed.programmeId, releaseId, null)
  await requireInProgramme(tx, listed.programmeId, projectId)
  // read again now that the release is held: somebody else of the project may have named the same
  const [found] = await releasesOfProject(tx, projectId, releaseId)
  if (!found) throw new ApiError('not_found')
  if (body.projectReleaseId !== null) {
    // held against a change of the release, which would ask for the word again
    const [own] = await tx.named('specs.programmes.own_release')<{ version: number }>`
      select version from spec_releases where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${body.projectReleaseId} and deleted_at is null for share`
    if (!own) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.projectReleaseId', message: 'must be a release of the project' }] })
    if (body.readyVersion !== null && body.readyVersion !== own.version) throw new ApiError('version_conflict', 'The release was changed since you opened it.', { details: { version: own.version } })
  }
  const by = body.readyVersion === null ? null : actor.userId
  await tx.named('specs.programmes.release_name_project')`
    insert into programme_release_projects (id, org_id, release_id, project_id, project_release_id, ready_version, ready_by, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${releaseId}, ${projectId}, ${body.projectReleaseId}, ${body.readyVersion}, ${by}, ${new Date(c.now())})
    on conflict (org_id, release_id, project_id) do update set project_release_id = excluded.project_release_id, ready_version = excluded.ready_version, ready_by = excluded.ready_by, updated_at = excluded.updated_at`
  const [now] = await releasesOfProject(tx, projectId, releaseId)
  if (JSON.stringify(now) !== JSON.stringify(found))
    await record(tx, c, actor, 'project', { programmeId: found.programmeId, projectId }, 'specs.programme_release.named', { release_id: releaseId, readiness: now!.readiness }, { type: 'programme_release', id: releaseId })
  return now!
}

// ---- freezing ----

type Stop = { id: string; name: string; reason: ProgrammeStop }
const notReady = (projects: Stop[]) => new ApiError('programme_not_ready', undefined, { details: { projects } })

/** What an error of one project's freeze says to people who may not open the project; null for what is no fault of the project. */
function stopOf(err: unknown): ProgrammeStop | null {
  if (!(err instanceof ApiError)) return null
  switch (err.code) {
    case 'release_blocked':
      return 'blocked'
    case 'release_scope_invalid':
      return 'empty'
    case 'limit_reached':
      return 'limit'
    case 'version_conflict':
      return 'not_ready'
    case 'not_found':
      return 'archived'
    case 'conflict':
      return 'changing'
    default:
      return null
  }
}

/** Runs what concerns one project, with a refusal named after it. */
async function forProject<T>(p: { id: string | null; name: string }, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    const reason = stopOf(err)
    if (reason) throw notReady([{ id: p.id!, name: p.name, reason }])
    throw err
  }
}

/** Freezes the release of every project that is not left out, in one transaction, or none: 409 `programme_not_ready` names each project that stops it. */
export function freezeProgrammeRelease(env: FreezeEnv, c: ProgrammesContext, actor: SpecsChangeActor, orgId: string, programmeId: string, releaseId: string, version: number): Promise<void> {
  return inFreezeTransaction(env, actor, orgId, async (tx, written) => {
    await requirePlannedRelease(tx, programmeId, releaseId, version)
    const all = await plannedProjects(tx, releaseId, actor.userId!)
    // in the order of their ids: two programmes that share projects wait for each other, and do not deadlock
    const projects = all.filter((p) => !p.leftOut).sort((a, b) => (a.id! < b.id! ? -1 : 1))
    if (projects.length === 0) throw new ApiError('release_scope_invalid', 'No project is part of this release.', { details: { reason: 'empty' } })
    const stops: Stop[] = []
    for (const p of projects) {
      const stop = (reason: ProgrammeStop) => stops.push({ id: p.id!, name: p.name, reason })
      if (p.archived) stop('archived')
      else if (p.readiness === 'none') stop('no_release')
      else if (p.readiness === 'named') stop('not_ready')
      else if (p.readiness === 'ready') {
        const release = await readRelease(tx, p.releaseId!)
        const check = release ? await checkScope(tx, p.id!, release.scope).catch((err: unknown) => (stopOf(err) === 'empty' ? null : Promise.reject(err))) : null
        if (!check || check.documents === 0) stop('empty')
        else if (check.blockedBy.length > 0) stop('blocked')
      }
    }
    if (stops.length > 0) throw notReady(stops.sort((a, b) => all.findIndex((p) => p.id === a.id) - all.findIndex((p) => p.id === b.id)))
    const now = env.now()
    const at = new Date(now)
    for (const p of projects) {
      if (p.readiness === 'ready')
        await forProject(p, async () => {
          await lockReleases(tx, p.id!)
          const found = await readRelease(tx, p.releaseId!, { forUpdate: true })
          // frozen by the project's own people since: that is as good
          if (found?.state === 'frozen') return
          const [said] = await tx.named('specs.programmes.release_said')<{ version: number | null }>`
            select ready_version as version from programme_release_projects where org_id = ${tx.orgId} and release_id = ${releaseId} and project_id = ${p.id}`
          const release = await requirePlanned(tx, p.releaseId!, said?.version ?? 0)
          await requireRoom(tx, p.id!, 'frozen')
          await freezeInTx(tx, env, actor, release, written)
        })
      const { numbers, listed } = await frozenNumbers(tx, p.id!, p.releaseId!, now)
      await tx.named('specs.programmes.release_freeze_project')`
        update programme_release_projects set project_name = ${p.name}, project_release_name = ${p.releaseName}, numbers = ${numbers}::jsonb, listed = ${listed}::jsonb, published = ${p.publishes}, updated_at = ${at}
        where org_id = ${tx.orgId} and release_id = ${releaseId} and project_id = ${p.id}`
    }
    await tx.named('specs.programmes.release_frozen')`
      update programme_releases set state = 'frozen', frozen_at = ${at}, frozen_by = ${actor.userId}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${releaseId}`
    await recordOwn(tx, c, actor, programmeId, 'specs.programme_release.frozen', 'programme_release', releaseId, { release_id: releaseId, projects: projects.length })
  })
}
