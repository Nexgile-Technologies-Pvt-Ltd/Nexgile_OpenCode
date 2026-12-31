/**
 * The machines of the threads of a workspace (MCH-1, docs/cloud/workspaces-and-runners.md "A machine for a thread", ADR 0045).
 *
 * Such a machine is a row of `workspaces` with the kind `thread`, so its start, its place in the line, the limits, its idle
 * stop and its time are those of every workspace, and one of `thread_machines` for what is only a thread's. Whoever may open
 * the workspace sees its machines; its owner, its editors and the organisation's admins start and end them.
 *
 * - **Start**: one machine for one thread, however often and from however many instances it is asked for. It always goes
 *   through the line, so more threads than free machines wait and begin by themselves.
 * - **Over**: the machine stops at once, its disk goes 6 hours later, or 30 days when somebody keeps it. Nobody has to be
 *   there for that: `sweep` runs every minute, and every step may run again.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import {
  plainSizeOf,
  RESOURCE_CLASS_SIZES,
  THREAD_MACHINE_HOURS_AFTER,
  THREAD_MACHINE_KEPT_DAYS,
  THREAD_MACHINES_MAX,
  type PlainResourceClassName,
  type ResourceClassName,
  type ThreadMachine,
  type ThreadMachineLoad,
  type ThreadMachineProblem,
  type ThreadMachineState,
  type WorkspaceDesiredState,
  type WorkspaceState,
} from '@nexgile/platform-client'
import { RPC_CHANNELS, type MachineLoad } from '@nexgile/shared/protocol'
import type { AuditActorType, AuditSink } from '../../../audit/sink.ts'
import { ApiError } from '../../../http/errors.ts'
import type { Logger } from '../../../observability/logger.ts'
import { secondsBetweenSql } from '../../usage/runner-seconds.ts'
import { RunnerCallError, type CallRunner } from '../call-runner.ts'
import { workspaceDeletedConflict } from '../errors.ts'
import type { RunnerServices } from '../index.ts'
import { leaveLine, onOwnMachines } from '../line/store.ts'
import { workspaceSubject } from '../line/subjects.ts'
import type { LineLook } from '../line/line.ts'
import { RECONCILE_JOB, VOLUME_DELETE_JOB } from '../reconciler.ts'
import { getWorkspace, insertEvent, insertWorkspace, lockWorkspace, setDesiredState, type WorkspaceRow } from '../store.ts'
import type { ThreadCopies } from './copies.ts'
import { queueCopy, THREADS_JOB } from './disks.ts'
import { insertThreadMachine, lockThreadMachines, machineOfThread, machinesOf, setThreadMachine, threadMachine, type ThreadMachineRow } from './store.ts'
import { mayHaveSize } from '../../rule-sets/hold.ts'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** A machine that nobody stops keeping goes this long after its thread was over, one whose thread nobody ends after it slept so long. */
const KEPT_MS = THREAD_MACHINE_KEPT_DAYS * DAY_MS
/** Whoever takes back "Keep it" has at least this long to think again. */
const LAST_HOUR_MS = HOUR_MS
/** The rows of machines that are gone say what a thread cost, for as long as anybody looks at a year. */
const ROWS_KEPT_MS = 400 * DAY_MS
/** The deletion of a disk that did not end in this time is asked for again. */
const DELETE_AGAIN_MS = 10 * 60_000
/** A copy at the host that no row names was left by a worker that lost it. */
const LOAD_KEPT_MS = 2_000

export const THREADS_ACTOR = { type: 'system' as const, id: THREADS_JOB }

export interface ThreadActor {
  actor: { type: AuditActorType; id: string | null }
  /** The person for whom it is done. */
  userId: string
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
}

export interface ThreadMachinesDeps {
  db: Db
  queue: Pick<JobQueue, 'enqueue'>
  runners: RunnerServices
  copies: ThreadCopies
  callRunner: CallRunner
  auditSink: AuditSink
  logger: Logger
  now(): number
}

