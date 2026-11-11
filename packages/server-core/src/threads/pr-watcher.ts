/**
 * The PR watcher (THR-16, issue #157), after the Coding Agent's `PrWatcher.ts` ("Watching a pull
 * request" and "Merging" in its `docs/THREADS.md`).
 *
 * A repository on the person's machine sends no webhooks, so the watcher reads each open PR of a
 * thread with `gh`, while the app has the project open (its page opened it since the app started):
 * every `prPollMinutes` (2), every 10 once the PR has not changed for an hour. What it reads goes
 * on the thread's record (state, checks, review, mergeability), so the card, the Overview row and
 * the Pull requests tab follow the PR. What is new is told once, across a restart too
 * (`projects/{slug}/threads/pr-watch.json`):
 *
 * - **a failing check** and **a new review comment** of someone who can write to the repository
 *   (or a review bot) go to the thread as a message that starts "GitHub:" and says it is GitHub's
 *   data, not the person's words. With the card's **Tell the thread about failing checks and
 *   review comments** off, nothing is told and what was missed is not replayed later.
 * - **a conflict** with the base puts Resolve conflicts on the card and is said under it once.
 * - **ready** (open, not a draft, checks pass, no conflict, no changes requested) is said once.
 * - **merged**: the thread is resolved; **closed** is said.
 *
 * **Merge when ready** (the card's switch, off until the person turns it on) merges a PR once
 * `readyToMerge` says so, with the method GitHub's Merge button offers, at the head commit read;
 * a merge `gh` refuses is said once and tried again when the PR changes. With it on, a conflict
 * goes to the thread at once and a branch behind its base is merged up by the thread, each said
 * once and at most `PR_REPAIRS_PER_DAY` times a day.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { appendProjectChatEntry, getProjectThreadsPath, newThreadsId, readThreadsIndex, updateThreads } from '@nexgile/shared/threads'
import {
  PR_REPAIRS_PER_DAY,
  PR_WATCH_TICK_MS,
  behindKey,
  conflictKey,
  failedChecks,
  isPrDue,
  isPrWatched,
  prBehindRepairMessage,
  prChecksMessage,
  prConflictRepairMessage,
  prFeedback,
  prFeedbackMessage,
  prSignature,
  readyKey,
  readyToMerge,
  summarizePr,
  type PrWatchEntry,
} from '@nexgile/shared/threads/pr-watch'
import { prBaseBranch, THREAD_PR_SIGNATURE } from '@nexgile/shared/threads/pull-requests'
import type { ThreadMergeMethod, ThreadPr, ThreadPrNews, ThreadRecord } from '@nexgile/shared/threads/types'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import type { ThreadGitHub } from './github'

export const PR_WATCH_FILE = 'pr-watch.json'
export const PR_WATCH_VERSION = 1
/** Keys kept per PR. */
const SEEN_MAX = 1_000
const DAY_MS = 24 * 60 * 60_000

/** `pr-watch.json`, beside the project's `threads.json`: what was told about each thread's PR. */
export interface PrWatchFile {
  version: typeof PR_WATCH_VERSION
  threads: Record<string, PrWatchEntry>
}

/** What the watcher runs of `gh`. */
export type PrWatchGitHub = Pick<ThreadGitHub, 'prView' | 'prInlineComments' | 'viewerLogin' | 'mergeMethod' | 'prMerge'>

export interface PrWatcherHost {
  /** The projects the app has open now, each with its workspace. */
  projects(): Array<{ workspaceId: string; projectId: string }>
  resolve(workspaceId: string, projectIdOrSlug: string): LoadedProject
  /** `threads.prPollMinutes`. */
  pollMinutes(): number
  /** Where `gh` runs for a thread: its worktree, else the project's folder. */
  place(project: LoadedProject, thread: ThreadRecord): string | undefined
  /** GitHub's news to the thread, never as the person's words. False: the thread could not be told. */
  notifyThread(workspaceId: string, projectId: string, threadId: string, text: string): boolean
  /** The thread's PR was merged: it is resolved, as the coordinator would. */
  resolveThread(workspaceId: string, projectId: string, threadId: string): Promise<unknown>
  /** The thread's PR was merged or closed: a Merge it grant for it ends. */
  endMergeGrant?(thread: ThreadRecord): void
  changed(workspaceId: string, projectId: string): void
  log?: { info(message: string): void; warn(message: string): void }
  now?(): Date
}

