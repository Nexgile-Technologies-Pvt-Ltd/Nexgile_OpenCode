/**
 * The line (TIM-4, docs/cloud/workspaces-and-runners.md "The line"): a request that finds no free workspace waits, and begins by itself when its turn has
 * come. Behind `specs.full_depth`; with the switch off a start that passes the limit is refused, as before.
 *
 * Every start of a workspace asks here: `take` (its own transaction) or `ask` (in the caller's). The answer is `started`, and the workspace runs or is
 * about to, or `waiting` with the place. Whoever got `waiting` lets go of its work: the job named in `resume` goes on with it later, in any worker, also
 * after a restart. A caller without `resume` asks again by itself, and leaves the line when it stops doing so.
 *
 * One function decides who begins: `round`, under the organisation's limit lock (`lockOrgLimits`) and, for a start, the lock of the environment's count
 * (`runner_capacity`). So 50 requests at the same moment are looked at one after the other, and never more machines run than may: a workspace counts from
 * the moment it should run until its machine is gone, also while it goes to sleep. It is called by every request, by the job `runners.line_advance`, which the transaction queues that made a
 * place free, and by `pass` every few seconds for everything that no transaction tells of (a limit that was raised, an instance that went away).
 *
 * Whoever does the work ends its request with `leaveLine` (store.ts) in the transaction that ends the work.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import { isAgentWorkspace } from '@nexgile/platform-client'
import type { AuditActorType, AuditSink } from '../../../audit/sink.ts'
import { ApiError } from '../../../http/errors.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { HttpMetrics } from '../../../observability/metrics.ts'
import { capacityFull } from '../capacity.ts'
import { quotaExceeded, WorkspaceUnavailableError } from '../errors.ts'
import { workspaceActivitySource, type WorkspaceActivitySource } from '../idle.ts'
import type { StartReason } from '../index.ts'
import type { MachineRunners } from '../machines.ts'
import type { RunnerQuota } from '../quota.ts'
import { RECONCILE_JOB } from '../reconciler.ts'
import { getWorkspace, lockOrgLimits, markWorkspaceActive, tryLockWorkspace, type WorkspaceRow } from '../store.ts'
import { waitingTimes } from './estimate.ts'
import { workspaceSubject } from './subjects.ts'
import { BLOCKED_BY, inOrder, isOfPerson, JOIN_MS, nextRound, type BlockedBy, type LineKind, type LineRank, type Round } from './order.ts'
import { restsNow } from './room.ts'
import {
  askedAgain, atWork, endOfWorkspace, endRows, FORGOTTEN_MS, hadSince, holdWaiting, insertWaiting, leaveLine, lineNumbers, linesToLookAt, lookAtLine, machines, markBlocked, markStarted, notBegun, openRow,
  machineCount, peopleGone, projectsGone, quietAgentWorkspaces, somebodyWaits, stillThere, tookOf, waitingRows, type LineRow, type MachineRow, type Resume,
} from './store.ts'

export type LineActor = { type: AuditActorType; id: string | null }

/** What asks for a workspace. */
export interface LineRequest {
  /** The work itself, such as `chat:<answer>`: asked twice, it is one request. */
  subject: string
  kind: LineKind
  rank: LineRank
  /** Whose request it is; null when nobody asked for it. */
  userId: string | null
  projectId?: string | null
  /** The job that goes on with the work once it has its place: a kind and ids, never a text. */
  resume?: Resume | null
  /** Since when it waits, when that was not here from the start; else now. */
  since?: Date
  reason: StartReason
  actor: LineActor
  /** From where a person asked, for the audit row of a start that this request makes at once. */
  from?: { requestId: string | null; ip: string | null; userAgent: string | null }
}