/** A machine with what other tables say about it. */
interface ViewRow extends Omit<ThreadMachineRow, 'orgId' | 'parentId'> {
  state: WorkspaceState
  desiredState: WorkspaceDesiredState
  stateReason: string | null
  resourceClass: PlainResourceClassName
  parentClass: ResourceClassName
  retryAt: Date | null
  copyProblem: ThreadMachineProblem | null
  copyRetryAt: Date | null
  startedByName: string | null
  isWaiting: boolean
  ran: Array<{ resourceClass: PlainResourceClassName; seconds: number }>
}

const iso = (at: Date | null) => at?.toISOString() ?? null

/** The disk of a thread is never smaller than the one it is a copy of. */
export const threadDiskGiB = (own: ResourceClassName, parent: ResourceClassName): number => Math.max(RESOURCE_CLASS_SIZES[own].diskGiB, RESOURCE_CLASS_SIZES[parent].diskGiB)

function stateOf(r: Pick<ViewRow, 'state' | 'desiredState' | 'isWaiting' | 'diskAt'>): ThreadMachineState {
  if (r.desiredState === 'deleted' || r.state === 'deleting' || r.state === 'deleted') return 'deleting'
  if (r.state === 'stopping' || (r.state === 'running' && r.desiredState === 'stopped')) return 'stopping'
  if (r.state === 'running') return 'running'
  if (r.desiredState === 'running') return r.diskAt ? 'starting' : 'copying'
  if (r.isWaiting) return 'waiting'
  return r.state === 'failed' ? 'failed' : r.state === 'stopped' ? 'stopped' : 'stopping'
}

/** What a second of each size costs: `RUNNER_HOUR_PRICES_USD`. */
export function costMicroUsd(ran: ViewRow['ran'], prices: Readonly<Record<PlainResourceClassName, number>> | null): number | null {
  return prices && Math.round(ran.reduce((sum, r) => sum + (r.seconds / 3_600) * prices[r.resourceClass] * 1_000_000, 0))
}

export class ThreadMachines {
  private readonly loads = new Map<string, { at: number; load: Promise<ThreadMachineLoad | null> }>()

  constructor(private readonly o: ThreadMachinesDeps) {}

  private at(inMs = 0): Date {
    return new Date(this.o.now() + inMs)
  }

  // ---- reading ----

  /** The machines of the workspace's threads, or one of them, as the API shows them. */
  async read(tx: OrgTx, parentId: string, canChange: boolean, machineId: string | null = null): Promise<ThreadMachine[]> {
    const now = this.at()
    const rows = await tx.named('runners.threads_view')<ViewRow>`
      select t.workspace_id as "workspaceId", t.thread_id as "threadId", t.started_by as "startedBy", t.copy_id as "copyId", t.problem, t.created_at as "createdAt", t.began_at as "beganAt",
        t.disk_at as "diskAt", t.ready_at as "readyAt", t.over_at as "overAt", t.delete_at as "deleteAt", t.kept_at as "keptAt", t.gone_at as "goneAt",
        w.state, w.desired_state as "desiredState", w.state_reason as "stateReason", w.resource_class as "resourceClass", p.resource_class as "parentClass", w.retry_at as "retryAt",
        c.problem as "copyProblem", c.retry_at as "copyRetryAt", u.display_name as "startedByName",
        exists (select 1 from workspace_line l where l.org_id = t.org_id and l.workspace_id = t.workspace_id and l.state = 'waiting') as "isWaiting",
        coalesce((select json_agg(json_build_object('resourceClass', r.resource_class, 'seconds', r.seconds)) from (
          select i.resource_class, sum(${secondsBetweenSql(tx, null, null, now)}) as seconds
          from runner_instances i where i.org_id = t.org_id and i.workspace_id = t.workspace_id and i.started_at is not null group by i.resource_class) r), '[]') as ran
      from thread_machines t
        join workspaces w on w.id = t.workspace_id
        join workspaces p on p.id = t.parent_id
        left join workspace_copies c on c.id = t.copy_id and t.disk_at is null
        left join users u on u.id = t.started_by
      where t.org_id = ${tx.orgId} and t.parent_id = ${parentId} and t.gone_at is null and (${machineId}::uuid is null or t.workspace_id = ${machineId}::uuid)
      order by t.created_at, t.workspace_id`
    const look = rows.some((r) => stateOf(r) === 'waiting') ? await this.o.runners.line.look(tx) : null
    return rows.map((r) => this.view(r, canChange, look))
  }

