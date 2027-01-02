/**
 * Setting, changing and ending a deputy (SGN-8, docs/specs/deputies.md).
 *
 * - For oneself, or for somebody who is away: the organisation's owners and admins for everybody, a project's Owners and
 *   Admins for the people of their projects, in those projects alone. The routes take a signed-in person only, never a
 *   token or an agent: this hands on the right to approve.
 * - In chosen projects the deputy needs the role with which they could approve or decide for the person there (422
 *   `deputy_role_missing` names each project and the role); with every project chosen, one such project is enough, and the
 *   answer names the others.
 * - Each action writes one audit row about the person, and tells the deputy, and the person when somebody else did it.
 * - Rows whose last day is over decide nothing; the next change in the organisation removes them.
 * - When one of the two leaves the organisation it ends at once: the other is told, and the audit log says so. That somebody else shall
 *   stand in is one of the things that are passed on (SGN-9, `handover/kinds/org.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import {
  DEFAULT_APPROVAL_POLICY,
  dateInTimeZone,
  DEPUTY_LIMITS,
  type ApprovalPolicy,
  type ChangeSpecDeputyBody,
  type DeputyMissingRole,
  type SetSpecDeputyBody,
  type SpecDeputy,
} from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { type Standing, standingOfRow, type Who } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { auditActorOf, type MemberRemoved } from '../../modules/orgs/hooks.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { everyRuleOf, policyOf, requireOrgMembers } from '../approval-policy.ts'
import { deputyNeeds } from '../approver-rules.ts'
import { decidingSteps } from '../change-requests/store.ts'
import { combineRoles, higherRole, lowerRole, managesProjects, type SpecsRole } from '../authz.ts'
import type { SpecsChangeActor } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { dayAfter, periodOf } from './days.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface DeputiesContext {
  audit: AuditSink
  notifier: SpecsNotifier
  now(): number
}

interface Row {
  id: string
  userId: string
  personName: string | null
  deputyUserId: string
  deputyName: string | null
  from: string
  until: string
  timeZone: string
  startsAt: Date
  projectIds: string[] | null
  setBy: string | null
  setByName: string | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  d.id::text as id, d.user_id::text as "userId", (select left(u.display_name, 200) from users u where u.id = d.user_id) as "personName",
  d.deputy_user_id::text as "deputyUserId", (select left(u.display_name, 200) from users u where u.id = d.deputy_user_id) as "deputyName",
  d.starts_on::text as "from", d.ends_on::text as until, d.time_zone as "timeZone", d.starts_at as "startsAt", to_jsonb(d.project_ids) as "projectIds",
  d.set_by::text as "setBy", (select left(u.display_name, 200) from users u where u.id = d.set_by) as "setByName"`

// ---- roles and rules ----

interface Project {
  id: string
  key: string
  name: string
  visibility: 'private' | 'organisation'
}

/** The organisation's projects, or `projectIds` of them, and what decides who may approve there. */
interface Places {
  projects: Map<string, Project>
  role(projectId: string, userId: string): SpecsRole | null
  /** The lowest role with which a deputy could approve a phase or decide a change request (SCP-3) for a person on a project; null where the person does neither. */
  needs(projectId: string, userId: string): SpecsRole | null
}

