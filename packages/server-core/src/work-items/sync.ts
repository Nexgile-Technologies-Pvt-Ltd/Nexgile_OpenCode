/**
 * What a run started on this computer tells the cloud (HND-03, issue #435, steps 8 to 10): a thread's changes through
 * HND-02's `workItemSyncFor` (worded as a "desktop run"), a spec task's statuses (In progress, then In review), each
 * through HND-01's tools: `update_work_item_status`, `link_pull_request`, `add_comment`.
 *
 * - **Status set by people.** Before each status change the item is read; when its status is no longer the one this
 *   run last set, a person changed it, and the run sets no status any more (`statusSetByPeople`, "Status is now set
 *   by people" on the item's page). Pull request links and comments still go.
 * - A status or link the cloud cannot take now goes to the outbox (`outbox.ts`); a comment that fails is "Not sent"
 *   with Retry, its words made again from the thread then (no text is kept).
 * - `not_found` (the item was deleted, or access lost): the run stops syncing and the page says "No longer available".
 * - One change of a run at a time, in order.
 * - A thread that does a whole story moves each of its tasks and links the pull request on each; a question, a reason for
 *   Blocked and a comment are said once, on the first task (as a run in the cloud does).
 */
import type { CloudWorkItemStatus } from '@nexgile/shared/cloud/work-items'
import { workItemSyncFor, type WorkItemSync, type WorkItemThreadNow } from '@nexgile/shared/threads/work-items'
import type { ThreadState } from '@nexgile/shared/threads/state'
import type { WorkItemThreadChanged } from '../threads/work-item-events'
import { isOutboxProblem, type OutboxEntry, type OutboxSendResult, type OutboxStatus, type WorkItemsOutbox } from './outbox'
import type { RunCommentKind, WorkItemRunRecord, WorkItemRunsStore } from './runs'
import { SpecsMcpError, type SpecsMcpClient, type SpecsWorkspace } from './specs-mcp-client'
import { itemStatusForTask, specTaskStatus } from './spec-task-match'
import { newRequestId, problemLine } from './service'

/** The run name in the item's comments. */
export const DESKTOP_RUN = 'desktop run' as const

export interface WorkItemRunSyncDeps {
  client: SpecsMcpClient
  runs: WorkItemRunsStore
  outbox: WorkItemsOutbox
  workspace(workspaceId: string): SpecsWorkspace | null
  /** The run's thread as it is now (null: gone). */
  threadNow(run: WorkItemRunRecord): WorkItemThreadNow | null
  /** An item's page changed (its run, a queued change). */
  changed(workspaceId: string, key: string): void
  log?: { info(message: string): void; warn(message: string): void }
}

function isToolProblem(error: unknown, ...codes: string[]): boolean {
  return error instanceof SpecsMcpError && error.problem.code === 'tool' && codes.includes(error.problem.toolCode)
}

/** The comment a thread's state gives (`finished` without a PR, `failed`, `stopped`), or null. */
function commentKindOf(state: ThreadState): RunCommentKind | null {
  return state === 'finished' || state === 'failed' || state === 'stopped' ? state : null
}

