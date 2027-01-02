/**
 * THR-20 (issue #161): runs a project's scheduled tasks on a GitHub event, after the Coding Agent's
 * `GitHubEventWatcher.ts` ("Runs on a GitHub event").
 *
 * A repository on the person's machine sends no webhooks, so while the app has the project open
 * the watcher reads the repository of the project's folder with `gh api` (the login the person
 * gave `gh`), at the project's PR interval (Project settings, **Check pull requests every**), for
 * each of the project's scheduled tasks that is On and has a GitHub event trigger:
 *
 * - **Only what is new.** The first read of a trigger that gets an answer takes note of what is
 *   there; only what happens from when the trigger was saved on counts. What was handled is kept by key in
 *   `projects/{slug}/threads/github-events.json`, so a restart never starts a run twice.
 * - **Filters** must all match; what they leave out is handled and starts nothing. Before that, a filter that names the main branch
 *   asks whether it is still called so: else a task "at a push to `master`" would never start again once that is `main`.
 * - **Write access** (the trigger's default): an event by someone who cannot write to the
 *   repository starts nothing, and the task's history says "Skipped: no write access".
 * - **Not its own work.** A pull request one of the project's threads opened (or any from a
 *   thread branch), and a push or a workflow run on a thread branch, start nothing: a run that
 *   pushes never starts a run of its own.
 * - **A few at a time.** At most `EVENTS_PER_READ` runs per task per read, oldest first; the rest
 *   are taken by the next reads.
 *
 * Each run is one run of the task (`runScheduledTask`, trigger `github`): a thread titled with the
 * task's name and the event, with the event in its first message as GitHub's data.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { getProjectThreadsPath } from '@nexgile/shared/threads'
import {
  filterOfRenamedBranch,
  filtersMatch,
  isOwnPull,
  isPullKind,
  onThreadBranch,
  parsePulls,
  parsePushes,
  parseReleases,
  parseWorkflowRuns,
  pullEvents,
  runEventOf,
  snapshotOf,
  type GitHubEvent,
  type GitHubEventKind,
  type GitHubPull,
  type GitHubTrigger,
  type OwnPulls,
  type PullSnapshot,
  type ScheduleRunEvent,
} from '@nexgile/shared/threads/github-events'
import { ownBranchesOf } from '@nexgile/shared/threads/worktrees'
import { PR_WATCH_TICK_MS } from '@nexgile/shared/threads/pr-watch'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import { runCommand, type CommandRunner } from './github'
import { GitHubWriters } from './github-writers'

export const GITHUB_EVENTS_FILE = 'github-events.json'
export const GITHUB_EVENTS_VERSION = 1
/** Events one read of one task handles at most. */
export const EVENTS_PER_READ = 5
/** Items one read asks GitHub for, newest first. */
export const GITHUB_EVENTS_PAGE = 50
/** Event keys kept per task. */
const SEEN_MAX = 1_000
const READ_MS = 60_000

/** What the watcher keeps of one task's trigger. */
export interface GitHubEventWatchTask {
  /** The event, folder and save it was for: another of any of them starts again from then. */
  trigger: string
  polledAt?: string
  /** No read had an answer yet: what it finds first is what was there before. */
  unread?: true
  /** The events it handled. */
  seen: string[]
  /** Each pull request's head commit and draft state at the last read (updated, converted to draft). */
  pulls?: PullSnapshot
}

/** `github-events.json`, beside the project's `threads.json`. */
export interface GitHubEventWatchFile {
  version: typeof GITHUB_EVENTS_VERSION
  tasks: Record<string, GitHubEventWatchTask>
}

/** A project's scheduled task, as far as its GitHub trigger goes. */
export interface GitHubTriggerTask {
  id: string
  name: string
  enabled: boolean
  githubTrigger?: GitHubTrigger
  githubTriggerSince?: string
}

/** The reads one trigger makes; a test fakes them. */
export interface GitHubEventReader {
  pulls(cwd: string): Promise<GitHubPull[]>
  workflowRuns(cwd: string): Promise<GitHubEvent[]>
  pushes(cwd: string): Promise<GitHubEvent[]>
  releases(cwd: string): Promise<GitHubEvent[]>
  /** Whether GitHub says that somebody may only read there. */
  mayOnlyRead(cwd: string, login: string): Promise<boolean>
}

