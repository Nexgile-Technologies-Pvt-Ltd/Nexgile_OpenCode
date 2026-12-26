/**
 * What somebody looks after, given on in one action, before and after they leave (SGN-9, docs/specs/handover.md).
 *
 * - `thingsOf`: what a member looks after, or what of theirs nobody looks after now.
 * - `passOn`: each kind to one person or to nobody, with one audit row for the action and one entry in the activity of
 *   each project it touched. What runs with a person's rights (automations, connections) waits for the new person's yes.
 * - `recordDeparture`: whichever way somebody leaves the organisation (removed, by themselves, their account deleted,
 *   through single sign-on), in that transaction and before anything forgets them: one row for each thing they looked
 *   after. `tellLeft` then tells the project's Owners and Admins, once it committed.
 */
import { createJobQueue, type OrgTx } from '@nexgile/db'
import { HANDOVER_KINDS, HANDOVER_LIMITS, type HandoverGroup, type HandoverKind, type HandoverPeople, type HandoverRefusal, type HandoverRequest, type HandoverThings, type OrgRole, type PassOnResult } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import { AuthzRefusal } from '../authz/authorize.ts'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { peopleNames } from '../automations/store.ts'
import type { MemberRemoved } from '../modules/orgs/hooks.ts'
import type { OrgStore } from '../modules/orgs/store.ts'
import type { Notifier } from '../notifications/notify.ts'
import { eventActor, recordSpecsEvent } from '../specs/activity.ts'
import { combineRoles, type SpecsRole } from '../specs/authz.ts'
import { managersOf } from '../specs/project-requests/people.ts'
import type { SpecsChangeActor } from '../specs/store.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import { NONE, type HandoverEnv, type Need, type OwnedKind, type Scope, type Thing } from './kind.ts'
import { ALL_KINDS, kindOf } from './kinds/index.ts'
import { askedEntries, dropEntries, putEntries, waitingEntries, withdrawAsked, type Entry } from './store.ts'

/** Things of one kind a departure keeps, and rows a list reads: far above what a person looks after. */
const MOST = 20_000

export interface HandoverContext {
  env: HandoverEnv
  audit: AuditSink
  notifier: Notifier
  log: Logger
  now(): number
}

/** Whose things, and which: what they look after, or what they left. */
export interface Of {
  from: string | null
  left: boolean
  scope: Scope
  /** Of what they left, only what nobody decided about yet. */
  undecided?: true
}

interface Project {
  id: string
  key: string
  name: string
}