async function placesOf(tx: OrgTx, people: readonly string[], projectIds: readonly string[] | null): Promise<Places> {
  const ids = projectIds === null ? null : uuidArray(projectIds)
  const users = uuidArray([...new Set(people)])
  const projects = await tx.named('specs.deputies.projects')<Project>`
    select id::text as id, key, name, visibility from spec_projects
    where org_id = ${tx.orgId} and kind not in ('org_knowledge', 'private') and archived_at is null and (${ids}::uuid[] is null or id = any(${ids}::uuid[])) order by ${nameOrder(tx, tx.fragment`name`)}, id`
  const members = await tx.named('specs.deputies.org_roles')<{ userId: string; who: Standing }>`
    select m.user_id::text as "userId", ${standingOfRow(tx)} as who from memberships m where m.org_id = ${tx.orgId} and m.user_id = any(${users}::uuid[])`
  const own = await tx.named('specs.deputies.project_roles')<{ userId: string; projectId: string; role: SpecsRole }>`
    select user_id::text as "userId", project_id::text as "projectId", role from spec_project_members
    where org_id = ${tx.orgId} and user_id = any(${users}::uuid[]) and (${ids}::uuid[] is null or project_id = any(${ids}::uuid[]))`
  const rules = await tx.named('specs.deputies.policies')<{ projectId: string; policy: unknown; steps: unknown }>`
    select distinct project_id::text as "projectId", approval_policy as policy, approval_steps as steps from specs
    where org_id = ${tx.orgId} and deleted_at is null and (${ids}::uuid[] is null or project_id = any(${ids}::uuid[]))`
  const requests = await decidingSteps(tx, projectIds)
  const byId = new Map(projects.map((p) => [p.id, p]))
  const standings = new Map(members.map((m) => [m.userId, m.who]))
  const projectRoles = new Map(own.map((m) => [`${m.projectId}:${m.userId}`, m.role]))
  const policies = new Map<string, ApprovalPolicy[]>()
  for (const r of rules) policies.set(r.projectId, [...(policies.get(r.projectId) ?? []), policyOf(r.policy, r.steps)])
  const role = (projectId: string, userId: string) => {
    const project = byId.get(projectId)
    return project ? combineRoles(standings.get(userId) ?? null, projectRoles.get(`${projectId}:${userId}`) ?? null, project.visibility) : null
  }
  return {
    projects: byId,
    role,
    needs(projectId, userId) {
      const person = { userId, role: role(projectId, userId) }
      // a new spec of the project starts with the default rule
      const steps = [...[DEFAULT_APPROVAL_POLICY, ...(policies.get(projectId) ?? [])].flatMap((p) => everyRuleOf(p).flat()), ...(requests.get(projectId) ?? [])]
      return steps.map((step) => deputyNeeds(step, person)).reduce((low, needs) => (low && needs ? lowerRole(low, needs) : (low ?? needs)), null)
    },
  }
}

const reaches = (has: SpecsRole | null, needs: SpecsRole) => has !== null && higherRole(has, needs) === has

/** Where the deputy could approve nothing for the person, of the chosen projects, or of all where the person approves something. */
function missingRoles(places: Places, row: Pick<Row, 'userId' | 'deputyUserId' | 'projectIds'>): { missing: DeputyMissingRole[]; of: number } {
  const all = row.projectIds === null
  const found = (row.projectIds ?? [...places.projects.keys()]).flatMap((id) => {
    const project = places.projects.get(id)
    const needs = places.needs(id, row.userId) ?? (all ? null : 'editor')
    return project && needs ? [{ project: { id, key: project.key, name: project.name }, needs, has: places.role(id, row.deputyUserId) }] : []
  })
  return { missing: found.filter((f) => !reaches(f.has, f.needs)), of: found.length }
}

// ---- reads ----

interface Caller {
  userId: string
  who: Who
}

const managesOrg = (caller: Caller) => managesProjects(caller.who)
const manages = (places: Places, projectId: string, userId: string) => reaches(places.role(projectId, userId), 'admin')

/** Whether the caller may set, change and end what `row` says, for somebody else too. */
function mayChange(caller: Caller, places: Places, row: Pick<Row, 'userId' | 'projectIds'>): boolean {
  if (row.userId === caller.userId || managesOrg(caller)) return true
  return row.projectIds !== null && row.projectIds.length > 0 && row.projectIds.every((id) => manages(places, id, caller.userId) && places.role(id, row.userId) !== null)
}

