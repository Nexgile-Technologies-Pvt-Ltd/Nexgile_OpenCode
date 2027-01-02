/**
 * RUN-08: what the cloud runner does with Threads when no window is open, and what it reads of them for its
 * heartbeat. The desktop does none of this: a project starts its background work when a window opens it
 * (`threads:openProject`); a runner has no window and must carry on by itself.
 *
 * - `startProjectsInBackground`: for every project of every workspace, what `threads:openProject` does without a
 *   client id: its PRs and GitHub event triggers are watched, its Queued threads start (and a thread a stop cut off
 *   is marked `app_closed`), and its coordinator goes on with what waited for it.
 * - `threadsActivity`: threads and coordinator turns that run now (the runner is busy while one does), and threads whose turn waits for somebody.
 * - `threadsWatchSummary`: the watched pull requests, the GitHub event triggers and the earliest retry wait, for
 *   the heartbeat (PLT-07 wakes a stopped runner at its `nextWakeAt`).
 * - `appClosedThreadsOf` and `resumeThreads`: the threads a runner stop cut off, and Resume on them.
 * - `readWatchedPullRequestsNow`: every watched PR read once, due or not (after a wake); `readChangedPullRequests`: those that the platform names.
 * - `followRenamedRepository`, `followRenamedDefaultBranch`: a repository's PRs at their new addresses after it got another name or place, and the base of its threads and the starts of its tasks after its default branch did.
 * - `scheduledMatchers`: every workspace's scheduled tasks (`SchedulerTick` matchers), for `nextWakeAt` and the
 *   runs missed while the runner was stopped. `pageRefreshes`: the pages that refresh by the clock.
 * - `startableTasks`: the same tasks as the platform knows them, so that something from outside can start one (AUT-1).
 * - `localTimeZone` and `runScheduleTool`: the zone the coordinator's `schedule_task` stores and the tool itself
 *   (the runner's time zone check).
 */
import { existsSync, readFileSync, statSync } from '@nexgile/shared/utils/guarded-fs'
import { join } from 'node:path'
import { loadAutomationsConfigLenient, resolveAutomationsConfigPath } from '@nexgile/shared/automations'
import { getThreadsSettings, getWorkspaces } from '@nexgile/shared/config'
import { buildPageRefreshMatchers } from '@nexgile/shared/pages'
import { loadWorkspaceProjects, type LoadedProject } from '@nexgile/shared/projects'
import { fieldsAskedFor, TASK_START_FIELD_NAME_MAX, type StartableTask } from '@nexgile/shared/threads/task-starts'
import { threadQuestionNow } from '@nexgile/shared/threads/approvals'
import { appClosedThreads } from '@nexgile/shared/threads/lifecycle'
import { watchedPrTargets } from '@nexgile/shared/threads/pr-watch'
import { onOwnMachine, projectThreadsPaths, readThreadsIndex, type ThreadsIndex } from '@nexgile/shared/threads'
import type { RenamedRepository } from '@nexgile/shared/threads/renamed-repository'
import { threadState, waitsForBudget } from '@nexgile/shared/threads/state'
import { prBaseBranch } from '@nexgile/shared/threads/pull-requests'
import type { RunModels } from '@nexgile/shared/threads/run-models'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import type { WorkItemThreadAsk } from '@nexgile/shared/threads/work-items'
import { THREAD_BRANCH_PREFIX } from '@nexgile/shared/threads/worktrees'
import { expandPath } from '@nexgile/shared/utils'
import type { GuestHost } from '../../threads/far/guest'
import type { GuestThreadRunner } from '../../threads/far/guest-runner'
import type { FarThreads } from '../../threads/far/home'
import type { HomeMessage } from '../../threads/far/protocol'
import type { AskedModel } from '../../threads/runner'
import { followRenamedBranch, isIn, type RenamedBranch } from '../../threads/renamed-branch'
import { getThreadsService, githubTriggerTasks, threadsServiceStarted, type ThreadsService } from '../../threads/service'
import { followRenamedBranchInTasks } from './automations'

export { localTimeZone, runScheduleTool } from '../../threads/schedule-tool'

export interface BackgroundProject {
  workspaceId: string
  projectId: string
  slug: string
  workspaceRootPath: string
  /** The project's folder, when it has one. */
  folder?: string
}

