/**
 * Takes the copies of a workspace's disk that the disks of its threads' machines are made from (MCH-1, `volume-copies.ts`).
 *
 * The row of a copy is there before the host is asked for anything, and it names what may exist there (`copy_ref`), so a
 * crash at any line leaves nothing that no row names. One worker has a copy at a time: it says so every 20 seconds, and when
 * it is not heard for 90 seconds another one begins again, with another name at the host. What the first one still does then
 * changes no row (`worker`).
 *
 * A copy of a running workspace is of one moment: the runner lets every program stand still (`machine:hold`), the host cuts,
 * the runner lets them go on and says whether they stood still to the end. If not, the copy is thrown away. A workspace that
 * sleeps is copied as it is, and the copy counts when nothing started it meanwhile. One that starts, stops or still gets its
 * repositories is waited for.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { ThreadMachineProblem } from '@nexgile/platform-client'
import type { MachineHoldAnswer, MachineReleaseAnswer } from '@nexgile/shared/protocol'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { Logger } from '../../../observability/logger.ts'
import type { HttpMetrics } from '../../../observability/metrics.ts'
import { RunnerCallError, type CallRunner } from '../call-runner.ts'
import type { RunnerServices } from '../index.ts'
import type { RunnerProvider } from '../provider.ts'
import { RECONCILE_JOB } from '../reconciler.ts'
import { activeInstance, getWorkspace } from '../store.ts'
import { newCopyRef, VolumeCopyError, type StartedCopy, type VolumeCopies } from '../volume-copies.ts'
import { hasNoRoom, queueCopy } from './disks.ts'
import { claimCopy, copyIsNeeded, copyRow, deleteCopyRow, finishCopy, holdCopy, lockCopies, otherCopyRuns, setCopyState, waitingForCopy, type CopyRow } from './store.ts'

const LEASE_MS = 90_000
const RENEW_MS = 20_000
/** Waits that are nobody's failure: the workspace starts or stops, or another copy of it is taken. */
const LOOK_AGAIN_MS = 3_000
/** After a try that failed. The last one is final. */
const RETRY_MS = [5_000, 15_000, 60_000]
/** After so many tries that failed in the same way the databases stay behind (`CopySource.withoutDatabases`): a thread rather begins with what fills them than not at all. */
const WITHOUT_DATABASES_AFTER = 2
/** The host has no room: it is asked again as long as somebody waits. */
const ROOM_MS = [15_000, 30_000, 60_000, 300_000]
/** A workspace that gets its repositories, or starts and stops, is not waited for longer than this. */
const WORKSPACE_WITHIN_MS = 30 * 60_000
/** The runner has to answer before and after the hold, on a machine that may be busy. */
const CALL_MS = 20_000

export interface ThreadCopiesDeps {
  db: Db
  queue: Pick<JobQueue, 'enqueue'>
  runners: Pick<RunnerServices, 'provider' | 'runningEndpoint'>
  callRunner: CallRunner
  logger: Logger
  metrics?: Pick<HttpMetrics, 'threadCopies' | 'threadCopyHeld'>
  now(): number
  renewMs?: number
}

/** Not a failure of the copy: look again in a moment. */
class NotNow extends Error {}
/** Nothing will change that by itself. */
class Final extends Error {
  constructor(readonly problem: ThreadMachineProblem, message: string) {
    super(message)
  }
}

/** What the copy is taken from. */
interface Source {
  /** The runner that has to hold; null: the workspace sleeps. */
  instanceId: string | null
  changedAt: number
  actingFor: string
}

export class ThreadCopies {
  constructor(private readonly o: ThreadCopiesDeps) {}

  private at(inMs = 0): Date {
    return new Date(this.o.now() + inMs)
  }

  private get host(): VolumeCopies | undefined {
    return this.o.runners.provider?.copies
  }