export class WorkItemRunSync {
  /** Calls to the cloud's write tools since the app started (the diagnostics export counts them). */
  syncCalls = 0
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: WorkItemRunSyncDeps) {}

  private log(level: 'info' | 'warn', message: string): void {
    this.deps.log?.[level](`[work-items] ${message}`)
  }

  /** Runs `fn` after the run's earlier changes. */
  private inOrder<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const before = this.queues.get(runId) ?? Promise.resolve()
    const next = before.catch(() => {}).then(fn)
    const tail = next.catch(() => {})
    this.queues.set(runId, tail)
    void tail.then(() => {
      if (this.queues.get(runId) === tail) this.queues.delete(runId)
    })
    return next
  }

  /** Waits for every change asked so far (tests). */
  async idle(): Promise<void> {
    while (this.queues.size > 0) await Promise.all([...this.queues.values()])
  }

  // ─── A thread changed ─────────────────────────────────────────────────────

  /** HND-02's change of a work item thread; only this computer's runs (`desktop-…`) are read. */
  threadChanged(change: WorkItemThreadChanged): Promise<void> {
    if (!change.runId.startsWith('desktop-')) return Promise.resolve()
    return Promise.all(this.deps.runs.ofThread(change.runId).map(({ runId }) => this.runChanged(runId, change))).then(() => {})
  }

  /** What the thread's change says of one task of its run. */
  private runChanged(runId: string, change: WorkItemThreadChanged): Promise<void> {
    return this.inOrder(runId, async () => {
      const run = this.deps.runs.get(runId)
      if (!run || run.kind !== 'thread' || run.gone || run.endedAt) return
      const now: WorkItemThreadNow = {
        state: change.state,
        ...(change.pr ? { pr: { url: change.pr.url, state: change.pr.state } } : {}),
        ...(change.summary ? { summary: change.summary } : {}),
        ...(change.stopReason ? { stopReason: change.stopReason } : {}),
      }
      const previous = (run.lastState ?? null) as ThreadState | null
      const all = workItemSyncFor(previous, now, DESKTOP_RUN)
      const sync: WorkItemSync = run.leadRunId
        ? { ...(all.linkPr ? { linkPr: all.linkPr } : {}), ...(all.status && all.status !== 'blocked' ? { status: all.status } : {}) }
        : all
      const updated = this.deps.runs.update(run.runId, r => {
        r.lastState = change.state
        if (!r.threadId) r.threadId = change.threadId
        if (change.state === 'resolved') r.endedAt = new Date().toISOString()
      })
      if (previous !== change.state) this.log('info', `${run.key}: desktop run ${previous ?? 'new'} → ${change.state}`)
      await this.apply(updated ?? run, sync, commentKindOf(change.state))
      if (previous !== change.state) this.deps.changed(run.workspaceId, run.key)
    })
  }

  // ─── A spec task changed ──────────────────────────────────────────────────

  /** A `tasks.md` was written: the runs of its tasks move their items. */
  async specTasksChanged(workspaceId: string, tasksMdPath: string): Promise<void> {
    const runs = this.deps.runs.active().filter(r => r.kind === 'spec_task' && r.workspaceId === workspaceId && r.tasksMdPath === tasksMdPath)
    await Promise.all(runs.map(run => this.inOrder(run.runId, async () => {
      const current = this.deps.runs.get(run.runId)
      if (!current || current.gone || current.endedAt || !current.taskId) return
      const status = specTaskStatus(tasksMdPath, current.taskId)
      if (!status || status === current.lastState) return
      this.deps.runs.update(run.runId, r => {
        r.lastState = status
        if (status === 'done') r.endedAt = new Date().toISOString()
      })
      this.log('info', `${run.key}: spec task ${current.taskId} ${current.lastState ?? 'new'} → ${status}`)
      const wanted = itemStatusForTask(status)
      if (wanted) await this.apply(current, { status: wanted }, null)
      this.deps.changed(run.workspaceId, run.key)
    })))
  }

  // ─── Applying a change ────────────────────────────────────────────────────

  private async apply(run: WorkItemRunRecord, sync: WorkItemSync, commentKind: RunCommentKind | null): Promise<void> {
    const workspace = this.deps.workspace(run.workspaceId)
    if (!workspace) return
    if (sync.linkPr && !(run.linkedPrs ?? []).includes(sync.linkPr)) await this.linkPr(workspace, run, sync.linkPr, newRequestId())
    if (sync.status) await this.setRunStatus(workspace, run, sync.status, newRequestId(), sync.blockedReason)
    if (sync.comment && commentKind) await this.comment(workspace, run, sync.comment, commentKind)
  }

  /** The run's item is gone or out of reach: it stops syncing. */
  private gone(run: WorkItemRunRecord): void {
    this.deps.runs.update(run.runId, r => {
      r.gone = true
    })
    this.log('warn', `${run.key}: not found in the cloud; the desktop run stops syncing`)
    this.deps.changed(run.workspaceId, run.key)
  }

  /**
   * Sets a status the run wants, unless a person changed the item's status since the run last set it. A status the
   * cloud cannot take now waits in the outbox (`fromOutbox`: it is already there).
   */
  async setRunStatus(workspace: SpecsWorkspace, run: WorkItemRunRecord, status: OutboxStatus, firstRequestId: string, note?: string, fromOutbox = false): Promise<OutboxSendResult> {
    let requestId = firstRequestId
    const ref = { workspaceId: run.workspaceId, organisation: run.organisation, key: run.key }
    const current = this.deps.runs.get(run.runId)
    if (!current || current.gone || current.statusSetByPeople) {
      if (fromOutbox || current?.statusSetByPeople) this.deps.outbox.removeStatus(ref)
      return { ok: true }
    }
    if (current.lastStatus === status) {
      // The item has it already: a status still waiting from before is older
      this.deps.outbox.removeStatus(ref)
      return { ok: true }
    }
    // A change between the read and the write (`version_conflict`) is read again once
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.readThenSet(workspace, run, current, status, requestId, note)
      } catch (error) {
        if (!(error instanceof SpecsMcpError)) throw error
        if (isToolProblem(error, 'version_conflict') && attempt < 2) {
          requestId = newRequestId()
          continue
        }
        if (isToolProblem(error, 'not_found')) {
          this.gone(run)
          this.deps.outbox.removeStatus(ref)
          return { ok: true }
        }
        if (isOutboxProblem(error.problem)) {
          if (!fromOutbox) this.deps.outbox.add({ kind: 'status', workspaceId: run.workspaceId, organisation: run.organisation, key: run.key, status, requestId, runId: run.runId }, error.problem)
          return { ok: false, problem: error.problem }
        }
        this.log('warn', `${run.key}: status ${status} refused (${problemLine(error.problem)})`)
        return { ok: false, problem: error.problem }
      }
    }
  }

  private async readThenSet(workspace: SpecsWorkspace, run: WorkItemRunRecord, current: WorkItemRunRecord, status: OutboxStatus, requestId: string, note?: string): Promise<OutboxSendResult> {
    const ref = { workspaceId: run.workspaceId, organisation: run.organisation, key: run.key }
    const item = await this.deps.client.call(workspace, 'get_work_item', { item: run.key, organisation: run.organisation })
    if (item.status === status) {
      // Sent before, its answer lost
      this.deps.runs.update(run.runId, r => {
        r.lastStatus = item.status as CloudWorkItemStatus
      })
      this.deps.outbox.removeStatus(ref)
      return { ok: true }
    }
    if (current.lastStatus && item.status !== current.lastStatus) {
      this.deps.runs.update(run.runId, r => {
        r.statusSetByPeople = true
      })
      this.deps.outbox.removeStatus(ref)
      this.log('info', `${run.key}: status is ${item.status}, not the ${current.lastStatus} this run set; a person set it, so the run sets no status any more`)
      this.deps.changed(run.workspaceId, run.key)
      return { ok: true }
    }
    this.syncCalls++
    const answer = await this.deps.client.call(workspace, 'update_work_item_status', {
      item: run.key,
      organisation: run.organisation,
      status,
      ...(status === 'blocked' ? { note: note?.trim() || 'The desktop run is blocked' } : {}),
      expectedVersion: item.version,
      requestId,
    })
    this.deps.runs.update(run.runId, r => {
      r.lastStatus = answer.status as CloudWorkItemStatus
    })
    this.deps.outbox.removeStatus(ref)
    this.log('info', `${run.key}: status ${answer.status} (desktop run)`)
    this.deps.changed(run.workspaceId, run.key)
    return { ok: true }
  }

  /** Links a pull request on the item (once). */
  async linkPr(workspace: SpecsWorkspace, run: WorkItemRunRecord, url: string, requestId: string, fromOutbox = false): Promise<OutboxSendResult> {
    const current = this.deps.runs.get(run.runId)
    if (!current || current.gone) return { ok: true }
    if ((current.linkedPrs ?? []).includes(url)) return { ok: true }
    try {
      this.syncCalls++
      await this.deps.client.call(workspace, 'link_pull_request', { item: run.key, organisation: run.organisation, url, requestId })
      this.deps.runs.update(run.runId, r => {
        r.linkedPrs = [...new Set([...(r.linkedPrs ?? []), url])]
      })
      this.log('info', `${run.key}: pull request linked (desktop run)`)
      this.deps.changed(run.workspaceId, run.key)
      return { ok: true }
    } catch (error) {
      if (!(error instanceof SpecsMcpError)) throw error
      if (isToolProblem(error, 'not_found')) {
        this.gone(run)
        return { ok: true }
      }
      if (isOutboxProblem(error.problem)) {
        if (!fromOutbox) this.deps.outbox.add({ kind: 'link_pr', workspaceId: run.workspaceId, organisation: run.organisation, key: run.key, url, requestId, runId: run.runId }, error.problem)
        return { ok: false, problem: error.problem }
      }
      this.log('warn', `${run.key}: pull request link refused (${problemLine(error.problem)})`)
      return { ok: false, problem: error.problem }
    }
  }

  /** A comment; one that fails is shown as Not sent (`commentNotSent`), never queued. */
  private async comment(workspace: SpecsWorkspace, run: WorkItemRunRecord, body: string, kind: RunCommentKind): Promise<OutboxSendResult> {
    try {
      this.syncCalls++
      await this.deps.client.call(workspace, 'add_comment', { item: run.key, organisation: run.organisation, body, requestId: newRequestId() })
      this.deps.runs.update(run.runId, r => {
        delete r.commentNotSent
      })
      this.log('info', `${run.key}: ${kind} comment added (desktop run)`)
      this.deps.changed(run.workspaceId, run.key)
      return { ok: true }
    } catch (error) {
      if (!(error instanceof SpecsMcpError)) throw error
      if (isToolProblem(error, 'not_found')) {
        this.gone(run)
        return { ok: true }
      }
      this.deps.runs.update(run.runId, r => {
        r.commentNotSent = kind
      })
      this.log('warn', `${run.key}: ${kind} comment not sent (${problemLine(error.problem)})`)
      this.deps.changed(run.workspaceId, run.key)
      return { ok: false, problem: error.problem }
    }
  }

  /** **Retry** on a comment shown as Not sent: its words made again from the thread as it is now. */
  retryComment(run: WorkItemRunRecord): Promise<OutboxSendResult> {
    return this.inOrder(run.runId, async () => {
      const current = this.deps.runs.get(run.runId)
      const kind = current?.commentNotSent
      const workspace = this.deps.workspace(run.workspaceId)
      if (!current || !kind || !workspace || current.gone) return { ok: true } as OutboxSendResult
      const thread = this.deps.threadNow(current)
      const body = workItemSyncFor(null, { state: kind, ...(thread?.summary ? { summary: thread.summary } : {}), ...(thread?.stopReason ? { stopReason: thread.stopReason } : {}) }, DESKTOP_RUN).comment
      if (!body) return { ok: true } as OutboxSendResult
      return this.comment(workspace, current, body, kind)
    })
  }

  /** The outbox's sender: a run's status or link (with the run's rule), or the person's **Set status**. */
  async sendOutboxEntry(entry: OutboxEntry): Promise<OutboxSendResult> {
    const workspace = this.deps.workspace(entry.workspaceId)
    if (!workspace) return { ok: false, problem: { code: 'tool', toolCode: 'not_found', message: 'The workspace is gone' } }
    const run = entry.runId ? this.deps.runs.get(entry.runId) : null
    if (run) {
      return this.inOrder(run.runId, async () => {
        if (entry.kind === 'link_pr') return this.linkPr(workspace, run, entry.url, entry.requestId, true)
        // A blocked reason is the thread's, read now (the outbox keeps no text)
        const note = entry.status === 'blocked' ? (this.deps.threadNow(run)?.summary ?? undefined) : undefined
        return this.setRunStatus(workspace, run, entry.status, entry.requestId, note, true)
      })
    }
    try {
      this.syncCalls++
      if (entry.kind === 'link_pr') {
        await this.deps.client.call(workspace, 'link_pull_request', { item: entry.key, ...(entry.organisation ? { organisation: entry.organisation } : {}), url: entry.url, requestId: entry.requestId })
      } else {
        if (entry.status === 'blocked') return { ok: false, problem: { code: 'invalid_answer', message: 'A blocked status needs a reason' } }
        await this.deps.client.call(workspace, 'update_work_item_status', {
          item: entry.key,
          ...(entry.organisation ? { organisation: entry.organisation } : {}),
          status: entry.status,
          ...(entry.takeOver ? { takeOver: true } : {}),
          requestId: entry.requestId,
        })
      }
      this.deps.changed(entry.workspaceId, entry.key)
      return { ok: true }
    } catch (error) {
      if (!(error instanceof SpecsMcpError)) throw error
      return { ok: false, problem: error.problem }
    }
  }
}