/** Every project of every workspace that is not archived. */
export function threadsProjects(): BackgroundProject[] {
  const out: BackgroundProject[] = []
  for (const workspace of getWorkspaces()) {
    let projects: LoadedProject[]
    try {
      projects = loadWorkspaceProjects(workspace.rootPath)
    } catch {
      continue
    }
    for (const { config } of projects) {
      if (config.archivedAt) continue
      const dir = (config.workingDirectory ?? '').trim()
      out.push({
        workspaceId: workspace.id,
        projectId: config.id,
        slug: config.slug,
        workspaceRootPath: workspace.rootPath,
        ...(dir && dir !== 'none' ? { folder: expandPath(dir) } : {}),
      })
    }
  }
  return out
}

/**
 * What `threads:openProject` does, for every project and without a window: watch its PRs and GitHub event triggers,
 * mark each thread that a stop cut off as `app_closed`, begin with its Queued threads, and let its coordinator go on. One project that fails does not keep the others from it; each failure is in `failed`.
 */
export async function startProjectsInBackground(): Promise<{ projects: BackgroundProject[]; failed: Array<{ projectId: string; error: string }> }> {
  const service = getThreadsService()
  const projects = threadsProjects()
  const failed: Array<{ projectId: string; error: string }> = []
  for (const p of projects) {
    try {
      service.watchProject(p.workspaceId, p.projectId)
      await service.runner.markCutOff(p.workspaceId, p.projectId)
      // In the background: a long line of Queued threads must not keep the workspace shut for everybody until the last of them ran
      void service.runner.schedule(p.workspaceId, p.projectId)
      service.tellOutsideThreads(p.workspaceId, p.projectId)
      service.coordinator.resume(p.workspaceId, p.projectId)
    } catch (error) {
      failed.push({ projectId: p.projectId, error: error instanceof Error ? error.message.slice(0, 300) : String(error) })
    }
  }
  return { projects, failed }
}

/** `threads.json` read again only when it changed (the runner looks every 2 s). */
const indexCache = new Map<string, { mtimeMs: number; size: number; index: ThreadsIndex }>()