async function projectsOf(tx: OrgTx, things: readonly Thing[]): Promise<Map<string, Project>> {
  const ids = [...new Set(things.flatMap((t) => (t.projectId ? [t.projectId] : [])))]
  if (ids.length === 0) return new Map()
  const rows = await tx.named('handover.projects')<Project>`select id::text as id, key, name from spec_projects where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((p) => [p.id, p]))
}

const memberRole = async (tx: OrgTx, userId: string, lock = false): Promise<OrgRole | null> => {
  const rows = await tx.named('handover.member')<{ role: OrgRole }>`select role from memberships where org_id = ${tx.orgId} and user_id = ${userId}::uuid ${lock ? tx.fragment`for share` : tx.fragment``}`
  return rows[0]?.role ?? null
}

/** The things of `rows` that are still open and still nobody's, as their kind sees it, with who was asked. */
async function stillLeft(tx: OrgTx, kind: OwnedKind, rows: readonly Entry[]): Promise<Array<Thing & { entry: Entry }>> {
  if (rows.length === 0) return []
  const byId = new Map(rows.map((r) => [r.objectId, r]))
  const things = await kind.left(tx, rows)
  return things.flatMap((t) => {
    const entry = byId.get(t.id)
    return entry ? [{ ...t, askedId: t.askedId ?? entry.askedId, detail: t.detail ?? entry.detail, entry }] : []
  })
}

/** What an action gives on. Rows about what was closed, or somebody took, are of no more use and go. */
async function find(tx: OrgTx, kind: OwnedKind, of: Of, limit: number): Promise<{ things: Array<Thing & { entry?: Entry }>; total: number }> {
  if (!of.left) return of.from ? kind.owned(tx, { userId: of.from, scope: of.scope, limit }) : { things: [], total: 0 }
  const entries = await waitingEntries(tx, { from: of.from, projectId: of.scope.projectId, kinds: [kind.kind], limit: MOST })
  const things = await stillLeft(tx, kind, entries)
  const open = new Set(things.map((t) => t.id))
  await dropEntries(tx, kind.kind, entries.flatMap((e) => (open.has(e.objectId) ? [] : [e.objectId])), { keepArchived: true })
  const mine = of.undecided ? things.filter((t) => t.entry.state === 'left') : things
  return { things: mine.slice(0, limit), total: mine.length }
}

/** A member's own things, unless `left` asks for what they left before; nobody else has any but those. */
export async function whose(tx: OrgTx, from: string | null, left: boolean): Promise<{ of: Omit<Of, 'scope'>; member: boolean; role: OrgRole | null }> {
  const role = from === null ? null : await memberRole(tx, from)
  const member = role !== null
  return { of: { from, left: left || !member }, member, role }
}

export async function thingsOf(tx: OrgTx, from: string | null, left: boolean, scope: Scope): Promise<HandoverThings> {
  const { of, member } = await whose(tx, from, left)
  const entries = of.left ? await waitingEntries(tx, { from, projectId: scope.projectId, limit: MOST }) : []
  const found: Array<{ kind: OwnedKind; things: Thing[]; total: number }> = []
  for (const kind of ALL_KINDS) {
    if (of.left) {
      const things = await stillLeft(tx, kind, entries.filter((e) => e.kind === kind.kind))
      found.push({ kind, things: things.slice(0, HANDOVER_LIMITS.shown), total: things.length })
    } else found.push({ kind, ...(await kind.owned(tx, { userId: from!, scope, limit: HANDOVER_LIMITS.shown })) })
  }
  const shown = found.flatMap((f) => f.things)
  const projects = await projectsOf(tx, shown)
  const names = await peopleNames(tx, [from, ...shown.map((t) => t.askedId ?? null)])
  // somebody the organisation has nothing of, and does not know, is nobody
  if (!member && from !== null && entries.length === 0) throw new ApiError('not_found')
  return {
    person: { userId: from, name: from === null ? null : (names.get(from)?.name ?? entries.at(-1)?.fromName ?? null), member },
    groups: found
      .filter((f) => f.total > 0)
      .map(({ kind, things, total }): HandoverGroup => ({
        kind: kind.kind,
        count: total,
        nobody: kind.nobody || of.left,
        items: things.map((t) => ({
          id: t.id,
          title: t.title,
          ref: t.ref,
          project: (t.projectId && projects.get(t.projectId)) || null,
          asked: t.askedId ? { userId: t.askedId, name: names.get(t.askedId)?.name ?? null } : null,
        })),
      })),
  }
}

/** Everybody who left something nobody looks after now, most first. */
export async function peopleWhoLeft(tx: OrgTx, scope: Scope): Promise<HandoverPeople> {
  const entries = await waitingEntries(tx, { projectId: scope.projectId, limit: MOST })
  const people = new Map<string | null, { name: string | null; count: number; since: Date }>()
  for (const kind of ALL_KINDS) {
    for (const { entry: e } of await stillLeft(tx, kind, entries.filter((e) => e.kind === kind.kind))) {
      const p = people.get(e.fromId)
      if (p) {
        p.count++
        if (e.createdAt < p.since) p.since = e.createdAt
        p.name ??= e.fromName
      } else people.set(e.fromId, { name: e.fromName, count: 1, since: e.createdAt })
    }
  }
  const items = [...people].map(([userId, p]) => ({ userId, name: userId === null ? null : p.name, count: p.count, since: p.since.toISOString() }))
  items.sort((a, b) => b.count - a.count || a.since.localeCompare(b.since))
  return { items: items.slice(0, HANDOVER_LIMITS.people) }
}

// ── passing on ──────────────────────────────────────────────────────────────

const AT_LEAST: Readonly<Record<'commenter' | 'editor', readonly SpecsRole[]>> = { commenter: ['owner', 'admin', 'editor', 'commenter'], editor: ['owner', 'admin', 'editor'] }

/** The person's role on each of these projects; null where they have none. */
async function rolesOn(tx: OrgTx, userId: string, projectIds: readonly string[]): Promise<Map<string, SpecsRole | null>> {
  if (projectIds.length === 0) return new Map()
  const rows = await tx.named('handover.roles')<{ id: string; visibility: 'private' | 'organisation'; orgRole: OrgRole | null; projectRole: SpecsRole | null }>`
    select p.id::text as id, p.visibility, m.role as "orgRole", pm.role as "projectRole" from spec_projects p
    left join memberships m on m.org_id = p.org_id and m.user_id = ${userId}::uuid
    left join spec_project_members pm on pm.org_id = p.org_id and pm.project_id = p.id and pm.user_id = ${userId}::uuid
    where p.org_id = ${tx.orgId} and p.id = any(${uuidArray([...new Set(projectIds)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, combineRoles(r.orgRole, r.projectRole, r.visibility)]))
}

/** Why a person with these roles cannot look after a thing that needs `need`; null when they can. `none`: it is of no project. */
export function refusalOf(need: Need, orgRole: OrgRole, projectRole: SpecsRole | 'none' | null): HandoverRefusal | null {
  switch (need) {
    case 'role':
      return projectRole ? null : 'no_role'
    case 'commenter':
    case 'editor':
      return !projectRole ? 'no_role' : projectRole === 'none' || AT_LEAST[need].includes(projectRole) ? null : 'role_too_low'
    case 'org_admin':
      return orgRole === 'owner' || orgRole === 'admin' ? null : 'not_org_admin'
    case 'org_editor':
      return orgRole === 'viewer' ? 'org_viewer' : null
    case 'member':
      return null
  }
}

export interface PassOnGroup {
  kind: HandoverKind
  to: string | null
}

export interface PassOnInput extends Of {
  groups: readonly PassOnGroup[]
  /**
   * Over the whole organisation: the caller's role in it. `remove` ends the membership too, and the groups given to
   * nobody then wait for somebody on the home page.
   */
  org?: { callerRole: OrgRole; remove: OrgStore | null }
}

type Outcome = 'passed' | 'asked' | 'nobody'

/** What one action did: for its answer, the audit row and the activity of each project. */
class Tally {
  readonly done: Array<{ kind: HandoverKind; to: string | null; outcome: Outcome; projectId: string | null }> = []
  readonly stayed: Array<{ kind: HandoverKind; reason: HandoverRefusal; projectId: string | null }> = []
  more = false

  add(outcome: Outcome, kind: HandoverKind, to: string | null, things: readonly Thing[]): void {
    for (const t of things) this.done.push({ kind, to, outcome, projectId: t.projectId })
  }

  count(outcome: Outcome): number {
    return this.done.filter((d) => d.outcome === outcome).length
  }

  /** One line a kind and person, as the audit row and the activity say it. */
  groups(projectId?: string): Array<{ kind: HandoverKind; to: string | null; outcome: Outcome; count: number }> {
    return counted(projectId === undefined ? this.done : this.done.filter((d) => d.projectId === projectId), (d) => `${d.kind}:${d.to}:${d.outcome}`).map(([{ projectId: _project, ...d }, count]) => ({ ...d, count }))
  }
}

function counted<T>(rows: readonly T[], key: (row: T) => string): Array<[T, number]> {
  const out = new Map<string, [T, number]>()
  for (const row of rows) {
    const found = out.get(key(row))
    if (found) found[1]++
    else out.set(key(row), [row, 1])
  }
  return [...out.values()]
}

export async function passOn(tx: OrgTx, c: HandoverContext, actor: SpecsChangeActor, input: PassOnInput): Promise<PassOnResult> {
  const { scope, org } = input
  const remove = Boolean(org?.remove)
  // one action at a time for a person: a second click finds nothing left to do
  await tx.named('handover.lock_person')`select pg_advisory_xact_lock(hashtextextended(${`handover:${tx.orgId}:${input.from ?? 'deleted'}`}, 0))`
  const { of, member, role } = await whose(tx, input.from, input.left)
  if (remove && !member) throw new ApiError('not_found')
  // as they cannot remove an owner or change their role
  if (role === 'owner' && !of.left && org && org.callerRole !== 'owner')
    throw new AuthzRefusal('member.remove', 'owner_protected', 'forbidden', { message: 'Only an owner can pass on what an owner looks after.', details: { reason: 'owner_protected' }, target: { user_id: of.from! } })
  const from: Of = { ...of, scope }
  // of somebody who left, before the rows that name them go with what is given on
  const fromName = !from.from ? null : member ? ((await peopleNames(tx, [from.from])).get(from.from)?.name ?? null) : await leftName(tx, from.from)
  const at = new Date(c.now())
  const orgRoles = new Map<string, OrgRole>()
  for (const [i, g] of input.groups.entries()) {
    if (!g.to || orgRoles.has(g.to)) continue
    const role = g.to === from.from && !from.left ? null : await memberRole(tx, g.to, true)
    if (!role) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.groups.${i}.to`, message: 'is not another member of the organisation' }] })
    orgRoles.set(g.to, role)
  }

  const tally = new Tally()
  const wanted = HANDOVER_KINDS.flatMap((kind) => input.groups.filter((g) => g.kind === kind))
  const give = (g: PassOnGroup, whom: Of, isMember: boolean) => giveOne(tx, c, actor, { group: g, of: whom, member: isMember, fromName, orgRole: g.to ? orgRoles.get(g.to)! : null, at, tally })
  // a workspace changes hands only once its owner left
  const later = (g: PassOnGroup) => remove && (g.kind === 'workspace' || g.to === null)
  for (const g of wanted) if (!later(g)) await give(g, from, member)
  if (org?.remove && from.from) {
    await org.remove.removeMember(tx, { userId: actor.userId, requestId: actor.meta?.requestId ?? null, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null }, org.callerRole, from.from)
    for (const g of wanted) if (later(g)) await give(g, { ...from, left: true, undecided: true }, false)
  }
  await record(tx, c, actor, from, tally, { removed: remove, fromName, at })

  const projects = await projectsOf(tx, tally.stayed.map((s) => ({ id: '', title: null, ref: null, projectId: s.projectId })))
  return {
    passed: tally.count('passed'),
    asked: tally.count('asked'),
    nobody: tally.count('nobody'),
    stayed: counted(tally.stayed, (s) => `${s.kind}:${s.reason}:${s.projectId}`).map(([s, count]) => ({ kind: s.kind, reason: s.reason, count, project: (s.projectId && projects.get(s.projectId)) || null })),
    more: tally.more,
    removed: remove,
  }
}

interface OneGroup {
  group: PassOnGroup
  of: Of
  member: boolean
  fromName: string | null
  orgRole: OrgRole | null
  at: Date
  tally: Tally
}

async function giveOne(tx: OrgTx, c: HandoverContext, actor: SpecsChangeActor, { group, of, member, fromName, orgRole, at, tally }: OneGroup): Promise<void> {
  const kind = kindOf(group.kind)
  const { things, total } = await find(tx, kind, of, HANDOVER_LIMITS.perKind)
  if (things.length === 0) return
  if (total > things.length) tally.more = true
  const stay = (thing: Thing, reason: HandoverRefusal) => tally.stayed.push({ kind: kind.kind, reason, projectId: thing.projectId })
  /** What changed hands of what was given; the rest stays with its reason. */
  const settle = (refused: ReadonlyMap<string, HandoverRefusal>, given: readonly Thing[]) =>
    given.filter((t) => {
      const reason = refused.get(t.id)
      if (reason) stay(t, reason)
      return !reason
    })
  const entry = { kind: kind.kind, from: of.from, fromName: fromName ?? things[0]?.entry?.fromName ?? null, changedBy: actor.userId, at }

  const to = group.to
  if (to === null) {
    if (!of.left && !kind.nobody) {
      for (const t of things) stay(t, 'needs_somebody')
      return
    }
    const kept = of.left ? NONE : await kind.give(tx, c.env, { things, from: of.from, fromMember: member, to: null, actor, at })
    const free = settle(kept, things)
    await putEntries(tx, { ...entry, state: 'nobody', things: free })
    tally.add('nobody', kind.kind, null, free)
    return
  }

  const roles = await rolesOn(tx, to, things.flatMap((t) => (t.projectId ? [t.projectId] : [])))
  // whose Owner somebody is, only an Owner says; the organisation's owners and admins do when nobody else is left to
  const mine = kind.kind === 'project' && of.scope.projectId ? await rolesOn(tx, actor.userId, [of.scope.projectId]) : null
  const may = things.filter((t) => {
    const reason = mine && mine.get(of.scope.projectId!) !== 'owner' ? 'owners_only' : refusalOf(kind.needs, orgRole!, t.projectId ? (roles.get(t.projectId) ?? null) : 'none')
    if (reason) stay(t, reason)
    return reason === null
  })
  if (may.length === 0) return
  const refused = await kind.give(tx, c.env, { things: may, from: of.from, fromMember: member, to, actor, at })
  const given = settle(refused, may)
  const asks = kind.asks !== undefined && to !== actor.userId
  const ids = given.map((t) => t.id)
  if (kind.asks === 'here' && asks) await putEntries(tx, { ...entry, state: 'asked', asked: to, things: given })
  else if (kind.kept) await putEntries(tx, { ...entry, state: 'kept', owner: to, things: given })
  else if (!asks) await dropEntries(tx, kind.kind, ids)
  tally.add(asks ? 'asked' : 'passed', kind.kind, to, given)
}

/** One audit row, one activity entry in each project, and one notice for each person who has something new. */
async function record(tx: OrgTx, c: HandoverContext, actor: SpecsChangeActor, of: Of, tally: Tally, o: { removed: boolean; fromName: string | null; at: Date }): Promise<void> {
  if (tally.done.length === 0) return
  const lines = (projectId?: string) => tally.groups(projectId).map((g) => ({ kind: g.kind, to_user_id: g.to, outcome: g.outcome, count: g.count }))
  const projectIds = [...new Set(tally.done.flatMap((d) => (d.projectId ? [d.projectId] : [])))].sort()
  for (const projectId of projectIds) {
    await recordSpecsEvent(tx, c.env.approvals.events, {
      projectId,
      verb: 'specs.handover.passed_on',
      objectType: 'spec_project',
      objectId: projectId,
      ...eventActor(actor),
      data: { project_id: projectId, from_user_id: of.from, groups: lines(projectId) },
      meta: actor.meta,
    })
  }
  if (of.scope.projectId === null) {
    await c.audit.record(
      {
        action: 'member.work_passed_on',
        orgId: tx.orgId,
        actor: { type: 'user', id: actor.userId },
        target: { type: 'organization', id: tx.orgId },
        outcome: 'success',
        details: { from_user_id: of.from, removed: o.removed, projects: projectIds.length, groups: lines() },
        requestId: actor.meta?.requestId ?? null,
        ip: actor.meta?.ip ?? null,
        userAgent: actor.meta?.userAgent ?? null,
      },
      tx,
    )
  }
  const actorName = (await peopleNames(tx, [actor.userId])).get(actor.userId)?.name ?? null
  const projects = await projectsOf(tx, projectIds.map((projectId) => ({ id: '', title: null, ref: null, projectId })))
  for (const to of new Set(tally.done.flatMap((d) => (d.to ? [d.to] : [])))) {
    for (const kind of ['passed', 'asked'] as const) {
      // an automation asks its new person itself (SAG-04)
      const mine = tally.done.filter((d) => d.to === to && d.outcome === kind && !(kind === 'asked' && d.kind === 'automation'))
      if (mine.length === 0) continue
      const [first, ...others] = new Set(mine.map((d) => d.projectId))
      const project = first && others.length === 0 ? projects.get(first) : undefined
      await c.notifier.notify(tx, {
        type: 'handover.passed_on',
        orgId: tx.orgId,
        recipients: [to],
        actorId: actor.userId,
        payload: { kind, projectId: project?.id ?? null, projectKey: project?.key ?? null, personName: o.fromName, actorName, count: mine.length },
        dedupeKey: `handover:${kind}:${of.from ?? 'deleted'}:${o.at.getTime()}`,
      })
    }
  }
  c.log.info('Things were passed on', {
    event: 'handover.passed_on',
    org_id: tx.orgId,
    passed: tally.count('passed'),
    asked: tally.count('asked'),
    nobody: tally.count('nobody'),
    stayed: tally.stayed.length,
    projects: projectIds.length,
    removed: o.removed,
  })
}

async function leftName(tx: OrgTx, userId: string): Promise<string | null> {
  const rows = await tx.named('handover.left_name')<{ name: string | null }>`
    select from_name as name from handover_things where org_id = ${tx.orgId} and from_user_id = ${userId}::uuid and from_name is not null order by created_at desc limit 1`
  return rows[0]?.name ?? null
}

// ── what somebody was asked to look after ───────────────────────────────────

export async function requestsFor(tx: OrgTx, userId: string): Promise<HandoverRequest[]> {
  const entries = await askedEntries(tx, userId)
  const names = await peopleNames(tx, entries.map((e) => e.changedBy))
  const out: HandoverRequest[] = []
  for (const kind of ALL_KINDS) {
    for (const t of await stillLeft(tx, kind, entries.filter((e) => e.kind === kind.kind))) {
      const e = t.entry
      out.push({
        id: e.id,
        kind: kind.kind,
        title: t.title,
        ref: t.ref,
        from: e.fromId ? { userId: e.fromId, name: e.fromName } : null,
        by: e.changedBy ? { userId: e.changedBy, name: names.get(e.changedBy)?.name ?? null } : null,
        at: e.createdAt.toISOString(),
      })
    }
  }
  return out
}

export async function answerRequest(tx: OrgTx, c: HandoverContext, actor: SpecsChangeActor, id: string, accept: boolean): Promise<void> {
  const [entry] = await askedEntries(tx, actor.userId, id)
  const [thing] = entry ? await stillLeft(tx, kindOf(entry.kind), [entry]) : []
  if (!entry || !thing) throw new ApiError('not_found')
  const at = new Date(c.now())
  const kind = kindOf(entry.kind)
  if (accept) {
    // asked while they could, they may have lost the role since
    const reason = refusalOf(kind.needs, (await memberRole(tx, actor.userId, true)) ?? 'viewer', 'none')
    if (reason) throw new ApiError('conflict', 'You can no longer look after this.', { details: { reason } })
    await putEntries(tx, { kind: entry.kind, things: [thing], state: 'kept', from: entry.fromId, fromName: entry.fromName, owner: actor.userId, changedBy: actor.userId, at })
  } else {
    await withdrawAsked(tx, actor.userId, at, id)
    if (entry.changedBy && (await memberRole(tx, entry.changedBy))) {
      const actorName = (await peopleNames(tx, [actor.userId])).get(actor.userId)?.name ?? null
      await c.notifier.notify(tx, {
        type: 'handover.passed_on',
        orgId: tx.orgId,
        recipients: [entry.changedBy],
        actorId: actor.userId,
        payload: { kind: 'declined', projectId: null, projectKey: null, personName: entry.fromName, actorName, count: 1, ...(thing.title ? { connectionName: thing.title.slice(0, 200) } : {}) },
        dedupeKey: `handover:declined:${id}:${at.getTime()}`,
      })
    }
  }
  await c.audit.record(
    {
      action: 'member.handover_answered',
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'user', id: actor.userId },
      outcome: 'success',
      details: { kind: entry.kind, object_id: entry.objectId, from_user_id: entry.fromId, accepted: accept },
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

// ── somebody leaves ─────────────────────────────────────────────────────────

export const HANDOVER_LEFT_JOB = 'handover.left'

const IN_TX = createJobQueue(
  new Proxy({} as never, {
    get() {
      throw new Error('handover: the job queue is used only inside a transaction')
    },
  }),
)

/**
 * PLT-04's `onMemberRemoved`, before every other hook: approvals, views and automations forget the person after it. With `projectId`: a
 * guest whose role on that project ended (SGN-10); guests are never asked to look after something, so nothing is taken back.
 */
export async function recordDeparture(tx: OrgTx, event: Pick<MemberRemoved, 'userId' | 'name' | 'at'> & { projectId?: string }): Promise<number> {
  if (!event.projectId) await withdrawAsked(tx, event.userId, event.at)
  let count = 0
  for (const kind of ALL_KINDS) {
    const { things } = await kind.owned(tx, { userId: event.userId, scope: { projectId: event.projectId ?? null }, limit: MOST })
    // somebody was asked already: their answer counts
    const left = kind.asks === 'here' ? things.filter((t) => !t.askedId) : things
    await putEntries(tx, { kind: kind.kind, things: left, state: 'left', from: event.userId, fromName: event.name, changedBy: null, at: event.at })
    count += left.length
  }
  if (count > 0) await IN_TX.enqueue({ kind: HANDOVER_LEFT_JOB, payload: { at: event.at.toISOString() }, dedupeKey: `handover-left:${tx.orgId}:${event.userId}:${event.at.getTime()}${event.projectId ? `:${event.projectId}` : ''}` }, tx)
  return count
}

/**
 * The job of `recordDeparture`: tells the Owners and Admins of each project what nobody looks after since `at`, and the
 * organisation's of what belongs to no project. What was passed on in the same action, or meanwhile, is not told.
 */
export async function tellLeft(tx: OrgTx, notifier: Notifier, at: Date): Promise<number> {
  const entries = (await waitingEntries(tx, { projectId: null, limit: MOST })).filter((e) => e.state === 'left' && e.createdAt.getTime() === at.getTime())
  const left: Array<{ projectId: string | null; name: string | null; from: string | null }> = []
  for (const kind of ALL_KINDS) {
    for (const t of await stillLeft(tx, kind, entries.filter((e) => e.kind === kind.kind))) if (!t.askedId) left.push({ projectId: t.projectId, name: t.entry.fromName, from: t.entry.fromId })
  }
  const projects = await projectsOf(tx, left.map((l) => ({ id: '', title: null, ref: null, projectId: l.projectId })))
  let told = 0
  for (const [l, count] of counted(left, (x) => `${x.projectId}:${x.from}`)) {
    const project = l.projectId ? projects.get(l.projectId) : undefined
    const recipients = project ? await managersOf(tx, project.id) : await orgManagers(tx)
    const sent = await notifier.notify(tx, {
      type: 'handover.left',
      orgId: tx.orgId,
      recipients,
      payload: { projectId: project?.id ?? null, projectKey: project?.key ?? null, personName: l.name, count },
      dedupeKey: `handover:left:${project?.id ?? 'org'}:${l.from ?? 'deleted'}:${at.getTime()}`,
    })
    told += sent.created
  }
  return told
}

async function orgManagers(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('handover.org_managers')<{ userId: string }>`select user_id::text as "userId" from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin') order by user_id`
  return rows.map((r) => r.userId)
}