export interface GitHubEventWatcherHost {
  /** The projects the app has open now, each with its workspace. */
  projects(): Array<{ workspaceId: string; projectId: string }>
  resolve(workspaceId: string, projectIdOrSlug: string): LoadedProject
  /** The project's scheduled tasks (automations.json). */
  tasks(project: LoadedProject): GitHubTriggerTask[]
  /** Minutes between two reads of a task (the project's PR interval). */
  pollMinutes(project: LoadedProject): number
  /** Where `gh` reads the repository: the project's folder, or nothing (no folder). */
  folder(project: LoadedProject): string | undefined
  /** The project's threads, for their own pull requests. */
  threads(project: LoadedProject): ThreadRecord[]
  /** Whether the project runs threads now (Threads on, not paused or archived). */
  active(project: LoadedProject): boolean
  /** One run of the task for the event. */
  run(workspaceId: string, taskId: string, event: GitHubEvent): Promise<unknown>
  /**
   * LST (#2305): the main branch of the repository, when it got another name at GitHub and `isNamed` says that somebody means the earlier one.
   * The tasks that name it are kept with the new one by then. Null: it has the name that the clone knows, or GitHub does not answer.
   */
  renamedMainBranch?(cwd: string, isNamed: (branch: string) => boolean): Promise<{ was: string; now: string } | null>
  /** A history line for an event that starts nothing (no write access). */
  note(project: LoadedProject, taskId: string, entry: { skipped: string; event: ScheduleRunEvent }): Promise<void>
  log?: { info(message: string): void; warn(message: string): void }
  now?(): Date
}

export interface GitHubEventWatcherTimers {
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** `gh api <path>` in `cwd`, as JSON. */
export async function ghApi(run: CommandRunner, binary: string, cwd: string, apiPath: string): Promise<unknown> {
  const result = await run(binary, ['api', '-H', 'Accept: application/vnd.github+json', apiPath], { cwd, timeoutMs: READ_MS })
  const what = apiPath.split('?')[0]
  if (result.missing) throw new Error('The GitHub CLI (gh) is not installed')
  if (result.code !== 0) throw new Error(`Could not read ${what}: ${(result.stderr || result.stdout).trim().split('\n')[0] ?? ''}`)
  try {
    return JSON.parse(result.stdout)
  } catch {
    throw new Error(`GitHub's answer for ${what} was not JSON`)
  }
}

/** The reads, with the `gh` the person signed in. */
export function githubEventReader(run: CommandRunner = runCommand, binary = 'gh'): GitHubEventReader {
  const page = `per_page=${GITHUB_EVENTS_PAGE}`
  const writers = new GitHubWriters(run, binary)
  return {
    mayOnlyRead: (cwd, login) => writers.mayOnlyRead(cwd, { repository: '{owner}/{repo}' }, login),
    pulls: async cwd => parsePulls(await ghApi(run, binary, cwd, `repos/{owner}/{repo}/pulls?state=all&sort=updated&direction=desc&${page}`)),
    workflowRuns: async cwd => parseWorkflowRuns(await ghApi(run, binary, cwd, `repos/{owner}/{repo}/actions/runs?status=completed&${page}`)),
    pushes: async cwd => parsePushes(await ghApi(run, binary, cwd, `repos/{owner}/{repo}/activity?${page}`)),
    releases: async cwd => parseReleases(await ghApi(run, binary, cwd, `repos/{owner}/{repo}/releases?${page}`)),
  }
}

/** The project's own pull requests and branches: what its threads opened or pushed starts nothing. */
function ownPulls(threads: readonly ThreadRecord[]): OwnPulls {
  const urls = new Set<string>()
  for (const thread of threads) {
    if (thread.pr?.url) urls.add(thread.pr.url)
    for (const repo of thread.repos ?? []) if (repo.pr?.url) urls.add(repo.pr.url)
  }
  return { urls, branches: ownBranchesOf(threads) }
}

/** `time` to the whole second, as GitHub dates what happens: a save's own second counts. */
function wholeSecond(time: string): number {
  return Math.floor(Date.parse(time) / 1000) * 1000
}

const SNAPSHOT_KINDS: ReadonlySet<GitHubEventKind> = new Set(['pr_updated', 'pr_draft'])

export class GitHubEventWatcher {
  private timer: unknown
  /** Reads run one at a time. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly host: GitHubEventWatcherHost,
    private readonly reader: GitHubEventReader = githubEventReader(),
    private readonly timers: GitHubEventWatcherTimers = {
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

  /** Reads every trigger that is due, in the projects the app has open. */
  tick(): Promise<void> {
    return this.serialize(async () => {
      for (const { workspaceId, projectId } of this.host.projects()) {
        try {
          await this.watchProject(workspaceId, projectId)
        } catch (error) {
          this.host.log?.warn(`[threads] GitHub events of ${projectId}: ${errorText(error)}`)
        }
      }
    })
  }