  private view(r: ViewRow, canChange: boolean, look: LineLook | null): ThreadMachine {
    const state = stateOf(r)
    const size = RESOURCE_CLASS_SIZES[r.resourceClass]
    const place = state === 'waiting' ? look?.waiting.find((p) => p.row.workspaceId === r.workspaceId) : undefined
    const isTried = state === 'copying' || state === 'starting'
    const seconds = Math.floor(r.ran.reduce((sum, x) => sum + x.seconds, 0))
    return {
      id: r.workspaceId,
      threadId: r.threadId,
      state,
      problem: state === 'failed' ? (r.problem ?? 'provider_error') : isTried ? (r.copyProblem ?? r.problem) : null,
      retryAt: isTried ? iso(r.copyRetryAt ?? r.retryAt) : null,
      resourceClass: r.resourceClass,
      cpus: size.cpus,
      memoryMiB: size.memoryMiB,
      diskGiB: threadDiskGiB(r.resourceClass, r.parentClass),
      line: place && look ? { id: place.id, place: place.place, waiting: place.waiting, aboutSeconds: place.aboutSeconds, running: look.machines.length, max: look.max } : null,
      readySeconds: r.readyAt && r.beganAt ? Math.max(0, Math.round((r.readyAt.getTime() - r.beganAt.getTime()) / 1_000)) : null,
      ranSeconds: seconds,
      costMicroUsd: costMicroUsd(r.ran, this.o.runners.config.hourPrices),
      startedBy: r.startedBy ? { userId: r.startedBy, displayName: r.startedByName } : null,
      createdAt: r.createdAt.toISOString(),
      overAt: iso(r.overAt),
      deleteAt: iso(r.deleteAt),
      isKept: r.keptAt !== null,
      canChange,
    }
  }

  private async one(tx: OrgTx, parentId: string, machineId: string): Promise<ThreadMachine> {
    const [machine] = await this.read(tx, parentId, true, machineId)
    if (!machine) throw new ApiError('not_found')
    return machine
  }

  /** What the machine uses now, at the most every two seconds however many look; null while it does not run. */
  async load(orgId: string, parentId: string, machineId: string, userId: string): Promise<ThreadMachineLoad | null> {
    const now = this.o.now()
    for (const [id, seen] of this.loads) if (now - seen.at >= LOAD_KEPT_MS) this.loads.delete(id)
    const seen = this.loads.get(machineId)
    if (seen) return seen.load
    const load = this.measure(orgId, parentId, machineId, userId)
    this.loads.set(machineId, { at: now, load })
    return load
  }

  private async measure(orgId: string, parentId: string, machineId: string, userId: string): Promise<ThreadMachineLoad | null> {
    const machine = await this.o.db.withOrg(orgId, (tx) => this.one(tx, parentId, machineId), { name: 'runners.thread_load' })
    if (machine.state !== 'running') return null
    const memoryMaxBytes = machine.memoryMiB * 1_048_576
    const diskMaxBytes = machine.diskGiB * 1_073_741_824
    try {
      const load = await this.o.callRunner<MachineLoad>({ orgId, workspaceId: machineId }, RPC_CHANNELS.machine.LOAD, [{ diskMaxBytes }], { service: 'thread-machines', actingFor: { userId }, wake: false, timeoutMs: 5_000 })
      return {
        cpuPercent: load.cpus === null ? null : Math.min(100, Math.max(0, Math.round((load.cpus / machine.cpus) * 1_000) / 10)),
        memoryBytes: load.memoryBytes === null ? null : Math.round(load.memoryBytes),
        memoryMaxBytes,
        diskBytes: load.diskBytes === null ? null : Math.round(load.diskBytes),
        diskMaxBytes,
      }
    } catch (error) {
      if (error instanceof RunnerCallError) return null
      throw error
    }
  }