  /** One try. Every way out leaves a row that says what comes next. */
  async take(orgId: string, copyId: string, signal?: AbortSignal): Promise<'ready' | 'later' | 'failed' | 'nothing'> {
    const worker = crypto.randomUUID()
    const claimed = await this.o.db.withOrg(orgId, (tx) => this.claim(tx, copyId, worker), { name: 'runners.thread_copy_claim' })
    if (typeof claimed === 'string') return claimed
    const { copy, previousRef } = claimed
    const lost = new AbortController()
    const renew = setInterval(() => {
      this.o.db
        .withOrg(orgId, (tx) => holdCopy(tx, copyId, worker, this.at(LEASE_MS)), { name: 'runners.thread_copy_renew' })
        .then((mine) => { if (!mine) lost.abort() }, () => undefined)
    }, this.o.renewMs ?? RENEW_MS)
    const started = performance.now()
    try {
      if (previousRef) await this.host!.deleteCopy(previousRef)
      const heldMs = await this.copy(copy, worker, AbortSignal.any([lost.signal, ...(signal ? [signal] : [])]))
      const waiting = await this.o.db.withOrg(
        orgId,
        async (tx) => {
          await lockCopies(tx, copy.workspaceId)
          if (!(await finishCopy(tx, copyId, worker, { state: 'ready', at: this.at(), heldMs }))) return null
          const machines = await waitingForCopy(tx, copyId)
          await this.wake(tx, machines)
          return machines
        },
        { name: 'runners.thread_copy_ready' },
      )
      if (!waiting) {
        await this.leaveNothing(copy)
        return 'later'
      }
      this.o.metrics?.threadCopies.inc({ outcome: 'ready' })
      this.o.metrics?.threadCopyHeld.observe(undefined, heldMs / 1_000)
      this.o.logger.info("A workspace's disk was copied for its threads", {
        event: 'thread_copy_ready', org_id: orgId, workspace_id: copy.workspaceId, copy_id: copyId, held_ms: heldMs, duration_ms: Math.round(performance.now() - started), machines: waiting.length, ...(copy.attempts >= WITHOUT_DATABASES_AFTER ? { databases: false } : {}),
      })
      return 'ready'
    } catch (error) {
      return await this.failed(orgId, copy, worker, error)
    } finally {
      clearInterval(renew)
    }
  }

  private async claim(tx: OrgTx, copyId: string, worker: string): Promise<{ copy: CopyRow; previousRef: string | null } | 'nothing' | 'later'> {
    const seen = await copyRow(tx, copyId)
    if (!seen) return 'nothing'
    await lockCopies(tx, seen.workspaceId)
    const copy = await copyRow(tx, copyId)
    if (!copy || (copy.state !== 'waiting' && copy.state !== 'taking')) return 'nothing'
    if (copy.state === 'taking' && copy.leaseUntil! > this.at()) return 'later'
    if (copy.retryAt && copy.retryAt > this.at()) return 'later'
    if (!(await copyIsNeeded(tx, copyId, 'started'))) {
      await setCopyState(tx, copyId, 'deleting')
      return 'nothing'
    }
    if (await otherCopyRuns(tx, copy, this.at())) {
      await queueCopy(this.o.queue, tx, copyId, this.at(LOOK_AGAIN_MS))
      return 'later'
    }
    const copyRef = newCopyRef()
    await claimCopy(tx, copyId, { worker, copyRef, leaseUntil: this.at(LEASE_MS) })
    return { copy: { ...copy, copyRef }, previousRef: copy.copyRef }
  }

  /** Resolves with how long the workspace stood still, once disks can be made from the copy. */
  private async copy(copy: CopyRow, worker: string, signal: AbortSignal): Promise<number> {
    const host = this.host
    if (!host) throw new Final('copy_failed', 'the provider makes no copies')
    const source = await this.source(copy)
    const begun = await host.begin(copy.copyRef!, { orgId: copy.orgId, workspaceId: copy.workspaceId, ...(copy.attempts >= WITHOUT_DATABASES_AFTER ? { withoutDatabases: true } : {}) })
    try {
      if (!signal.aborted && !(await this.o.db.withOrg(copy.orgId, async (tx) => { await lockCopies(tx, copy.workspaceId); return holdCopy(tx, copy.id, worker, this.at(LEASE_MS), this.at()) }, { name: 'runners.thread_copy_cut' }))) throw new NotNow('another worker has the copy')
      if (signal.aborted) throw new NotNow('the worker ends, or another one has the copy')
      const heldMs = source.instanceId ? await this.cutHeld(copy, source, begun, host) : await this.cutAsleep(copy, source, begun)
      await begun.settled()
      return heldMs
    } catch (error) {
      await begun.abandon().catch(() => undefined)
      throw error
    }
  }