  private now(): Date {
    return this.host.now?.() ?? new Date()
  }

  private async watchProject(workspaceId: string, projectId: string): Promise<void> {
    const project = this.host.resolve(workspaceId, projectId)
    const file = this.readWatch(project)
    let dirty = false
    const tasks = this.host.active(project) ? this.host.tasks(project).filter(task => task.enabled && task.githubTrigger) : []
    // Off, or no trigger: forget it, so on again counts from then.
    for (const taskId of Object.keys(file.tasks)) {
      if (!tasks.some(task => task.id === taskId)) {
        delete file.tasks[taskId]
        dirty = true
      }
    }
    const cwd = this.host.folder(project)
    if (tasks.length === 0 || !cwd) {
      if (dirty) this.writeWatch(project, file)
      return
    }
    const minutes = this.host.pollMinutes(project)
    const now = this.now()
    let own: OwnPulls | undefined
    for (const task of tasks) {
      const trigger = task.githubTrigger!
      const identity = `${trigger.event}|${cwd}|${task.githubTriggerSince ?? ''}`
      let state = file.tasks[task.id]
      if (state?.trigger === identity && state.polledAt && now.getTime() - Date.parse(state.polledAt) < minutes * 60_000) continue
      // the read of a task before this one may have found another name for the branch that it waits for
      const asItIs = this.host.tasks(project).find(other => other.id === task.id && other.enabled && other.githubTrigger)
      if (!asItIs) continue
      own ??= ownPulls(this.host.threads(project))
      if (!state || state.trigger !== identity) {
        state = { trigger: identity, unread: true, seen: [] }
        file.tasks[task.id] = state
      }
      state.polledAt = now.toISOString()
      dirty = true
      await this.watchTask(workspaceId, project, asItIs, cwd, state, file, own)
    }
    if (dirty) this.writeWatch(project, file)
  }

  private readEvents(kind: GitHubEventKind, cwd: string): Promise<GitHubEvent[]> {
    if (kind === 'ci_finished') return this.reader.workflowRuns(cwd)
    if (kind === 'push') return this.reader.pushes(cwd)
    return this.reader.releases(cwd)
  }