function deputyJson(row: Row, caller: Caller, places: Places, now: number): SpecDeputy {
  const seen = (id: string) => places.role(id, caller.userId) !== null
  const chosen = row.projectIds?.filter((id) => places.projects.has(id)) ?? null
  const change = mayChange(caller, places, row)
  return {
    id: row.id,
    person: { userId: row.userId, displayName: row.personName },
    deputy: { userId: row.deputyUserId, displayName: row.deputyName },
    from: row.from,
    until: row.until,
    timeZone: row.timeZone,
    state: new Date(row.startsAt).getTime() <= now ? 'now' : 'later',
    projects: chosen?.filter(seen).map((id) => ({ id, key: places.projects.get(id)!.key, name: places.projects.get(id)!.name })) ?? null,
    otherProjects: chosen?.filter((id) => !seen(id)).length ?? 0,
    missing: missingRoles(places, { ...row, projectIds: chosen }).missing.filter((m) => seen(m.project.id)).slice(0, DEPUTY_LIMITS.missing),
    setBy: row.setBy === null || row.setBy === row.userId ? null : { userId: row.setBy, displayName: row.setByName },
    mayChange: change,
    mayEnd: change || row.deputyUserId === caller.userId,
  }
}

/** The deputies of now and later: the caller's own and those they stand in for, and all they may change; of one project with `projectId`. */
export async function listDeputies(tx: OrgTx, caller: Caller, projectId: string | null, now: number): Promise<SpecDeputy[]> {
  const rows = await tx.named('specs.deputies.list')<Row>`
    select ${COLUMNS(tx)} from person_deputies d
    where d.org_id = ${tx.orgId} and d.ends_at > ${new Date(now)} and (${projectId}::uuid is null or d.project_ids is null or ${projectId}::uuid = any(d.project_ids))
    order by d.starts_at, d.id`
  if (rows.length === 0 && projectId === null) return []
  const places = await placesOf(tx, [caller.userId, ...rows.flatMap((r) => [r.userId, r.deputyUserId])], null)
  if (projectId !== null && places.role(projectId, caller.userId) === null) throw new ApiError('not_found')
  const whole = managesOrg(caller) || (projectId !== null && manages(places, projectId, caller.userId))
  return rows
    .filter((r) => r.userId === caller.userId || r.deputyUserId === caller.userId || (whole && (projectId === null || places.role(projectId, r.userId) !== null)))
    .slice(0, DEPUTY_LIMITS.listed)
    .map((r) => deputyJson(r, caller, places, now))
}

// ---- changes ----

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

function checkDays(d: Pick<Row, 'from' | 'until' | 'timeZone'>, now: number): void {
  const today = dateInTimeZone(now, d.timeZone)
  if (d.until < d.from) throw invalid('until', 'must not be before the first day')
  if (d.until < today) throw invalid('until', 'must not be over already')
  if (d.from > dayAfter(today, DEPUTY_LIMITS.aheadDays)) throw invalid('from', `must be within ${DEPUTY_LIMITS.aheadDays} days`)
  if (d.until >= dayAfter(d.from, DEPUTY_LIMITS.days)) throw invalid('until', `must be at most ${DEPUTY_LIMITS.days} days after the first day`)
}

/**
 * Both people's memberships, held so neither can leave meanwhile and two requests about one person wait for each other. Before the entry itself,
 * as somebody who leaves has their membership and then asks for the entries that name them.
 */
async function holdPeople(tx: OrgTx, userIds: readonly string[]): Promise<void> {
  await tx.named('specs.deputies.hold')`
    select 1 from memberships where org_id = ${tx.orgId} and user_id = any(${uuidArray([...new Set(userIds)])}::uuid[]) order by user_id for no key update`
}

type Wanted = Pick<Row, 'userId' | 'deputyUserId' | 'from' | 'until' | 'timeZone' | 'projectIds'>