/** The request of whoever opens the workspace itself: a person or a wake in Cowork, or a page that reads files in the workspace of an agent. */
export function plainRequest(ws: Pick<WorkspaceRow, 'id' | 'kind' | 'ownerUserId'>, reason: StartReason, actor: LineActor): LineRequest {
  const person = actor.type === 'user' ? actor.id : null
  if (isAgentWorkspace(ws.kind)) return { subject: `reading:${ws.id}`, kind: 'reading', rank: 2, userId: person, reason, actor }
  const rank = reason === 'connect' || reason === 'api_start' ? 1 : reason === 'platform_call' ? 2 : 3
  return { subject: workspaceSubject(ws.id), kind: 'cowork', rank, userId: person ?? ws.ownerUserId, reason, actor }
}

/** Whom the audit log names when the workspace starts for this request. */
const starterOf = ({ reason, actor }: LineRequest) => ({ startReason: reason, actorType: actor.type, actorId: actor.id })

/** What a caller is told that does not wait in line: the refusal of before, with the same code. */
export function busyError(answer: Extract<LineAnswer, { state: 'waiting' }>, maxRunners: number): WorkspaceUnavailableError {
  if (answer.blockedBy === 'capacity') {
    const cause = capacityFull(maxRunners)
    return new WorkspaceUnavailableError('capacity', cause.message, { cause })
  }
  if (answer.blockedBy === 'machine') {
    const cause = new ApiError('conflict', 'No machine of the pool has room for this workspace yet. It starts by itself when one has.', { details: { reason: 'waits_for_machine' } })
    return new WorkspaceUnavailableError('machine', cause.message, { cause })
  }
  const cause = quotaExceeded('running', answer.max ?? 0)
  return new WorkspaceUnavailableError('quota', cause.message, { cause })
}

/** `isNew`: this request made the workspace start. */
export type LineAnswer = { state: 'started'; isNew: boolean } | { state: 'waiting'; blockedBy: BlockedBy; max: number | null }

export interface LinePlace {
  id: string
  row: LineRow
  /** 1 is next, among those who wait for the same: a machine of its pool (MCH-10), or a workspace of all. */
  place: number
  /** How many wait for the same. */
  waiting: number
  /** Null: it waits for a machine of the organisation, and nobody can say how long that takes. */
  aboutSeconds: number | null
}

export type WorkspacePlace = Pick<LinePlace, 'id' | 'place' | 'waiting' | 'aboutSeconds'>

export interface LineLook {
  /** Workspaces with a machine now, and how many may have one at once (null: no limit of the plan). */
  machines: MachineRow[]
  max: number | null
  waiting: LinePlace[]
  work: Awaited<ReturnType<typeof atWork>>
}

export interface LineDeps {
  db: Db
  queue: Pick<JobQueue, 'enqueue'>
  now(): number
  quota: RunnerQuota
  /** PLATFORM_MAX_RUNNING_RUNNERS. */
  maxRunningRunners: number
  auditSink: AuditSink
  logger: Logger
  metrics?: Pick<HttpMetrics, 'lineWaiting' | 'lineOldestWait' | 'lineWaited'>
  activity?: WorkspaceActivitySource
  /** Whether `specs.full_depth` is on for the organisation. */
  isOn(orgId: string): boolean
  /** Throws when the workspace may not start at all, whatever is free: it is gone, suspended, failed, over the hours of the plan. */
  mayStart(tx: OrgTx, ws: WorkspaceRow, reason: StartReason, canWait: boolean): Promise<void>
  /** The machines that organisations connected (MCH-9), and what the rules of their pools say (MCH-10). */
  machines?: Pick<MachineRunners, 'forLine'>
  /** Asks the workspace to run; the limits were looked at. */
  setRunning(tx: OrgTx, ws: WorkspaceRow, reason: StartReason): Promise<void>
  askToStop(tx: OrgTx, workspaceId: string): Promise<void>
  /** Reconciles at once in this process, where the worker runs in it. The job is queued in the transaction. */
  kick(orgId: string, workspaceId: string): Promise<void>
}

/** What a transaction did that somebody has to follow up after its commit. */
interface Done {
  started: string[]
  /** A workspace could not be locked: the round has to be done once more. */
  again: boolean
}