  /**
   * One read of one task's trigger. On the first one with an answer (`unread`) what is there is taken note of,
   * and only what GitHub dates from the trigger's save on counts; a pull request's change against
   * the last read (updated, converted to draft) has no time of its own, so its first read only
   * takes note.
   */
  private async watchTask(
    workspaceId: string,
    project: LoadedProject,
    task: GitHubTriggerTask,
    cwd: string,
    state: GitHubEventWatchTask,
    file: GitHubEventWatchFile,
    own: OwnPulls,
  ): Promise<void> {
    const trigger = task.githubTrigger!
    const first = state.unread === true
    const now = this.now()
    let events: GitHubEvent[]
    let pulls: GitHubPull[] | undefined
    try {
      if (isPullKind(trigger.event)) {
        pulls = await this.reader.pulls(cwd)
        events = pullEvents(trigger.event, pulls, first ? undefined : state.pulls, own, now)
      } else {
        events = (await this.readEvents(trigger.event, cwd)).filter(event => !onThreadBranch(event, own))
      }
    } catch (error) {
      this.host.log?.warn(`[threads] ${project.config.slug}: ${task.name}'s GitHub trigger could not read ${cwd}: ${errorText(error)}`)
      return
    }
    delete state.unread
    const markSeen = (key: string) => {
      state.seen = [...state.seen.filter(other => other !== key), key].slice(-SEEN_MAX)
    }
    const previous = state.pulls ?? {}
    if (pulls) state.pulls = snapshotOf(pulls.filter(pull => !isOwnPull(pull, own)))
    if (first) {
      // What came before the trigger was saved on is only taken note of. Something may be younger than this read, which took
      // its time, and a clock here may be behind GitHub's: that is new.
      const since = task.githubTriggerSince ? wholeSecond(task.githubTriggerSince) : now.getTime()
      for (const event of events) {
        if (SNAPSHOT_KINDS.has(trigger.event) || !(Date.parse(event.at) >= since)) markSeen(event.key)
      }
    }
    const seen = new Set(state.seen)
    const fresh = events
      .filter(event => !seen.has(event.key))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.key.localeCompare(b.key))
    // Those its filters leave out are handled too: nothing to run, nothing to tell.
    const filters = fresh.every(event => filtersMatch(trigger.filters, event)) ? trigger.filters : await this.filtersNow(trigger.filters, cwd)
    const matching = fresh.filter(event => filtersMatch(filters, event))
    for (const event of fresh) if (!matching.includes(event)) markSeen(event.key)
    const batch = matching.slice(0, EVENTS_PER_READ)
    if (pulls && SNAPSHOT_KINDS.has(trigger.event)) {
      // What waits for a later read keeps its last state, so that read finds the change again.
      for (const event of matching.slice(EVENTS_PER_READ)) {
        const number = event.ref.slice(1)
        if (previous[number] && state.pulls) state.pulls[number] = previous[number]!
      }
    }
    for (const event of batch) {
      // Kept as handled before anything starts: a restart never starts it twice.
      markSeen(event.key)
      this.writeWatch(project, file)
      if (trigger.requireWriteAccess && !(await this.isByWriter(event, cwd))) {
        await this.host.note(project, task.id, { skipped: 'no write access', event: runEventOf(event) }).catch((error: unknown) => {
          this.host.log?.warn(`[threads] ${project.config.slug}: could not note ${event.key}: ${errorText(error)}`)
        })
        continue
      }
      try {
        await this.host.run(workspaceId, task.id, event)
        this.host.log?.info(`[threads] ${project.config.slug}: ${task.name} ran for ${event.key}`)
      } catch (error) {
        this.host.log?.warn(`[threads] ${project.config.slug}: ${task.name} did not run for ${event.key}: ${errorText(error)}`)
      }
    }
  }

  /** The filters with the name that the main branch has now. */
  private async filtersNow(filters: GitHubTrigger['filters'], cwd: string): Promise<GitHubTrigger['filters']> {
    const renamed = await this.host.renamedMainBranch?.(cwd, branch => filters.some(filter => filterOfRenamedBranch(filter, branch, branch)))
    return renamed ? filters.map(filter => filterOfRenamedBranch(filter, renamed.was, renamed.now) ?? filter) : filters
  }

  /** What the event says of its author, and GitHub's own word where that says too little. */
  private async isByWriter(event: GitHubEvent, cwd: string): Promise<boolean> {
    return event.writeAccess && !(event.isAuthorAsked && event.author && (await this.reader.mayOnlyRead(cwd, event.author)))
  }

  private watchPath(project: LoadedProject): string {
    return join(getProjectThreadsPath(project.workspaceRootPath, project.config.slug), GITHUB_EVENTS_FILE)
  }

  readWatch(project: LoadedProject): GitHubEventWatchFile {
    const path = this.watchPath(project)
    if (!existsSync(path)) return { version: GITHUB_EVENTS_VERSION, tasks: {} }
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<GitHubEventWatchFile>
      if (parsed.version === GITHUB_EVENTS_VERSION && parsed.tasks && typeof parsed.tasks === 'object') {
        return { version: GITHUB_EVENTS_VERSION, tasks: parsed.tasks }
      }
    } catch (error) {
      this.host.log?.warn(`[threads] ${path} could not be read (${errorText(error)}); starting it again`)
    }
    return { version: GITHUB_EVENTS_VERSION, tasks: {} }
  }

  private writeWatch(project: LoadedProject, file: GitHubEventWatchFile): void {
    const path = this.watchPath(project)
    mkdirSync(dirname(path), { recursive: true })
    atomicWriteFileSync(path, JSON.stringify(file, null, 2))
  }

  private serialize(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task, task)
    this.queue = run.catch((error: unknown) => this.host.log?.warn(`[threads] GitHub events: ${errorText(error)}`))
    return run
  }
}
