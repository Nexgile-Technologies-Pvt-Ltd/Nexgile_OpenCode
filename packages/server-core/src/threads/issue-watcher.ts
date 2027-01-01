/**
 * THR-21 **New issues start threads**: a thread for each issue opened in the repository of a project's folder after the
 * setting was turned on, or only for those with the label the person set.
 *
 * As the scheduled tasks' GitHub events (`github-event-watcher.ts`), issues are read with `gh api` while the app has the
 * project open, at the project's PR interval, and once at the moment the setting is turned on.
 *
 * - **Once each.** An issue is kept as handled in `projects/{slug}/threads/issue-threads.json` before its thread starts,
 *   so a restart never starts it twice. Turned off and on again, issues count from then.
 * - **A label may come later.** An issue without the label is read again until it has it.
 * - **A few at a time.** At most `ISSUES_PER_READ` threads per read, oldest issue first; the next reads take the rest.
 * - **What goes wrong is kept** (`problem`) and shown under the setting: a folder whose repository is not on GitHub, a
 *   `gh` that is not signed in, the Daily cap. An issue whose thread was refused is tried again at the next read.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { getProjectThreadsPath } from '@nexgile/shared/threads'
import { issueStartsThread, parseIssues, type GitHubIssue } from '@nexgile/shared/threads/issue-threads'
import type { IssueThreadsSetting } from '@nexgile/shared/threads/project-settings'
import { PR_WATCH_TICK_MS } from '@nexgile/shared/threads/pr-watch'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import { isRuledOut } from '../message-rules/words'
import { runCommand, type CommandRunner } from './github'
import { ghApi, type GitHubEventWatcherTimers } from './github-event-watcher'

export const ISSUE_THREADS_FILE = 'issue-threads.json'
export const ISSUE_THREADS_VERSION = 1
/** Threads one read of a project starts at most. */
export const ISSUES_PER_READ = 5
/** Issues one read asks GitHub for, newest first. */
const ISSUES_PAGE = 100
/** Handled issues kept per project. */
const HANDLED_MAX = 1_000
const PROBLEM_MAX = 300

/** `issue-threads.json`, beside the project's `threads.json`. */
export interface IssueWatchFile {
  version: typeof ISSUE_THREADS_VERSION
  /** The folder and the moment it counts from: another of either starts again. */
  watched?: string
  readAt?: string
  /** The numbers of the issues that started a thread. */
  handled: number[]
  /** Why the last read or start failed; absent after one that went well. */
  problem?: string
}

/** Reads the open issues opened or changed since a time; a test fakes it. */
export type IssueReader = (cwd: string, since: string) => Promise<GitHubIssue[]>

export interface IssueWatcherHost {
  /** The projects the app has open now, each with its workspace. */
  projects(): Array<{ workspaceId: string; projectId: string }>
  resolve(workspaceId: string, projectIdOrSlug: string): LoadedProject
  setting(project: LoadedProject): IssueThreadsSetting
  /** Minutes between two reads (the project's PR interval). */
  pollMinutes(project: LoadedProject): number
  /** The project's folder, where `gh` reads the repository, or nothing. */
  folder(project: LoadedProject): string | undefined
  /** Whether the project runs threads now (Threads on, not paused or archived). */
  active(project: LoadedProject): boolean
  /** Starts the issue's thread; throws why it cannot. */
  start(workspaceId: string, project: LoadedProject, issue: GitHubIssue): Promise<void> | void
  /** The problem changed: the settings page shows it. */
  changed(workspaceId: string, projectId: string): void
  log?: { info(message: string): void; warn(message: string): void }
  now?(): Date
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What `gh` says when GitHub answers that there are no issues to read, in words for the settings page. */
function readProblem(message: string): string {
  if (/HTTP 410/.test(message)) return 'Issues are switched off in this folder\'s repository.'
  if (/HTTP 404|known GitHub host|no git remotes/i.test(message)) return 'GitHub has no repository for this folder, or it may not be read from here.'
  return message
}

/** The read, with the `gh` the person signed in. */
export function issueReader(run: CommandRunner = runCommand, binary = 'gh'): IssueReader {
  return async (cwd, since) => {
    // GitHub reads and dates to the whole second
    const from = `${new Date(since).toISOString().slice(0, 19)}Z`
    try {
      return parseIssues(await ghApi(run, binary, cwd, `repos/{owner}/{repo}/issues?state=open&sort=created&direction=desc&since=${from}&per_page=${ISSUES_PAGE}`))
    } catch (error) {
      throw new Error(readProblem(errorText(error)))
    }
  }
}

export class IssueWatcher {
  private timer: unknown
  /** Reads run one at a time. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly host: IssueWatcherHost,
    private readonly read: IssueReader = issueReader(),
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

  /** Reads the issues of every open project that is due. */
  tick(): Promise<void> {
    return this.serialize(async () => {
      for (const { workspaceId, projectId } of this.host.projects()) await this.watch(workspaceId, projectId, false)
    })
  }

