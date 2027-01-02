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
 * Every open PR of a thread is watched: its own and those of its other repositories (THR-13). They
 * merge in order, the other repositories' first and the thread's own last ("waits for #N to merge
 * first"), and the thread is resolved once all of them are merged. A failing check that fails on
 * the base branch too is told as "also fails on main at abc1234". A project can set its own
 * interval (Project settings, **Check pull requests every**).
 *
 * **Merge when ready** (the card's switch, off until the person turns it on) merges a PR once
 * `readyToMerge` says so, with the method GitHub's Merge button offers, at the head commit read;
 * a merge `gh` refuses is said once and tried again when the PR changes. With it on, a conflict
 * goes to the thread at once and a branch behind its base is merged up by the thread, each said
 * once and at most `PR_REPAIRS_PER_DAY` times a day.
 */

import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { mayStillMerge } from '@nexgile/shared/agent/person-rights'
import { projectPrPollMinutes } from '@nexgile/shared/threads/project-settings'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { appendProjectChatEntry, getProjectThreadsPath, newThreadsId, readThreadsIndex, updateThreads } from '@nexgile/shared/threads'
import {
  PR_REPAIRS_PER_DAY,
  PR_REVIEW_ROUNDS_PER_DAY,
  PR_WATCH_TICK_MS,
  allThreadPrsDone,
  behindKey,
  conflictKey,
  failedChecks,
  isPrDue,
  prMergeWaitsFor,
  threadPrTargets,
  watchedPrTargets,
  type BaseFailures,
  type ThreadPrTarget,
  isPassingFailure,
  MERGE_TRIES_MS,
  prBehindRepairMessage,
  prChecksMessage,
  prConflictRepairMessage,
  PR_FEEDBACK_MAX,
  prFeedback,
  prFeedbackMessage,
  prSignature,
  CHECKS_BEGIN_WITHIN_MS,
  PR_READY_NO_CHECKS,
  heldKey,
  prQueueRepairMessage,
  queueOutKey,
  readyKey,
  readyToMerge,
  summarizePr,
  type PrView,
  type PrWatchEntry,
} from '@nexgile/shared/threads/pr-watch'
import type { PrWants } from '@nexgile/shared/threads/pr-holds'
import { endedRequest, forgetEnded, laterWork, noteEnded, noteOfEnd } from '@nexgile/shared/threads/ended-requests'
import { prBaseBranch, requestHostOf, THREAD_PR_SIGNATURE } from '@nexgile/shared/threads/pull-requests'
import type { ThreadMergeMethod, ThreadPr, ThreadPrNews, ThreadRecord } from '@nexgile/shared/threads/types'
import { threadAfterRename, withRenamedPage, type RenamedRepository } from '@nexgile/shared/threads/renamed-repository'
import { stackHold } from '@nexgile/shared/threads/stacks'
import type { CodeCheck } from '@nexgile/shared/threads/code-check'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import { failedLogs } from './failed-checks'
import type { ThreadGitHub } from './github'
import { mayNotMergeItself, threadFrom } from './rules'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'

export const PR_WATCH_FILE = 'pr-watch.json'
export const PR_WATCH_VERSION = 1
/** PRQ-11: how often a description is held against the team's template when that fails. */
const TEMPLATE_TRIES = 3
/** SCN-7: why Merge when ready waits. */
const CODE_LIKE_PUBLIC = 'some of its new lines are like public code, and your organisation wants them written anew'
const CODE_NOT_COMPARED = 'its new lines were not compared with public code yet, and your organisation wants that first'
/** How often a merged PR is looked at again whose host does not say what came after it. */
const END_TRIES = 20
/** Keys kept per PR. */
const SEEN_MAX = 1_000
const DAY_MS = 24 * 60 * 60_000

/** `pr-watch.json`, beside the project's `threads.json`: what was told about each thread's PR. */
export interface PrWatchFile {
  version: typeof PR_WATCH_VERSION
  threads: Record<string, PrWatchEntry>
}

/** What the watcher runs of `gh`. */
export type PrWatchGitHub = Pick<ThreadGitHub, 'prView' | 'prInlineComments' | 'viewerLogin' | 'mergeMethod' | 'prMerge'> & Partial<Pick<ThreadGitHub, 'baseFailingChecks' | 'prJobs' | 'prJobLog'>>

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
  /** Resolves once the thread has what `notifyThread` told it. */
  turnStarted?(threadId: string): Promise<void>
  /** The thread's PR was merged: it is resolved, as the coordinator would. */
  resolveThread(workspaceId: string, projectId: string, threadId: string): Promise<unknown>
  /** PRQ-11: puts the description of a PR that the thread opened under the team's template; `base`: the branch it goes into. */
  followTemplate?(workspaceId: string, projectId: string, threadId: string, target: ThreadPrTarget, base: string | undefined): Promise<void>
  /** SCN-7: compares the new lines of a PR with public code, and keeps what was found in its text; undefined where nobody looks. */
  followCode?(workspaceId: string, projectId: string, threadId: string, target: ThreadPrTarget, at: { base?: string; head: string }): Promise<CodeCheck | undefined>
  /** As `notifyThread`, in the app's own name. */
  notifyFromApp?(workspaceId: string, projectId: string, threadId: string, text: string): boolean
  /** Looks for the PR of a thread whose lookup after its report did not come to its end. */
  lookUpPr?(workspaceId: string, projectId: string, threadId: string): Promise<void>
  /** What an idle thread has that its merged PR lacks. `unknown`: its host did not say now. */
  lookForLater?(workspaceId: string, projectId: string, threadId: string, target: ThreadPrTarget): Promise<'pushed' | 'here' | 'unknown' | undefined>
  /** PRQ-10: brings the stacks of a workstream up to date after what was read. Absent: nobody does, and a part of a stack is like any other, but that it never merges by itself before the one below. */
  keepStacks?: { isOn(): boolean; now(workspaceId: string, project: LoadedProject): Promise<void> }
  /** The thread's PR was merged or closed: a Merge it grant for it ends. True when there was one. */
  endMergeGrant?(thread: ThreadRecord): boolean | void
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

/** The reason alone: the line in the chat names the request and says that it was not merged, and the call that `gh` made says nothing to a person. */
const whyNotMerged = (text: string): string =>
  text.replace(/^(?:Pull|Merge) request \S+ was not merged: /, '').replace(/^GraphQL: (.+?)(?: \(\w+\))?$/s, '$1')

/** PRQ-10: the app pushed this commit a moment ago, and its checks did not begin: that there are none says nothing yet. */
function checksToCome(thread: ThreadRecord, view: Pick<PrView, 'headRefOid'>, summary: ThreadPr, now: Date): boolean {
  const pushed = thread.stack?.pushed
  return !!pushed && summary.checks === 'none' && pushed.commit === view.headRefOid && now.getTime() - Date.parse(pushed.at) < CHECKS_BEGIN_WITHIN_MS
}

/** What a line of news says more: how it was merged, the reason, or what a rule wants. */
interface PrNewsMore {
  method?: ThreadMergeMethod
  detail?: string
  wants?: PrWants[]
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

  /** RUN-08: reads every watched PR of the open projects now, due or not (after the cloud runner woke). */
  readAllNow(): Promise<void> {
    return this.serialize(async () => {
      for (const { workspaceId, projectId } of this.host.projects()) {
        await this.watchProject(workspaceId, projectId, 0, undefined, true)
      }
    })
  }

  /** LST-6: reads the PRs of these threads now: the platform heard that something happened to one of them. */
  readNow(changed: ReadonlyArray<{ repo: string; number: number }>): Promise<void> {
    const wanted = new Set(changed.map(({ repo, number }) => `${repo.toLowerCase()}#${number}`))
    if (wanted.size === 0) return Promise.resolve()
    return this.serialize(async () => {
      for (const { workspaceId, projectId } of this.host.projects()) {
        for (const threadId of this.threadsOf(workspaceId, projectId, wanted)) await this.watchProject(workspaceId, projectId, 0, threadId)
      }
    })
  }

  private threadsOf(workspaceId: string, projectId: string, wanted: ReadonlySet<string>): string[] {
    try {
      const { workspaceRootPath, config } = this.host.resolve(workspaceId, projectId)
      if (config.archivedAt) return []
      return readThreadsIndex(workspaceRootPath, config.slug).threads
        .filter(thread => watchedPrTargets(thread).some(({ pr }) => wanted.has(`${pr.repo.toLowerCase()}#${pr.number}`))).map(({ id }) => id)
    } catch {
      return [] // gone meanwhile, or not readable now: the next tick says so
    }
  }

  /**
   * LST (#2305): a repository got another name or place: its PRs are kept with their new addresses, and read there now. Rejects when the
   * threads of a project could not be read or written: those of the others have followed.
   */
  followRename(renamed: RenamedRepository): Promise<void> {
    return this.serialize(async () => {
      const failed: unknown[] = []
      for (const { workspaceId, projectId } of this.host.projects()) {
        try {
          const project = this.host.resolve(workspaceId, projectId)
          const followed = this.renameIn(project, renamed)
          if (followed.length > 0) this.host.changed(workspaceId, project.config.id)
          for (const threadId of followed) await this.watchProject(workspaceId, projectId, 0, threadId)
        } catch (error) {
          failed.push(error)
        }
      }
      if (failed.length > 0) throw failed[0]
    })
  }

  /** The threads of a project whose PRs are in the renamed repository, once they are kept with their new addresses. */
  private renameIn(project: LoadedProject, renamed: RenamedRepository): string[] {
    const { workspaceRootPath, config: { slug } } = project
    const followed = new Map(readThreadsIndex(workspaceRootPath, slug).threads.flatMap((thread) => {
      const next = threadAfterRename(thread, renamed)
      return next ? [[thread.id, next] as const] : []
    }))
    if (followed.size === 0) return []
    // What was told about a failed check is kept with the address of its job: the same failure is not told again
    const watch = this.readWatch(project)
    for (const [key, entry] of Object.entries(watch.threads)) {
      if (followed.has(key.split('@')[0]!)) watch.threads[key] = { ...entry, seen: entry.seen.map(one => withRenamedPage(one, renamed)) }
    }
    this.writeWatch(project, watch)
    updateThreads(workspaceRootPath, slug, threads => threads.map(thread => followed.get(thread.id) ?? thread))
    return [...followed.keys()]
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
  async setMergeWhenReady(workspaceId: string, projectIdOrSlug: string, threadId: string, on: boolean, personId?: string): Promise<ThreadRecord> {
    const saved = await this.setSwitch(workspaceId, projectIdOrSlug, threadId, (pr, thread) => {
      const refused = on && mayNotMergeItself([...threadFrom(thread), ...(personId ? [`person:${personId}`] : [])])
      if (refused) throw new Error(refused)
      const { mergeWhenReady: _was, mergeWhenReadyBy: _by, ...rest } = pr
      const next: ThreadPr = on ? { ...rest, mergeWhenReady: true, ...(personId ? { mergeWhenReadyBy: personId } : {}) } : rest
      return next
    }, (entry) => {
      if (on) entry.seen = entry.seen.filter(key => !key.startsWith('merge-failed:'))
      delete entry.mergeTriedSince
    })
    if (on) void this.poll(workspaceId, this.host.resolve(workspaceId, projectIdOrSlug).config.id, threadId)
    return saved
  }

  private setSwitch(
    workspaceId: string,
    projectIdOrSlug: string,
    threadId: string,
    change: (pr: ThreadPr, thread: ThreadRecord) => ThreadPr,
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
        th.pr = change(th.pr, th)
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

  private async watchProject(workspaceId: string, projectIdOrSlug: string, minutes: number, only?: string, force = false): Promise<void> {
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
      const missed = only === undefined && this.host.lookUpPr ? threads.filter(th => th.prLookup !== undefined && !th.resolvedAt) : []
      for (const { id } of missed) await this.host.lookUpPr!(workspaceId, config.id, id)
      if (missed.length > 0) threads = readThreadsIndex(root, config.slug).threads
    } catch (error) {
      this.host.log?.warn(`[threads] ${config.slug}: PR watch could not read the threads: ${errorText(error)}`)
      return
    }
    const file = this.readWatch(project)
    const now = this.host.now?.() ?? new Date()
    let dirty = false
    let read = false
    // A PR no longer watched (its thread is resolved or has another PR) is forgotten.
    const targetsOf = (thread: ThreadRecord) => thread.resolvedAt ? [] : threadPrTargets(thread)
    const live = new Map(threads.flatMap(thread => targetsOf(thread).map(target => [target.key, target.pr.number] as const)))
    for (const key of Object.keys(file.threads)) {
      if (live.get(key) !== file.threads[key]!.number) {
        delete file.threads[key]
        dirty = true
      }
    }
    // THR-16: the project's own interval, else the app's.
    const every = minutes > 0 ? projectPrPollMinutes(config, minutes) : minutes
    for (const thread of threads) {
      if (only !== undefined && thread.id !== only) continue
      const open = new Set(watchedPrTargets(thread).map(target => target.key))
      for (const target of targetsOf(thread)) {
        const entry = file.threads[target.key]
        // One the thread's own report read as merged or closed first (it merged it itself, on Merge it):
        // its end is still to be said here, once, and a merged one still resolves the thread. Asked for by its name it is read, as it may be open again.
        if (!open.has(target.key) && only === undefined && (!entry || entry.ended)) continue
        if (only === undefined && !force && !isPrDue(entry, now.getTime(), every)) continue
        // Read again: a PR read just before may have resolved it or changed what its others wait for.
        const fresh = readThreadsIndex(root, config.slug).threads.find(th => th.id === thread.id)
        if (!fresh || fresh.resolvedAt) break
        // kept after each one: the next may take long to read, and what was told must not be told again after a restart
        const keep = (next: PrWatchEntry) => {
          file.threads[target.key] = next
          this.writeWatch(project, file)
        }
        keep(await this.watchThread(workspaceId, project, fresh, target, entry, now, keep))
        dirty = false
        read = true
      }
    }
    if (dirty) this.writeWatch(project, file)
    if (read && threads.some(th => th.stack)) await this.host.keepStacks?.now(workspaceId, project)
  }

  /** Reads one of a thread's PRs, saves what it shows on the record, and tells what is new. */
  private async watchThread(
    workspaceId: string,
    project: LoadedProject,
    thread: ThreadRecord,
    target: ThreadPrTarget,
    previous: PrWatchEntry | undefined,
    now: Date,
    keep: (entry: PrWatchEntry) => void,
  ): Promise<PrWatchEntry> {
    const at = now.toISOString()
    const pr = target.pr
    const projectId = project.config.id
    const entry: PrWatchEntry = previous?.number === pr.number ? { ...previous, polledAt: at } : { number: pr.number, seen: [], templateTries: 0, polledAt: at }
    const seen = new Set(entry.seen)
    const cwd = target.folder
      ? (target.worktree && existsSync(target.worktree) ? target.worktree : target.folder)
      : this.host.place(project, thread)
    if (!cwd || !existsSync(cwd)) return entry
    // An other repository's PR: the thread is told which, and where it works on it.
    const where = (text: string) => target.folder
      ? `${text}\n\nThis pull request is for ${target.folder}${target.worktree ? `; work on it in ${target.worktree}` : ''}.`
      : text
    const say = (news: ThreadPrNews, extra: PrNewsMore = {}) =>
      this.say(workspaceId, project, thread.id, news, pr.number, { ...extra, ...(target.folder ? { folder: target.folder } : {}) })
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
        // It merged it itself then, as the person asked with Merge it
        const isItsOwn = !target.folder && this.host.endMergeGrant?.(thread) === true
        const saved = this.save(workspaceId, project, thread.id, target, summary) ?? thread
        const ended = { ...entry, ended: true as const }
        // The same news a second time, or late: the thread may be open again by now, with other work
        if (endedRequest(saved, pr.url)?.said === summary.state) return ended
        const note = (change: Parameters<typeof noteEnded>[2]) => this.noteEnd(project, thread.id, pr.url, change)
        // While it works it stays open: after its turn the runner looks whether there is work that the request lacks (`afterEnds`)
        const isWorking = !!saved.running && !saved.stack
        if (summary.state === 'merged') {
          // What its last turn pushed after the merge is in no PR: looked for before anything is said
          const later = isWorking ? undefined : await this.host.lookForLater?.(workspaceId, projectId, thread.id, target)
          const tries = (entry.endTries ?? 0) + 1
          if (later === 'unknown' && tries < END_TRIES) return { ...entry, endTries: tries }
          // Resolved once every one of its PRs is merged; until then the others are still watched.
          const isLast = allThreadPrsDone(saved)
          if (isLast && isWorking && isItsOwn) {
            note({ resolves: true })
            return ended
          }
          note({ said: 'merged', ...(isLast && isWorking ? { resolves: true as const } : {}) })
          if (!isLast) {
            say('merged_waiting')
          } else if (isWorking || later || laterWork(saved)) {
            say('merged_goes_on')
          } else {
            await this.host.resolveThread(workspaceId, projectId, thread.id)
            say('merged')
          }
        } else {
          note({ said: 'closed' })
          say('closed')
        }
        if (isWorking && !endedRequest(saved, pr.url)?.told && this.host.notifyFromApp?.(workspaceId, projectId, thread.id, noteOfEnd(project.config, saved, summary, { isWorking }))) note({ told: true })
        return ended
      }
      // Open again on its host: its next end is news
      delete entry.ended
      if (endedRequest(thread, pr.url)) this.noteEnd(project, thread.id, pr.url, undefined)
      // once for each PR, the first time that it is seen; one that a person changes later stays as they wrote it
      const tries = entry.templateTries
      if (tries !== undefined) {
        try {
          await this.host.followTemplate?.(workspaceId, projectId, thread.id, target, view.baseRefName)
          delete entry.templateTries
        } catch (error) {
          this.host.log?.warn(`[threads] ${project.config.slug}: the description of #${pr.number} was not put under the team's template: ${errorText(error)}`)
          if (tries + 1 < TEMPLATE_TRIES) entry.templateTries = tries + 1
          else delete entry.templateTries
        }
      }
      const saved = this.save(workspaceId, project, thread.id, target, summary) ?? thread

      // SCN-7: at each new commit; one that is held is looked at again, because the organisation may allow it meanwhile
      const head = view.headRefOid
      if (head && (entry.codeSeen !== head || entry.codeHeld)) {
        try {
          const checked = await this.host.followCode?.(workspaceId, projectId, thread.id, target, { ...(view.baseRefName ? { base: view.baseRefName } : {}), head })
          if (checked && !checked.isOpen) entry.codeSeen = head
          delete entry.codeHeld
          if (checked?.refusal) {
            entry.codeHeld = checked.isOpen ? CODE_NOT_COMPARED : CODE_LIKE_PUBLIC
            if (!checked.isOpen && !seen.has(`code:${head}`)) {
              this.tell(workspaceId, projectId, thread.id, pr.watch !== false, seen, [{ key: `code:${head}` }], () => where(checked.refusal!), 'app')
              await this.host.turnStarted?.(thread.id)
              keep({ ...entry, seen: [...seen].slice(-SEEN_MAX) })
            }
          }
        } catch (error) {
          this.host.log?.warn(`[threads] ${project.config.slug}: the new lines of #${pr.number} were not compared with public code: ${errorText(error)}`)
        }
      }

      // Failing checks and review comments, each told once; with watching off, marked as told.
      const watching = pr.watch !== false
      const freshChecks = failedChecks(view).filter(check => !seen.has(check.key))
      const onBase = watching && freshChecks.length > 0 ? await this.baseFailures(cwd, pr, view.baseRefName, project) : undefined
      // PRQ-8: `gh` reads the logs of GitHub's jobs for the thread; those of the other hosts come with the message
      const logs = watching && freshChecks.length > 0 && requestHostOf(pr.url)
        ? await failedLogs(this.github, { cwd, pr }, { warn: text => this.host.log?.warn(`[threads] ${project.config.slug}: the logs of #${pr.number} could not be read: ${text}`) })
        : ''
      this.tell(workspaceId, projectId, thread.id, watching, seen, freshChecks, fresh => where(prChecksMessage(pr.number, fresh, onBase, requestHostOf(pr.url), logs)))
      // LST-1: what the automatic review finds past its rounds of a day stays on the PR for a person
      const rounds = (entry.reviewRounds ?? []).filter(at => Date.parse(at) > now.getTime() - DAY_MS)
      const freshFeedback = prFeedback(view, inline, person).filter(({ key, ofReview }) => {
        if (seen.has(key)) return false
        if (!ofReview || rounds.length < PR_REVIEW_ROUNDS_PER_DAY) return true
        seen.add(key)
        return false
      })
      const host = requestHostOf(pr.url)
      // `gh` reads the rest of a long list; at another host it comes with the next look
      const told = host && watching ? freshFeedback.slice(0, PR_FEEDBACK_MAX) : freshFeedback
      this.tell(workspaceId, projectId, thread.id, watching, seen, told, () => where(prFeedbackMessage(pr.number, freshFeedback, THREAD_PR_SIGNATURE, host)))
      if (watching && freshFeedback.some(({ key, ofReview }) => ofReview && seen.has(key))) entry.reviewRounds = [...rounds, now.toISOString()]

      if (freshChecks.length + freshFeedback.length > 0) {
        await this.host.turnStarted?.(thread.id)
        keep({ ...entry, seen: [...seen].slice(-SEEN_MAX) })
      }

      // A conflict: under Merge when ready the thread fixes it at once; otherwise the card asks.
      // Merge when ready is the thread's own PR card switch, for every one of its PRs.
      const mergeWhenReadyOn = (saved.pr ?? thread.pr)?.mergeWhenReady === true
      // PRQ-10: what a part of a stack lacks of the one below is brought to it as the stack says, and it is not ready before that one is merged
      const hold = target.folder ? undefined : stackHold(saved, readThreadsIndex(project.workspaceRootPath, project.config.slug).threads)
      const isHeld = !!hold && hold.why !== 'elsewhere'
      const isKept = isHeld && !!this.host.keepStacks?.isOn()
      const base = target.base ? prBaseBranch(target.base) : (view.baseRefName || 'its base branch')
      const branch = target.branch ?? 'your branch'
      const conflict = conflictKey(view, summary)
      if (conflict && !isKept) {
        const repairing = mergeWhenReadyOn && this.repairOnce(entry, seen, conflict, now, () => say('repair_stopped'), () => {
          if (!this.host.notifyThread(workspaceId, projectId, thread.id, where(prConflictRepairMessage(pr.number, base, branch, requestHostOf(pr.url))))) return false
          say('repairing_conflict')
          return true
        })
        if (!repairing && !seen.has(conflict)) say('conflict')
        seen.add(conflict)
      }
      const behind = behindKey(view, summary)
      if (behind && mergeWhenReadyOn && !isKept) {
        this.repairOnce(entry, seen, behind, now, () => say('repair_stopped'), () => {
          if (!this.host.notifyThread(workspaceId, projectId, thread.id, where(prBehindRepairMessage(pr.number, base, branch, requestHostOf(pr.url))))) return false
          say('repairing_behind')
          return true
        })
      }

      // #2305: the merge queue threw it out. Of what is in it the thread hears under Merge when ready; the rest is for a person
      const out = queueOutKey(view, summary)
      // a new commit takes it out as well: that one is put in by itself when it is ready
      const isOfBefore = !!entry.queuedHead && entry.queuedHead !== head
      if (summary.queue && head) entry.queuedHead = head
      if (out && isOfBefore) seen.add(out)
      if (out && !seen.has(out)) {
        const why = view.queue!.out!.why
        const isItsWork = why === 'checks' || why === 'conflict'
        const repairing = isItsWork && mergeWhenReadyOn && !isKept && this.repairOnce(entry, seen, out, now, () => say('left_queue', { detail: why }), () => {
          if (!this.host.notifyThread(workspaceId, projectId, thread.id, where(prQueueRepairMessage(pr.number, base, branch, why, requestHostOf(pr.url))))) return false
          say('repairing_queue', { detail: why })
          return true
        })
        if (!repairing) say('left_queue', { detail: why })
        seen.add(out)
        // it is not put in again as it was
        if (head) seen.add(`merge-asked:${head}`)
      }
      // #2305: everything is there but what a rule wants. Whoever turned Merge when ready on would wait without a word
      const held = mergeWhenReadyOn && !isKept && !isHeld ? heldKey(view, summary, now.getTime() - Date.parse(entry.changedAt ?? at)) : undefined
      if (held && !seen.has(held)) {
        seen.add(held)
        say('merge_held', { wants: summary.wants })
      }

      if (isKept || (hold && mergeWhenReadyOn && isHeld) || checksToCome(saved, view, summary, now)) {
        // its turn comes: the stack is looked at after each read. Where nobody does that, whoever turned Merge when ready on reads it once
        const waitsFor = !isKept && hold?.why === 'below' ? hold.below.pr?.number : undefined
        if (waitsFor && readyToMerge(view, summary) && !seen.has(`merge-waits:${head}:${waitsFor}`)) {
          seen.add(`merge-waits:${head}:${waitsFor}`)
          say('merge_waits', { detail: `#${waitsFor}` })
        }
      } else if (entry.codeHeld) {
        // SCN-7: it is not ready: Merge when ready waits, and a person who turned it on reads why once for each commit
        if (mergeWhenReadyOn && readyToMerge(view, summary) && !seen.has(`code-wait:${head}`)) {
          say('merge_failed', { detail: entry.codeHeld })
          seen.add(`code-wait:${head}`)
        }
      } else if (mergeWhenReadyOn && await this.mergeWhenReady(saved, target, cwd, view, summary, entry, seen, say, project, now)) {
        // Read again at the next tick: the merge resolves the thread. Of a stack at once: the next part goes on from there.
        delete entry.polledAt
        if (saved.stack) void this.poll(workspaceId, projectId, thread.id)
      } else {
        const ready = readyKey(view, summary)
        // while it is still to be merged by itself, nobody has to merge it
        if (ready && !seen.has(ready) && !summary.queue && !(mergeWhenReadyOn && entry.mergeTriedSince)) {
          say('ready', summary.checks === 'none' ? { detail: PR_READY_NO_CHECKS } : {})
          seen.add(ready)
        }
      }
    } catch (error) {
      this.host.log?.warn(`[threads] ${project.config.slug}: PR watch, #${pr.number} of thread ${thread.id}: ${errorText(error)}`)
    }
    entry.seen = [...seen].slice(-SEEN_MAX)
    return entry
  }

  /** THR-16: what fails on the PR's base branch too, when `gh` can tell; undefined otherwise. */
  private async baseFailures(cwd: string, pr: ThreadPr, baseRefName: string | undefined, project: LoadedProject): Promise<BaseFailures | undefined> {
    if (!baseRefName || !this.github.baseFailingChecks) return undefined
    try {
      const failures = await this.github.baseFailingChecks(cwd, pr, baseRefName)
      return failures.sha && failures.names.length ? failures : undefined
    } catch (error) {
      this.host.log?.info(`[threads] ${project.config.slug}: the checks of ${baseRefName} could not be read: ${errorText(error)}`)
      return undefined
    }
  }

  /**
   * **Merge when ready**: merges a PR the person chose it for once it is ready to merge, with the
   * method GitHub offers, at the head it read, and says so. A PR that waits for one earlier in the
   * thread's merge order (its other repositories' first) says so once and merges after it. Asked
   * once per head; a merge `gh` refused is said once and asked again when the PR changes. True
   * when the merge was asked for. Where the branch has a merge queue it is put in there.
   */
  private async mergeWhenReady(
    thread: ThreadRecord,
    target: ThreadPrTarget,
    cwd: string,
    view: Parameters<typeof readyToMerge>[0],
    summary: ThreadPr,
    entry: PrWatchEntry,
    seen: Set<string>,
    say: (news: ThreadPrNews, extra?: PrNewsMore) => void,
    project: LoadedProject,
    now: Date,
  ): Promise<boolean> {
    if (!readyToMerge(view, summary)) return false
    const head = view.headRefOid!
    const waits = prMergeWaitsFor(thread, target.key)
    if (waits) {
      const key = `merge-waits:${head}:${waits.pr.number}`
      if (!seen.has(key)) {
        seen.add(key)
        say('merge_waits', { detail: `#${waits.pr.number}${waits.folder ? ` (${basename(waits.folder)})` : ''}` })
      }
      // Ready is said once it merges, not while it waits.
      seen.add(readyKey(view, summary)!)
      return false
    }
    const asked = `merge-asked:${head}`
    const failed = `merge-failed:${head}:${entry.changedAt ?? ''}`
    if (seen.has(asked) || seen.has(failed)) return false
    // CTL-3: whoever turned it on may merge at the moment it merges; while nobody knows, the next read asks again
    const may = await mayStillMerge(thread.pr?.mergeWhenReadyBy)
    if (may === 'later') return false
    let method: ThreadMergeMethod
    let isQueued: boolean
    try {
      if (may === 'no') noteRefusedWork({ by: 'right', what: 'merge', ...(thread.sessionId && { sessionId: thread.sessionId }), ...(thread.pr?.mergeWhenReadyBy && { from: [`person:${thread.pr.mergeWhenReadyBy}`] }) })
      if (may === 'no') throw new Error('Whoever turned on Merge when ready does not have the right to merge here, or has left. Somebody who may merge can turn it on again.')
      // CTL-6: a set of rules that came after somebody turned it on
      const refused = mayNotMergeItself([...threadFrom(thread), ...(thread.pr?.mergeWhenReadyBy ? [`person:${thread.pr.mergeWhenReadyBy}`] : [])])
      if (refused) throw new Error(refused)
      method = await this.github.mergeMethod(cwd, target.pr)
      isQueued = (await this.github.prMerge(cwd, target.pr, { method, head, ...(thread.pr?.mergeWhenReadyBy ? { for: [thread.pr.mergeWhenReadyBy] } : {}) })) === 'queued'
    } catch (error) {
      this.host.log?.warn(`[threads] ${project.config.slug}: Merge when ready, #${target.pr.number}: ${errorText(error)}`)
      // The host has no time now, or is not there: the next reads try again, and nobody has to do anything
      if (isPassingFailure(error)) {
        if (entry.mergeTriedSince?.head !== head) entry.mergeTriedSince = { head, at: now.toISOString() }
        if (now.getTime() - Date.parse(entry.mergeTriedSince.at) < MERGE_TRIES_MS) return false
      }
      delete entry.mergeTriedSince
      seen.add(failed)
      say('merge_failed', { detail: whyNotMerged(errorText(error)) })
      return false
    }
    delete entry.mergeTriedSince
    seen.add(asked).add(readyKey(view, summary)!)
    if (isQueued) say('queued')
    else say('merged_when_ready', { method })
    this.host.log?.info(`[threads] ${project.config.slug}: Merge when ready ${isQueued ? 'put' : 'merged'} #${target.pr.number} ${isQueued ? 'into the merge queue' : `(${method})`}`)
    return true
  }

  /**
   * Runs `act` once for `key`, if the PR was repaired fewer than `PR_REPAIRS_PER_DAY` times in the
   * last day; past that, says once (`stopped`) that it waits for the person. True when it was handled here.
   */
  private repairOnce(
    entry: PrWatchEntry,
    seen: Set<string>,
    key: string,
    now: Date,
    stopped: () => void,
    act: () => boolean,
  ): boolean {
    if (seen.has(`repaired:${key}`) || seen.has(`repair-stopped:${key}`)) return true
    const repairs = (entry.repairs ?? []).filter(at => Date.parse(at) > now.getTime() - DAY_MS)
    if (repairs.length >= PR_REPAIRS_PER_DAY) {
      seen.add(`repair-stopped:${key}`)
      entry.repairs = repairs
      stopped()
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
    from: 'host' | 'app' = 'host',
  ): void {
    if (fresh.length === 0) return
    const notify = (from === 'app' && this.host.notifyFromApp) || this.host.notifyThread
    if (watching && !notify.call(this.host, workspaceId, projectId, threadId, message(fresh))) return
    for (const item of fresh) seen.add(item.key)
  }

  /**
   * The PR as read, on the thread's record (its own `pr`, or its other repository's), the person's
   * switches kept, when it is still that PR. Returns the thread as saved.
   */
  /** Keeps on the thread what is known of the end of one of its PRs; `undefined`: it is open again. */
  private noteEnd(project: LoadedProject, threadId: string, url: string, change: Parameters<typeof noteEnded>[2] | undefined): void {
    updateThreads(project.workspaceRootPath, project.config.slug, threads => {
      const th = threads.find(one => one.id === threadId)
      if (!th) return
      if (change) noteEnded(th, url, change)
      else forgetEnded(th, url)
    })
  }

  private save(workspaceId: string, project: LoadedProject, threadId: string, target: ThreadPrTarget, summary: ThreadPr): ThreadRecord | undefined {
    let changed = false
    let saved: ThreadRecord | undefined
    updateThreads(project.workspaceRootPath, project.config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th) return
      saved = th
      const repo = target.folder ? th.repos?.find(r => r.folder === target.folder) : undefined
      const current = target.folder ? repo?.pr : th.pr
      if (!current || current.number !== summary.number) return
      const { watch, mergeWhenReady, mergeWhenReadyBy } = current
      const next: ThreadPr = { ...summary }
      delete next.watch
      delete next.mergeWhenReady
      delete next.mergeWhenReadyBy
      if (watch === false) next.watch = false
      if (mergeWhenReady) next.mergeWhenReady = true
      if (mergeWhenReady && mergeWhenReadyBy) next.mergeWhenReadyBy = mergeWhenReadyBy
      const { at: _was, ...before } = current
      const { at: _now, ...after } = next
      changed = JSON.stringify(before) !== JSON.stringify(after)
      if (repo) repo.pr = next
      else th.pr = next
    })
    if (changed) this.host.changed(workspaceId, project.config.id)
    return saved
  }

  /** A line under the thread's card: what the watcher saw (the page words it). */
  private say(workspaceId: string, project: LoadedProject, threadId: string, news: ThreadPrNews, number: number, extra: PrNewsMore & { folder?: string } = {}): void {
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
      ...(extra.wants ? { wants: extra.wants } : {}),
      // THR-16: one of its other repositories' PRs.
      ...(extra.folder ? { folder: extra.folder } : {}),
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