export interface Line {
  isOn(orgId: string): boolean
  /**
   * Asks for a workspace in a transaction of its own. Rejects like `ensureRunning` when the workspace may not start at all. Only `reason` and `actor`: whoever
   * opens the workspace itself, a person in Cowork or a page that reads the files of an agent's (`plainRequest`).
   */
  take(orgId: string, workspaceId: string, request: LineRequest | Pick<LineRequest, 'reason' | 'actor'>): Promise<LineAnswer>
  /** The same in the caller's transaction. `isLocked`: it holds the workspace's lock (a route does). Call `kick` after the commit when it started. */
  ask(tx: OrgTx, ws: WorkspaceRow, request: LineRequest, isLocked?: boolean): Promise<LineAnswer>
  /**
   * Whether a new workspace may start at once: nobody waits, and there is room. The caller holds the limit lock. `isElsewhere`: it runs on a machine of
   * the organisation (MCH-9), so only the plan is asked.
   */
  hasRoom(tx: OrgTx, opts?: { isElsewhere?: boolean }): Promise<boolean>
  /** The work goes on: `begun` once it began in its workspace. Until then an instance that says nothing for a while is taken for gone. */
  holds(orgId: string, subject: string, begun: boolean): Promise<void>
  leave(tx: OrgTx, subject: string, reason?: 'done' | 'taken_out'): Promise<boolean>
  /** The workspace stopped, failed or is gone: work in it is over, and its place is free. */
  freed(tx: OrgTx, ws: Pick<WorkspaceRow, 'id'>, runningSince: Date): Promise<void>
  /** One round for an organisation. */
  advance(orgId: string): Promise<void>
  /** Every organisation with something to do, and the numbers. */
  pass(): Promise<{ lines: number; waiting: number }>
  /** The places of the workspaces that somebody asked for in Cowork, by workspace; empty when nobody waits. */
  placesOf(tx: OrgTx): Promise<Map<string, WorkspacePlace>>
  /** The whole line of the organisation, for the pages and for the messages. */
  look(tx: OrgTx): Promise<LineLook>
}

