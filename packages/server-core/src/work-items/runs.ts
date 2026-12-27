/**
 * Runs of work items started on this computer (HND-03, issue #435, steps 8 and 9): **Start as a thread** or **Start
 * as a spec task** on an item, and what each run last told the cloud, so a restart neither sends a change twice nor
 * forgets that a person took the item's status over. A thread that does a whole story has a run for each of its tasks:
 * the first task's is the thread's (`leadRunId` of the others), and each says what it told the cloud about its own task.
 *
 * `<CONFIG_DIR>/work-items-runs.json`, written atomically with mode 0600: keys, ids, statuses and pull request
 * addresses only (no brief, no comment, no summary). A run ends when its thread is resolved or its task is done; the
 * file keeps the last `RUNS_KEPT` runs.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { CloudWorkItemStatus } from '@nexgile/shared/cloud/work-items'

export const RUNS_FILE_NAME = 'work-items-runs.json'
/** Ended runs beyond this many (newest kept) are forgotten. */
export const RUNS_KEPT = 200

/** The comment a run could not send (its words are made again from the thread when retried). */
export type RunCommentKind = 'finished' | 'failed' | 'stopped'

export interface WorkItemRunRecord {
  /** `desktop-<32 hex>`: HND-02's run id (a retry with it gets the same thread). */
  runId: string
  workspaceId: string
  organisation: string
  key: string
  /** SPC-10's item id; not kept for the other tasks of a story. */
  itemId?: string
  kind: 'thread' | 'spec_task'
  projectId: string
  threadId?: string
  /** The thread does a whole story: its title and the keys of its tasks. */
  story?: { title: string; keys: string[] }
  /** This task goes with the run of the story's first task, whose thread it is. */
  leadRunId?: string
  specName?: string
  taskId?: string
  /** The spec task's `tasks.md`. */
  tasksMdPath?: string
  startedAt: string
  /** The thread state or task status last synced. */
  lastState?: string
  /** The status this run last set on the item (`in_progress` once it claimed it). */
  lastStatus?: CloudWorkItemStatus
  /** A person changed the status since this run set it: the run sets no status any more. */
  statusSetByPeople?: boolean
  /** Pull requests linked on the item. */
  linkedPrs?: string[]
  /** A comment that could not be sent (shown as Not sent with Retry). */
  commentNotSent?: RunCommentKind
  /** The thread was resolved or the task is done: nothing more is synced. */
  endedAt?: string
  /** The item is gone or out of reach (`not_found`): the run stopped syncing. */
  gone?: boolean
}

function isRun(value: unknown): value is WorkItemRunRecord {
  if (!value || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  return typeof r.runId === 'string' && typeof r.workspaceId === 'string' && typeof r.key === 'string'
    && typeof r.projectId === 'string' && (r.kind === 'thread' || r.kind === 'spec_task')
}

export class WorkItemRunsStore {
  readonly path: string
  private runs: WorkItemRunRecord[] | null = null
  private readonly logWarn?: (message: string) => void

  constructor(options: { path?: string; log?: { warn(message: string): void } } = {}) {
    this.path = options.path ?? join(CONFIG_DIR, RUNS_FILE_NAME)
    if (options.log) this.logWarn = message => options.log!.warn(message)
  }

  private load(): WorkItemRunRecord[] {
    if (this.runs) return this.runs
    try {
      const parsed = existsSync(this.path) ? (JSON.parse(readFileSync(this.path, 'utf-8')) as { runs?: unknown }) : {}
      this.runs = Array.isArray(parsed.runs) ? parsed.runs.filter(isRun) : []
    } catch (error) {
      this.logWarn?.(`[work-items] runs: ${this.path} not read (${error instanceof Error ? error.message : String(error)})`)
      this.runs = []
    }
    return this.runs
  }

  private save(): void {
    const runs = this.load()
    // The newest ended runs are kept; running ones always
    const ended = runs.filter(r => r.endedAt || r.gone)
    if (ended.length > RUNS_KEPT) {
      const forget = new Set(ended.slice(0, ended.length - RUNS_KEPT).map(r => r.runId))
      this.runs = runs.filter(r => !forget.has(r.runId))
    }
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      writeFileSync(tmp, `${JSON.stringify({ version: 1, runs: this.runs }, null, 2)}\n`, { mode: 0o600 })
      renameSync(tmp, this.path)
      if (process.platform !== 'win32') chmodSync(this.path, 0o600)
    } catch (error) {
      try {
        unlinkSync(tmp)
      } catch {
        // gone already
      }
      throw error
    }
  }

  all(): WorkItemRunRecord[] {
    return this.load().map(r => ({ ...r }))
  }

  get(runId: string): WorkItemRunRecord | null {
    const run = this.load().find(r => r.runId === runId)
    return run ? { ...run } : null
  }

  /** The item's newest run here (running or not). */
  latestFor(item: { workspaceId: string; organisation: string; key: string }): WorkItemRunRecord | null {
    const runs = this.load().filter(r => r.workspaceId === item.workspaceId && r.organisation === item.organisation && r.key.toUpperCase() === item.key.toUpperCase())
    const run = runs[runs.length - 1]
    return run ? { ...run } : null
  }

  /** The item's run that has not ended, if any (at most one start per item at a time on this computer). */
  activeFor(item: { workspaceId: string; organisation: string; key: string }): WorkItemRunRecord | null {
    const run = this.latestFor(item)
    return run && !run.endedAt && !run.gone ? run : null
  }

  /** The run a thread was started with, then those of the story's other tasks. */
  ofThread(runId: string): WorkItemRunRecord[] {
    return this.load().filter(r => r.runId === runId || r.leadRunId === runId).map(r => ({ ...r }))
  }

  /** Runs still syncing. */
  active(): WorkItemRunRecord[] {
    return this.load().filter(r => !r.endedAt && !r.gone).map(r => ({ ...r }))
  }

  add(...runs: WorkItemRunRecord[]): void {
    this.load().push(...runs.map(run => ({ ...run })))
    this.save()
  }

  /** Changes a run (`fn` edits it in place); returns it as it is now, or null when there is none. */
  update(runId: string, fn: (run: WorkItemRunRecord) => void): WorkItemRunRecord | null {
    const run = this.load().find(r => r.runId === runId)
    if (!run) return null
    fn(run)
    this.save()
    return { ...run }
  }

  /** A start that did not happen (the threads service refused it): forgotten, with those of the story's other tasks. */
  remove(runId: string): void {
    const runs = this.load()
    const next = runs.filter(r => r.runId !== runId && r.leadRunId !== runId)
    if (next.length === runs.length) return
    this.runs = next
    this.save()
  }
}
