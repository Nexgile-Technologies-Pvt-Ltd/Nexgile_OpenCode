/**
 * The rows of the line (TIM-4, migration 0577 `workspace_line`): one for each request that needs a workspace. line.ts has the rules; the times come
 * from the module's clock, as in the other runner tables.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'
import type { MachineKind, WorkspaceDesiredState, WorkspaceState } from '@nexgile/platform-client'
import { hasMachine } from '../has-machine.ts'
import type { Took } from './estimate.ts'
import type { BlockedBy, LineKind, LineRank } from './order.ts'

/** The job that looks at the line of one organisation: queued in the transaction that made a place free. */
export const LINE_ADVANCE_JOB = 'runners.line_advance'

/** The job that goes on with a piece of work once it has its place: a kind and ids, never a text. */
export interface Resume {
  kind: string
  payload: Record<string, unknown>
  maxAttempts?: number
}

export interface LineRow {
  id: string
  workspaceId: string
  projectId: string | null
  kind: LineKind
  rank: LineRank
  subject: string
  userId: string | null
  /** The job that goes on with the work; null: whoever asked waits by itself, or the workspace is all there is to start. */
  resume: Resume | null
  startReason: string
  actorType: string
  actorId: string | null
  state: 'waiting' | 'started' | 'ended'
  blockedBy: BlockedBy | null
  askedAt: Date
  seenAt: Date
  startedAt: Date | null
  begunAt: Date | null
  endedAt: Date | null
}

export type EndReason = 'done' | 'taken_out' | 'gone' | 'stopped'

/** A request that nobody goes on with by itself (a page that reads files) leaves the line when it was not asked for again so long. */
export const FORGOTTEN_MS = 60_000
/** A request that has its place and has not begun after this time lost the instance that began it: its job is queued again. */
export const NOT_BEGUN_MS = 90_000
/** Ended requests are kept so long, to say how long the next ones wait. */
export const KEPT_MS = 30 * 86_400_000
/** So many of the last pieces of work say how long one takes. */
const HISTORY = 400

const COLUMNS = (tx: Tx) => tx.fragment`l.id, l.workspace_id as "workspaceId", l.project_id as "projectId", l.kind, l.rank, l.subject, l.user_id as "userId", l.resume,
  l.start_reason as "startReason", l.actor_type as "actorType", l.actor_id as "actorId", l.state, l.blocked_by as "blockedBy", l.asked_at as "askedAt", l.seen_at as "seenAt",
  l.started_at as "startedAt", l.begun_at as "begunAt", l.ended_at as "endedAt"`

export interface NewLineRow extends Pick<LineRow, 'workspaceId' | 'projectId' | 'kind' | 'rank' | 'subject' | 'userId' | 'resume' | 'startReason' | 'actorType' | 'actorId' | 'askedAt'> {
  at: Date
}

/** The open request of a subject; null when it has none, or its work is over. */
export async function openRow(tx: OrgTx, subject: string): Promise<LineRow | null> {
  const [row] = await tx.named('runners.line_row')<LineRow>`select ${COLUMNS(tx)} from workspace_line l where l.org_id = ${tx.orgId} and l.subject = ${subject} and l.state <> 'ended' for update`
  return row ?? null
}

export async function insertWaiting(tx: OrgTx, r: NewLineRow): Promise<void> {
  await tx.named('runners.line_insert')`
    insert into workspace_line (id, org_id, workspace_id, project_id, kind, rank, subject, user_id, resume, start_reason, actor_type, actor_id, state, asked_at, seen_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${r.workspaceId}, ${r.projectId}, ${r.kind}, ${r.rank}, ${r.subject}, ${r.userId}, ${r.resume ? JSON.stringify(r.resume) : null}::text::jsonb,
      ${r.startReason}, ${r.actorType}, ${r.actorId}, 'waiting', ${r.askedAt}, ${r.at})`
}

/**
 * It is asked for again: it stands where it stood. A workspace that was made anew meanwhile takes the place of the old one. `waitsAgain`: it had its
 * place, and who asks now is who starts it.
 */