export function createLine(deps: LineDeps): Line {
  const at = () => new Date(deps.now())
  const source = () => deps.activity ?? workspaceActivitySource()

  /** Places left in the environment; its row stays locked until the transaction ends. */
  const capacityLeft = async (tx: OrgTx): Promise<number> => {
    const [row] = await tx.named('runners.capacity_lock')<{ held: number }>`select running + draining as held from runner_capacity where id = 1 for update`
    if (!row) throw new Error('runner_capacity has no row: migration 0022_runner_capacity.sql has not run')
    return deps.maxRunningRunners - row.held
  }

  /** Who begins now. `self`: the request of the caller, who goes on with it itself. */
  async function round(tx: OrgTx, self: string | null, from?: LineRequest['from']): Promise<Done> {
    const now = at()
    await lockOrgLimits(tx)
    const done: Done = { started: [], again: false }
    for (const lost of await notBegun(tx, now)) {
      await stillThere(tx, lost.subject, now, false)
      await resume(tx, lost)
    }
    let rows = await waitingRows(tx)
    const forgotten = rows.filter((r) => r.resume === null && r.kind !== 'cowork' && r.subject !== self && now.getTime() - r.seenAt.getTime() >= FORGOTTEN_MS)
    await endRows(tx, [...(await holdWaiting(tx, forgotten.map((r) => r.id)))], 'gone', now)
    rows = rows.filter((r) => !forgotten.includes(r))
    if (rows.length === 0) return done
    const gone = await peopleGone(tx, rows.flatMap((r) => (r.userId ? [r.userId] : [])))
    const deleted = await projectsGone(tx, rows.flatMap((r) => (r.projectId ? [r.projectId] : [])))
    const leaves = rows.filter((r) => (r.userId && gone.has(r.userId)) || (r.projectId && deleted.has(r.projectId)))
    // Work that a job goes on with says itself why it ends; for everything else nobody is there any more.
    const leaving = await holdWaiting(tx, leaves.map((r) => r.id))
    await begin(tx, leaves.filter((r) => r.resume && leaving.has(r.id)), now, self)
    await endRows(tx, leaves.filter((r) => !r.resume && leaving.has(r.id)).map((r) => r.id), 'gone', now)
    rows = rows.filter((r) => !leaves.includes(r))
    if (rows.length === 0) return done

    const all = await machines(tx, now)
    const max = await deps.quota.runningMax(tx)
    const ordered = inOrder(rows, now.getTime(), await hadSince(tx, rows[0]!.askedAt))
    const room = { running: new Set(all.filter((w) => !w.isDraining).map((w) => w.id)), draining: new Set(all.filter((w) => w.isDraining).map((w) => w.id)), max }
    const there = await deps.machines?.forLine(tx, rows.map((r) => r.workspaceId))
    const elsewhere = there?.elsewhere ?? new Set<string>()
    const look = (capacity: number) => nextRound(ordered, { ...room, elsewhere, capacity, ...(there ? { hasMachine: there.look() } : {}) }, now.getTime())
    let next = look(Number.POSITIVE_INFINITY)
    // The row of the whole environment is locked only by those who start something in it.
    if (next.start.some((id) => !elsewhere.has(id))) next = look(await capacityLeft(tx))

    // From here on the round has started workspaces and the count of the environment, so it waits for no row: a request that somebody ends at this moment
    // keeps its place until the next look, and no workspace starts for it.
    const mine = await holdWaiting(tx, next.begin.map((r) => r.id))
    const ready = next.begin.filter((r) => mine.has(r.id))
    if (ready.length < next.begin.length) done.again = true

    const locked = new Set<string>()
    const refused = new Set<string>()
    for (const id of next.start) {
      const row = ready.find((r) => r.workspaceId === id)
      const outcome = locked.size > 0 || !row ? 'locked' : await start(tx, row, row.subject === self ? from : undefined)
      if (outcome === 'started') done.started.push(id)
      else if (outcome === 'locked') locked.add(id)
      else refused.add(id)
      if (outcome !== 'started') done.again = true
    }
    // The reconciler holds a workspace while it stops it: its requests stay where they are, and those after them too.
    const begins = ready.filter((r) => !locked.has(r.workspaceId) && !(refused.has(r.workspaceId) && !r.resume))
    await endRows(tx, ready.filter((r) => refused.has(r.workspaceId) && !r.resume).map((r) => r.id), 'gone', now)
    await begin(tx, begins, now, self)
    for (const by of BLOCKED_BY) await markBlocked(tx, next.wait.filter((w) => w.blockedBy === by && w.row.blockedBy !== by).map((w) => w.row.id), by)
    if (locked.size === 0) await makeRoom(tx, next, all)
    return done
  }

  async function start(tx: OrgTx, row: LineRow, from?: LineRequest['from']): Promise<'started' | 'locked' | 'refused'> {
    if (!(await tryLockWorkspace(tx, row.workspaceId))) return 'locked'
    const ws = await getWorkspace(tx, row.workspaceId, { forUpdate: true })
    if (!ws) return 'refused'
    const reason = row.startReason as StartReason
    try {
      await deps.mayStart(tx, ws, reason, false)
    } catch (err) {
      // The work begins without its workspace, and its own way to one says why there is none.
      if (err instanceof WorkspaceUnavailableError || err instanceof ApiError) return 'refused'
      throw err
    }
    await deps.setRunning(tx, ws, reason)
    await deps.auditSink.record(
      { action: 'workspace.started', orgId: tx.orgId, actor: { type: row.actorType as AuditActorType, id: row.actorId }, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { reason, from_state: ws.state }, ...from },
      tx,
    )
    await deps.queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: ws.id }, dedupeKey: `${RECONCILE_JOB}:${ws.id}:line:${Bun.randomUUIDv7()}` }, tx)
    return 'started'
  }

  /** A new request at the end of the line. */
  async function enter(tx: OrgTx, ws: WorkspaceRow, request: LineRequest, now: Date): Promise<LineRow> {
    await insertWaiting(tx, {
      workspaceId: ws.id, projectId: request.projectId ?? ws.specProjectId, kind: request.kind, rank: request.rank, subject: request.subject, userId: request.userId,
      resume: request.resume ?? null, ...starterOf(request), askedAt: request.since && request.since < now ? request.since : now, at: now,
    })
    return (await openRow(tx, request.subject))!
  }

  async function begin(tx: OrgTx, rows: readonly LineRow[], now: Date, self: string | null): Promise<void> {
    await markStarted(tx, rows.map((r) => r.id), now)
    for (const row of rows) {
      deps.metrics?.lineWaited.observe({ kind: row.kind }, Math.max(0, now.getTime() - row.askedAt.getTime()) / 1000)
      if (row.subject !== self) await resume(tx, row)
    }
    // Whoever only reads a file in it does not say when that is over.
    await endRows(tx, rows.filter((r) => r.kind === 'reading').map((r) => r.id), 'done', now)
  }

  async function resume(tx: OrgTx, row: LineRow): Promise<void> {
    if (!row.resume) return
    await deps.queue.enqueue({ ...row.resume, dedupeKey: `line:${row.id}:${Bun.randomUUIDv7()}` }, tx)
  }

  /** Agents' workspaces that only wait for their sleep go to sleep now, as many as are needed. */
  async function makeRoom(tx: OrgTx, next: Round<LineRow>, all: readonly MachineRow[]): Promise<void> {
    const running = new Set(all.filter((w) => !w.isDraining).map((w) => w.id))
    const needed = new Set(next.wait.filter((w) => w.blockedBy !== 'machine' && !running.has(w.row.workspaceId)).map((w) => w.row.workspaceId)).size - all.filter((w) => w.isDraining).length
    if (needed <= 0) return
    const busy = new Set(next.begin.map((r) => r.workspaceId))
    for (const id of (await restsNow(tx, all.filter((w) => !busy.has(w.id)), source(), deps.now())).slice(0, needed)) await sleep(tx, id)
  }

  async function sleep(tx: OrgTx, workspaceId: string): Promise<boolean> {
    if (!(await tryLockWorkspace(tx, workspaceId))) return false
    const ws = await getWorkspace(tx, workspaceId, { forUpdate: true })
    if (!ws || ws.state !== 'running' || ws.desiredState !== 'running') return false
    await deps.askToStop(tx, workspaceId)
    return true
  }

  async function finish(orgId: string, done: Done): Promise<void> {
    for (const id of done.started) await deps.kick(orgId, id)
  }

  /** Once more in a moment, when a workspace was locked or did not start. */
  const onceMore = async (tx: OrgTx, done: Done) => {
    if (done.again) await lookAtLine(tx, at(), 1_000)
  }

  const line: Line = {
    isOn: deps.isOn,
    async ask(tx, ws, request, isLocked = true) {
      const now = at()
      // The reconciler has the row while it starts or stops the workspace: it was used a moment ago anyway.
      const isUsed = () => (isLocked ? markWorkspaceActive(tx, [ws.id], now) : Promise.resolve())
      const runs = ws.desiredState === 'running' && ws.state !== 'failed'
      await lockOrgLimits(tx)
      await deps.mayStart(tx, ws, request.reason, true)
      if (runs && (request.kind === 'cowork' || request.kind === 'reading')) {
        // Somebody works in it, and joins no line for that. A page that reads files does not keep an agent's workspace awake while others wait.
        const first = request.kind === 'reading' ? (await waitingRows(tx))[0] : undefined
        if (!first || now.getTime() - first.askedAt.getTime() < JOIN_MS) await isUsed()
        // One that was made or started without the line: how long people keep one is known from these rows.
        if (request.kind === 'cowork' && !(await openRow(tx, request.subject))) await begin(tx, [await enter(tx, ws, request, ws.state === 'running' ? ws.stateChangedAt : now)], now, request.subject)
        return { state: 'started', isNew: false }
      }
      const max = await deps.quota.runningMax(tx)
      if (max !== null && max <= 0) throw quotaExceeded('running', max)
      const open = await openRow(tx, request.subject)
      if (open?.state === 'started' && runs) {
        await askedAgain(tx, open.id, { workspaceId: ws.id, at: now, waitsAgain: null })
        await isUsed()
        return { state: 'started', isNew: false }
      }
      if (open) await askedAgain(tx, open.id, { workspaceId: ws.id, at: now, waitsAgain: open.state === 'started' ? starterOf(request) : null })
      else {
        const row = await enter(tx, ws, request, now)
        if (runs && isOfPerson(request.kind)) {
          await begin(tx, [row], now, request.subject)
          await isUsed()
          return { state: 'started', isNew: false }
        }
      }
      const done = await round(tx, request.subject, request.from)
      await onceMore(tx, done)
      const row = await openRow(tx, request.subject)
      if (row?.state === 'waiting') return { state: 'waiting', blockedBy: row.blockedBy ?? 'turn', max }
      await isUsed()
      return { state: 'started', isNew: done.started.includes(ws.id) }
    },
    async take(orgId, workspaceId, request) {
      const { runs, ...answer } = await deps.db.withOrg(
        orgId,
        async (tx) => {
          await lockOrgLimits(tx)
          // Without waiting: the reconciler may have it for the half minute that a provider takes, and nobody shall wait for that with a connection.
          const isLocked = await tryLockWorkspace(tx, workspaceId)
          const ws = await getWorkspace(tx, workspaceId, { forUpdate: isLocked })
          if (!ws || ws.state === 'deleted') throw new WorkspaceUnavailableError('not_found')
          const runs = ws.desiredState === 'running' && ws.state === 'running'
          return { runs, ...(await line.ask(tx, ws, 'subject' in request ? request : plainRequest(ws, request.reason, request.actor), isLocked)) }
        },
        { name: 'runners.line_take' },
      )
      // One that runs needs no look after it, and is asked for with every message of every thread (LST-4)
      if (answer.state === 'started' && (answer.isNew || !runs)) await deps.kick(orgId, workspaceId)
      return answer
    },
    async hasRoom(tx, opts = {}) {
      if (await somebodyWaits(tx, { forUs: true })) return false
      const max = await deps.quota.runningMax(tx)
      if (max !== null && (await machineCount(tx, at())) >= max) return false
      return opts.isElsewhere === true || (await capacityLeft(tx)) > 0
    },
    async holds(orgId, subject, begun) {
      await deps.db.withOrg(orgId, (tx) => stillThere(tx, subject, at(), begun), { name: 'runners.line_holds' })
    },
    leave: (tx, subject, reason = 'done') => leaveLine(tx, subject, at(), reason),
    async freed(tx, ws, runningSince) {
      await endOfWorkspace(tx, ws.id, runningSince, at())
      await lookAtLine(tx, at())
    },
    async advance(orgId) {
      const done = await deps.db.withOrg(
        orgId,
        async (tx) => {
          const done = await round(tx, null)
          await onceMore(tx, done)
          return done
        },
        { name: 'runners.line_advance' },
      )
      await finish(orgId, done)
    },
    async pass() {
      const now = at()
      const due = await linesToLookAt(deps.db, now)
      for (const orgId of due) {
        try {
          await line.advance(orgId)
        } catch (err) {
          deps.logger.error('The line of an organisation could not go on', { event: 'runner_line_failed', org_id: orgId, error_message: err instanceof Error ? err.message.slice(0, 500) : 'error' })
        }
      }
      const numbers = await lineNumbers(deps.db)
      if (due.length > 0) await roomForAll(now)
      deps.metrics?.lineWaiting.set(numbers.waiting)
      deps.metrics?.lineOldestWait.set(numbers.oldest ? Math.max(0, Math.round((deps.now() - numbers.oldest.getTime()) / 1000)) : 0)
      return { lines: due.length, waiting: numbers.waiting }
    },
    async placesOf(tx) {
      if (!(await somebodyWaits(tx))) return new Map()
      const { waiting } = await line.look(tx)
      return new Map(waiting.filter((p) => p.row.kind === 'cowork').map((p) => [p.row.workspaceId, { id: p.id, place: p.place, waiting: p.waiting, aboutSeconds: p.aboutSeconds }]))
    },
    async look(tx) {
      const now = at()
      const [all, max, rows, work, took] = [await machines(tx, now), await deps.quota.runningMax(tx, { lock: false }), await waitingRows(tx), await atWork(tx), await tookOf(tx, now)]
      const ordered = rows.length > 0 ? inOrder(rows, now.getTime(), await hadSince(tx, rows[0]!.askedAt)) : []
      const times = waitingTimes({
        running: all.map((w) => ({
          workspaceId: w.id,
          work: [
            ...work.filter((x) => x.workspaceId === w.id).map((x) => ({ kind: x.kind, since: x.startedAt })),
            // a person's workspace is not free when the work in it ends
            ...(isAgentWorkspace(w.kind) || work.some((x) => x.workspaceId === w.id && x.kind === 'cowork') ? [] : [{ kind: 'cowork' as const, since: w.stateChangedAt }]),
          ],
          isStopping: w.isDraining,
        })),
        line: ordered.filter((r) => r.blockedBy !== 'machine'),
        places: max === null ? null : Math.min(max, deps.maxRunningRunners),
        took,
        now: now.getTime(),
      })
      const forMachine = ordered.filter((r) => r.blockedBy === 'machine')
      const pools = forMachine.length > 0 ? (await deps.machines?.forLine(tx, forMachine.map((r) => r.workspaceId)))?.pools : undefined
      const queues = new Map<string, LineRow[]>()
      const queueOf = (row: LineRow) => (row.blockedBy === 'machine' ? (pools?.get(row.workspaceId) ?? row.workspaceId) : '')
      for (const row of ordered) queues.set(queueOf(row), [...(queues.get(queueOf(row)) ?? []), row])
      return {
        machines: all, max, work,
        waiting: ordered.map((row) => {
          const queue = queues.get(queueOf(row))!
          return { id: row.id, row, place: queue.indexOf(row) + 1, waiting: queue.length, aboutSeconds: row.blockedBy === 'machine' ? null : Math.round((times.get(row.id) ?? 0) / 1000) }
        }),
      }
    },
  }

  /** The environment is full: an agent's workspace that rests makes room, whichever organisation it belongs to. */
  async function roomForAll(now: Date): Promise<void> {
    const [row] = await deps.db.system('runners.capacity', (tx) => tx.named('runners.line_capacity')<{ held: number; draining: number }>`select running + draining as held, draining from runner_capacity where id = 1`, { name: 'runners.line_capacity' })
    const [blocked] = await deps.db.system('runner.reconcile', (tx) => tx.named('runners.line_capacity_waits')<{ n: number }>`select count(distinct workspace_id)::int as n from workspace_line where state = 'waiting' and blocked_by = 'capacity'`, { name: 'runners.line_capacity_waits' })
    let needed = Math.min(blocked?.n ?? 0, 20) - (row?.draining ?? 0)
    if (!row || row.held < deps.maxRunningRunners || needed <= 0) return
    for (const { orgId } of await quietAgentWorkspaces(deps.db, new Date(now.getTime() - 45_000))) {
      if (needed <= 0) return
      const stopped = await deps.db.withOrg(
        orgId,
        async (tx) => {
          await lockOrgLimits(tx)
          let n = 0
          for (const id of (await restsNow(tx, await machines(tx, now), source(), deps.now())).slice(0, needed)) if (await sleep(tx, id)) n++
          return n
        },
        { name: 'runners.line_room' },
      )
      needed -= stopped
    }
  }

  return line
}