  private async source(copy: CopyRow): Promise<Source> {
    const { ws, instance, startedBy } = await this.o.db.withOrg(
      copy.orgId,
      async (tx) => ({
        ws: await getWorkspace(tx, copy.workspaceId),
        instance: await activeInstance(tx, copy.workspaceId),
        startedBy: (await tx.named('runners.thread_copy_for')<{ id: string }>`select started_by as id from thread_machines where org_id = ${tx.orgId} and copy_id = ${copy.id} and started_by is not null order by created_at limit 1`)[0]?.id ?? null,
      }),
      { name: 'runners.thread_copy_source' },
    )
    if (!ws || ws.desiredState === 'deleted' || ws.state === 'deleting' || ws.state === 'deleted') throw new Final('no_disk', 'the workspace is gone')
    const source = { changedAt: ws.stateChangedAt.getTime(), actingFor: startedBy ?? ws.ownerUserId }
    if (ws.state === 'stopped' || ws.state === 'failed') {
      if (ws.desiredState === 'running') throw new NotNow('the workspace starts')
      if (!ws.volumeRef) throw new Final('no_disk', 'the workspace was never started')
      // One that failed may have a runner that the provider did not remove yet.
      if (ws.providerRef && (await this.o.runners.provider!.status(ws.providerRef)).phase === 'running') throw new NotNow('the machine of the workspace still runs')
      return { ...source, instanceId: null }
    }
    if (ws.state !== 'running' || ws.desiredState !== 'running' || !instance) throw new NotNow(`the workspace is ${ws.state}`)
    if ((await this.o.runners.runningEndpoint(copy.orgId, ws.id))?.starting) throw new NotNow('the workspace gets its repositories')
    return { ...source, instanceId: instance.id }
  }

  private async cutHeld(copy: CopyRow, source: Source, begun: StartedCopy, host: VolumeCopies): Promise<number> {
    const target = { orgId: copy.orgId, workspaceId: copy.workspaceId }
    const call = { service: 'thread-machines', actingFor: { userId: source.actingFor }, wake: false, timeoutMs: CALL_MS }
    const id = copy.copyRef!
    await this.o.callRunner<MachineHoldAnswer>(target, RPC_CHANNELS.machine.HOLD, [{ id, maxMs: host.holdMaxMs, sync: host.copiesBlocks }], call)
    const cut = await begun.cut().then(() => null, (error: unknown) => ({ error }))
    // Whatever became of the copy, nobody in the workspace waits any longer than they have to.
    const release = this.o.callRunner<MachineReleaseAnswer>(target, RPC_CHANNELS.machine.RELEASE, [{ id }], call)
    if (cut) {
      await release.catch(() => undefined)
      throw cut.error
    }
    const { heldMs, isExpired } = await release
    if (isExpired) throw new Error(`the workspace went on before the copy was cut (${heldMs} ms)`)
    return heldMs
  }

  private async cutAsleep(copy: CopyRow, source: Source, begun: StartedCopy): Promise<number> {
    await begun.cut()
    const ws = await this.o.db.withOrg(copy.orgId, (tx) => getWorkspace(tx, copy.workspaceId), { name: 'runners.thread_copy_source' })
    if (!ws || ws.stateChangedAt.getTime() !== source.changedAt || ws.desiredState === 'running') throw new NotNow('the workspace started meanwhile')
    return 0
  }