export async function askedAgain(tx: OrgTx, id: string, r: { workspaceId: string; at: Date; waitsAgain: Pick<NewLineRow, 'startReason' | 'actorType' | 'actorId'> | null }): Promise<void> {
  const [again, by] = [r.waitsAgain !== null, r.waitsAgain]
  await tx.named('runners.line_again')`
    update workspace_line set workspace_id = ${r.workspaceId}, seen_at = ${r.at},
      state = case when ${again} then 'waiting' else state end,
      started_at = case when ${again} then null else started_at end,
      begun_at = case when ${again} then null else begun_at end,
      start_reason = case when ${again} then ${by?.startReason ?? null} else start_reason end,
      actor_type = case when ${again} then ${by?.actorType ?? null} else actor_type end,
      actor_id = case when ${again} then ${by?.actorId ?? null} else actor_id end
    where org_id = ${tx.orgId} and id = ${id}`
}

/** Everybody who waits, oldest first. */
export async function waitingRows(tx: OrgTx): Promise<LineRow[]> {
  return tx.named('runners.line_waiting')<LineRow>`select ${COLUMNS(tx)} from workspace_line l where l.org_id = ${tx.orgId} and l.state = 'waiting' order by l.asked_at, l.id`
}

/**
 * Takes the rows of these requests for this transaction, and says which it got: one that is not among them is ended at this moment by somebody else. Without
 * waiting: whoever ends several pieces of work, such as those of a project that goes, has their rows one after the other and may go on to ask for what
 * the round has (#2487).
 */
export async function holdWaiting(tx: OrgTx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx.named('runners.line_hold')<{ id: string }>`
    select id from workspace_line where org_id = ${tx.orgId} and id = any(${[...ids]}::uuid[]) and state = 'waiting' order by id for update skip locked`
  return new Set(rows.map((r) => r.id))
}

/**
 * Whether anybody waits in this organisation. Cheap: most of the time nobody does. `forUs`: for the plan or for our environment, so that a new one has to wait
 * behind them. Who waits for a machine of a pool (MCH-10) holds up nobody else.
 */
export async function somebodyWaits(tx: OrgTx, opts: { forUs?: boolean } = {}): Promise<boolean> {
  const rows = await tx.named('runners.line_somebody')`
    select 1 from workspace_line where org_id = ${tx.orgId} and state = 'waiting' and (${opts.forUs !== true} or blocked_by is distinct from 'machine') limit 1`
  return rows.length > 0
}