  /** Reads one project's issues now: the setting has just been saved. */
  readNow(workspaceId: string, projectId: string): Promise<void> {
    return this.serialize(() => this.watch(workspaceId, projectId, true))
  }

  /** Why new issues start no thread now, for the settings page. */
  problem(project: LoadedProject): string | undefined {
    return this.host.setting(project).on ? this.readFile(project).problem : undefined
  }

  private async watch(workspaceId: string, projectId: string, now: boolean): Promise<void> {
    try {
      await this.watchProject(workspaceId, projectId, now)
    } catch (error) {
      this.host.log?.warn(`[threads] new issues of ${projectId}: ${errorText(error)}`)
    }
  }

  private async watchProject(workspaceId: string, projectId: string, forced: boolean): Promise<void> {
    const project = this.host.resolve(workspaceId, projectId)
    const setting = this.host.setting(project)
    const cwd = this.host.folder(project)
    if (!setting.on || !setting.since || !cwd || !this.host.active(project)) return
    const at = this.host.now?.() ?? new Date()
    const watched = `${cwd}|${setting.since}`
    let file = this.readFile(project)
    const before = file.problem
    if (file.watched !== watched) file = { version: ISSUE_THREADS_VERSION, watched, handled: [] }
    else if (!forced && file.readAt && at.getTime() - Date.parse(file.readAt) < this.host.pollMinutes(project) * 60_000) return
    file.readAt = at.toISOString()
    delete file.problem
    try {
      const issues = (await this.read(cwd, setting.since))
        .filter(issue => issueStartsThread(issue, setting) && !file.handled.includes(issue.number))
        .sort((a, b) => a.number - b.number)
      for (const issue of issues.slice(0, ISSUES_PER_READ)) {
        const handledBefore = file.handled
        file.handled = [...handledBefore, issue.number].slice(-HANDLED_MAX)
        this.writeFile(project, file)
        try {
          await this.host.start(workspaceId, project, issue)
          this.host.log?.info(`[threads] ${project.config.slug}: issue #${issue.number} started a thread`)
        } catch (error) {
          // CTL-13: a rule for messages refuses its text, and will do so again: the next one may start
          if (isRuledOut(error)) {
            this.host.log?.warn(`[threads] ${project.config.slug}: issue #${issue.number} starts no thread: ${errorText(error)}`)
            continue
          }
          file.handled = handledBefore
          throw error
        }
      }
    } catch (error) {
      file.problem = errorText(error).slice(0, PROBLEM_MAX)
      this.host.log?.warn(`[threads] ${project.config.slug}: new issues start no thread: ${file.problem}`)
    }
    this.writeFile(project, file)
    if (file.problem !== before) this.host.changed(workspaceId, project.config.id)
  }

  private path(project: LoadedProject): string {
    return join(getProjectThreadsPath(project.workspaceRootPath, project.config.slug), ISSUE_THREADS_FILE)
  }

  private readFile(project: LoadedProject): IssueWatchFile {
    const path = this.path(project)
    if (existsSync(path)) {
      try {
        const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<IssueWatchFile>
        if (parsed.version === ISSUE_THREADS_VERSION && Array.isArray(parsed.handled)) return parsed as IssueWatchFile
      } catch (error) {
        this.host.log?.warn(`[threads] ${path} could not be read (${errorText(error)}); starting it again`)
      }
    }
    return { version: ISSUE_THREADS_VERSION, handled: [] }
  }

  private writeFile(project: LoadedProject, file: IssueWatchFile): void {
    const path = this.path(project)
    mkdirSync(dirname(path), { recursive: true })
    atomicWriteFileSync(path, JSON.stringify(file, null, 2))
  }

  private serialize(task: () => Promise<void>): Promise<void> {
    const run = this.queue.then(task, task)
    this.queue = run
    return run
  }
}