/** Everything that has to hold before a row says `w`; answers what decides it. */
async function check(tx: OrgTx, caller: Caller, w: Wanted, own: string | null, now: number): Promise<Places> {
  if (w.deputyUserId === w.userId) throw invalid('deputyUserId', 'must be somebody else')
  checkDays(w, now)
  await holdPeople(tx, [w.userId, w.deputyUserId])
  await requireOrgMembers(tx, [w.userId, w.deputyUserId])
  const places = await placesOf(tx, [caller.userId, w.userId, w.deputyUserId], w.projectIds)
  if (!mayChange(caller, places, w)) throw new ApiError('forbidden', "Set a deputy for somebody else as an owner or admin of the organisation, or for a project's own people as its Owner or Admin.")
  const unknown = (w.projectIds ?? []).filter((id) => places.role(id, w.userId) === null || places.role(id, caller.userId) === null)
  if (unknown.length > 0) throw invalid('projectIds', 'names a project this person has no role on')
  const { missing, of } = missingRoles(places, w)
  if (missing.length > 0 && (w.projectIds !== null || missing.length === of)) {
    throw new ApiError('deputy_role_missing', undefined, { details: { missing: missing.filter((m) => places.role(m.project.id, caller.userId) !== null).slice(0, DEPUTY_LIMITS.missing) } })
  }
  const { startsAt, endsAt } = periodOf(w.from, w.until, w.timeZone)
  const others = await tx.named('specs.deputies.others')<{ deputyUserId: string; projectIds: string[] | null; overlaps: boolean }>`
    select deputy_user_id::text as "deputyUserId", to_jsonb(project_ids) as "projectIds", starts_at < ${endsAt} and ends_at > ${startsAt} as overlaps from person_deputies
    where org_id = ${tx.orgId} and user_id = ${w.userId} and ends_at > ${new Date(now)} and id is distinct from ${own}::uuid`
  const same = others.some((o) => o.overlaps && o.deputyUserId === w.deputyUserId && (o.projectIds === null || w.projectIds === null || o.projectIds.some((id) => w.projectIds!.includes(id))))
  if (same) throw new ApiError('conflict', 'This person is the deputy on some of these days already: change that entry instead.', { details: { reason: 'deputy_overlaps' } })
  if (own === null && others.length >= DEPUTY_LIMITS.perPerson) throw new ApiError('limit_reached', `One person can have ${DEPUTY_LIMITS.perPerson} deputies set.`, { details: { limit: 'deputies_per_person', max: DEPUTY_LIMITS.perPerson } })
  return places
}

async function readRow(tx: OrgTx, id: string, now: number, lock = false): Promise<Row> {
  const [row] = await tx.named('specs.deputies.read')<Row>`
    select ${COLUMNS(tx)} from person_deputies d where d.org_id = ${tx.orgId} and d.id = ${id} and d.ends_at > ${new Date(now)} ${lock ? tx.fragment`for no key update` : tx.fragment``}`
  if (!row) throw new ApiError('not_found')
  return row
}

type Kind = 'set' | 'changed' | 'ended'