/** Of these projects those that were deleted: nobody waits for work in them. */
export async function projectsGone(tx: OrgTx, projectIds: readonly string[]): Promise<Set<string>> {
  if (projectIds.length === 0) return new Set()
  const rows = await tx.named('runners.line_projects_gone')<{ id: string }>`
    select id from spec_projects where org_id = ${tx.orgId} and archived_at is not null and id = any(${`{${[...new Set(projectIds)].join(',')}}`}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

/** Those of these people who no longer belong to the organisation, as a member or as the guest of a project. */
export async function peopleGone(tx: OrgTx, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set()
  const rows = await tx.named('runners.line_people')<{ id: string }>`
    select p.id from unnest(${[...new Set(userIds)]}::uuid[]) as p(id)
    where not exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = p.id)
      and not exists (select 1 from org_guests g where g.org_id = ${tx.orgId} and g.user_id = p.id and g.ended_at is null)`
  return new Set(rows.map((r) => r.id))
}

/** How many requests each one (`turnOf` of order.ts) got a workspace for since then. */
export async function hadSince(tx: OrgTx, since: Date): Promise<Map<string, number>> {
  const rows = await tx.named('runners.line_had')<{ turn: string; n: number }>`
    select coalesce(user_id::text, 'workspace:' || workspace_id::text) as turn, count(*)::int as n from workspace_line
    where org_id = ${tx.orgId} and started_at >= ${since} group by 1`
  return new Map(rows.map((r) => [r.turn, r.n]))
}

export async function markStarted(tx: OrgTx, ids: readonly string[], at: Date): Promise<void> {
  if (ids.length === 0) return
  await tx.named('runners.line_started')`
    update workspace_line set state = 'started', started_at = ${at}, seen_at = ${at}, begun_at = null, blocked_by = null
    where org_id = ${tx.orgId} and id = any(${[...ids]}::uuid[]) and state = 'waiting'`
}

/** What they wait for. A row that somebody ends at this moment needs no word of it, and is not waited for. */
export async function markBlocked(tx: OrgTx, ids: readonly string[], by: BlockedBy): Promise<void> {
  const mine = await holdWaiting(tx, ids)
  if (mine.size === 0) return
  await tx.named('runners.line_blocked')`
    update workspace_line set blocked_by = ${by} where org_id = ${tx.orgId} and id = any(${[...mine]}::uuid[])`
}

/** The work of a subject has begun, or its instance still works on it: it is not started a second time. */
export async function stillThere(tx: OrgTx, subject: string, at: Date, begun: boolean): Promise<void> {
  await tx.named('runners.line_seen')`
    update workspace_line set seen_at = ${at}, begun_at = case when ${begun} then coalesce(begun_at, ${at}) else begun_at end
    where org_id = ${tx.orgId} and subject = ${subject} and state = 'started'`
}

/** Ends requests by id; the ones that ended before stay as they are. */
export async function endRows(tx: OrgTx, ids: readonly string[], reason: EndReason, at: Date): Promise<void> {
  if (ids.length === 0) return
  await tx.named('runners.line_end')`
    update workspace_line set state = 'ended', ended_at = ${at}, end_reason = ${reason}, blocked_by = null, resume = null
    where org_id = ${tx.orgId} and id = any(${[...ids]}::uuid[]) and state <> 'ended'`
}

/** Jobs are queued only in the transaction that needs them, so this queue never connects by itself. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('The line queues its jobs only in the transaction that needs them')
    },
  }),
)

/** Has a worker look at the line of the organisation once this transaction is committed, when somebody waits. */
export async function lookAtLine(tx: OrgTx, at: Date, inMs = 0): Promise<void> {
  if (!(await somebodyWaits(tx))) return
  // Without a time the clock of the database counts, and no difference between two clocks makes anybody wait.
  await IN_TX.enqueue({ kind: LINE_ADVANCE_JOB, payload: {}, ...(inMs > 0 ? { runAt: new Date(at.getTime() + inMs) } : {}), maxAttempts: 2, dedupeKey: `${LINE_ADVANCE_JOB}:${tx.orgId}:${Bun.randomUUIDv7()}` }, tx)
}

/**
 * The work of a subject is over (or it never begins): its request leaves the line, and the next one is looked for. Call it in the transaction that
 * ends the work. Nothing happens for a subject that asked for no workspace.
 */
export async function leaveLine(tx: OrgTx, subject: string, at: Date, reason: EndReason = 'done'): Promise<boolean> {
  const rows = await tx.named('runners.line_leave')<{ id: string }>`
    update workspace_line set state = 'ended', ended_at = ${at}, end_reason = ${reason}, blocked_by = null, resume = null
    where org_id = ${tx.orgId} and subject = ${subject} and state <> 'ended' returning id`
  if (rows.length === 0) return false
  await lookAtLine(tx, at)
  return true
}

/** The workspace has no machine any more: what a person started in it is over, and so is work that never said that it ended. */
export async function endOfWorkspace(tx: OrgTx, workspaceId: string, since: Date, at: Date): Promise<void> {
  await tx.named('runners.line_workspace_stopped')`
    update workspace_line set state = 'ended', ended_at = ${at}, end_reason = 'stopped', blocked_by = null, resume = null
    where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and state = 'started' and started_at < ${since} and (kind = 'cowork' or begun_at is not null)`
}

export interface MachineRow {
  id: string
  name: string
  kind: MachineKind
  /** The workspace itself, or the one that the thread of this machine belongs to (MCH-1). */
  homeId: string
  projectId: string | null
  ownerUserId: string
  desiredState: WorkspaceDesiredState
  state: WorkspaceState
  stateChangedAt: Date
  lastActiveAt: Date | null
  nextWakeAt: Date | null
  /** It is asked to stop or to go, and still has a machine. One that was asked to run again meanwhile keeps its place. */
  isDraining: boolean
}

/** So long a machine that is being removed counts; a removal that hangs does not hold up the line for ever. */
const REMOVAL_MS = 5 * 60_000

/**
 * The workspaces of the organisation that have a machine or are about to get one. More than `countRunning` counts: also those that were asked to stop
 * a moment ago and still run, so that the next one does not start beside them.
 */
export async function machines(tx: OrgTx, at: Date): Promise<MachineRow[]> {
  return tx.named('runners.line_machines')<MachineRow>`
    select w.id, case when w.thread_of is null then w.name else coalesce((select home.name from workspaces home where home.org_id = w.org_id and home.id = w.thread_of), w.name) end as name,
      w.kind, coalesce(w.thread_of, w.id) as "homeId", w.spec_project_id as "projectId", w.owner_user_id as "ownerUserId", w.desired_state as "desiredState", w.state, w.state_changed_at as "stateChangedAt",
      w.last_active_at as "lastActiveAt", w.next_wake_at as "nextWakeAt", w.desired_state <> 'running' as "isDraining"
    from workspaces w where w.org_id = ${tx.orgId} and ${takesPlace(tx, at)}
    order by w.id`
}

/** How many they are. */
export async function machineCount(tx: OrgTx, at: Date): Promise<number> {
  const rows = await tx.named('runners.line_machine_count')<{ n: number }>`select count(*)::int as n from workspaces w where w.org_id = ${tx.orgId} and ${takesPlace(tx, at)}`
  return rows[0]?.n ?? 0
}

const takesPlace = (tx: OrgTx, at: Date) => tx.fragment`${hasMachine(tx)} and (
  runner_capacity_holds(w.desired_state, w.state) = 1 or w.state in ('provisioning', 'starting', 'running')
  or (w.state = 'deleting' and w.state_changed_at > ${new Date(at.getTime() - REMOVAL_MS)}
    and exists (select 1 from runner_instances i where i.org_id = w.org_id and i.workspace_id = w.id and i.stopped_at is null)))`

/** Which of these workspaces run on a machine of the organisation (MCH-9), and not in our environment. */
export async function onOwnMachines(tx: OrgTx, workspaceIds: readonly string[]): Promise<Set<string>> {
  const rows = await tx.named('runners.line_elsewhere')<{ id: string }>`
    select id from workspaces where org_id = ${tx.orgId} and own_machine_id is not null and id = any(${[...new Set(workspaceIds)]}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

export interface AtWorkRow {
  id: string
  workspaceId: string
  projectId: string | null
  kind: LineKind
  userId: string | null
  subject: string
  startedAt: Date
}

/** The work that goes on in the workspaces, by what asked for it. */
export async function atWork(tx: OrgTx): Promise<AtWorkRow[]> {
  return tx.named('runners.line_at_work')<AtWorkRow>`
    select id, workspace_id as "workspaceId", project_id as "projectId", kind, user_id as "userId", subject, started_at as "startedAt" from workspace_line
    where org_id = ${tx.orgId} and state = 'started' order by started_at, id`
}

/** How long the last pieces of work of each kind took, shortest first. */
export async function tookOf(tx: OrgTx, at: Date): Promise<Took> {
  const rows = await tx.named('runners.line_took')<{ kind: LineKind; ms: number }>`
    select kind, (extract(epoch from ended_at - started_at) * 1000)::float8 as ms from (
      select kind, started_at, ended_at from workspace_line
      where org_id = ${tx.orgId} and state = 'ended' and started_at is not null and ended_at > ${new Date(at.getTime() - KEPT_MS)}
      order by ended_at desc limit ${HISTORY}) last
    order by 2`
  const took: Partial<Record<LineKind, number[]>> = {}
  for (const r of rows) (took[r.kind] ??= []).push(Math.max(0, r.ms))
  return took
}

export interface RestRow {
  workspaceId: string
  /** When the last piece of work in it began and ended. */
  begunAt: Date | null
  endedAt: Date | null
  openRows: number
  heartbeatAt: Date | null
  reasons: string[]
}

/** What says whether an agent's workspace only waits for its sleep: its work, and the last word of its runner. */
export async function restOf(tx: OrgTx, workspaceIds: readonly string[]): Promise<Map<string, RestRow>> {
  if (workspaceIds.length === 0) return new Map()
  const rows = await tx.named('runners.line_rest')<RestRow>`
    select w.id as "workspaceId",
      (select max(l.begun_at) from workspace_line l where l.org_id = w.org_id and l.workspace_id = w.id and l.state = 'ended') as "begunAt",
      (select max(l.ended_at) from workspace_line l where l.org_id = w.org_id and l.workspace_id = w.id and l.state = 'ended' and l.started_at is not null) as "endedAt",
      (select count(*)::int from workspace_line l where l.org_id = w.org_id and l.workspace_id = w.id and l.state = 'started') as "openRows",
      h.at as "heartbeatAt", coalesce(h.busy_reasons, '{}') as reasons
    from workspaces w
      left join runner_instances i on i.org_id = w.org_id and i.workspace_id = w.id and i.stopped_at is null
      left join runner_heartbeats h on h.org_id = i.org_id and h.runner_instance_id = i.id
    where w.org_id = ${tx.orgId} and w.id = any(${[...workspaceIds]}::uuid[])`
  return new Map(rows.map((r) => [r.workspaceId, r]))
}

/** Requests that have their place, and that nobody works on: the instance that should have went away. */
export async function notBegun(tx: OrgTx, at: Date): Promise<LineRow[]> {
  return tx.named('runners.line_not_begun')<LineRow>`
    select ${COLUMNS(tx)} from workspace_line l
    where l.org_id = ${tx.orgId} and l.state = 'started' and l.begun_at is null and l.resume is not null and l.seen_at < ${new Date(at.getTime() - NOT_BEGUN_MS)}
    order by l.started_at, l.id for update skip locked`
}

// ---- across organisations: ids and numbers only ----

/** The organisations with something to do in their line, the one whose first request is oldest first. */
export async function linesToLookAt(db: Db, at: Date): Promise<string[]> {
  return db.system(
    'runner.reconcile',
    async (tx: Tx) => {
      const rows = await tx.named('runners.lines_due')<{ org_id: string }>`
        select org_id, min(asked_at) as first from workspace_line
        where state = 'waiting' or (state = 'started' and begun_at is null and resume is not null and seen_at < ${new Date(at.getTime() - NOT_BEGUN_MS)})
        group by org_id order by first, org_id`
      return rows.map((r) => r.org_id)
    },
    { name: 'runners.lines_due' },
  )
}

/** How many wait in all, and since when the oldest one: the two gauges. */
export async function lineNumbers(db: Db): Promise<{ waiting: number; oldest: Date | null }> {
  const rows = await db.system('runner.reconcile', (tx: Tx) => tx.named('runners.line_numbers')<{ waiting: number; oldest: Date | null }>`select count(*)::int as waiting, min(asked_at) as oldest from workspace_line where state = 'waiting'`, { name: 'runners.line_numbers' })
  return rows[0] ?? { waiting: 0, oldest: null }
}

/** Agents' workspaces of any organisation that run and were not used for a while: one of them may make room in a full environment. */
export async function quietAgentWorkspaces(db: Db, before: Date): Promise<Array<{ orgId: string }>> {
  return db.system(
    'runner.reconcile',
    async (tx: Tx) => {
      const rows = await tx.named('runners.line_quiet')<{ org_id: string }>`
        select org_id, min(greatest(last_active_at, state_changed_at)) as quiet from workspaces
        where kind not in ('interactive', 'thread') and state = 'running' and desired_state = 'running' and greatest(last_active_at, state_changed_at) <= ${before}
        group by org_id order by quiet, org_id limit 20`
      return rows.map((r) => ({ orgId: r.org_id }))
    },
    { name: 'runners.line_quiet' },
  )
}

/** Deletes ended requests that say nothing any more. */
export async function forgetOldRows(db: Db, at: Date): Promise<number> {
  const rows = await db.system('retention.sweep', (tx: Tx) => tx.named('runners.line_forget')`delete from workspace_line where state = 'ended' and ended_at < ${new Date(at.getTime() - KEPT_MS)} returning id`, { name: 'runners.line_forget' })
  return rows.length
}