  // ---- changing: the caller has checked the person's rights on the workspace, in the same transaction ----

  /** A machine for the thread. The caller kicks the reconciler for it once the transaction is committed. */
  async start(tx: OrgTx, parent: WorkspaceRow, input: { threadId: string; resourceClass?: PlainResourceClassName | undefined }, by: ThreadActor): Promise<ThreadMachine> {
    const { provider } = this.o.runners.require()
    // Only its own machine reads the disk of a workspace that lies with a customer (MCH-9).
    if ((await onOwnMachines(tx, [parent.id])).size > 0) throw new ApiError('conflict', 'The threads of a workspace on a machine of your organisation cannot get machines of their own yet.', { details: { reason: 'on_own_machine' } })
    if (!provider.copies) throw new ApiError('unavailable', 'Threads cannot get a machine of their own here.', { details: { reason: 'provider_makes_no_copies' } })
    if (parent.desiredState === 'deleted' || parent.state === 'deleting' || parent.state === 'deleted') throw workspaceDeletedConflict()
    if (!parent.volumeRef && parent.desiredState !== 'running') {
      throw new ApiError('conflict', 'This workspace was never started, so there is nothing yet that a thread could begin with.', { details: { reason: 'workspace_not_started' } })
    }
    // MCH-10: no copy of a disk with repositories that run only on machines of the organisation
    await this.o.runners.machines?.mayLieInCloud(tx, parent)
    await lockThreadMachines(tx, parent.id)
    const at = this.at()
    const there = await machineOfThread(tx, parent.id, input.threadId)
    let ws: WorkspaceRow
    if (there) {
      ws = await this.locked(tx, there.workspaceId)
      if (ws.desiredState === 'deleted') throw new ApiError('conflict', 'The machine of this thread is being deleted.', { details: { reason: 'thread_machine_deleting' } })
      if (there.overAt) await setThreadMachine(tx, ws.id, { overAt: null, deleteAt: null })
    } else {
      await this.makePlace(tx, parent.id)
      const resourceClass = input.resourceClass ?? plainSizeOf(parent.resourceClass)
      // Without a named one it gets what it may have when it starts (`reconciler.ts`)
      if (input.resourceClass) await mayHaveSize(tx, input.resourceClass, { workspaceId: parent.id, people: [parent.ownerUserId, by.userId] })
      await this.o.runners.quota.beforeResize(tx, resourceClass)
      const id = Bun.randomUUIDv7()
      await insertWorkspace(tx, {
        id,
        initiallyStopped: true,
        // Wherever a list names machines it names the workspace, so nobody learns from it what a thread is about.
        name: parent.name,
        ownerUserId: parent.ownerUserId,
        kind: 'thread',
        threadOf: parent.id,
        specProjectId: null,
        resourceClass,
        idleStopMinutes: parent.idleStopMinutes,
        timeZone: parent.timeZone,
        provider: provider.name,
        repositoryIds: [],
        ownerAccess: false,
        desiredReason: 'thread',
        at,
      })
      await insertEvent(tx, id, null, 'stopped', 'thread', { type: 'user', id: by.userId }, at)
      await insertThreadMachine(tx, { workspaceId: id, parentId: parent.id, threadId: input.threadId, startedBy: by.userId, at })
      ws = (await getWorkspace(tx, id))!
    }
    await this.o.runners.line.ask(tx, ws, {
      subject: workspaceSubject(ws.id), kind: 'cowork', rank: 2, userId: by.userId, reason: 'api_start', actor: by.actor,
      from: { requestId: by.requestId ?? null, ip: by.ip ?? null, userAgent: by.userAgent ?? null },
    })
    await this.audit(tx, 'thread_machine.started', parent.id, ws.id, by, { resource_class: ws.resourceClass, is_new: !there })
    return this.one(tx, parent.id, ws.id)
  }