  private async failed(orgId: string, copy: CopyRow, worker: string, error: unknown): Promise<'later' | 'failed'> {
    const attempts = copy.attempts + 1
    const end = ((): { problem: ThreadMachineProblem | null; attempts: number; retryMs: number | null } => {
      // The workspace went to sleep, or its runner ended, since it was looked at.
      const isNotNow = error instanceof NotNow || (error instanceof RunnerCallError && error.reason === 'workspace_unavailable')
      if (isNotNow && this.o.now() - copy.createdAt.getTime() < WORKSPACE_WITHIN_MS) return { problem: copy.problem, attempts: copy.attempts, retryMs: LOOK_AGAIN_MS }
      if (error instanceof Final) return { problem: error.problem, attempts, retryMs: null }
      if (error instanceof VolumeCopyError && error.code === 'no_source') return { problem: 'no_disk', attempts, retryMs: null }
      const isRoom = hasNoRoom(error)
      const before = (copy.problem === 'no_room') === isRoom ? copy.attempts : 0
      if (isRoom) return { problem: 'no_room', attempts: before + 1, retryMs: ROOM_MS[Math.min(before, ROOM_MS.length - 1)]! }
      // A runner from before MCH-1 knows neither the service nor its channels.
      if (error instanceof RunnerCallError && error.reason === 'refused') return { problem: 'runner_outdated', attempts, retryMs: null }
      const retryMs = RETRY_MS[before] ?? null
      return { problem: retryMs === null ? 'copy_failed' : null, attempts: before + 1, retryMs }
    })()
    const isFinal = end.retryMs === null
    const message = error instanceof Error ? error.message : String(error)
    this.o.logger[error instanceof NotNow ? 'info' : 'warn'](isFinal ? "A workspace's disk could not be copied" : "A workspace's disk is copied later", {
      event: isFinal ? 'thread_copy_failed' : 'thread_copy_later', org_id: orgId, workspace_id: copy.workspaceId, copy_id: copy.id, attempts: end.attempts, problem: end.problem, error_message: message.slice(0, 500),
    })
    if (!(error instanceof NotNow)) this.o.metrics?.threadCopies.inc({ outcome: isFinal ? 'failed' : 'retried' })
    const isMine = await this.o.db.withOrg(
      orgId,
      async (tx) => {
        await lockCopies(tx, copy.workspaceId)
        const mine = end.retryMs === null
          ? await finishCopy(tx, copy.id, worker, { state: 'failed', problem: end.problem ?? 'copy_failed', attempts: end.attempts })
          : await finishCopy(tx, copy.id, worker, { state: 'waiting', retryAt: this.at(end.retryMs), attempts: end.attempts, problem: end.problem })
        if (!mine) return false
        if (end.retryMs === null) await this.wake(tx, await waitingForCopy(tx, copy.id))
        else await queueCopy(this.o.queue, tx, copy.id, this.at(end.retryMs))
        return true
      },
      { name: 'runners.thread_copy_failed' },
    )
    if (!isMine) await this.leaveNothing(copy)
    return isMine && isFinal ? 'failed' : 'later'
  }

  /** Another worker has the row by now and gave its copy another name: nobody but this one knows of the copy that it began. */
  private async leaveNothing(copy: CopyRow): Promise<void> {
    await this.host?.deleteCopy(copy.copyRef!).catch((error: unknown) => {
      this.o.logger.warn('A copy of a disk could not be deleted; the daily look finds it', { event: 'thread_copy_delete_failed', org_id: copy.orgId, workspace_id: copy.workspaceId, copy_id: copy.id, error_message: (error instanceof Error ? error.message : String(error)).slice(0, 500) })
    })
  }

  /** The machines go on in the reconciler. */
  private async wake(tx: OrgTx, machines: readonly string[]): Promise<void> {
    for (const id of machines) await this.o.queue.enqueue({ kind: RECONCILE_JOB, payload: { workspace_id: id }, dedupeKey: `${RECONCILE_JOB}:${id}:copy:${Bun.randomUUIDv7()}` }, tx)
  }

  /** Removes the copy when no machine needs it any more. One that is still needed, or taken now, stays. */
  async removeWhenDone(orgId: string, copyId: string): Promise<boolean> {
    const host = this.host
    const going = await this.o.db.withOrg(
      orgId,
      async (tx) => {
        const seen = await copyRow(tx, copyId)
        if (!seen) return null
        await lockCopies(tx, seen.workspaceId)
        const copy = await copyRow(tx, copyId)
        if (!copy || (copy.state === 'taking' && copy.leaseUntil! > this.at())) return null
        if (copy.state !== 'deleting') {
          if (await copyIsNeeded(tx, copyId, host?.neededUntil ?? 'volume_deleted')) return null
          await setCopyState(tx, copyId, 'deleting')
        }
        return copy
      },
      { name: 'runners.thread_copy_done' },
    )
    if (!going) return false
    if (going.copyRef) {
      if (!host) return false
      try {
        await host.deleteCopy(going.copyRef)
      } catch (error) {
        this.o.logger.warn('A copy of a disk could not be deleted; it is tried again', { event: 'thread_copy_delete_failed', org_id: orgId, workspace_id: going.workspaceId, copy_id: copyId, error_message: (error instanceof Error ? error.message : String(error)).slice(0, 500) })
        return false
      }
    }
    await this.o.db.withOrg(orgId, (tx) => deleteCopyRow(tx, copyId), { name: 'runners.thread_copy_gone' })
    return true
  }
}

/** The copies that a row still names (copies-sweep.ts): the others at the host are what a crash left behind. */
export const copiesOfThreads = async (db: Db, refs: readonly string[]): Promise<string[]> =>
  (await db.system('runner.reconcile', (tx) => tx.named('runners.thread_copies_known')<{ ref: string }>`select copy_ref as ref from workspace_copies where copy_ref = any(${`{${refs.join(',')}}`}::text[])`, { name: 'runners.thread_copies_known' })).map((r) => r.ref)