async function record(tx: OrgTx, c: DeputiesContext, actor: SpecsChangeActor, kind: Kind, row: Row): Promise<void> {
  await c.audit.record(
    {
      action: `member.deputy_${kind}`,
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'user', id: row.userId },
      outcome: 'success',
      details: { deputy_user_id: row.deputyUserId, from: row.from, until: row.until, projects: row.projectIds?.length ?? null },
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

/** Tells the deputy, and the person who is away, of what somebody else did. */
async function tell(tx: OrgTx, c: DeputiesContext, actorId: string, kind: Kind, row: Row, to: ReadonlyArray<'deputy' | 'person'> = ['deputy', 'person']): Promise<void> {
  const [actor] = await tx.named('specs.deputies.actor')<{ name: string | null }>`select left(display_name, 200) as name from users where id = ${actorId}`
  for (const you of to) {
    const userId = you === 'deputy' ? row.deputyUserId : row.userId
    if (userId === actorId) continue
    await c.notifier.notify(tx, {
      type: 'specs.deputy.changed',
      orgId: tx.orgId,
      recipients: [userId],
      payload: { kind, you, personName: row.personName, deputyName: row.deputyName, actorName: actor?.name ?? null, from: row.from, until: row.until },
      actorId,
      dedupeKey: `deputy:${row.id}:${kind}:${row.deputyUserId}:${c.now()}`,
    })
  }
}

const lower = (ids: readonly string[] | null) => ids?.map((id) => id.toLowerCase()) ?? null

export async function setDeputy(tx: OrgTx, c: DeputiesContext, actor: SpecsChangeActor, who: Who, body: SetSpecDeputyBody): Promise<SpecDeputy> {
  const caller = { userId: actor.userId, who }
  const now = c.now()
  const w: Wanted = {
    userId: body.userId?.toLowerCase() ?? actor.userId,
    deputyUserId: body.deputyUserId.toLowerCase(),
    from: body.from,
    until: body.until,
    timeZone: body.timeZone,
    projectIds: lower(body.projectIds),
  }
  const places = await check(tx, caller, w, null, now)
  // what is over goes; whoever has one of them right now takes it away themselves, or the next one does
  await tx.named('specs.deputies.forget')`
    delete from person_deputies where org_id = ${tx.orgId} and id = any(array(select id from person_deputies where org_id = ${tx.orgId} and ends_at <= ${new Date(now)} for update skip locked))`
  const id = Bun.randomUUIDv7()
  const { startsAt, endsAt } = periodOf(w.from, w.until, w.timeZone)
  await tx.named('specs.deputies.insert')`
    insert into person_deputies (id, org_id, user_id, deputy_user_id, starts_on, ends_on, time_zone, starts_at, ends_at, project_ids, set_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${w.userId}, ${w.deputyUserId}, ${w.from}::date, ${w.until}::date, ${w.timeZone}, ${startsAt}, ${endsAt}, ${w.projectIds && uuidArray(w.projectIds)}::uuid[], ${actor.userId}, ${new Date(now)}, ${new Date(now)})`
  const row = await readRow(tx, id, now)
  await record(tx, c, actor, 'set', row)
  await tell(tx, c, actor.userId, 'set', row)
  return deputyJson(row, caller, places, now)
}

export async function changeDeputy(tx: OrgTx, c: DeputiesContext, actor: SpecsChangeActor, who: Who, id: string, body: ChangeSpecDeputyBody): Promise<SpecDeputy> {
  const caller = { userId: actor.userId, who }
  const now = c.now()
  const seen = await readRow(tx, id, now)
  await holdPeople(tx, [seen.userId, seen.deputyUserId, ...(body.deputyUserId ? [body.deputyUserId] : [])])
  const before = await ownRow(tx, caller, id, now, 'mayChange')
  const w: Wanted = {
    userId: before.userId,
    deputyUserId: body.deputyUserId?.toLowerCase() ?? before.deputyUserId,
    from: body.from ?? before.from,
    until: body.until ?? before.until,
    timeZone: body.timeZone ?? before.timeZone,
    projectIds: body.projectIds === undefined ? before.projectIds : lower(body.projectIds),
  }
  // the page has the projects in the order of their names
  const ordered = <P extends { projectIds?: string[] | null | undefined }>(p: P): P => (p.projectIds ? { ...p, projectIds: lower(p.projectIds)!.sort() } : p)
  refuseOverwriting<Omit<Wanted, 'userId'>>(ordered(before), ordered(w), body.was && ordered(body.was))
  const places = await check(tx, caller, w, id, now)
  const { startsAt, endsAt } = periodOf(w.from, w.until, w.timeZone)
  await tx.named('specs.deputies.update')`
    update person_deputies set deputy_user_id = ${w.deputyUserId}, starts_on = ${w.from}::date, ends_on = ${w.until}::date, time_zone = ${w.timeZone},
      starts_at = ${startsAt}, ends_at = ${endsAt}, project_ids = ${w.projectIds && uuidArray(w.projectIds)}::uuid[], set_by = ${actor.userId}, updated_at = ${new Date(now)}
    where id = ${id} and org_id = ${tx.orgId}`
  const row = await readRow(tx, id, now)
  await record(tx, c, actor, 'changed', row)
  if (row.deputyUserId === before.deputyUserId) await tell(tx, c, actor.userId, 'changed', row)
  else {
    await tell(tx, c, actor.userId, 'ended', before, ['deputy'])
    await tell(tx, c, actor.userId, 'set', row)
  }
  return deputyJson(row, caller, places, now)
}

/** Ends it now, also a time that has not begun. What the deputy approved until now stays. */
export async function endDeputy(tx: OrgTx, c: DeputiesContext, actor: SpecsChangeActor, who: Who, id: string): Promise<void> {
  const row = await ownRow(tx, { userId: actor.userId, who }, id, c.now(), 'mayEnd')
  await tx.named('specs.deputies.delete')`delete from person_deputies where id = ${id} and org_id = ${tx.orgId}`
  await record(tx, c, actor, 'ended', row)
  await tell(tx, c, actor.userId, 'ended', row)
}

/**
 * One of the two leaves the organisation: it ends at once, in that transaction. A right to act for somebody does not come back by itself
 * with an invitation, so the row goes. The other one is told, for whoever is away does not see that nobody stands in any more.
 */
export async function endDeputiesOfLeaver(tx: OrgTx, notifier: SpecsNotifier | undefined, e: MemberRemoved): Promise<void> {
  const rows = await tx.named('specs.deputies.of_leaver')<Row & { endsAt: Date }>`
    select ${COLUMNS(tx)}, d.ends_at as "endsAt" from person_deputies d
    where d.org_id = ${tx.orgId} and (d.user_id = ${e.userId} or d.deputy_user_id = ${e.userId}) order by d.id for no key update`
  if (rows.length === 0) return
  await tx.named('specs.deputies.left')`delete from person_deputies where org_id = ${tx.orgId} and (user_id = ${e.userId} or deputy_user_id = ${e.userId})`
  for (const row of rows) {
    if (row.endsAt <= e.at) continue
    await e.audit.record(
      {
        action: 'member.deputy_ended',
        orgId: tx.orgId,
        actor: auditActorOf(e),
        target: { type: 'user', id: row.userId },
        outcome: 'success',
        details: { deputy_user_id: row.deputyUserId, from: row.from, until: row.until, projects: row.projectIds?.length ?? null },
        requestId: e.actor.requestId,
        ip: e.actor.ip,
        userAgent: e.actor.userAgent,
      },
      tx,
    )
    const you = row.userId === e.userId ? 'deputy' : 'person'
    await notifier?.notify(tx, {
      type: 'specs.deputy.changed',
      orgId: tx.orgId,
      recipients: [you === 'deputy' ? row.deputyUserId : row.userId],
      // the organisation does not read the account of somebody who left any more
      payload: { kind: 'left', you, personName: you === 'deputy' ? e.name : row.personName, deputyName: you === 'person' ? e.name : row.deputyName, actorName: null, from: row.from, until: row.until },
      actorId: e.actor.userId,
      dedupeKey: `deputy:${row.id}:left`,
    })
  }
}

/** The row, held; 404 for one the caller has nothing to do with, 403 for one they may only see. */
async function ownRow(tx: OrgTx, caller: Caller, id: string, now: number, may: 'mayChange' | 'mayEnd'): Promise<Row> {
  const row = await readRow(tx, id, now, true)
  const places = await placesOf(tx, [caller.userId, row.userId, row.deputyUserId], row.projectIds)
  const json = deputyJson(row, caller, places, now)
  if (json[may]) return row
  if (row.deputyUserId === caller.userId) throw new ApiError('forbidden', 'Whom you stand in for decides this; you can end it.')
  throw new ApiError('not_found')
}