  /** At most so many for one workspace: the one that is over for the longest time goes for a new one, never one that somebody keeps. */
  private async makePlace(tx: OrgTx, parentId: string): Promise<void> {
    const all: Array<{ row: ThreadMachineRow; ws: WorkspaceRow }> = []
    for (const row of await machinesOf(tx, parentId)) {
      const ws = await getWorkspace(tx, row.workspaceId)
      if (ws && ws.desiredState !== 'deleted') all.push({ row, ws })
    }
    if (all.length < THREAD_MACHINES_MAX) return
    const [oldest] = all.filter(({ row }) => row.overAt && !row.keptAt).sort((a, b) => a.row.overAt!.getTime() - b.row.overAt!.getTime())
    if (!oldest) throw new ApiError('conflict', `A workspace has machines for ${THREAD_MACHINES_MAX} threads at once. End one of them first.`, { details: { reason: 'too_many_thread_machines', max: THREAD_MACHINES_MAX } })
    await this.remove(tx, parentId, oldest.row.workspaceId, { actor: THREADS_ACTOR })
  }

  /** The machine sleeps with its disk; a start wakes it. One that waits in line leaves it. */
  async stop(tx: OrgTx, parentId: string, machineId: string, by: ThreadActor): Promise<ThreadMachine> {
    const ws = await this.ofParent(tx, parentId, machineId)
    if (await this.rest(tx, ws, 'api_stop')) await this.audit(tx, 'thread_machine.stopped', parentId, machineId, by, { reason: 'api_stop' })
    return this.one(tx, parentId, machineId)
  }

  /** Keep it longer after the thread is over, or not any more. */
  async keep(tx: OrgTx, parentId: string, machineId: string, isKept: boolean, by: ThreadActor): Promise<ThreadMachine> {
    await this.ofParent(tx, parentId, machineId)
    const row = (await threadMachine(tx, machineId))!
    if ((row.keptAt !== null) !== isKept) {
      const at = this.at()
      const deleteAt = !row.overAt ? null : isKept ? new Date(row.overAt.getTime() + KEPT_MS) : new Date(Math.max(row.overAt.getTime() + THREAD_MACHINE_HOURS_AFTER * HOUR_MS, at.getTime() + LAST_HOUR_MS))
      await setThreadMachine(tx, machineId, { keptAt: isKept ? at : null, keptBy: isKept ? by.userId : null, deleteAt })
      await this.audit(tx, 'thread_machine.kept', parentId, machineId, by, { is_kept: isKept })
    }
    return this.one(tx, parentId, machineId)
  }

  /** The thread is over. `now`: machine and disk go at once; else the machine stops, and its disk waits for somebody who comes back. */
  async end(tx: OrgTx, parentId: string, machineId: string, now: boolean, by: ThreadActor): Promise<ThreadMachine> {
    const ws = await this.ofParent(tx, parentId, machineId)
    const row = (await threadMachine(tx, machineId))!
    if (now) await this.remove(tx, parentId, machineId, by)
    else if (!row.overAt) {
      const at = this.at()
      await setThreadMachine(tx, machineId, { overAt: at, deleteAt: new Date(at.getTime() + (row.keptAt ? KEPT_MS : THREAD_MACHINE_HOURS_AFTER * HOUR_MS)) })
      await this.rest(tx, ws, 'thread_over')
      await this.audit(tx, 'thread_machine.ended', parentId, machineId, by, {})
    }
    return this.one(tx, parentId, machineId)
  }