export interface PrWatcherTimers {
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class ThreadPrWatcher {
  private timer: unknown
  /** Reads run one at a time, whether a tick or `poll` asked for them. */
  private queue: Promise<unknown> = Promise.resolve()
  /** The person's GitHub login, by host. */
  private readonly logins = new Map<string, string>()

  constructor(
    private readonly host: PrWatcherHost,
    private readonly github: PrWatchGitHub,
    private readonly timers: PrWatcherTimers = {
      setInterval: (callback, ms) => setInterval(callback, ms),
      clearInterval: handle => clearInterval(handle as ReturnType<typeof setInterval>),
    },
  ) {}

  /** Starts the ticks (once). */
  start(): void {
    if (this.timer !== undefined) return
    this.timer = this.timers.setInterval(() => { void this.tick() }, PR_WATCH_TICK_MS)
    ;(this.timer as { unref?: () => void } | undefined)?.unref?.()
  }

  stop(): void {
    if (this.timer === undefined) return
    this.timers.clearInterval(this.timer)
    this.timer = undefined
  }

  /** Reads every watched PR that is due, in the projects the app has open. */
  tick(): Promise<void> {
    return this.serialize(async () => {
      const minutes = this.host.pollMinutes()
      for (const { workspaceId, projectId } of this.host.projects()) {
        await this.watchProject(workspaceId, projectId, minutes)
      }
    })
  }

  /** Reads one thread's PR now: it was just found, or a switch on its card changed. */
  poll(workspaceId: string, projectId: string, threadId: string): Promise<void> {
    return this.serialize(() => this.watchProject(workspaceId, projectId, 0, threadId))
  }

  /** The card's **Tell the thread about failing checks and review comments** (on: no field). */
  setWatching(workspaceId: string, projectIdOrSlug: string, threadId: string, on: boolean): Promise<ThreadRecord> {
    return this.setSwitch(workspaceId, projectIdOrSlug, threadId, (pr) => {
      const next: ThreadPr = { ...pr, watch: false }
      if (on) delete next.watch
      return next
    })
  }

  /**
   * The card's **Merge when ready**: never a default, and off is no field at all. Turning it on
   * forgets the merges `gh` refused, so the next read tries again, and reads the PR now.
   */
  async setMergeWhenReady(workspaceId: string, projectIdOrSlug: string, threadId: string, on: boolean): Promise<ThreadRecord> {
    const saved = await this.setSwitch(workspaceId, projectIdOrSlug, threadId, (pr) => {
      const next: ThreadPr = { ...pr, mergeWhenReady: true }
      if (!on) delete next.mergeWhenReady
      return next
    }, (entry) => {
      if (on) entry.seen = entry.seen.filter(key => !key.startsWith('merge-failed:'))
    })
    if (on) void this.poll(workspaceId, this.host.resolve(workspaceId, projectIdOrSlug).config.id, threadId)
    return saved
  }

  private setSwitch(
    workspaceId: string,
    projectIdOrSlug: string,
    threadId: string,
    change: (pr: ThreadPr) => ThreadPr,
    entryChange?: (entry: PrWatchEntry) => void,
  ): Promise<ThreadRecord> {
    let saved: ThreadRecord | undefined
    return this.serialize(async () => {
      const project = this.host.resolve(workspaceId, projectIdOrSlug)
      const { workspaceRootPath: root, config } = project
      updateThreads(root, config.slug, threads => {
        const th = threads.find(t => t.id === threadId)
        if (!th) throw new Error(`Thread not found: ${threadId}`)
        if (!th.pr) throw new Error('This thread has no pull request.')
        th.pr = change(th.pr)
        saved = th
      })
      if (entryChange) {
        const file = this.readWatch(project)
        const entry = file.threads[threadId]
        if (entry) {
          entryChange(entry)
          this.writeWatch(project, file)
        }
      }
      this.host.changed(workspaceId, config.id)
    }).then(() => saved!)
  }

  private async watchProject(workspaceId: string, projectIdOrSlug: string, minutes: number, only?: string): Promise<void> {
    let project: LoadedProject
    try {
      project = this.host.resolve(workspaceId, projectIdOrSlug)
    } catch {
      return // deleted meanwhile
    }
    const { workspaceRootPath: root, config } = project
    // THR-23: no pull request of an archived project is watched.
    if (config.archivedAt) return
    let threads: ThreadRecord[]
    try {
      threads = readThreadsIndex(root, config.slug).threads
    } catch (error) {
      this.host.log?.warn(`[threads] ${config.slug}: PR watch could not read the threads: ${errorText(error)}`)
      return
    }
    const file = this.readWatch(project)
    const now = this.host.now?.() ?? new Date()
    let dirty = false
    // A PR no longer watched (merged, closed, resolved, another PR) is forgotten.
    for (const key of Object.keys(file.threads)) {
      const thread = threads.find(th => th.id === key)
      if (!thread || !isPrWatched(thread) || thread.pr.number !== file.threads[key]!.number) {
        delete file.threads[key]
        dirty = true
      }
    }
    for (const thread of threads) {
      if (only !== undefined && thread.id !== only) continue
      if (!isPrWatched(thread)) continue
      const entry = file.threads[thread.id]
      if (only === undefined && !isPrDue(entry, now.getTime(), minutes)) continue
      file.threads[thread.id] = await this.watchThread(workspaceId, project, thread, entry, now)
      dirty = true
    }
    if (dirty) this.writeWatch(project, file)
  }

  /** Reads one thread's PR, saves what it shows on the record, and tells what is new. */
  private async watchThread(
    workspaceId: string,
    project: LoadedProject,
    thread: ThreadRecord & { pr: ThreadPr },
    previous: PrWatchEntry | undefined,
    now: Date,
  ): Promise<PrWatchEntry> {
    const at = now.toISOString()
    const pr = thread.pr
    const projectId = project.config.id
    const entry: PrWatchEntry = { number: pr.number, seen: [], ...(previous?.number === pr.number ? previous : {}), polledAt: at }
    const seen = new Set(entry.seen)
    const cwd = this.host.place(project, thread)
    if (!cwd || !existsSync(cwd)) return entry
    try {
      const view = await this.github.prView(cwd, pr)
      const inline = await this.github.prInlineComments(cwd, pr)
      const person = await this.login(cwd, pr)
      const signature = prSignature(view, inline)
      if (signature !== entry.signature) {
        entry.signature = signature
        entry.changedAt = at
      }
      const summary = summarizePr(view, pr, at)

      if (summary.state === 'merged' || summary.state === 'closed') {
        this.host.endMergeGrant?.(thread)
        this.save(workspaceId, project, thread.id, summary)
        if (summary.state === 'merged') await this.host.resolveThread(workspaceId, projectId, thread.id)
        this.say(workspaceId, project, thread.id, summary.state, pr.number)
        return entry
      }
      this.save(workspaceId, project, thread.id, summary)

      // Failing checks and review comments, each told once; with watching off, marked as told.
      const watching = pr.watch !== false
      const freshChecks = failedChecks(view).filter(check => !seen.has(check.key))
      this.tell(workspaceId, projectId, thread.id, watching, seen, freshChecks, fresh => prChecksMessage(pr.number, fresh))
      const freshFeedback = prFeedback(view, inline, person).filter(item => !seen.has(item.key))
      this.tell(workspaceId, projectId, thread.id, watching, seen, freshFeedback, fresh => prFeedbackMessage(pr.number, fresh, THREAD_PR_SIGNATURE))

      // A conflict: under Merge when ready the thread fixes it at once; otherwise the card asks.
      const base = thread.base ? prBaseBranch(thread.base) : (view.baseRefName || 'its base branch')
      const branch = thread.branch ?? 'your branch'
      const conflict = conflictKey(view, summary)
      if (conflict) {
        const repairing = pr.mergeWhenReady === true && this.repairOnce(workspaceId, project, thread, entry, seen, conflict, now, () => {
          if (!this.host.notifyThread(workspaceId, projectId, thread.id, prConflictRepairMessage(pr.number, base, branch))) return false
          this.say(workspaceId, project, thread.id, 'repairing_conflict', pr.number)
          return true
        })
        if (!repairing && !seen.has(conflict)) this.say(workspaceId, project, thread.id, 'conflict', pr.number)
        seen.add(conflict)
      }
      const behind = behindKey(view, summary)
      if (behind && pr.mergeWhenReady === true) {
        this.repairOnce(workspaceId, project, thread, entry, seen, behind, now, () => {
          if (!this.host.notifyThread(workspaceId, projectId, thread.id, prBehindRepairMessage(pr.number, base, branch))) return false
          this.say(workspaceId, project, thread.id, 'repairing_behind', pr.number)
          return true
        })
      }

      if (await this.mergeWhenReady(workspaceId, project, thread, cwd, view, summary, entry, seen)) {
        // Read again at the next tick: the merge resolves the thread.
        delete entry.polledAt
      } else {
        const ready = readyKey(view, summary)
        if (ready && !seen.has(ready)) {
          this.say(workspaceId, project, thread.id, 'ready', pr.number)
          seen.add(ready)
        }
      }
    } catch (error) {
      this.host.log?.warn(`[threads] ${project.config.slug}: PR watch, #${pr.number} of thread ${thread.id}: ${errorText(error)}`)
    }
    entry.seen = [...seen].slice(-SEEN_MAX)
    return entry
  }

  /**
   * **Merge when ready**: merges a PR the person chose it for once it is ready to merge, with the
   * method GitHub offers, at the head it read, and says so. Asked once per head; a merge `gh`
   * refused is said once and asked again when the PR changes. True when the merge was asked for.
   */
  private async mergeWhenReady(
    workspaceId: string,
    project: LoadedProject,
    thread: ThreadRecord & { pr: ThreadPr },
    cwd: string,
    view: Parameters<typeof readyToMerge>[0],
    summary: ThreadPr,
    entry: PrWatchEntry,
    seen: Set<string>,
  ): Promise<boolean> {
    if (!thread.pr.mergeWhenReady || !readyToMerge(view, summary)) return false
    const head = view.headRefOid!
    const asked = `merge-asked:${head}`
    const failed = `merge-failed:${head}:${entry.changedAt ?? ''}`
    if (seen.has(asked) || seen.has(failed)) return false
    let method: ThreadMergeMethod
    try {
      method = await this.github.mergeMethod(cwd, thread.pr)
      await this.github.prMerge(cwd, thread.pr, { method, head })
    } catch (error) {
      this.host.log?.warn(`[threads] ${project.config.slug}: Merge when ready, #${thread.pr.number}: ${errorText(error)}`)
      seen.add(failed)
      this.say(workspaceId, project, thread.id, 'merge_failed', thread.pr.number, { detail: errorText(error) })
      return false
    }
    seen.add(asked).add(readyKey(view, summary)!)
    this.say(workspaceId, project, thread.id, 'merged_when_ready', thread.pr.number, { method })
    this.host.log?.info(`[threads] ${project.config.slug}: Merge when ready merged #${thread.pr.number} (${method})`)
    return true
  }

  /**
   * Runs `act` once for `key`, if the PR was repaired fewer than `PR_REPAIRS_PER_DAY` times in the
   * last day; past that, says once that it waits for the person. True when it was handled here.
   */
  private repairOnce(
    workspaceId: string,
    project: LoadedProject,
    thread: ThreadRecord & { pr: ThreadPr },
    entry: PrWatchEntry,
    seen: Set<string>,
    key: string,
    now: Date,
    act: () => boolean,
  ): boolean {
    if (seen.has(`repaired:${key}`) || seen.has(`repair-stopped:${key}`)) return true
    const repairs = (entry.repairs ?? []).filter(at => Date.parse(at) > now.getTime() - DAY_MS)
    if (repairs.length >= PR_REPAIRS_PER_DAY) {
      seen.add(`repair-stopped:${key}`)
      entry.repairs = repairs
      this.say(workspaceId, project, thread.id, 'repair_stopped', thread.pr.number)
      return true
    }
    if (!act()) return false
    seen.add(`repaired:${key}`)
    entry.repairs = [...repairs, now.toISOString()]
    return true
  }

  /**
   * Tells the thread what is new, in one message. With watching off, the news is marked as told
   * without telling it, so turning watching back on does not replay it. News that could not
   * reach the thread is tried again at the next read.
   */
  private tell<T extends { key: string }>(
    workspaceId: string,
    projectId: string,
    threadId: string,
    watching: boolean,
    seen: Set<string>,
    fresh: T[],
    message: (fresh: T[]) => string,
  ): void {
    if (fresh.length === 0) return
    if (watching && !this.host.notifyThread(workspaceId, projectId, threadId, message(fresh))) return
    for (const item of fresh) seen.add(item.key)
  }

  /** The PR as read, on the thread's record (the person's switches kept), when it is still that PR. */
  private save(workspaceId: string, project: LoadedProject, threadId: string, summary: ThreadPr): void {
    let changed = false
    updateThreads(project.workspaceRootPath, project.config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th?.pr || th.pr.number !== summary.number) return
      const { watch, mergeWhenReady } = th.pr
      const next: ThreadPr = { ...summary }
      delete next.watch
      delete next.mergeWhenReady
      if (watch === false) next.watch = false
      if (mergeWhenReady) next.mergeWhenReady = true
      const { at: _was, ...before } = th.pr
      const { at: _now, ...after } = next
      changed = JSON.stringify(before) !== JSON.stringify(after)
      th.pr = next
    })
    if (changed) this.host.changed(workspaceId, project.config.id)
  }

  /** A line under the thread's card: what the watcher saw (the page words it). */
  private say(workspaceId: string, project: LoadedProject, threadId: string, news: ThreadPrNews, number: number, extra: { method?: ThreadMergeMethod; detail?: string } = {}): void {
    appendProjectChatEntry(project.workspaceRootPath, project.config.slug, {
      id: newThreadsId('msg'),
      at: (this.host.now?.() ?? new Date()).toISOString(),
      kind: 'event',
      event: 'pr_watch',
      threadId,
      news,
      number,
      ...(extra.method ? { method: extra.method } : {}),
      ...(extra.detail ? { detail: extra.detail.slice(0, 500) } : {}),
    })
    this.host.changed(workspaceId, project.config.id)
  }

  private async login(cwd: string, pr: ThreadPr): Promise<string> {
    const host = new URL(pr.url).host.toLowerCase()
    const known = this.logins.get(host)
    if (known) return known
    const login = await this.github.viewerLogin(cwd, pr)
    this.logins.set(host, login)
    return login
  }

  private watchPath(project: LoadedProject): string {
    return join(getProjectThreadsPath(project.workspaceRootPath, project.config.slug), PR_WATCH_FILE)
  }

  private readWatch(project: LoadedProject): PrWatchFile {
    const path = this.watchPath(project)
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<PrWatchFile>
      if (parsed.version === PR_WATCH_VERSION && parsed.threads && typeof parsed.threads === 'object') {
        return { version: PR_WATCH_VERSION, threads: parsed.threads }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.host.log?.warn(`[threads] ${path} could not be read (${errorText(error)}); starting it again.`)
      }
    }
    return { version: PR_WATCH_VERSION, threads: {} }
  }

  private writeWatch(project: LoadedProject, file: PrWatchFile): void {
    atomicWriteFileSync(this.watchPath(project), `${JSON.stringify(file, null, 2)}\n`)
  }

  private serialize(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task, task)
    this.queue = run.catch(error => this.host.log?.warn(`[threads] PR watch: ${errorText(error)}`))
    return run
  }
}