function threadsIndexOf(p: Pick<BackgroundProject, 'workspaceRootPath' | 'slug'>): ThreadsIndex {
  const file = projectThreadsPaths(p.workspaceRootPath, p.slug).threads
  let stat: { mtimeMs: number; size: number } | null = null
  try {
    stat = existsSync(file) ? statSync(file) : null
  } catch {
    stat = null
  }
  const key = `${p.workspaceRootPath}\0${p.slug}`
  const cached = indexCache.get(key)
  if (stat && cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.index
  const index = readThreadsIndex(p.workspaceRootPath, p.slug)
  if (stat) indexCache.set(key, { mtimeMs: stat.mtimeMs, size: stat.size, index })
  return index
}

/** #2352: a request to a model is about to leave: whether the thread of this chat has money for it. */
export const mayAskModel = async (sessionId: string): Promise<boolean | AskedModel> => !threadsServiceStarted() || getThreadsService().runner.mayAskModel(sessionId)

/** CTL-1: a budget was changed: the threads and coordinators that wait for money look now. */
export function budgetsChanged(): void {
  if (!threadsServiceStarted()) return
  const service = getThreadsService()
  service.runner.budgetsChanged()
  service.coordinatorIfStarted?.budgetsChanged()
}

/** #2305: a connection to a model was changed: what waits for its provider, or for somebody to repair the connection, tries now. */
export function connectionsChanged(): void {
  if (!threadsServiceStarted()) return
  const service = getThreadsService()
  service.runner.providerMayAnswer()
  service.coordinatorIfStarted?.providerMayAnswer()
}

/** CTL-6: the sets of rules say something else: threads beyond how many may work at the same time stop, and those that waited look again. */
export async function rulesChanged(): Promise<void> {
  if (!threadsServiceStarted()) return
  const service = getThreadsService()
  await Promise.all(getWorkspaces().map(({ id }) => service.rulesChanged(id)))
}

/** The disk runs short: threads that nobody works in give their worktrees back until `hasRoom` says that it is enough. Returns how many did. */
export const makeDiskRoom = (hasRoom: () => boolean): Promise<number> => getThreadsService().makeDiskRoom(getWorkspaces(), hasRoom)

/** AUT-7: goals that are a number were switched on or off here. */
export function goalsSwitched(): void {
  if (!threadsServiceStarted()) return
  const { goals } = getThreadsService()
  goals?.switched(threadsProjects())
}

/** CTL-7: a chat that waited for a sign-in goes on with these words. False: it is no thread, and goes on by itself. */
export const takeNotice = (...notice: Parameters<ThreadsService['takeNotice']>): boolean => getThreadsService().takeNotice(...notice)
/** The places of the project that such a thread goes on in, which it shares with those that somebody started meanwhile. Null: it is no thread. */
export const noticePlaces = (...chat: Parameters<ThreadsService['placesOf']>): ReturnType<ThreadsService['placesOf']> => getThreadsService().placesOf(...chat)

/** Threads whose turn runs on this machine (their record says `running`, and they do not wait for money), and coordinator turns and rounds of goals that run, in every project. */
export function threadsActivity(projects: BackgroundProject[] = threadsProjects()): { threadsWorking: number; threadsWaiting: number; coordinatorTurns: number } {
  let threadsWorking = 0
  let threadsWaiting = 0
  for (const p of projects) {
    try {
      const index = threadsIndexOf(p)
      if (index.paused) continue
      const running = index.threads.filter(t => t.running && !t.resolvedAt && !waitsForBudget(t) && !onOwnMachine(t))
      const waiting = running.filter(t => threadState(t) === 'needs_you').length
      threadsWaiting += waiting
      threadsWorking += running.length - waiting
    } catch {
      // A project whose threads cannot be read counts nothing
    }
  }
  const service = threadsServiceStarted() ? getThreadsService() : null
  // AUT-7: a round of a goal measures by itself, before it asks the coordinator
  const coordinatorTurns = (service?.coordinatorIfStarted?.runningTurns() ?? 0) + (service?.goals?.underWay() ?? 0)
  return { threadsWorking, threadsWaiting, coordinatorTurns }
}

const GITHUB_REMOTE = /github[^/:]*[/:]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/

/** The address of a folder's `origin`, from `.git/config` (no Git run), or undefined. */
export function originOfFolder(folder: string | undefined): string | undefined {
  if (!folder) return undefined
  try {
    return /\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/.exec(readFileSync(join(folder, '.git', 'config'), 'utf-8'))?.[1]
  } catch {
    return undefined
  }
}

/** `owner/name` of a folder's `origin` on GitHub, or undefined. */
export function githubRepoOfFolder(folder: string | undefined): string | undefined {
  const match = GITHUB_REMOTE.exec(originOfFolder(folder) ?? '')
  return match ? `${match[1]}/${match[2]}` : undefined
}

export interface ThreadsWatchSummary {
  pullRequests: Array<{ repo: string; number: number }>
  githubTriggers: Array<{ repo: string; event: string }>
  /** #2305: the branches of threads, with the folder of their repository, where a project names them otherwise than we do: nobody else can know whose they are. */
  ownBranches: Array<{ folder: string; branch: string }>
  /** The earliest time a thread waits to try again, or the next round of a goal (epoch ms); or null. */
  nextRetryAt: number | null
}

export { onOwnNameOfBranch } from '../../threads/own-branch'

/** So long after a thread was resolved the events of its branch may still come. */
const OWN_BRANCH_KEPT_MS = 7 * 86_400_000

/** What the heartbeat lists: the watched pull requests, the enabled GitHub event triggers, branches of threads that do not say so by their name, and the earliest retry. */
export function threadsWatchSummary(projects: BackgroundProject[] = threadsProjects(), now = Date.now()): ThreadsWatchSummary {
  const pullRequests = new Map<string, { repo: string; number: number }>()
  const githubTriggers = new Map<string, { repo: string; event: string }>()
  const ownBranches = new Map<string, { folder: string; branch: string }>()
  let nextRetryAt: number | null = null
  const goals = threadsServiceStarted() ? getThreadsService().goals : null
  for (const p of projects) {
    let index: ThreadsIndex | null = null
    try {
      index = threadsIndexOf(p)
    } catch {
      index = null
    }
    const wakesAt = (until: number) => {
      if (Number.isFinite(until) && until > now && (nextRetryAt === null || until < nextRetryAt)) nextRetryAt = until
    }
    const triesAt = (at: string | undefined) => wakesAt(at ? Date.parse(at) : NaN)
    wakesAt(goals?.wakesAt(p.workspaceRootPath, p.slug) ?? NaN)
    triesAt(index?.coordinatorWaitsUntil)
    for (const thread of index?.threads ?? []) {
      if (!thread.resolvedAt || now - Date.parse(thread.resolvedAt) < OWN_BRANCH_KEPT_MS) {
        for (const { folder, branch } of [thread, ...(thread.repos ?? [])]) {
          if (branch && !branch.startsWith(THREAD_BRANCH_PREFIX)) ownBranches.set(`${folder}\0${branch}`, { folder, branch })
        }
      }
      if (thread.resolvedAt) continue
      for (const target of watchedPrTargets(thread)) pullRequests.set(`${target.pr.repo}#${target.pr.number}`, { repo: target.pr.repo, number: target.pr.number })
      if (!onOwnMachine(thread)) triesAt(thread.retry?.until)
    }
    const repo = githubRepoOfFolder(p.folder)
    if (!repo) continue
    for (const task of githubTriggerTasks(p.workspaceRootPath, p.projectId)) {
      if (task.enabled && task.githubTrigger) githubTriggers.set(`${repo}\0${task.githubTrigger.event}`, { repo, event: task.githubTrigger.event })
    }
  }
  return { pullRequests: [...pullRequests.values()], githubTriggers: [...githubTriggers.values()], ownBranches: [...ownBranches.values()], nextRetryAt }
}

/** The threads of a project that a stop cut off (`app_closed`) and that wait for Resume. */
export function appClosedThreadsOf(p: Pick<BackgroundProject, 'workspaceRootPath' | 'slug'>): ThreadRecord[] {
  return appClosedThreads(readThreadsIndex(p.workspaceRootPath, p.slug).threads.filter(thread => !onOwnMachine(thread)))
}

/**
 * Resume on these threads of a project, as the person's **Resume** does, told it was the runner's own (the record
 * keeps it in `autoResumes`): the ids that were resumed.
 */
export function resumeThreads(workspaceId: string, projectId: string, threadIds: readonly string[]): Promise<string[]> {
  return getThreadsService().runner.resumeStopped(workspaceId, projectId, threadIds, { automatic: true })
}

/** Reads every watched PR of the watched projects once, due or not. Does nothing while Threads has not started. */
export async function readWatchedPullRequestsNow(): Promise<void> {
  if (!threadsServiceStarted()) return
  await getThreadsService().prWatcher.readAllNow()
}

/** LST-6: reads the PRs to which something happened, as the platform says it. Does nothing while Threads has not started. */
export async function readChangedPullRequests(changed: ReadonlyArray<{ repo: string; number: number }>): Promise<void> {
  if (!threadsServiceStarted()) return
  await getThreadsService().prWatcher.readNow(changed)
}

/** LST (#2305): keeps the PRs of a repository that got another name or place with their new addresses. False: Threads has not started. */
export async function followRenamedRepository(renamed: RenamedRepository): Promise<boolean> {
  if (!threadsServiceStarted()) return false
  await getThreadsService().prWatcher.followRename(renamed)
  return true
}

/**
 * LST (#2305): threads and projects that name a default branch which has another name now (`threads/renamed-branch.ts`), and the tasks that
 * start at something that happens to it.
 */
export async function followRenamedDefaultBranch(renamed: RenamedBranch): Promise<void> {
  const failed: unknown[] = []
  for (const workspace of getWorkspaces()) {
    const projects = loadWorkspaceProjects(workspace.rootPath)
    for (const project of projects) {
      if (followRenamedBranch(project, renamed) && threadsServiceStarted()) getThreadsService().changed(workspace.id, project.config.id)
    }
    const ofRepository = new Set(projects.filter(project => isIn(renamed.checkout, project.config.workingDirectory)).map(project => project.config.id))
    // a file of one workspace that cannot be read keeps the tasks of the others from nothing
    if (ofRepository.size > 0) await followRenamedBranchInTasks(workspace.rootPath, ofRepository, renamed).catch((error: unknown) => failed.push(error))
  }
  if (failed.length > 0) throw failed[0]
}

/** A thread's title, for its notification (undefined when the thread or its workspace is not found). */
export function threadTitle(workspaceId: string, projectSlug: string, threadId: string): string | undefined {
  const workspace = getWorkspaces().find(w => w.id === workspaceId)
  if (!workspace) return undefined
  return threadsIndexOf({ workspaceRootPath: workspace.rootPath, slug: projectSlug }).threads.find(t => t.id === threadId)?.title
}

/**
 * SHW-1: the thread a chat belongs to, or the chat of a thread, among every project of the workspace; undefined for a
 * chat of its own, or a thread whose chat is not there.
 */
export function threadAndChat(which: { sessionId: string } | { threadId: string }): { threadId: string; sessionId: string } | undefined {
  for (const project of threadsProjects()) {
    const thread = threadsIndexOf(project).threads.find(t => !t.movedToFolderAt && ('sessionId' in which ? t.sessionId === which.sessionId : t.id === which.threadId))
    if (thread?.sessionId) return { threadId: thread.id, sessionId: thread.sessionId }
  }
  return undefined
}

/** MCH-13: the thread whose chat this is, and the branch from which it began, by its name at the remote. Undefined for any other chat. */
export function beginningOfChat(sessionId: string): { threadId: string; branch?: string } | undefined {
  for (const project of threadsProjects()) {
    const thread = threadsIndexOf(project).threads.find(t => t.sessionId === sessionId && !t.movedToFolderAt)
    if (thread) return { threadId: thread.id, ...(thread.base ? { branch: prBaseBranch(thread.base) } : {}) }
  }
  return undefined
}

/** CTL-12: which thread a chat is and in which project it works, by the ids that a report names; empty for a chat of its own. */
export function placeOfChat(sessionId: string, projectId?: string): { threadId?: string; projectSlug?: string } {
  const projects = threadsProjects()
  for (const project of projects) {
    const thread = threadsIndexOf(project).threads.find(t => t.sessionId === sessionId)
    if (thread) return { threadId: thread.id, projectSlug: project.slug }
  }
  const own = projectId ? projects.find(p => p.projectId === projectId) : undefined
  return own ? { projectSlug: own.slug } : {}
}

/**
 * Why a thread needs the person, for its `thread.needs_you` event (PLT-15's `reason`): an ask to approve is
 * `permission`, a report's question is `question`, anything else (a folder request, its budget, a failed setup) is
 * `other`; undefined when the thread or its workspace is not found.
 */
export function threadNeedsYouReason(workspaceId: string, projectSlug: string, threadId: string): 'permission' | 'question' | 'other' | undefined {
  const workspace = getWorkspaces().find(w => w.id === workspaceId)
  if (!workspace) return undefined
  const thread = threadsIndexOf({ workspaceRootPath: workspace.rootPath, slug: projectSlug }).threads.find(t => t.id === threadId)
  if (!thread) return undefined
  if (thread.asks?.length) return 'permission'
  if (threadQuestionNow(thread)) return 'question'
  return 'other'
}

/** RUN-08 step 11: at the stop, the PR, GitHub event and issue watchers stop (the scheduler is paused by the runner). */
export function stopBackgroundWatchers(): void {
  if (!threadsServiceStarted()) return
  const service = getThreadsService()
  service.prWatcher.stop()
  service.githubEvents.stop()
  service.issues.stop()
  service.goals?.stop()
}

/** The parts of a scheduled task the runner reads (RUN-08's `nextWakeAt` and missed runs). */
export interface ScheduledMatcherInfo {
  id?: string
  name?: string
  cron?: string
  timezone?: string
  runAt?: string
  enabled?: boolean
}

/**
 * The `SchedulerTick` matchers of every workspace, enabled or not, read with the lenient loader the scheduler uses
 * (a matcher that does not validate is skipped, as it never runs). A file that cannot be read gives none.
 */
export function scheduledMatchers(): ScheduledMatcherInfo[] {
  const out: ScheduledMatcherInfo[] = []
  for (const workspace of getWorkspaces()) {
    const file = resolveAutomationsConfigPath(workspace.rootPath)
    if (!existsSync(file)) continue
    try {
      const { config } = loadAutomationsConfigLenient(JSON.parse(readFileSync(file, 'utf-8')))
      for (const m of config.automations.SchedulerTick ?? []) {
        out.push({
          ...(m.id ? { id: m.id } : {}),
          ...(m.name ? { name: m.name } : {}),
          ...(m.cron ? { cron: m.cron } : {}),
          ...(m.timezone ? { timezone: m.timezone } : {}),
          ...(m.runAt ? { runAt: m.runAt } : {}),
          ...(m.enabled === false ? { enabled: false } : {}),
        })
      }
    } catch {
      // An unreadable automations file runs nothing either
    }
  }
  return out
}

/** The pages of every workspace that refresh by the clock: no workspace is woken for one, and its next start brings them up to date. */
export function pageRefreshes(): Array<ScheduledMatcherInfo & { isMadeGood: true }> {
  return getWorkspaces().flatMap(({ rootPath }) => {
    try {
      return buildPageRefreshMatchers(rootPath).map(({ id, cron, timezone }) => ({ id, cron, ...(timezone ? { timezone } : {}), isMadeGood: true as const }))
    } catch {
      return []
    }
  })
}

/**
 * AUT-1: the scheduled tasks as the platform keeps them, so that a message to a task's address can be checked while the workspace
 * sleeps: their names, whether each is on, what a run of it is, and the names of the fields that its instructions ask for. Null when an
 * automations file cannot be read: what the platform knows then stays, instead of every task being gone. A task without an id, written by
 * hand, cannot be named from outside and is left out.
 */
export function startableTasks(): StartableTask[] | null {
  const threads = getThreadsSettings().enabled
  const out: StartableTask[] = []
  try {
    for (const workspace of getWorkspaces()) {
      const file = resolveAutomationsConfigPath(workspace.rootPath)
      if (!existsSync(file)) continue
      const { config } = loadAutomationsConfigLenient(JSON.parse(readFileSync(file, 'utf-8')))
      const projects = new Map(loadWorkspaceProjects(workspace.rootPath).map(project => [project.config.id, project.config]))
      for (const m of config.automations.SchedulerTick ?? []) {
        const prompt = m.actions.find(action => action.type === 'prompt')
        if (!m.id || prompt?.type !== 'prompt') continue
        const project = m.projectId ? projects.get(m.projectId) : undefined
        const folder = (project?.workingDirectory ?? '').trim()
        const asThread = !!project && threads && !!folder && folder !== 'none'
        out.push({
          id: m.id,
          name: (m.name?.trim() || 'Scheduled task').slice(0, 300),
          ...(project ? { project: { id: project.id, slug: project.slug, name: project.name.slice(0, 300) } } : {}),
          // A task whose project is gone or archived runs nothing either
          enabled: m.enabled !== false && !(m.projectId && !project) && !project?.archivedAt,
          runs: asThread ? (m.runMode === 'inside_thread' ? 'continue' : 'thread') : 'chat',
          uses: fieldsAskedFor(prompt.prompt).filter(name => name.length <= TASK_START_FIELD_NAME_MAX),
        })
      }
    }
  } catch {
    return null
  }
  return out
}

// ─── Threads on machines of their own (MCH-2) ────────────────────────────────

/** The threads of this workspace that work on machines of their own; null before anything uses threads, and where there are none. */
export function farThreads(): FarThreads | null {
  return threadsServiceStarted() ? getThreadsService().farThreads : null
}

/** A message of the machine of a thread. It may be the first thing that uses threads since the start. */
export async function takeFromThreadMachine(machineId: string, threadId: string, message: unknown): Promise<unknown> {
  const service = getThreadsService()
  void service.runner
  return service.farThreads?.take(machineId, threadId, message as HomeMessage) ?? { kind: 'not_known' }
}

/** What the machine of a thread needs of the service there (`GuestHost`). */
export function guestThread(): Pick<GuestHost, 'runner' | 'round' | 'projectChanged'> {
  return {
    runner: () => getThreadsService().runner as GuestThreadRunner,
    round: async (threadId, { change, checks, models }) => {
      const of = threadsProjects().find(p => readThreadsIndex(p.workspaceRootPath, p.slug).threads.some(thread => thread.id === threadId && !onOwnMachine(thread)))
      if (!of) throw new Error(`Thread not found: ${threadId}`)
      await getThreadsService().runRound(of.workspaceId, of.projectId, threadId, { change: change as WorkItemThreadAsk, checks, ...(models ? { models: models as RunModels } : {}) })
    },
    projectChanged: () => { for (const p of threadsProjects()) getThreadsService().changed(p.workspaceId, p.projectId) },
  }
}