  private async rest(tx: OrgTx, ws: WorkspaceRow, reason: 'api_stop' | 'thread_over'): Promise<boolean> {
    const waited = await leaveLine(tx, workspaceSubject(ws.id), this.at(), 'taken_out')
    const stops = await this.o.runners.requestStop(tx, ws, reason)
    if (stops) await this.reconcile(tx, ws.id)
    return waited || stops
  }

  private async remove(tx: OrgTx, parentId: string, machineId: string, by: Pick<ThreadActor, 'actor'> & Partial<ThreadActor>): Promise<void> {
    const ws = await this.locked(tx, machineId)
    if (ws.desiredState === 'deleted') return
    const row = await threadMachine(tx, machineId)
    const at = this.at()
    if (row && !row.overAt) await setThreadMachine(tx, machineId, { overAt: at, deleteAt: at })
    await leaveLine(tx, workspaceSubject(machineId), at, 'taken_out')
    await setDesiredState(tx, machineId, 'deleted', 'thread_over')
    await this.reconcile(tx, machineId)
    await this.audit(tx, 'thread_machine.deleted', parentId, machineId, by, {})
  }

  private async reconcile(tx: OrgTx, id: string): Promise<void> {
    await this.o.queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: id }, dedupeKey: `${RECONCILE_JOB}:${id}:thread:${Bun.randomUUIDv7()}` }, tx)
  }

  private async locked(tx: OrgTx, id: string): Promise<WorkspaceRow> {
    await lockWorkspace(tx, id)
    const ws = await getWorkspace(tx, id, { forUpdate: true })
    if (!ws) throw new ApiError('not_found')
    return ws
  }

  private async ofParent(tx: OrgTx, parentId: string, machineId: string): Promise<WorkspaceRow> {
    await lockThreadMachines(tx, parentId)
    const row = await threadMachine(tx, machineId)
    if (!row || row.parentId !== parentId || row.goneAt) throw new ApiError('not_found')
    return this.locked(tx, machineId)
  }

  private async audit(
    tx: OrgTx,
    action: 'thread_machine.started' | 'thread_machine.stopped' | 'thread_machine.kept' | 'thread_machine.ended' | 'thread_machine.deleted',
    parentId: string,
    machineId: string,
    by: Pick<ThreadActor, 'actor'> & Partial<ThreadActor>,
    details: Record<string, unknown>,
  ): Promise<void> {
    await this.o.auditSink.record(
      {
        action, orgId: tx.orgId, actor: by.actor, target: { type: 'workspace', id: parentId }, outcome: 'success', details: { machine_id: machineId, ...details },
        requestId: by.requestId ?? null, ip: by.ip ?? null, userAgent: by.userAgent ?? null,
      },
      tx,
    )
  }

  // ---- without a person ----

  /** Every minute: what is over goes, and what a worker left behind goes on. Ids only, then each in its own transaction. */
  async sweep(only?: { orgId: string; workspaceId: string }): Promise<{ removed: number; ended: number; copies: number }> {
    const now = this.at()
    const found = await this.o.db.system(
      'runner.reconcile',
      async (tx) => ({
        machines: await tx.named('runners.threads_due')<{ orgId: string; parentId: string; id: string; what: 'remove' | 'end' | 'volume' }>`
          select t.org_id as "orgId", t.parent_id as "parentId", t.workspace_id as id,
            case when w.state = 'deleted' then 'volume' when t.delete_at <= ${now} or p.desired_state = 'deleted' or p.state = 'deleted' then 'remove' else 'end' end as what
          from thread_machines t join workspaces w on w.id = t.workspace_id join workspaces p on p.id = t.parent_id
          where t.gone_at is null and (${only?.workspaceId ?? null}::uuid is null or t.parent_id = ${only?.workspaceId ?? null}::uuid) and (
            (w.state = 'deleted' and w.deleted_at < ${this.at(-DELETE_AGAIN_MS)})
            or (w.desired_state <> 'deleted' and (t.delete_at <= ${now} or p.desired_state = 'deleted' or p.state = 'deleted'))
            or (w.desired_state = 'stopped' and w.state in ('stopped', 'failed') and t.over_at is null and w.state_changed_at < ${this.at(-KEPT_MS)}))
          order by t.created_at limit 500`,
        copies: await tx.named('runners.thread_copies_due')<{ orgId: string; id: string; isOpen: boolean }>`
          select org_id as "orgId", id, state in ('waiting', 'taking') as "isOpen" from workspace_copies
          where (${only?.workspaceId ?? null}::uuid is null or workspace_id = ${only?.workspaceId ?? null}::uuid)
            and (state in ('ready', 'failed', 'deleting') or (state = 'waiting' and coalesce(retry_at, created_at) < ${this.at(-10_000)}) or (state = 'taking' and lease_until < ${now}))
          order by created_at limit 500`,
      }),
      { name: 'runners.threads_due' },
    )
    const done = { removed: 0, ended: 0, copies: 0 }
    const each = async (what: string, orgId: string, id: string, run: () => Promise<void>) => {
      try {
        await run()
      } catch (error) {
        this.o.logger.warn("What is left of a thread's machine could not be removed; it is tried again", { event: 'thread_machine_sweep_failed', what, org_id: orgId, workspace_id: id, error_message: (error instanceof Error ? error.message : String(error)).slice(0, 500) })
      }
    }
    for (const m of found.machines) {
      await each(m.what, m.orgId, m.id, async () => {
        await this.o.db.withOrg(
          m.orgId,
          async (tx) => {
            await lockThreadMachines(tx, m.parentId)
            if (m.what === 'remove') {
              // Somebody may have started or kept it since it was found.
              const [row, parent] = [await threadMachine(tx, m.id), await getWorkspace(tx, m.parentId)]
              if (parent && parent.desiredState !== 'deleted' && parent.state !== 'deleted' && !(row?.deleteAt && row.deleteAt <= now)) return
              await this.remove(tx, m.parentId, m.id, { actor: THREADS_ACTOR })
              done.removed++
            } else if (m.what === 'end') {
              await this.end(tx, m.parentId, m.id, false, { actor: THREADS_ACTOR, userId: '' })
              done.ended++
            } else {
              const ws = await getWorkspace(tx, m.id)
              if (ws?.deletedAt) await this.o.queue.enqueue({ kind: VOLUME_DELETE_JOB, payload: { workspace_id: m.id, deleted_at: ws.deletedAt.toISOString() }, dedupeKey: `${VOLUME_DELETE_JOB}:${m.id}:${Math.floor(now.getTime() / DELETE_AGAIN_MS)}` }, tx)
            }
          },
          { name: 'runners.thread_sweep' },
        )
      })
    }
    for (const c of found.copies) {
      await each('copy', c.orgId, c.id, async () => {
        if (c.isOpen) await this.o.db.withOrg(c.orgId, (tx) => queueCopy(this.o.queue, tx, c.id), { name: 'runners.thread_sweep' })
        else if (await this.o.copies.removeWhenDone(c.orgId, c.id)) done.copies++
      })
    }
    return done
  }

  /** Once a day: rows of machines that are gone for longer than anybody counts. */
  async forget(): Promise<number> {
    const rows = await this.o.db.system('retention.sweep', (tx) => tx.named('runners.threads_forget')`
      delete from workspaces w using thread_machines t where t.workspace_id = w.id and w.kind = 'thread' and w.state = 'deleted' and t.gone_at < ${this.at(-ROWS_KEPT_MS)} returning w.id`, { name: 'runners.threads_forget' })
    return rows.length
  }
}
