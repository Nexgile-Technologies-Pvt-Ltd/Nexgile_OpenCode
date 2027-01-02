/**
 * The `threads` service (THR-01, issue #142): a project's chat and threads, read from and
 * written to the project's own folder (`projects/{slug}/threads/`, see @nexgile/shared/threads).
 *
 * Lazy start: nothing of Threads is read or run when the app starts. The service is made the
 * first time something asks for it (the project page's Chat, Threads or Overview tab, a thread
 * RPC), so app start-up is the same with or without projects that run threads.
 *
 * Threads run only in a trusted folder (#15): `folderRefusal` says why a project's folder may
 * not take a thread, and every start goes through it (THR-04).
 */

import { RewindRefusal, rewindOptions, rewindRefusalNow, type RewindMessage, type RewindResult } from '@nexgile/shared/threads/rewind'
import type { ThreadRewindMode } from '@nexgile/shared/threads/types'
import { LONG_SIDE_REQUEST_MAX_TOKENS } from '@nexgile/shared/agent'
import { existsSync, readFileSync, realpathSync, statSync } from '@nexgile/shared/utils/guarded-fs'

/** THR-14: the largest recording a report card plays as its thumbnail. */
export const RECORDING_PREVIEW_MAX_BYTES = 20 * 1024 * 1024
/** HND-02: how long a work item thread's start waits for its worktree, to answer with its branch. */
export const WORK_ITEM_BRANCH_WAIT_MS = 10_000
/** The longest **What went wrong?** waits for the model; its channel waits longer (`SLOW_CHANNEL_TIMEOUTS_MS`). */
export const INSIGHTS_TIMEOUT_MS = 300_000
import { resolve as resolvePath, sep } from 'node:path'
import { getLlmConnection, isFolderTrusted } from '@nexgile/shared/config'
import { loadProject, loadProjectById, loadWorkspaceProjects, updateProject } from '@nexgile/shared/projects'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import type { ProjectTools } from '@nexgile/shared/projects/tools'
import { randomBytes } from 'node:crypto'
import { expandPath } from '@nexgile/shared/utils'
import { appendProjectMemoryEntry, loadProjectMemory } from '@nexgile/shared/projects'
import type { BtwExchange } from '@nexgile/shared/slash-commands/btw'
import { buildProjectSnapshot } from '@nexgile/shared/threads'
import { SIDE_QUESTION_CONTEXT_MAX_CHARS } from '@nexgile/shared/threads/chat-edits'
import { projectPrPollMinutes, projectThreadsAtOnce } from '@nexgile/shared/threads/project-settings'
import { defaultBranchOf, followDefaultBranch } from '../services/coding-repos/default-branch'
import { findGitRoot } from '../services/project-folder-check'
import { ProjectSideQuestions, type SideQuestionAsker } from './side-questions'
import { attemptModelOf, sideBySideColumn, usageSamplesOf } from './attempts'
import { THREADS_MAX_SIDE_BY_SIDE, type SideBySideColumn, type UsageSample } from '@nexgile/shared/threads/attempts'
import type { AttemptModel } from './coordinator'
import {
  buildWakeLink,
  isOwnRun,
  keptTrigger,
  sameToken,
  scheduledContinueMessage,
  scheduledRunTask,
  scheduledRunThread,
  scheduledRunTitle,
  scheduledTaskThreads,
  SCHEDULED_RUN_OPEN,
  threadWakeMessage,
  wakeTokenKey,
  type ScheduledRunTrigger,
  type WakeLink,
} from '@nexgile/shared/threads/scheduled-tasks'
import { runsBeforeWords, runsOfThreads } from '@nexgile/shared/threads/runs-before'
import { taskStartMark, taskStartStamp, taskStartTitle, type StampedStart, type TaskStart } from '@nexgile/shared/threads/task-starts'
import { eventRunTitle, githubTriggerSchema, type GitHubEvent } from '@nexgile/shared/threads/github-events'
import { appendAutomationHistoryEntry, createPromptHistoryEntry } from '@nexgile/shared/automations'
import { GitHubEventWatcher, type GitHubEventReader, type GitHubTriggerTask } from './github-event-watcher'
import { IssueWatcher, type IssueReader } from './issue-watcher'
import { issueThreadTask, issueThreadTitle } from '@nexgile/shared/threads/issue-threads'
import { assertPersonsPrompt } from '../sessions/persons-prompt'
import type { ScheduledThreadStart } from '../sessions/session-manager/runtime'
import { resolveAutomationsConfigPath } from '@nexgile/shared/automations/resolve-config-path'
import { appendProjectChatEntry, mayChooseMachine, mayWorkHere, newThreadsId, onOwnMachine, readProjectChat, readThreadsIndex, threadState, ThreadsRecordError, updateThreads, updateThreadsIndex } from '@nexgile/shared/threads'
import {
  applyOffered,
  moveBackState,
  movedBackMessage,
  movedChatMessage,
  movedChatTask,
  type ApplyResult,
  type MoveToThreadResult,
  type MoveToThreadTargets,
  type ThreadChanges,
  type ThreadChangesShow,
} from '@nexgile/shared/threads/review'
import { threadIdKey, threadTrailer } from '@nexgile/shared/threads/worktrees'
import { projectLanding, requestHostOf, threadLandingReminder } from '@nexgile/shared/threads/pull-requests'
import { summarizeProjectThreads, type ProjectThreadsSummary } from '@nexgile/shared/threads/state'
import { threadWaitNow, type ThreadWaitNow } from '@nexgile/shared/threads/approvals'
import { needsYouKeys, newSnooze, snoozeHolds, validThreadTitle } from '@nexgile/shared/threads/overview'
import { doneWhenChangedNote, doneWhenOverLimit, readDoneWhenLines, sameLines } from '@nexgile/shared/threads/verify'
import {
  applyInstructionsChange,
  INSIGHTS_SYSTEM,
  insightsQuestion,
  parseInsights,
  threadStepFullText,
  threadSteps,
  type StepMessage,
  type ThreadStep,
} from '@nexgile/shared/threads/pane'
import { THINKING_LEVEL_IDS, type ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import type { ProjectModelChoice } from '@nexgile/shared/threads/project-settings'
import {
  THREADS_DONE_WHEN_MAX,
  THREADS_MAX_DONE_WHEN,
  THREAD_COLORS,
  type ProjectThreadsChangedEvent,
  type ProjectThreadsState,
  type ThreadMarksPatch,
  type ThreadRecord,
} from '@nexgile/shared/threads/types'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import { continuedBudget, MAX_BUDGET_USD, parseBudget } from '@nexgile/shared/threads/waits'
import {
  cloudTaskThreadTask,
  cloudTaskThreadTitle,
  threadCloudRunId,
  workItemDoneWhen,
  workItemReadOnlyDoneWhen,
  workItemThreadTask,
  workItemThreadTitle,
  workItemTryLines,
  type StartWorkItemThreadRequest,
  type StartWorkItemThreadResult,
  type WorkItemThreadAsk,
  type WorkItemThreadRefusal,
} from '@nexgile/shared/threads/work-items'
import type { ISessionManager } from '../handlers/session-manager-interface'
import { ProjectCoordinator, ThreadStartRefusal, type CoordinatorSessions } from './coordinator'
import { projectThreadSettings } from '@nexgile/shared/threads/project-settings'
import type { ThreadMachinesOffer, ThreadWorksOn } from '@nexgile/shared/threads/machines'
import type { FarThreads } from './far/home'
import { HomeThreadRunner, type FarOptions } from './far/home-runner'
import { GuestThreadRunner } from './far/guest-runner'
import { sessionsWithNames, type ThreadGuest } from './far/guest'
import { nobodyBehind, ThreadRunner, type PersonMessageExtra, type ThreadChatSend, type ThreadChecks, type ThreadRunnerHost, type ThreadRunnerSessions } from './runner'
import { ThreadApps, type ThreadAppsDeps } from './apps'
import { threadPreviewHost } from './preview-host'
import type { TryOutBrowser } from './try-out'
import type { DevServerHost } from '@nexgile/shared/dev-servers'
import { threadAppCommand, type ThreadAppStatus } from '@nexgile/shared/threads/apps'
import type { ThreadRecording } from '@nexgile/shared/threads/types'
import { spawn } from 'node:child_process'
import { ThreadWorktrees } from './worktrees'
import { defaultThreadGitHost, requestsByOf, type ThreadGitHost } from './git-host'
import { ThreadPrWatcher, type PrWatcherTimers } from './pr-watcher'
import { ThreadNotifier, type NotifierTimers, type ThreadNotification, type ThreadWaitOver } from './notifier'
import { GoalMeasurer, type AskSource } from './goal-measure'
import { ChannelWorkstreams, type WorkstreamTold } from './channel-workstreams'
import { askNumbers, type GoalNumbersHost } from './goal-numbers'
import { GoalRounds, type GoalActed, type GoalRoundsHost } from './goal-rounds'
import { StatusBoardKeeper } from './status-board'
import { contractsProblem, dropRunContracts, keepRunContracts } from './contract-files'
import { dropRunFiles, keepRunFiles, runFilesOf } from './run-files'
import { beginRunRound, RUN_STEP_LIMITS, runStepOf } from '@nexgile/shared/threads/run-steps'
import { modelsHere, parseRunModels, type RunModels } from '@nexgile/shared/threads/run-models'
import { runRoundNote } from '@nexgile/shared/threads/run-steps-prompt'
import { WorkItemThreadEvents, type WorkItemEventTimers, type WorkItemThreadChanged, type WorkItemThreadStepsChanged, type WorkItemThreadTried } from './work-item-events'
import { TaskRunEvents, type TaskRunChanged } from './task-run-events'
import { OutsideThreads, type StartRefusal } from './outside'
import { hasMessageRules, workstreamChat } from '@nexgile/shared/message-rules'
import { isRuledOut, type KeptWords, lookAtWords } from '../message-rules/words'
import { mergeableParts, partsUpTo, type StackAction } from '@nexgile/shared/threads/stacks'
import { fromField, heldBackRefusal, mayNotMergeItself, threadFrom, threadsADay } from './rules'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { OutsideThreadEvents, type OutsideThreadChanged } from './outside-events'
import { projectOfFolder, realFolder } from './checkout-project'
import { RESUMABLE_STOPS, stoppedNoteText, RUNNING_ELSEWHERE_REFUSAL } from '@nexgile/shared/threads/lifecycle'
import type { Message, MessageAuthor } from '@nexgile/core'
import type { CheckpointRestoreOutcome, CheckpointRestorePreview, SendMessageOptions } from '@nexgile/shared/protocol'
import { createProjectWithContext } from '@nexgile/shared/projects'
import { isSandboxForced } from '@nexgile/shared/sandbox/settings'
import {
  chatTranscript,
  continuedFromChatText,
  dailyCapRefusal,
  nameFromChatTitle,
  pickUpChatMessage,
  startOfLocalDay,
  threadsMadeSince,
} from '@nexgile/shared/threads/limits'
import { localTimeZone } from '@nexgile/shared/utils/time-zone'
import { readProjectBytes } from '@nexgile/shared/agent/project-files'

/** AUT-1: messages from outside that wait for a thread that takes nothing now (at its budget), before the next ones are skipped. */
const STARTS_THAT_WAIT = 10
/** AUT-1: characters of a task that waits to start, after which nothing from outside is added to it. */
const QUEUED_TASK_MAX = 200_000
/** AUT-1: how many of a task's threads that went on are read to find a start again: the latest ones. */
const CONTINUED_THREADS_READ = 3

export interface ThreadsServiceHost {
  /** The workspace's folder, or null when there is no such workspace. */
  resolveWorkspaceRoot(workspaceId: string): string | null
  /** THR-03/04: the sessions the coordinator and the threads run in (absent: neither, e.g. in some tests). */
  sessions?: CoordinatorSessions & ThreadRunnerSessions & Partial<Pick<ISessionManager,
    | 'renameSession' | 'getSession' | 'setSessionThinkingLevel' | 'askSessionModel'
    // THR-11: Move to a thread and Move back to my folder
    | 'getSessionSnapshot' | 'messagesInMemory' | 'getSessionWorkingDirectory' | 'updateWorkingDirectory' | 'setSessionProjectId'
    // THR-12: Restore and Edit on a message of a thread's chat
    | 'editCheckpointMessage' | 'previewCheckpointRestore'
  >>
  /** PRQ-10: whether there are stacks of pull requests here. Absent: there are. */
  stacks?: { isOn(): boolean }
  /** CWK-7: whether this workspace has a model connection. Absent: as its settings say. */
  hasConnection?: (slug: string) => boolean
  /** THR-24: every workspace's folder, for the Daily cap (new threads of all projects together). */
  workspaceRoots?: () => string[]
  /** The `threads.*` settings as they are now. */
  settings?: () => ThreadsSettings
  /** THR-05: where thread worktrees go (tests); default `~/.nexgile-opencode/worktrees`. */
  worktrees?: ThreadWorktrees
  /** THR-14: the desktop app's dev-server host, which runs threads' apps (absent or null: none here). */
  devServers?: () => DevServerHost | null
  /** THR-14: how a thread's app is checked and its port picked (tests). */
  apps?: Omit<ThreadAppsDeps, 'host'>
  /** CWK-4: the browser in which the changes of cloud runs are tried out (absent or null: none are). */
  tryOutBrowser?: () => TryOutBrowser | null
  /** THR-15/16: the Git host of threads' pull requests (tests); default `gh` on the PATH, or the host's own (RUN-19, `setThreadGitHost`). */
  github?: ThreadGitHost
  /** THR-16: the PR watcher's ticks (tests). */
  prWatchTimers?: PrWatcherTimers
  /**
   * How often the open projects' idle threads are looked at, to resolve those idle for 7 days
   * (default hourly; 0: only when a project is opened). Tests turn it off.
   */
  idleSweepMs?: number
  /** A project's chat or threads changed: the page reloads them. */
  onChanged(event: ProjectThreadsChangedEvent): void
  /** A project's own settings changed here (its instructions or folder): the app reloads the project. */
  onProjectChanged?(workspaceId: string): void
  /** THR-21: keeps the computer awake while it is told true; absent where the host cannot. */
  keepAwake?: (on: boolean) => void
  /** THR-21: pins (undefined: releases) the project tools a thread's session uses. */
  setSessionTools?: (sessionId: string, tools: ProjectTools | null | undefined) => void
  /** THR-09: a `/btw` side question's model call (tests); default the workspace's default connection. */
  askSideQuestion?: SideQuestionAsker
  /** THR-09: how long one coordinator turn runs before the chat offers Restart (tests); default 5 min. */
  coordinatorSilentMs?: number
  /** THR-17: what an attempt runs on (tests); default the AI connections of this computer. */
  attemptModel?: (workspaceRootPath: string, profile: string | undefined, named: boolean) => AttemptModel
  /** THR-17: past usage for expected costs (tests); default the workspace's session headers. */
  usageSamples?: (workspaceRootPath: string, threadSessionIds: ReadonlySet<string>) => { threads: UsageSample[]; chats: UsageSample[] }
  /** THR-23: shows a project's notification (absent: none are shown, e.g. a headless server). */
  notify?: (notification: ThreadNotification) => void
  /** EVR-1: a thread does not wait on the person any more. */
  waitOver?: (over: ThreadWaitOver) => void
  /** THR-23: whether the app is in front, and the window (client) that has the focus. */
  focus?: () => { focused: boolean; clientId: string | null }
  /** THR-23: the notifier's timers (tests). */
  notifierTimers?: NotifierTimers
  /**
   * ART-47: keep each project's status board (its "Project status" page, a row per thread).
   * Absent or false: none is made (tests that are not about it).
   */
  statusBoards?: boolean
  /**
   * THR-20: one run of a scheduled task for a GitHub event its trigger matched (the session
   * manager's `runScheduledTask`). Absent: no GitHub event starts a run here.
   */
  runScheduledTask?: (input: { workspaceId: string; taskId: string; trigger: 'github'; event: GitHubEvent }) => Promise<unknown>
  /** THR-20: how the GitHub event watcher reads the repository (tests); default `gh api`. */
  githubEvents?: GitHubEventReader
  /** THR-21: how New issues start threads reads the repository's issues (tests); default `gh api`. */
  issues?: IssueReader
  /**
   * THR-23: a project runs in one window at a time, the first that opened it; another window shows it read-only
   * (default true, the desktop). RUN-08: the cloud runner sets false, so every member's client may act on a
   * project (roles are RUN-10's checks): the runner, not a window, runs it.
   */
  singleWindowOwner?: boolean
  /** Why nobody can trust a folder here, or null (the cloud runner: only a connected repository can be; default null). */
  trustRefusal?(folder: string): string | null
  /**
   * HND-02: a work item thread changed (its state, PR, branch or stop reason; at most one every 2 s per thread).
   * The cloud runner sends it to the platform as `work_item_thread.changed`; absent (the desktop): nothing is read.
   */
  workItemChanged?: (change: WorkItemThreadChanged) => void
  /** AUT-1: how a run stands that something from outside started (the cloud runner tells the platform; the desktop app sets none). */
  taskRunChanged?: (change: TaskRunChanged) => void
  /** AUT-5: threads of a project changed, perhaps the run of a task: its limits look again. */
  tasksChanged?: (workspaceId: string, projectId: string) => void
  /** CWK-2: the steps of a cloud run's thread changed (at most every 2 s per thread): `work_item_thread.steps`. */
  workItemStepsChanged?: (steps: WorkItemThreadStepsChanged) => void
  /** CWK-4: how a cloud run's change was tried out in the running application, once for each time: `work_item_thread.tried`. */
  workItemTried?: (tried: WorkItemThreadTried) => void
  /** DOR-1: a thread that somebody started from outside the app changed. The cloud runner sends it as `outside_thread.changed`. */
  outsideChanged?: (changed: OutsideThreadChanged) => void
  /** DOR-1: work from outside the app is switched off here (absent: it is not). */
  outsideOff?: () => boolean
  /** AUT-8: news of a workstream that lives in a channel. The cloud runner sends it as `workstream.news`; without it no workstream lives anywhere. */
  workstreamTold?: (told: WorkstreamTold) => void
  /** HND-02: the 2 s spacing's clock and timers (tests). */
  workItemEventTimers?: WorkItemEventTimers
  /** AUT-7: workstreams may have a goal that is a number. Absent: there are none here, as on the desktop. */
  goals?: {
    /** `cloud.workstream_goal`. */
    isOn(): boolean
    /** Whether a person may start work here now; `later` while nobody knows. */
    may(personId: string | undefined, act: 'threads' | 'commands'): 'yes' | 'no' | 'later'
    /** Asks a tool of a connected source that only reads, for this person. */
    askSource?(project: LoadedProject, personId: string | undefined): AskSource
    /** #2470: numbers of the company map. Absent: none can measure a goal here. */
    numbers?: GoalNumbersHost
    /** What a person did with a goal, for the audit log. */
    acted?(done: GoalActed): void
    /** The clock (tests). */
    clock?: Partial<Pick<GoalRoundsHost, 'now' | 'timers' | 'askAgainMs' | 'awayAgainMs' | 'settleMs'>>
  }
  /** MCH-2: threads of this workspace may work on machines of their own (only the cloud runner has them). */
  far?: FarOptions
  /** MCH-2: this is the machine of one thread. It runs here, and nothing else of its workstream does: the coordinator, the watchers and the notifications are its workspace's. */
  guest?: ThreadGuest
  log?: { info(message: string): void; warn(message: string): void }
}

/**
 * THR-06: the project's **Verify threads before review** and **Second opinion before review**
 * (THR-21's Project settings > General > Quality and review; both off by default).
 */
export function threadChecksOf(config: Parameters<typeof projectThreadSettings>[0]): ThreadChecks {
  const { verify, secondOpinion } = projectThreadSettings(config)
  return { verify, secondOpinion }
}

/** THR-20: the ids of a project's scheduled tasks in the workspace's automations.json. */
export function projectTaskIds(workspaceRoot: string, projectId: string): string[] {
  try {
    const config = JSON.parse(readFileSync(resolveAutomationsConfigPath(workspaceRoot), 'utf-8')) as { automations?: Record<string, unknown> }
    const scheduled = config.automations?.SchedulerTick
    if (!Array.isArray(scheduled)) return []
    return (scheduled as Array<Record<string, unknown>>)
      .filter(m => m && m.projectId === projectId && typeof m.id === 'string')
      .map(m => m.id as string)
  } catch {
    return []
  }
}

/** THR-20: the project's scheduled tasks, as far as their GitHub event triggers go (a trigger that cannot be read is none). */
export function githubTriggerTasks(workspaceRoot: string, projectId: string): GitHubTriggerTask[] {
  try {
    const config = JSON.parse(readFileSync(resolveAutomationsConfigPath(workspaceRoot), 'utf-8')) as { automations?: Record<string, unknown> }
    const scheduled = config.automations?.SchedulerTick
    if (!Array.isArray(scheduled)) return []
    return (scheduled as Array<Record<string, unknown>>)
      .filter(m => m && m.projectId === projectId && typeof m.id === 'string')
      .map(m => {
        const trigger = githubTriggerSchema.safeParse(m.githubTrigger)
        return {
          id: m.id as string,
          name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : 'Scheduled task',
          enabled: m.enabled !== false,
          ...(trigger.success ? { githubTrigger: trigger.data } : {}),
          ...(typeof m.githubTriggerSince === 'string' ? { githubTriggerSince: m.githubTriggerSince } : {}),
        }
      })
  } catch {
    return []
  }
}

/** THR-14: a report's recordings say "Recording no longer kept" when neither the run nor the Library's copy is there. */
function withRecordingsKept(threads: ThreadRecord[]): ThreadRecord[] {
  return threads.map(thread => (thread.lastReport?.report.recordings?.length
    ? { ...thread, lastReport: { ...thread.lastReport, report: recordingsKept(thread.lastReport.report) } }
    : thread))
}

function recordingsKept<R extends { recordings?: ThreadRecording[] }>(report: R): R {
  return { ...report, recordings: report.recordings?.map(r => ({ ...r, gone: ![r.video, r.copy, r.trace].some(file => !!file && existsSync(file)) })) }
}

/** What a workstream's setup command runs with: its variables, secrets and PORT. */
async function setupEnvOf(workspaceId: string, project: LoadedProject): Promise<Record<string, string>> {
  const { getProjectSecrets, projectRunEnv } = await import('@nexgile/shared/projects')
  const { getCredentialManager } = await import('@nexgile/shared/credentials')
  const needsSecrets = (project.config.environment?.secretNames?.length ?? 0) > 0
  const secrets = needsSecrets ? await getProjectSecrets(getCredentialManager(), workspaceId, project.config.id) : {}
  return projectRunEnv(project.config, secrets)
}

/** Why a thread may not work in `folder`, or null when it may. */
export type ThreadFolderRefusal = { reason: 'no_folder' } | { reason: 'untrusted'; folder: string }

export class ThreadsService {
  private coordinatorInstance: ProjectCoordinator | null = null
  private runnerInstance: ThreadRunner | null = null
  private prWatcherInstance: ThreadPrWatcher | null = null
  private readonly githubCli: ThreadGitHost
  /** THR-16: the projects the app has open (their page opened them since it started), watched for PRs. */
  private readonly openProjects = new Map<string, { workspaceId: string; projectId: string }>()
  /** THR-23: the window (RPC client) that runs each project (`workspace/project`): the first that opened it. */
  private readonly owners = new Map<string, string>()
  /** THR-23: the project page each window shows (`workspace/project`). */
  private readonly viewing = new Map<string, string>()
  private notifierInstance: ThreadNotifier | null = null
  private statusBoardInstance: StatusBoardKeeper | null = null
  private workItemEventsInstance: WorkItemThreadEvents | null = null
  private taskRunEventsInstance: TaskRunEvents | null = null
  private outsideInstance: OutsideThreads | null = null
  private outsideEventsInstance: OutsideThreadEvents | null = null
  private inChannelsInstance: ChannelWorkstreams | null = null
  /** The last press on a stack of a project, by the project's id. */
  private readonly stackPresses = new Map<string, Promise<void>>()
  /** HND-03: the desktop's own listeners of work item threads (its `desktop-` runs). */
  /** CWK-2: changes of runs that are being given to their threads (`<threadId>:<round>`). */
  private readonly runChanges = new Map<string, Promise<StartWorkItemThreadResult>>()
  private readonly workItemListeners = new Set<(change: WorkItemThreadChanged) => void>()
  private githubEventsInstance: GitHubEventWatcher | null = null
  private issuesInstance: IssueWatcher | null = null
  private goalsInstance: GoalRounds | null = null
  /** The hourly look at the open projects' idle threads (resolved after 7 days). */
  private idleSweep: ReturnType<typeof setInterval> | null = null

  constructor(readonly host: ThreadsServiceHost) {
    // RUN-19: the host's own Git host when it installed one (the cloud runner), else `gh`
    this.githubCli = host.github ?? defaultThreadGitHost()
  }

  /** The projects' coordinators (THR-03). Throws when this host runs no sessions. */
  get coordinator(): ProjectCoordinator {
    if (!this.coordinatorInstance) {
      const sessions = this.host.sessions
      if (!sessions) throw new Error('This server runs no project coordinator')
      this.coordinatorInstance = new ProjectCoordinator(
        {
          sessions,
          settings: () => this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS,
          changed: (workspaceId, projectId) => this.changed(workspaceId, projectId),
          projectChanged: (workspaceId) => this.host.onProjectChanged?.(workspaceId),
          isFolderTrusted,
          trustRefusal: folder => this.host.trustRefusal?.(folder) ?? null,
          // THR-04: a started thread runs as soon as it has a place.
          onThreadStarted: (workspaceId, project, thread) => {
            // THR-10: the threads it waits for that already started hear who now waits for them.
            this.runner.waitStarted(workspaceId, project.config.id, thread)
            void this.runner.schedule(workspaceId, project.config.id)
          },
          // THR-08: the person's choice on a Decision card a thread asked for.
          messageThread: (workspaceId, project, threadId, text, options) => this.runner.messageThread(workspaceId, project.config.id, threadId, text, options),
          // The coordinator's stop_thread, resolve_thread, and message_thread to a thread it or the app resolved.
          stopThread: (workspaceId, project, threadId, why) => this.runner.stopForCoordinator(workspaceId, project.config.id, threadId, why),
          resolveThread: (workspaceId, project, threadId) => this.runner.resolveThread(workspaceId, project.config.id, threadId, 'coordinator'),
          reopenThread: (workspaceId, project, threadId) => this.runner.reopenThread(workspaceId, project.config.id, threadId),
          ...(this.host.coordinatorSilentMs ? { silentMs: this.host.coordinatorSilentMs } : {}),
          providerAnswers: () => this.runner.providerMayAnswer(),
          // THR-24: Daily cap, over every project of every workspace.
          dailyCapRefusal: from => this.dailyCapRefusal(from),
          machinesOffer: () => this.farThreadsOf()?.knownOffer() ?? null,
          stacks: () => this.runner.stackPlans,
          dailyCapRoom: (from = []) => {
            const cap = Math.min((this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).dailyCap, threadsADay(from)?.most ?? Infinity)
            return { left: cap - this.threadsMadeToday(), cap }
          },
          // THR-17: what attempts run on, and the past usage their expected costs come from.
          attemptModel: (_workspaceId, root, profile, named) => (this.host.attemptModel ?? attemptModelOf)(root, profile, named),
          usageSamples: (root, sessionIds) => (this.host.usageSamples ?? usageSamplesOf)(root, sessionIds),
          // AUT-8: whoever wrote in a channel hears that there is no answer to come
          nothingToSay: (workspaceId, projectId, entry) => this.inChannels?.hasNothingToSay(workspaceId, projectId, entry),
          ...(this.goals ? { goals: this.goals } : {}),
          spentUsd: sessionId => sessions.costWithSubtasks?.(sessionId) ?? sessions.getSessionSnapshot?.(sessionId)?.tokenUsage?.costUsd ?? 0,
          log: this.host.log,
        },
        (workspaceId, projectIdOrSlug) => this.project(workspaceId, projectIdOrSlug),
      )
    }
    return this.coordinatorInstance
  }

  /** Runs the projects' threads (THR-04). Throws when this host runs no sessions. */
  get runner(): ThreadRunner {
    if (!this.runnerInstance) {
      const sessions = this.host.sessions
      if (!sessions) throw new Error('This server runs no threads')
      const { guest, far } = this.host
      const resolve = (workspaceId: string, projectIdOrSlug: string) => this.project(workspaceId, projectIdOrSlug)
      const host: ThreadRunnerHost = {
          sessions: guest ? sessionsWithNames(sessions) : sessions,
          settings: () => this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS,
          changed: (workspaceId, projectId) => this.changed(workspaceId, projectId),
          isFolderTrusted,
          libraryChanged: (workspaceId) => this.host.onProjectChanged?.(workspaceId),
          stopDevServers: async (sessionId) => {
            const host = this.host.devServers?.()
            if (!host) return 0
            const running = (await host.list(sessionId)).filter(server => server.running)
            await Promise.all(running.map(server => host.stop(sessionId, server.id)))
            return running.length
          },
          onReport: guest ? (_workspaceId, _project, thread, report) => { guest.reported(thread, report) } : (workspaceId, project, thread, report) => {
            // THR-23: a thread the app's closing, Pause or Archive stopped is told to the coordinator
            // quietly: it reads it at its next turn and starts no request on its own for it. Woken for
            // it, it told the person after Unarchive to retry a thread they had just resumed.
            if (thread.stopped && RESUMABLE_STOPS.includes(thread.stopped.reason)) {
              this.coordinator.threadEvent(workspaceId, project.config.id, thread, 'thread_report', stoppedNoteText([thread], thread.stopped.reason), true)
              return
            }
            // LST-3: a run that found nothing new is in the history of its task. Woken for it, the coordinator was asked each time to say nothing
            if (report.nothingNew) return
            this.coordinatorIfStarted?.threadReported(workspaceId, project.config.id, thread, report)
          },
          // THR-10: a thread's message to the coordinator, or its budget reached, wakes the coordinator.
          // Quiet ones (a waiter not at work, two threads messaging each other) are read at its next turn.
          onThreadEvent: guest ? (_workspaceId, _project, _thread, type, text, quiet) => { guest.event(type, text, quiet) } : (workspaceId, project, thread, type, text, quiet) => {
            this.coordinator.threadEvent(workspaceId, project.config.id, thread, type, text, quiet)
          },
          // THR-05: a worktree's setup command runs with the project's variables, secrets and PORT,
          // as Run setup does on the project page.
          setupEnv: setupEnvOf,
          ...(this.host.stacks ? { stacks: this.host.stacks } : {}),
          ...(this.goals ? { goalMoney: (project, thread) => this.goals!.moneyFor(project, thread), goalStep: (project, thread, usd) => { this.goals!.stepSeen(project, thread, usd) } } : {}),
          // MCH-2: a machine that one thread has does not see which names the threads elsewhere took
          worktrees: this.host.worktrees ?? (guest ? new ThreadWorktrees({ branchEnd: threadIdKey(guest.threadId), withIgnored: true, log: line => this.host.log?.info(line) }) : undefined),
          github: this.githubCli,
          ...(guest ? { only: { threadId: guest.threadId, messageProject: (_sessionId, input) => guest.messageProject(input) } } : {}),
          // THR-16: a thread's new PR is read by the watcher at once.
          prFound: guest ? undefined : (workspaceId, project, threadId) => {
            this.watchProject(workspaceId, project.config.id)
            void this.prWatcher.poll(workspaceId, project.config.id, threadId)
          },
          sharePreview: (app) => threadPreviewHost()?.(app),
          keepAwake: (on) => this.host.keepAwake?.(on),
          providerAnswers: () => this.coordinatorIfStarted?.providerMayAnswer(),
          setSessionTools: (sessionId, tools) => this.host.setSessionTools?.(sessionId, tools),
          // THR-06: Verify threads / Second opinion before review, from the project's settings.
          checks: (project) => threadChecksOf(project.config),
          // THR-14: threads' apps run in the desktop app's named terminals.
          apps: new ThreadApps({ ...this.host.apps, host: () => this.host.devServers?.() ?? null, log: this.host.log }),
          browser: () => this.host.tryOutBrowser?.() ?? null,
          log: this.host.log,
      }
      if (guest) this.runnerInstance = new GuestThreadRunner(host, resolve)
      else if (far) {
        const projects = () => far.workspaces().flatMap(({ id, rootPath }) => loadWorkspaceProjects(rootPath).map(project => ({ workspaceId: id, project })))
        this.runnerInstance = new HomeThreadRunner(host, resolve, far, projects)
      } else this.runnerInstance = new ThreadRunner(host, resolve)
      this.farThreads?.start()
    }
    return this.runnerInstance
  }

  /** MCH-2: the threads of this workspace that work on machines of their own; null where there are none. */
  get farThreads(): FarThreads | null {
    return this.runnerInstance instanceof HomeThreadRunner ? this.runnerInstance.far : null
  }

  /**
   * THR-16: watches the open PRs of the threads of the projects the app has open: failing checks
   * and review comments go to the thread as GitHub's data, Merge when ready merges.
   */
  get prWatcher(): ThreadPrWatcher {
    if (!this.prWatcherInstance) {
      this.prWatcherInstance = new ThreadPrWatcher(
        {
          projects: () => this.watchedProjects(),
          resolve: (workspaceId, projectIdOrSlug) => this.project(workspaceId, projectIdOrSlug),
          pollMinutes: () => (this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).prPollMinutes,
          place: (project, thread) => this.runner.prPlaceOf(project, thread),
          notifyThread: (workspaceId, projectId, threadId, text) => this.runner.notifyFromGitHub(workspaceId, projectId, threadId, text),
          turnStarted: threadId => this.runner.turnStarted(threadId),
          resolveThread: (workspaceId, projectId, threadId) => this.runner.resolveThread(workspaceId, projectId, threadId, 'coordinator'),
          endMergeGrant: (thread) => this.runner.endMergeGrant(thread.sessionId),
          lookUpPr: (workspaceId, projectId, threadId) => this.runner.lookUpMissedPr(workspaceId, projectId, threadId),
          lookForLater: (workspaceId, projectId, threadId, target) => this.runner.lookForLater(workspaceId, projectId, threadId, target),
          keepStacks: { isOn: () => this.runner.stacks.isOn(), now: (workspaceId, project) => this.runner.keepStacks(workspaceId, project) },
          followTemplate: (workspaceId, projectId, threadId, target, base) => this.runner.followTemplate(workspaceId, projectId, threadId, target, base),
          followCode: (workspaceId, projectId, threadId, target, at) => this.runner.followCode(workspaceId, projectId, threadId, target, at),
          notifyFromApp: (workspaceId, projectId, threadId, text) => this.runner.tellFromApp(workspaceId, projectId, threadId, text),
          changed: (workspaceId, projectId) => this.changed(workspaceId, projectId),
          log: this.host.log,
        },
        this.githubCli,
        this.host.prWatchTimers,
      )
    }
    return this.prWatcherInstance
  }

  /**
   * THR-20: runs the open projects' scheduled tasks on the GitHub events their triggers match,
   * reading each repository with `gh api` at the project's PR interval.
   */
  get githubEvents(): GitHubEventWatcher {
    if (!this.githubEventsInstance) {
      this.githubEventsInstance = new GitHubEventWatcher(
        {
          projects: () => this.watchedProjects(),
          resolve: (workspaceId, projectIdOrSlug) => this.project(workspaceId, projectIdOrSlug),
          tasks: (project) => githubTriggerTasks(project.workspaceRootPath, project.config.id),
          pollMinutes: (project) => projectPrPollMinutes(project.config, (this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).prPollMinutes),
          folder: (project) => this.githubFolder(project),
          threads: (project) => readThreadsIndex(project.workspaceRootPath, project.config.slug).threads,
          active: (project) => this.runsThreads(project),
          run: async (workspaceId, taskId, event) => this.host.runScheduledTask?.({ workspaceId, taskId, trigger: 'github', event }),
          renamedMainBranch: async (cwd, isNamed) => {
            const was = await defaultBranchOf(cwd)
            const now = was && isNamed(was) ? await followDefaultBranch(cwd, was) : null
            return was && now ? { was, now } : null
          },
          note: (project, taskId, entry) => appendAutomationHistoryEntry(
            project.workspaceRootPath,
            createPromptHistoryEntry({ matcherId: taskId, ok: true, skipped: entry.skipped, trigger: 'github', event: entry.event }),
          ),
          log: this.host.log,
        },
        this.host.githubEvents,
        this.host.prWatchTimers,
      )
    }
    return this.githubEventsInstance
  }

  /** THR-21: starts a thread for each new issue of the open projects' repositories, where the person turned that on. */
  get issues(): IssueWatcher {
    this.issuesInstance ??= new IssueWatcher(
      {
        projects: () => this.watchedProjects(),
        resolve: (workspaceId, projectIdOrSlug) => this.project(workspaceId, projectIdOrSlug),
        setting: (project) => projectThreadSettings(project.config).issueThreads,
        pollMinutes: (project) => projectPrPollMinutes(project.config, (this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).prPollMinutes),
        // A folder that is not trusted runs no thread, and nothing is read in it
        folder: (project) => (this.folderRefusal(project) ? undefined : this.githubFolder(project)),
        active: (project) => this.runsThreads(project),
        start: async (workspaceId, project, issue) => {
          await this.coordinator.startIssueThread(workspaceId, project, { title: issueThreadTitle(issue), task: issueThreadTask(issue) })
        },
        changed: (workspaceId, projectId) => this.changed(workspaceId, projectId),
        log: this.host.log,
      },
      this.host.issues,
      this.host.prWatchTimers,
    )
    return this.issuesInstance
  }

  /** AUT-7: the regular work on the workstreams' goals; null where there are none. On the machine of one thread they are its workspace's. */
  get goals(): GoalRounds | null {
    const { goals } = this.host
    if (!goals || this.host.guest) return null
    this.goalsInstance ??= new GoalRounds({
      resolve: (workspaceId, projectIdOrSlug) => this.project(workspaceId, projectIdOrSlug),
      isOn: goals.isOn,
      measurer: (_workspaceId, project, personId, goal, timeZone) => new GoalMeasurer({
        worktrees: this.goalWorktrees, github: this.githubCli, ...(goals.askSource ? { askSource: goals.askSource(project, personId) } : {}),
        ...(goals.numbers ? { askNumber: askNumbers(goals.numbers, project, personId, goal ?? undefined, timeZone) } : {}),
        ...(this.host.log ? { log: this.host.log } : {}),
      }),
      worktrees: this.goalWorktrees,
      env: setupEnvOf,
      isFolderTrusted,
      spentUsd: thread => this.runner.spentUsdOf(thread),
      isWithoutPrice: thread => this.runner.isWithoutPrice(thread),
      may: goals.may,
      ask: (workspaceId, project, round) => { this.coordinator.goalRound(workspaceId, project.config.id, round) },
      moneyCame: (workspaceId, project, threadIds) => { this.runner.goalMoneyCame(workspaceId, project, threadIds) },
      giveMoney: (workspaceId, project, threadId, goal) => { this.runner.giveGoalMoney(workspaceId, project, threadId, goal) },
      changed: (workspaceId, projectId) => this.changed(workspaceId, projectId),
      ...(goals.acted ? { acted: goals.acted } : {}),
      ...(goals.numbers ? { stands: goals.numbers.stands, hasNumbers: goals.numbers.isOn } : {}),
      ...goals.clock,
      ...(this.host.log ? { log: this.host.log } : {}),
    })
    return this.goalsInstance
  }

  private get goalWorktrees(): ThreadWorktrees {
    this.goalWorktreesInstance ??= this.host.worktrees ?? new ThreadWorktrees({ log: line => this.host.log?.info(line) })
    return this.goalWorktreesInstance
  }
  private goalWorktreesInstance: ThreadWorktrees | null = null

  /** Where `gh` reads a project's repository: its folder, or nothing. */
  private githubFolder(project: LoadedProject): string | undefined {
    const folder = (project.config.workingDirectory ?? '').trim()
    return folder && folder !== 'none' ? expandPath(folder) : undefined
  }

  /** Whether the project runs threads now: Threads on, not archived, not paused. */
  private runsThreads(project: LoadedProject): boolean {
    return (this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).enabled
      && !project.config.archivedAt
      && !readThreadsIndex(project.workspaceRootPath, project.config.slug).paused
  }

  /**
   * THR-04: Settings → Workstreams' Threads at once changed: each open project's Queued threads start
   * if they now have a place (a project with its own Threads at once keeps it).
   */
  scheduleOpenProjects(): void {
    if (!this.runnerInstance) return
    for (const { workspaceId, projectId } of this.watchedProjects()) void this.runnerInstance.schedule(workspaceId, projectId)
  }

  /**
   * The projects the app has open that are still there. The page of a project that is being deleted
   * reads it once more and opens it again, and its folder can go without the app: neither is watched.
   */
  private watchedProjects(): Array<{ workspaceId: string; projectId: string }> {
    return [...this.openProjects.values()].filter(({ workspaceId, projectId }) => {
      const root = this.host.resolveWorkspaceRoot(workspaceId)
      return !!root && loadProjectById(root, projectId) !== null
    })
  }

  /** THR-16: the app has the project open (its page opened it): its threads' PRs are watched from now on. */
  watchProject(workspaceId: string, projectId: string): void {
    // MCH-2: on the machine of one thread nothing is watched. That is its workspace's
    if (this.host.guest) return
    const key = `${workspaceId}/${projectId}`
    if (!this.openProjects.has(key)) {
      this.openProjects.set(key, { workspaceId, projectId })
      this.lockThreadModes(workspaceId, projectId)
    }
    this.prWatcher.start()
    // THR-20: and its scheduled tasks' GitHub event triggers, where a run can start.
    if (this.host.runScheduledTask) this.githubEvents.start()
    // THR-21: and the new issues of its repository.
    this.issues.start()
    // THR-23: what the project's notifications compare with from now on.
    this.notifier?.baseline(workspaceId, projectId)
    // ART-47: its status board, as the threads are now (a board made before, or the first one).
    this.statusBoards?.changed(workspaceId, projectId)
    // AUT-7: and the rounds of its goal: what is due begins, once
    this.goals?.look(workspaceId, projectId)
    // Threads idle for 7 days are resolved by themselves: now, and every hour while the app runs.
    this.resolveIdleThreads(workspaceId, projectId)
    this.startIdleSweep()
  }

  /** Resolves a project's threads idle for 7 days (its Resolve threads by themselves setting decides). */
  private resolveIdleThreads(workspaceId: string, projectId: string): void {
    if (!this.host.sessions) return
    void this.runner.resolveIdleThreads(workspaceId, projectId).catch((error: unknown) => {
      this.host.log?.warn(`[threads] could not resolve idle threads: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  private startIdleSweep(): void {
    const every = this.host.idleSweepMs ?? 60 * 60_000
    if (this.idleSweep || every <= 0 || !this.host.sessions) return
    this.idleSweep = setInterval(() => {
      for (const { workspaceId, projectId } of this.watchedProjects()) this.resolveIdleThreads(workspaceId, projectId)
    }, every)
    // Never keeps the app (or a test) running by itself.
    ;(this.idleSweep as { unref?: () => void }).unref?.()
  }

  /**
   * Threads keep the mode their project chose: a thread started before that rule (its session
   * not locked yet) is locked when its project is first opened, so its pane shows no mode picker;
   * so is the project's coordinator.
   */
  private lockThreadModes(workspaceId: string, projectId: string): void {
    const lock = this.host.sessions?.lockSessionMode
    if (!lock) return
    try {
      const { workspaceRootPath: root, config } = this.project(workspaceId, projectId)
      const index = readThreadsIndex(root, config.slug)
      // The coordinator stays the coordinator too
      if (index.coordinatorSessionId) lock.call(this.host.sessions, index.coordinatorSessionId)
      for (const thread of index.threads) {
        if (thread.sessionId) lock.call(this.host.sessions, thread.sessionId)
      }
    } catch (error) {
      this.host.log?.warn(`[threads] could not lock the modes of a project's threads: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // ─── Windows and notifications (THR-23) ───────────────────────────────────

  /** THR-23: tells the person about the project's threads and coordinator; null where the host shows no notifications. */
  get notifier(): ThreadNotifier | null {
    if (!this.host.notify || this.host.guest) return null
    this.notifierInstance ??= new ThreadNotifier({
      resolve: (workspaceId, projectIdOrSlug) => this.project(workspaceId, projectIdOrSlug),
      view: (workspaceId, projectId) => this.viewOf(workspaceId, projectId),
      notify: (notification) => this.host.notify?.(notification),
      waitOver: (over) => this.host.waitOver?.(over),
      ...(this.host.notifierTimers ? { timers: this.host.notifierTimers } : {}),
      log: this.host.log,
    })
    return this.notifierInstance
  }

  /** ART-47: keeps the projects' status boards; null where the host keeps none. */
  get statusBoards(): StatusBoardKeeper | null {
    if (!this.host.statusBoards || this.host.guest) return null
    this.statusBoardInstance ??= new StatusBoardKeeper({
      resolve: (workspaceId, projectIdOrSlug) => this.project(workspaceId, projectIdOrSlug),
      log: this.host.log,
    })
    return this.statusBoardInstance
  }

  /** Whether the app is in front, and whether this project's page is on screen in the window that has the focus. */
  private viewOf(workspaceId: string, projectId: string): { focused: boolean; onScreen: boolean } {
    const focus = this.host.focus?.() ?? { focused: false, clientId: null }
    const onScreen = focus.focused && !!focus.clientId && this.viewing.get(focus.clientId) === `${workspaceId}/${projectId}`
    return { focused: focus.focused, onScreen }
  }

  /**
   * THR-23: a window opened the project. A project runs in one window at a time, the first that
   * opened it; true when that is this window (`clientId`), or when the caller is no window.
   */
  claimProject(workspaceId: string, projectId: string, clientId: string | undefined): boolean {
    if (!clientId || this.host.singleWindowOwner === false) return true
    const key = `${workspaceId}/${projectId}`
    const owner = this.owners.get(key)
    if (!owner) {
      this.owners.set(key, clientId)
      this.host.log?.info(`[threads] project ${projectId} runs in window ${clientId}`)
      return true
    }
    return owner === clientId
  }

  /** THR-23: whether another window runs the project (this one shows it read-only). */
  runningElsewhere(workspaceId: string, projectId: string, clientId: string | undefined): boolean {
    if (!clientId || this.host.singleWindowOwner === false) return false
    const owner = this.owners.get(`${workspaceId}/${projectId}`)
    return !!owner && owner !== clientId
  }

  /** THR-23: refuses a change from a window that shows the project read-only. */
  refuseElsewhere(workspaceId: string, projectIdOrSlug: string, clientId: string | undefined): void {
    if (this.runningElsewhere(workspaceId, this.project(workspaceId, projectIdOrSlug).config.id, clientId)) throw new Error(RUNNING_ELSEWHERE_REFUSAL)
  }

  /** THR-23: the project page a window shows (null: none). */
  setViewing(clientId: string | undefined, workspaceId: string, projectId: string | null): void {
    if (!clientId) return
    if (projectId) this.viewing.set(clientId, `${workspaceId}/${projectId}`)
    else this.viewing.delete(clientId)
  }

  /**
   * THR-23: a window closed (or reloaded). The projects it ran are free: the next window that
   * opens one runs it, and the windows showing one hear that it changed. RUN-08: with `singleWindowOwner` false no
   * window owns a project, so only the page it showed is forgotten.
   */
  releaseClient(clientId: string): void {
    this.viewing.delete(clientId)
    if (this.host.singleWindowOwner === false) return
    for (const [key, owner] of this.owners) {
      if (owner !== clientId) continue
      this.owners.delete(key)
      const [workspaceId, projectId] = key.split('/') as [string, string]
      this.host.log?.info(`[threads] project ${projectId} no longer runs in window ${clientId}`)
      this.host.onChanged({ workspaceId, projectId })
    }
  }

  /** THR-23 **Archive project**: its coordinator and working threads stop, and nothing starts until it is back. */
  async archiveProject(workspaceId: string, projectIdOrSlug: string): Promise<void> {
    const { config } = this.project(workspaceId, projectIdOrSlug)
    await this.runner.archive(workspaceId, config.id)
    await this.coordinatorIfStarted?.pause(workspaceId, config.id)
    this.changed(workspaceId, config.id)
  }

  /** THR-23 **Delete project…**: its threads stop and their worktrees go, but those with unpushed work. Returns those kept. */
  async removeProjectThreads(workspaceId: string, projectIdOrSlug: string, options: { unpushed?: boolean } = {}): Promise<string[]> {
    const { config } = this.project(workspaceId, projectIdOrSlug)
    await this.coordinatorIfStarted?.pause(workspaceId, config.id)
    const kept = await this.runner.removeForDelete(workspaceId, config.id, options)
    const key = `${workspaceId}/${config.id}`
    this.openProjects.delete(key)
    this.owners.delete(key)
    return kept
  }

  /** The coordinator, only once something made it (its tools look it up per call). */
  get coordinatorIfStarted(): ProjectCoordinator | null {
    return this.coordinatorInstance
  }

  /** The project, by id or slug, with its workspace folder. Throws when either is not found. */
  project(workspaceId: string, projectIdOrSlug: string): LoadedProject {
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!root) throw new Error(`Workspace not found: ${workspaceId}`)
    const project = loadProject(root, projectIdOrSlug) ?? loadProjectById(root, projectIdOrSlug)
    if (!project) throw new Error(`Project not found: ${projectIdOrSlug}`)
    return project
  }

  /** What the project page's Chat, Threads and Overview tabs show. */
  getProjectState(workspaceId: string, projectIdOrSlug: string): ProjectThreadsState {
    const project = this.project(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const index = readThreadsIndex(root, config.slug)
    const folder = config.workingDirectory?.trim() || null
    const since = this.coordinatorInstance?.workingSince(config.id)
    const heard = this.coordinatorInstance?.heardTimes(config.id)
    return {
      projectId: config.id,
      projectSlug: config.slug,
      chat: readProjectChat(root, config.slug).map(entry => (entry.kind === 'thread_report' && entry.report.recordings?.length ? { ...entry, report: recordingsKept(entry.report) } : entry)),
      threads: withRecordingsKept(this.wakeSnoozed(root, config.slug)),
      ...(threadAppCommand(config) && this.host.sessions && this.host.devServers?.() ? { appsAvailable: true } : {}),
      folder,
      folderTrusted: folder ? isFolderTrusted(folder) : null,
      ...(this.runner.stacks.isOn() ? { stacks: true } : {}),
      coordinatorWorking: this.coordinatorInstance?.isWorking(config.id) ?? false,
      ...(since === undefined ? {} : { coordinatorWorkingMs: Math.max(0, Date.now() - since) }),
      ...(index.coordinatorSessionId ? { coordinatorSessionId: index.coordinatorSessionId } : {}),
      coordinatorSilent: this.coordinatorInstance?.isSilent(config.id) ?? false,
      ...(this.coordinatorInstance?.retryingLine(config.id) ? { coordinatorRetrying: this.coordinatorInstance.retryingLine(config.id) } : {}),
      ...(heard === undefined ? {} : { coordinatorHeard: heard }),
      ...(index.paused ? { pausedAt: index.paused.at } : {}),
      ...(index.channelHomes?.length ? { channels: index.channelHomes } : {}),
    }
  }

  // ─── /btw side questions (THR-09) ─────────────────────────────────────────

  private sideQuestionsInstance: ProjectSideQuestions | null = null

  private get sideQuestions(): ProjectSideQuestions {
    this.sideQuestionsInstance ??= new ProjectSideQuestions(
      this.host.askSideQuestion ?? (async (request) => {
        const { askWorkspaceModel } = await import('../sessions/session-manager/mini-completion')
        return askWorkspaceModel({ ...request, purpose: 'project-btw' })
      }),
      this.host.log,
    )
    return this.sideQuestionsInstance
  }

  /**
   * THR-09: a `/btw` side question about the project, answered from the project as the coordinator
   * sees it now. It changes nothing and reaches neither the coordinator nor a thread.
   */
  async askSideQuestion(workspaceId: string, projectIdOrSlug: string, asked: string, exchangeId: string, by?: string): Promise<BtwExchange> {
    const project = this.project(workspaceId, projectIdOrSlug)
    const question = await this.keepable(workspaceId, projectIdOrSlug, asked, by)
    const { workspaceRootPath: root, config } = project
    const folder = config.workingDirectory?.trim() ? expandPath(config.workingDirectory.trim()) : null
    const settings = this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS
    const snapshot = buildProjectSnapshot({
      project: {
        name: config.name,
        goal: config.goal,
        folder,
        folderIsGit: folder ? existsSync(folder) && findGitRoot(folder) !== null : false,
        folderTrusted: folder ? isFolderTrusted(folder) : null,
        openPullRequests: config.threadsOpenPullRequests !== false,
        landing: projectLanding(config).landing,
        maxAtOnce: projectThreadsAtOnce(config, settings.maxAtOnce),
        startPolicy: projectThreadSettings(config).startPolicy,
      },
      instructions: config.details ?? '',
      memory: loadProjectMemory(root, config.slug, 1500) ?? '',
      threads: readThreadsIndex(root, config.slug).threads,
      chat: readProjectChat(root, config.slug),
    }, SIDE_QUESTION_CONTEXT_MAX_CHARS)
    return this.sideQuestions.answer(root, config.slug, snapshot, question, exchangeId)
  }

  /** CTL-13: words of a person as the workstream may keep them: what a rule for messages hides, or asks about, has a sign in its place. Throws where one refuses. */
  async keepable(workspaceId: string, projectIdOrSlug: string, text: string, by?: string): Promise<string> {
    return (await this.looked(workspaceId, projectIdOrSlug, text, by)).texts[0]!
  }
  private async looked(workspaceId: string, projectIdOrSlug: string, text: string, by?: string): Promise<KeptWords> {
    // On a computer of one's own nobody makes rules, so the project need not be read
    if (!hasMessageRules()) return { texts: [text] }
    return lookAtWords([text], { chat: workstreamChat(this.project(workspaceId, projectIdOrSlug).config.id), ...(by && { work: [`person:${by}`] }) })
  }

  /** THR-09: the project's earlier side questions (the last 20, at most 30 days old). */
  getSideQuestions(workspaceId: string, projectIdOrSlug: string): BtwExchange[] {
    const { workspaceRootPath: root, config } = this.project(workspaceId, projectIdOrSlug)
    return this.sideQuestions.history(root, config.slug)
  }

  /** Words of a person that the app sends to the workstream's chat for them, after the rules for messages looked at them (CTL-13). */
  async tellCoordinator(workspaceId: string, projectIdOrSlug: string, text: string, author?: MessageAuthor): Promise<void> {
    const { texts, underRules } = await this.looked(workspaceId, projectIdOrSlug, text, author?.id)
    this.coordinator.postMessage(workspaceId, projectIdOrSlug, texts[0]!, [], undefined, author, { underRules })
  }

  /** THR-09: **Stop** a side answer still running. */
  stopSideQuestion(exchangeId: string): void {
    this.sideQuestions.stop(exchangeId)
  }

  /** THR-09: **Clear** the project's side questions. */
  clearSideQuestions(workspaceId: string, projectIdOrSlug: string): void {
    const { workspaceRootPath: root, config } = this.project(workspaceId, projectIdOrSlug)
    this.sideQuestions.clear(root, config.slug)
  }

  // ─── Limits, Pause, and chats brought into projects (THR-24) ──────────────

  /** New threads of every project together since local midnight (resolved and moved ones too). */
  threadsMadeToday(now = Date.now()): number {
    const since = startOfLocalDay(now)
    const roots = new Set(this.host.workspaceRoots?.() ?? [])
    let made = 0
    for (const root of roots) {
      let projects: ReturnType<typeof loadWorkspaceProjects> = []
      try {
        projects = loadWorkspaceProjects(root)
      } catch {
        continue
      }
      for (const { config } of projects) {
        try {
          made += threadsMadeSince(readThreadsIndex(root, config.slug).threads, since)
        } catch { /* an unreadable project counts nothing */ }
      }
    }
    return made
  }

  /** The disk of the workspace runs short: threads that nobody works in give their worktrees back until `hasRoom`. Returns how many. */
  async makeDiskRoom(workspaces: ReadonlyArray<{ id: string; rootPath: string }>, hasRoom: () => boolean): Promise<number> {
    return this.host.sessions ? this.runner.makeDiskRoom(workspaces, hasRoom) : 0
  }

  /** The sets of rules say something else now (CTL-6): threads beyond how many may work at the same time stop, and those that waited look again. */
  async rulesChanged(workspaceId: string): Promise<void> {
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (root && this.host.sessions) await this.runner.rulesChanged(workspaceId, loadWorkspaceProjects(root))
  }

  /** Why a new thread may not start now (the daily cap is reached, or that of a set of rules for work `from` there: CTL-6), or null. */
  dailyCapRefusal(from: readonly string[] = []): string | null {
    const made = this.threadsMadeToday()
    const rule = threadsADay(from)
    if (rule && made >= rule.most) {
      noteRefusedWork({ by: 'rules', what: 'threadsADay', from })
      return rule.refusal
    }
    return dailyCapRefusal((this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).dailyCap, made, isSandboxForced() ? localTimeZone() : null)
  }

  /**
   * **Threads: Pause** the project: its coordinator and working threads stop, nothing new starts,
   * and its chat takes no message until Resume.
   */
  async pauseProject(workspaceId: string, projectIdOrSlug: string): Promise<void> {
    const { config } = this.project(workspaceId, projectIdOrSlug)
    await this.runner.pause(workspaceId, config.id)
    await this.coordinatorIfStarted?.pause(workspaceId, config.id)
    this.changed(workspaceId, config.id)
  }

  /** **Threads: Resume**: queued threads start, and the coordinator goes on with what waited. */
  async resumeProject(workspaceId: string, projectIdOrSlug: string): Promise<void> {
    const { config } = this.project(workspaceId, projectIdOrSlug)
    await this.runner.resume(workspaceId, config.id)
    this.coordinator.resume(workspaceId, config.id)
    this.goals?.look(workspaceId, config.id)
    this.changed(workspaceId, config.id)
  }

  /** A chat as Continue and Move read it, refused when it is no chat of the person's own. */
  private async ownChat(workspaceId: string, sessionId: string) {
    const getSession = this.host.sessions?.getSession
    const session = getSession ? await getSession.call(this.host.sessions, sessionId) : null
    if (!session) throw new Error('There is no chat open to continue or move.')
    const title = nameFromChatTitle(session.name, 'Continued chat')
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (this.runnerInstance?.isThreadSession(sessionId) || (root && this.isProjectThreadOrCoordinator(root, sessionId))) throw new Error(`"${title}" is already a workstream's coordinator or thread.`)
    if (session.parentSessionId) throw new Error(`"${title}" is a sub-task of another chat. Continue or move the chat that started it instead.`)
    const raw = session.workingDirectory?.trim()
    const folder = raw && raw !== 'none' ? expandPath(raw) : undefined
    return { session, title, folder }
  }

  /**
   * **Threads: Continue This Chat as a Project**: a new project named after the chat, with its
   * folder (`target` new), or an existing project (`target` its id), picks up the chat's work.
   * The chat itself is not changed; one still running keeps running.
   */
  async continueChatAsProject(workspaceId: string, sessionId: string, target: { projectId?: string }): Promise<{ projectId: string; projectSlug: string; created: boolean }> {
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!root) throw new Error(`Workspace not found: ${workspaceId}`)
    const { session, title, folder } = await this.ownChat(workspaceId, sessionId)
    const transcript = chatTranscript(session.messages.map(m => ({ role: m.role, content: m.content, hidden: m.hidden || m.isIntermediate })))
    const running = !!session.isProcessing
    if (target.projectId) {
      const project = this.project(workspaceId, target.projectId)
      if (readThreadsIndex(root, project.config.slug).paused) throw new Error(`"${project.config.name}" is paused. Resume it to send messages.`)
      this.coordinator.continueChat(workspaceId, project.config.id, {
        sessionId, title, running,
        text: continuedFromChatText({ title, running, transcript, newProject: false }),
        pickUp: pickUpChatMessage(title),
      })
      return { projectId: project.config.id, projectSlug: project.config.slug, created: false }
    }
    const config = createProjectWithContext(root, {
      name: title,
      ...(folder && existsSync(folder) ? { workingDirectory: folder } : {}),
    })
    this.host.log?.info(`[threads] the chat ${sessionId} continues as the new project ${config.slug}`)
    this.host.onProjectChanged?.(workspaceId)
    this.coordinator.continueChat(workspaceId, config.id, {
      sessionId, title, running,
      text: continuedFromChatText({ title, running, transcript, newProject: true }),
    })
    return { projectId: config.id, projectSlug: config.slug, created: true }
  }

  /**
   * THR-18: the project's threads, with each snooze that no longer holds taken off (its time
   * passed, or the thread needs the person for something new), so answering a woken thread does
   * not hide it again.
   */
  private wakeSnoozed(root: string, slug: string): ThreadRecord[] {
    const threads = readThreadsIndex(root, slug).threads
    const now = Date.now()
    const woken = threads.filter(th => th.snoozed && !snoozeHolds(th.snoozed, needsYouKeys(th), now)).map(th => th.id)
    if (woken.length === 0) return threads
    return updateThreads(root, slug, all => {
      for (const th of all) if (woken.includes(th.id)) th.snoozed = undefined
    })
  }

  /**
   * PRQ-10: **Merge stack from below** (and no longer) turns Merge when ready on for each open part up to `threadId`, all or none; the watcher then merges each
   * once it is ready and nothing below it is left. The other two say how a part goes on whose part below was closed.
   */
  async stackAction(workspaceId: string, projectIdOrSlug: string, threadId: string, action: StackAction, personId?: string): Promise<void> {
    if (!this.runner.stacks.isOn()) throw new Error('Stacks of pull requests are switched off here.')
    const { id } = this.project(workspaceId, projectIdOrSlug).config
    // One press after the other: what the next one finds is what the one before it left. Several people who pressed at the same moment each found that
    // nobody had, and the chat said so once for each of them
    const before = this.stackPresses.get(id) ?? Promise.resolve()
    const press = before.catch(() => {}).then(() => this.stackActionNow(workspaceId, id, threadId, action, personId))
    this.stackPresses.set(id, press)
    try {
      await press
    } finally {
      if (this.stackPresses.get(id) === press) this.stackPresses.delete(id)
    }
  }

  private async stackActionNow(workspaceId: string, projectId: string, threadId: string, action: StackAction, personId?: string): Promise<void> {
    const project = this.project(workspaceId, projectId)
    const { workspaceRootPath: root, config } = project
    const { threads } = readThreadsIndex(root, config.slug)
    const parts = partsUpTo(threadId, threads)
    if (parts.length === 0) throw new Error(`Thread not found: ${threadId}`)
    if (action === 'take_along' || action === 'go_without') {
      await this.runner.stacks.letGo(workspaceId, project, threadId, action === 'take_along' ? 'along' : 'without')
      void this.runner.schedule(workspaceId, config.id)
      return
    }
    const isOn = action === 'merge'
    const open = isOn ? mergeableParts(parts) : parts.filter(part => part.pr?.mergeWhenReady)
    if (isOn && open.length === 0) throw new Error('No pull request of this stack can be merged now.')
    const changes = open.filter(part => !!part.pr!.mergeWhenReady !== isOn)
    for (const part of isOn ? changes : []) {
      const refused = mayNotMergeItself([...threadFrom(part), ...(personId ? [`person:${personId}`] : [])])
      if (refused) throw new Error(refused)
    }
    // pressed twice, or by two people: the first one's holds
    if (changes.length === 0) return
    // all of them before the first is looked at, so that a person can stop it at once
    await Promise.all(changes.map(part => this.prWatcher.setMergeWhenReady(workspaceId, config.id, part.id, isOn, personId)))
    this.runner.sayOfStack(workspaceId, project, parts.at(-1)!.id, { what: isOn ? 'merging' : 'merge_stopped', count: open.length })
  }

  /**
   * THR-18: the person renames, pins, colors or snoozes a thread from its Overview row. Only the
   * project page calls this; the coordinator has no tool that sets them. Returns the thread.
   */
  setThreadMarks(workspaceId: string, projectIdOrSlug: string, threadId: string, patch: ThreadMarksPatch): ThreadRecord {
    const { workspaceRootPath: root, config } = this.project(workspaceId, projectIdOrSlug)
    let title: string | undefined
    if (patch.title !== undefined) {
      const valid = typeof patch.title === 'string' ? validThreadTitle(patch.title) : null
      if (!valid) throw new Error("A thread's title needs 1 to 80 characters.")
      title = valid
    }
    if (patch.color != null && !(THREAD_COLORS as readonly string[]).includes(patch.color)) {
      throw new Error(`Unknown color: ${String(patch.color)}`)
    }
    const now = Date.now()
    const until = patch.snooze?.until
    if (until !== undefined) {
      const at = Date.parse(until)
      if (!Number.isFinite(at)) throw new Error(`Not a time: ${until}`)
      if (at <= now) throw new Error('Pick a time later than now.')
    }
    let changed: ThreadRecord | undefined
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th) return
      if (title !== undefined) th.title = title
      if (patch.pinned !== undefined) th.pinned = patch.pinned || undefined
      if (patch.color !== undefined) th.color = patch.color ?? undefined
      if (patch.snooze !== undefined) {
        th.snoozed = patch.snooze === null
          ? undefined
          : newSnooze(new Date(now).toISOString(), until !== undefined ? new Date(Date.parse(until)).toISOString() : undefined, needsYouKeys(th))
      }
      changed = th
    })
    if (!changed) throw new Error(`Thread not found: ${threadId}`)
    // The thread's chat takes the new title too.
    const sessionId = changed.sessionId
    if (title !== undefined && sessionId && this.host.sessions?.renameSession) {
      void this.host.sessions.renameSession(sessionId, title).catch((error: unknown) => {
        this.host.log?.warn(`[threads] could not rename session ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    this.changed(workspaceId, config.id)
    return changed
  }

  /**
   * THR-06: the person's **Edit** / **Add** of a thread's "Done when" lines on its card: at most
   * `THREADS_MAX_DONE_WHEN` lines of `THREADS_DONE_WHEN_MAX` characters. What Verify found goes
   * (it checked other lines), and the thread is told with its next message from the app.
   */
  setDoneWhen(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string): ThreadRecord {
    const { workspaceRootPath: root, config } = this.project(workspaceId, projectIdOrSlug)
    const lines = readDoneWhenLines(typeof text === 'string' ? text : '')
    const over = doneWhenOverLimit(lines)
    if (over === 'too_many') throw new Error(`A thread takes at most ${THREADS_MAX_DONE_WHEN} "Done when" lines.`)
    if (over === 'too_long') throw new Error(`Each "Done when" line takes at most ${THREADS_DONE_WHEN_MAX} characters.`)
    let changed: ThreadRecord | undefined
    let same = false
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th) return
      changed = th
      if (sameLines(th.doneWhen, lines)) {
        same = true
        return
      }
      th.doneWhen = lines
      // Their lines stay, whatever is rewound after this, or was before and is undone
      th.doneWhenTurns = undefined
      if (th.rewound?.undo) th.rewound = { ...th.rewound, undo: { ...th.rewound.undo, doneWhen: undefined, doneWhenTurns: undefined } }
      th.verification = undefined
      // A report from before answers only the lines it names from now on (not by their place).
      if (th.lastReport) th.doneWhenSetAt = new Date().toISOString()
      // A thread that has started is told; a Queued one reads its lines in its first message.
      if (th.sessionId) th.pendingNotes = [...(th.pendingNotes ?? []), doneWhenChangedNote(lines)].slice(-20)
    })
    if (!changed) throw new Error(`Thread not found: ${threadId}`)
    if (!same) this.changed(workspaceId, config.id)
    return changed
  }

  // ─── The thread pane (THR-07) ─────────────────────────────────────────────

  private thread(workspaceId: string, projectIdOrSlug: string, threadId: string): { project: LoadedProject; thread: ThreadRecord } {
    const project = this.project(workspaceId, projectIdOrSlug)
    const thread = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(t => t.id === threadId)
    if (!thread) throw new Error(`Thread not found: ${threadId}`)
    return { project, thread }
  }

  private async sessionMessages(sessionId: string | undefined): Promise<StepMessage[]> {
    if (!sessionId || !this.host.sessions?.getSession) return []
    const session = await this.host.sessions.getSession(sessionId)
    return (session?.messages ?? []) as StepMessage[]
  }

  /**
   * THR-07: a thread's steps for its pane: the latest ones, each cut at 4,000 characters. THR-12:
   * with the ways each message may be rewound to now (none while it works, waits or is resolved).
   */
  async getThreadSteps(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<{ steps: ThreadStep[]; more: boolean; rewind?: Record<string, ThreadRewindMode[]> }> {
    const { thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const messages = await this.sessionMessages(thread.sessionId)
    const out = threadSteps(messages)
    if (rewindRefusalNow(thread) || !thread.sessionId || !this.host.sessions?.listSessionCheckpoints) return out
    let checkpoints: Set<string>
    try {
      checkpoints = new Set((await this.host.sessions.listSessionCheckpoints(thread.sessionId)).map(c => c.messageId))
    } catch {
      return out
    }
    const rewind = rewindOptions({ thread, messages: messages as unknown as RewindMessage[], checkpoints })
    return Object.keys(rewind).length ? { ...out, rewind } : out
  }

  /** THR-12: **Rewind to here** (see `ThreadRunner.rewindThread`); a refusal names its reason (`threads.rewind.refused.<code>`). */
  async rewindThread(workspaceId: string, projectIdOrSlug: string, threadId: string, messageId: string, mode: ThreadRewindMode, by?: string): Promise<RewindResult> {
    const { thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const messages = await this.sessionMessages(thread.sessionId)
    try {
      return { ok: true, thread: await this.runner.rewindThread(workspaceId, projectIdOrSlug, threadId, messageId, mode, messages as unknown as RewindMessage[], by) }
    } catch (error) {
      if (error instanceof RewindRefusal) return { ok: false, code: error.code, message: error.message }
      throw error
    }
  }

  /** THR-12: **Undo rewind** (see `ThreadRunner.undoRewind`); a refusal names its reason. */
  async undoRewind(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<RewindResult> {
    try {
      return { ok: true, thread: await this.runner.undoRewind(workspaceId, projectIdOrSlug, threadId) }
    } catch (error) {
      if (error instanceof RewindRefusal) return { ok: false, code: error.code, message: error.message }
      throw error
    }
  }

  /** The thread whose chat a session is, with its messages; undefined for any other chat. */
  private async threadOfChat(workspaceId: string, sessionId: string): Promise<{ slug: string; thread: ThreadRecord; messages: StepMessage[] } | undefined> {
    const chat = this.threadOfSession(workspaceId, sessionId)
    return chat && { ...chat, messages: await this.sessionMessages(sessionId) }
  }

  /** The thread whose chat a session is; undefined for any other chat. */
  threadOfSession(workspaceId: string, sessionId: string): { slug: string; thread: ThreadRecord } | undefined {
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!root) return undefined
    for (const { config } of loadWorkspaceProjects(root)) {
      let thread: ThreadRecord | undefined
      try {
        thread = readThreadsIndex(root, config.slug).threads.find(th => th.sessionId === sessionId && !th.movedToFolderAt)
      } catch {
        continue // an unreadable threads.json holds nothing we can match
      }
      if (thread) return { slug: config.slug, thread }
    }
    return undefined
  }

  /**
   * DOR-3: the thread from outside that this chat works for, as the platform knows it: its own, or the one whose thread asked for
   * this work. Undefined for any other chat.
   */
  outsideOf(workspaceId: string, sessionId: string): string | undefined {
    return this.fromAskers(workspaceId, sessionId, thread => thread.outside?.id)
  }

  /** AUT-2: the platform's id of the start that this chat's run of a task came from, or the run whose thread asked for this work. */
  startOf(workspaceId: string, sessionId: string): string | undefined {
    return this.fromAskers(workspaceId, sessionId, thread => thread.scheduled?.start?.id)
  }

  /** The first answer of a chat's thread, of the one that asked for it, and so on. */
  private fromAskers(workspaceId: string, sessionId: string, of: (thread: ThreadRecord) => string | undefined): string | undefined {
    const chat = this.threadOfSession(workspaceId, sessionId)
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!chat || !root) return undefined
    const { threads } = readThreadsIndex(root, chat.slug)
    const seen = new Set<string>()
    for (let thread: ThreadRecord | undefined = chat.thread; thread && !seen.has(thread.id);) {
      const found = of(thread)
      if (found) return found
      seen.add(thread.id)
      const asker: string | undefined = thread.askedBy?.threadId
      thread = threads.find(one => one.id === asker)
    }
    return undefined
  }

  /** CTL-7: a chat that waited for a sign-in goes on with these words. A thread's does as every thread that is woken. False: it is none. */
  takeNotice(workspaceId: string, sessionId: string, text: string, options: Pick<SendMessageOptions, 'hidden' | 'actsFor'>): boolean {
    const chat = this.threadOfSession(workspaceId, sessionId)
    if (!chat) return false
    // Nothing waits in one that somebody resolved meanwhile
    if (!chat.thread.resolvedAt) this.runner.wakeWithNote(workspaceId, chat.slug, chat.thread.id, text, options)
    return true
  }

  /** The places that a thread which goes on by itself shares with the others of its project; null: the chat is no thread's. */
  placesOf(workspaceId: string, sessionId: string): { of: string; id: string; look(): (id: string) => boolean } | null {
    const chat = this.threadOfSession(workspaceId, sessionId)
    return chat ? { of: `${workspaceId}/${chat.slug}`, id: chat.thread.id, look: () => this.runner.placesIn(workspaceId, chat.slug) } : null
  }

  /**
   * The folder of a chat is gone: when the chat is a thread's, its worktree comes back (`ThreadRunner.worktreeForChat`).
   * Any other chat's folder stays gone, and its agent says so.
   */
  async chatFolderBack(workspaceId: string, sessionId: string): Promise<void> {
    const chat = this.threadOfSession(workspaceId, sessionId)
    if (chat) await this.runner.worktreeForChat(workspaceId, chat.slug, chat.thread.id)
  }

  /** THR-12: what **Restore** and **Edit** would change in a thread's chat; undefined for any other chat, or what the chat's own checkpoint restores. */
  async previewChatRestore(workspaceId: string, sessionId: string, messageId: string): Promise<CheckpointRestorePreview | undefined> {
    const chat = await this.threadOfChat(workspaceId, sessionId)
    if (!chat) return undefined
    const index = chat.messages.findIndex(m => m.id === messageId)
    const changes = index < 0 ? undefined : await this.runner.previewRewindFromChat(workspaceId, chat.slug, chat.thread.id, messageId, chat.messages as unknown as RewindMessage[])
    if (!changes) return undefined
    return {
      messageId,
      changes: changes.map(change => ({ path: change.full, displayPath: change.path, action: change.action })),
      removedMessageCount: chat.messages.length - index,
    }
  }

  /**
   * THR-12: **Restore** on a message of a thread's chat takes the thread along: its worktree with
   * its commits, its report, its checks and its "Done when" lines, not the conversation alone.
   * Undefined, with nothing done, for a chat that is no thread's.
   */
  async restoreChat(workspaceId: string, sessionId: string, messageId: string, options: { by?: string; prompt?: false } = {}): Promise<CheckpointRestoreOutcome | undefined> {
    const chat = await this.threadOfChat(workspaceId, sessionId)
    if (!chat) return undefined
    const { slug, thread, messages } = chat
    // Before anything stops for it
    assertPersonsPrompt(messages.find(m => m.id === messageId) as Message | undefined)
    if (await this.runner.rewindFromChat(workspaceId, slug, thread.id, messageId, messages as unknown as RewindMessage[], options)) {
      return { written: [], deleted: [], skipped: [], failed: [] }
    }
    const outcome = await this.host.sessions!.restoreCheckpoint!(sessionId, messageId, { stopReply: true, ...options })
    await this.chatCut(workspaceId, chat, messageId)
    return outcome
  }

  /**
   * THR-12: **Edit** on a message of a thread's chat: Restore, then the edited words go to the
   * thread as the person's words do, so it is shown at work, checked and followed as any turn of
   * it. Undefined, with nothing done, for a chat that is no thread's.
   */
  async editChat(workspaceId: string, sessionId: string, messageId: string, text: string, author?: MessageAuthor): Promise<CheckpointRestoreOutcome | undefined> {
    const chat = await this.threadOfChat(workspaceId, sessionId)
    if (!chat) return undefined
    const words = text.trim()
    if (!words) throw new Error('Write the message to send')
    // Before anything is taken back: a paused or archived project's thread would not get the edited words
    this.runner.assertTakesWords(this.project(workspaceId, chat.slug))
    const original = chat.messages.find(m => m.id === messageId) as Message | undefined
    assertPersonsPrompt(original)
    // Files are not sent to a thread: a message from before the chat became one keeps its own through the chat
    if (original?.attachments?.length) {
      const outcome = await this.host.sessions!.editCheckpointMessage!(sessionId, messageId, words, author)
      await this.chatCut(workspaceId, chat, messageId)
      return outcome
    }
    const outcome = await this.restoreChat(workspaceId, sessionId, messageId, { prompt: false })
    void this.sendToThread(workspaceId, chat.slug, chat.thread.id, words, {
      ...(original?.replyTo ? { replyTo: original.replyTo } : {}),
      ...(author ? { author } : {}),
    }).catch((error: unknown) => {
      this.host.log?.warn(`[threads] the edited message of thread ${chat.thread.id} failed to send: ${error instanceof Error ? error.message : String(error)}`)
    })
    return outcome
  }

  /** The chat restored itself: what the thread noted since the message goes too (`ThreadRunner.chatCutBack`). */
  private async chatCut(workspaceId: string, chat: { slug: string; thread: ThreadRecord; messages: StepMessage[] }, messageId: string): Promise<void> {
    const message = chat.messages.find(m => m.id === messageId) as Message | undefined
    if (!message) return
    const kept = chat.messages.slice(0, chat.messages.indexOf(message as StepMessage)).findLast(m => m.role === 'user')
    await this.runner.chatCutBack(workspaceId, chat.slug, chat.thread.id, new Date(message.timestamp).toISOString(), kept && new Date(kept.timestamp).toISOString())
  }

  // ─── A thread's app and recordings (THR-14) ───────────────────────────────

  /** **Run** on a thread's card. */
  runApp(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<ThreadAppStatus> {
    return this.runner.runApp(workspaceId, projectIdOrSlug, threadId, 'person')
  }

  /** **Stop** on a thread's card. */
  stopApp(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<boolean> {
    return this.runner.stopApp(workspaceId, projectIdOrSlug, threadId)
  }

  /** The apps of a project's threads started since the app opened (empty where none can run). */
  async getApps(workspaceId: string, projectIdOrSlug: string): Promise<ThreadAppStatus[]> {
    if (!this.host.sessions) return []
    return this.runner.appStatuses(workspaceId, projectIdOrSlug)
  }

  /**
   * **Open trace** on a recording of a thread's report: the Playwright Trace Viewer of the
   * project's own Playwright Test, on a trace the thread's report names (no other file).
   */
  openTrace(workspaceId: string, projectIdOrSlug: string, threadId: string, trace: string): void {
    const { project, thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const named = [...(thread.recordings ?? []), ...(thread.lastReport?.report.recordings ?? [])].some(r => r.trace === trace)
    if (!named) throw new Error("That trace is not one of this thread's recordings.")
    if (!existsSync(trace)) throw new Error('Recording no longer kept')
    const folders = [thread.worktree && !thread.worktreeRemovedAt ? (thread.workDir ?? thread.worktree) : undefined, expandPath(project.config.workingDirectory?.trim() || '')].filter((f): f is string => !!f)
    void import('@nexgile/shared/journeys').then(({ findNode, findPlaywrightTest }) => {
      const playwright = folders.map(folder => findPlaywrightTest(folder)).find(Boolean)
      if (!playwright) {
        this.host.log?.warn(`[threads] no Playwright Test to open the trace of ${threadId}`)
        return
      }
      const node = findNode()
      const child = spawn(node.command, [playwright.cli, 'show-trace', trace], { cwd: folders[0], env: { ...process.env, ...node.env }, detached: true, stdio: 'ignore', windowsHide: true })
      child.on('error', error => this.host.log?.warn(`[threads] the Trace Viewer did not open: ${error.message}`))
      child.unref()
    })
  }

  /**
   * THR-14: the animation a report card plays as a recording's thumbnail: a video one of the
   * thread's reports names (its run's or the Library's copy), as bytes, at most
   * `RECORDING_PREVIEW_MAX_BYTES`; null when it is no longer kept or too large to play there.
   */
  recordingPreview(workspaceId: string, projectIdOrSlug: string, threadId: string, video: string): { mime: string; base64: string } | null {
    const { project, thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const { workspaceRootPath: root, config } = project
    const recordings = [
      ...(thread.recordings ?? []),
      ...(thread.lastReport?.report.recordings ?? []),
      ...readProjectChat(root, config.slug).flatMap(e => e.kind === 'thread_report' && e.threadId === threadId ? e.report.recordings ?? [] : []),
    ]
    if (!recordings.some(r => r.video === video || r.copy === video)) throw new Error("That video is not one of this thread's recordings.")
    const mime = /\.webm$/i.test(video) ? 'video/webm' : /\.mp4$/i.test(video) ? 'video/mp4' : /\.gif$/i.test(video) ? 'image/gif' : undefined
    if (!mime) return null
    try {
      const size = statSync(video).size
      if (!statSync(video).isFile() || size > RECORDING_PREVIEW_MAX_BYTES) return null
      return { mime, base64: readProjectBytes(video).toString('base64') }
    } catch {
      return null
    }
  }

  // ─── Attempts (THR-17) ────────────────────────────────────────────────────

  /**
   * **Compare side by side**: up to 4 threads, each with its latest report, what it changed since
   * it left its base (files with line counts, and the diff) and its last steps.
   */
  async compareThreads(workspaceId: string, projectIdOrSlug: string, threadIds: string[]): Promise<SideBySideColumn[]> {
    const project = this.project(workspaceId, projectIdOrSlug)
    const ids = [...new Set((Array.isArray(threadIds) ? threadIds : []).filter(id => typeof id === 'string'))].slice(0, THREADS_MAX_SIDE_BY_SIDE)
    return Promise.all(ids.map(async id => {
      const { thread } = await this.withWork(workspaceId, project.config.id, id)
      const session = thread.sessionId && this.host.sessions?.getSession ? await this.host.sessions.getSession(thread.sessionId) : null
      const cost = (session as { tokenUsage?: { costUsd?: number } } | null)?.tokenUsage?.costUsd
      return sideBySideColumn(thread, ((session?.messages ?? []) as StepMessage[]), typeof cost === 'number' ? cost : undefined, this.threadFolder(project, thread))
    }))
  }

  /**
   * **Keep this one**: the attempt the person keeps stays as it is; every other attempt of its card
   * that is not resolved yet is stopped if it works and resolved by the person, its worktree saved
   * as a snapshot and removed (Reopen brings it back). Nothing is merged. The chat says so under
   * the kept attempt's card.
   */
  async keepAttempt(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<ThreadRecord> {
    const project = this.project(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const threads = readThreadsIndex(root, config.slug).threads
    const kept = threads.find(th => th.id === threadId)
    if (!kept) throw new Error(`Thread not found: ${threadId}`)
    const group = kept.attempt?.group
    if (!group) throw new Error(`“${kept.title}” is not one of several attempts.`)
    if (kept.resolvedAt) throw new Error(`“${kept.title}” is resolved. Reopen it first, then keep it.`)
    const at = new Date().toISOString()
    updateThreads(root, config.slug, list => {
      for (const th of list) {
        if (th.attempt?.group !== group) continue
        if (th.id === threadId) th.attempt.keptAt = at
        else delete th.attempt.keptAt
      }
    })
    const others = threads.filter(th => th.attempt?.group === group && th.id !== threadId && !th.resolvedAt)
    const failed: string[] = []
    for (const other of others) {
      try {
        const state = threadState(other)
        if (state === 'working' || state === 'queued' || state === 'needs_you') await this.runner.stop(workspaceId, config.id, other.id)
        await this.runner.resolveThread(workspaceId, config.id, other.id, 'person')
      } catch (error) {
        failed.push(other.title)
        this.host.log?.warn(`[threads] ${config.slug}: could not resolve attempt ${other.id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    appendProjectChatEntry(root, config.slug, {
      id: newThreadsId('msg'),
      at: new Date().toISOString(),
      kind: 'event',
      event: 'attempt_kept',
      threadId,
      others: others.length - failed.length,
      ...(failed.length ? { detail: failed.join(', ') } : {}),
    })
    this.host.log?.info(`[threads] ${config.slug}: kept attempt ${threadId}; ${others.length - failed.length} other(s) resolved`)
    this.changed(workspaceId, config.id)
    return readThreadsIndex(root, config.slug).threads.find(th => th.id === threadId) ?? kept
  }

  /** THR-07: **Show more**: one step's whole text (null when it can no longer be read). */
  async getThreadStep(workspaceId: string, projectIdOrSlug: string, threadId: string, stepId: string): Promise<string | null> {
    const { thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    return threadStepFullText(await this.sessionMessages(thread.sessionId), stepId) ?? null
  }

  /**
   * The person's words from the page of a thread's own chat (a link, the status bar or a notification opens it): they are
   * the thread's as those of its pane are. Its record keeps them, its checks weigh them, its budget holds, and it is
   * shown at work and followed. Sent past it, a correction was unknown to the check, which sent the thread back with the
   * task as it was. False, with nothing done, for any other chat and for what is not the person's words.
   */
  async sendFromChat(workspaceId: string, sessionId: string, text: string, send: ThreadChatSend): Promise<boolean> {
    const { hidden, sender, appReadsAnswer, replyTo, author, turnNote, artifactSelectionId, outside, ...options } = send.options
    if (hidden || sender || appReadsAnswer || !text.trim() || /^\s*\/compact\s*$/i.test(text)) return false
    const chat = this.threadOfSession(workspaceId, sessionId)
    if (!chat) return false
    await this.runner.sendFromPerson(workspaceId, chat.slug, chat.thread.id, text, {
      ...(replyTo ? { replyTo } : {}),
      ...(author ? { author } : {}),
      ...(turnNote ? { turnNote } : {}),
      ...(artifactSelectionId ? { artifactSelectionId } : {}),
      // SHW-4: somebody with whom the chat is shared alone wrote it on its page
      ...(outside?.id ? { outside: { ...outside, id: outside.id } } : {}),
      chat: { ...send, options },
    })
    return true
  }

  /** THR-07: the person's words from a thread's pane (see `ThreadRunner.sendFromPerson`). */
  sendToThread(
    workspaceId: string,
    projectIdOrSlug: string,
    threadId: string,
    text: string,
    extra?: PersonMessageExtra,
  ): Promise<'steered' | 'resumed' | 'added' | 'budget'> {
    if (typeof text !== 'string') throw new Error('A message needs words.')
    return this.runner.sendFromPerson(workspaceId, projectIdOrSlug, threadId, text, extra)
  }

  /** EVR-1: what a thread waits for from the person now; null when it waits for nothing or is gone. */
  waitOf(workspaceId: string, projectIdOrSlug: string, threadId: string): ThreadWaitNow | null {
    let project: LoadedProject
    try {
      project = this.project(workspaceId, projectIdOrSlug)
    } catch {
      return null
    }
    const thread = project.config.archivedAt ? undefined : readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(th => th.id === threadId)
    return thread ? threadWaitNow(thread) : null
  }

  /** The waits that a message on a phone answered: two people who press at once are one answer. Of this run of the app: later the thread itself says that it was answered. */
  private readonly answeredWaits = new Map<string, string>()

  /**
   * EVR-1: one of the answers that the thread's question suggests, by its place, pressed in the message on a person's phone. It
   * reaches the thread as their message, as from the question's card. `over`: the thread waits for something else by now, or
   * somebody was first. The words are the thread's own, never the caller's.
   */
  async answerWait(workspaceId: string, projectIdOrSlug: string, threadId: string, waitId: string, answer: number, author?: PersonMessageExtra['author']): Promise<'taken' | 'over'> {
    const wait = this.waitOf(workspaceId, projectIdOrSlug, threadId)
    const text = wait?.id === waitId ? wait.question?.suggestions[answer] : undefined
    if (text === undefined || this.answeredWaits.get(threadId) === waitId) return 'over'
    this.answeredWaits.set(threadId, waitId)
    try {
      await this.sendToThread(workspaceId, projectIdOrSlug, threadId, text, author ? { author } : undefined)
    } catch (error) {
      this.answeredWaits.delete(threadId)
      throw error
    }
    return 'taken'
  }

  /**
   * THR-07: **Profile of this thread**: its own connection, model and effort (absent: the project's).
   * A connection and its model apply when it starts; an effort also to its running session, from
   * its next request. A model goes with a connection: without one it is dropped.
   */
  setThreadProfile(workspaceId: string, projectIdOrSlug: string, threadId: string, profile: ProjectModelChoice): ThreadRecord {
    const { project } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const { workspaceRootPath: root, config } = project
    const connection = typeof profile?.connection === 'string' && profile.connection.trim() ? profile.connection.trim() : undefined
    const model = connection && typeof profile?.model === 'string' && profile.model.trim() ? profile.model.trim().slice(0, 200) : undefined
    const effort = typeof profile?.effort === 'string' ? profile.effort : undefined
    if (effort !== undefined && !(THINKING_LEVEL_IDS as readonly string[]).includes(effort)) throw new Error(`Unknown effort: ${effort}`)
    let changed: ThreadRecord | undefined
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th) return
      if (th.sessionId && (connection !== th.profile?.connection || model !== th.profile?.model)) throw new Error("A thread's profile is fixed once it has started.")
      const next = { ...(connection ? { connection } : {}), ...(model ? { model } : {}), ...(effort ? { effort: effort as ThinkingLevel } : {}) }
      th.profile = Object.keys(next).length ? next : undefined
      changed = th
    })
    if (changed?.sessionId && effort) this.host.sessions?.setSessionThinkingLevel?.(changed.sessionId, effort as ThinkingLevel)
    this.changed(workspaceId, config.id)
    return changed!
  }

  /** MCH-2: what the platform has for threads that want a machine of their own; null: they all work in this workspace. */
  async machinesOffer(): Promise<ThreadMachinesOffer | null> {
    return (await this.farThreadsOf()?.shownOffer()) ?? null
  }

  private farThreadsOf(): FarThreads | null {
    void this.runner
    return this.farThreads
  }

  /**
   * MCH-2: **Works on** of one thread, before it starts; null: as its workstream says. One that waits for a machine of its own may still
   * work on the workspace's.
   */
  async setThreadMachine(workspaceId: string, projectIdOrSlug: string, threadId: string, worksOn: ThreadWorksOn | null): Promise<ThreadRecord> {
    const { project, thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    if (worksOn && !worksOn.own && mayWorkHere(thread)) {
      await (this.runner as HomeThreadRunner).worksHere(workspaceId, project, threadId)
      return this.thread(workspaceId, projectIdOrSlug, threadId).thread
    }
    if (worksOn?.own) {
      const offer = await this.farThreadsOf()?.offer()
      if (!offer) throw new Error('Threads work on the machine of the workspace here.')
      if (worksOn.size && offer.sizes.length && !offer.sizes.some(({ size }) => size === worksOn.size)) throw new Error('The plan of the organisation has no machine of this size.')
    }
    let changed: ThreadRecord | undefined
    updateThreads(project.workspaceRootPath, project.config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th) return
      if (!mayChooseMachine(th)) throw new Error('Where a thread works is fixed once it has started.')
      if (worksOn) th.worksOn = worksOn
      else delete th.worksOn
      changed = th
    })
    this.changed(workspaceId, project.config.id)
    return changed!
  }

  /** MCH-2: a note that a thread on a machine of its own wrote for the workstream's memory: a person keeps it, or not. */
  answerMemoryNote(workspaceId: string, projectIdOrSlug: string, threadId: string, noteId: string, isKept: boolean): ThreadRecord {
    const { project } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const { workspaceRootPath: root, config } = project
    let changed: ThreadRecord | undefined
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      const note = th?.wantsToRemember?.find(({ id }) => id === noteId)
      if (!th || !note) throw new Error('Somebody decided this already.')
      if (isKept) appendProjectMemoryEntry(root, config.slug, note.heading, note.text)
      const left = th.wantsToRemember!.filter(({ id }) => id !== noteId)
      th.wantsToRemember = left.length ? left : undefined
      changed = th
    })
    this.changed(workspaceId, config.id)
    return changed!
  }

  /**
   * A thread's chat moved to another model or provider (the chat's model picker, after it started;
   * a started thread's profile is otherwise fixed, see setThreadProfile): its profile follows, so
   * what starts its session again and its cards use what it runs on now. Its effort is kept.
   * Nothing for a session that is no thread's.
   */
  followSessionProfile(workspaceId: string, sessionId: string, profile: { connection?: string | null; model?: string | null }): void {
    const connection = profile.connection?.trim()
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!root || !connection) return
    const model = profile.model?.trim() ? profile.model.trim().slice(0, 200) : undefined
    for (const { config } of loadWorkspaceProjects(root)) {
      let holds = false
      try {
        holds = readThreadsIndex(root, config.slug).threads.some(th => th.sessionId === sessionId)
      } catch {
        continue
      }
      if (!holds) continue
      let changed = false
      updateThreads(root, config.slug, threads => {
        const th = threads.find(t => t.sessionId === sessionId)
        if (!th || (th.profile?.connection === connection && th.profile?.model === model)) return
        th.profile = { connection, ...(model ? { model } : {}), ...(th.profile?.effort ? { effort: th.profile.effort } : {}) }
        changed = true
      })
      if (changed) this.changed(workspaceId, config.id)
      return
    }
  }

  /**
   * THR-07: **What went wrong?**: one request with no tools over what the thread left behind, on
   * its own session's model (or the coordinator's, for a thread that never started). The answer is
   * kept on the thread; nothing else changes.
   */
  async runInsights(workspaceId: string, projectIdOrSlug: string, threadId: string): Promise<ThreadRecord> {
    const { project, thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const { workspaceRootPath: root, config } = project
    const ask = this.host.sessions?.askSessionModel
    const sessionId = thread.sessionId ?? readThreadsIndex(root, config.slug).coordinatorSessionId
    if (!ask || !sessionId) throw new Error('No model connection is set up for this thread.')
    const instructions = config.details ?? ''
    const { steps } = threadSteps(await this.sessionMessages(thread.sessionId))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), INSIGHTS_TIMEOUT_MS)
    let reply: string
    try {
      reply = await ask.call(this.host.sessions, sessionId, {
        systemPrompt: INSIGHTS_SYSTEM,
        prompt: insightsQuestion({ thread, steps, instructions }),
        signal: controller.signal,
        // A model that thinks first needs more than a plain request's two minutes and 8,192 tokens for a long thread
        timeoutMs: INSIGHTS_TIMEOUT_MS,
        maxTokens: LONG_SIDE_REQUEST_MAX_TOKENS,
        purpose: 'thread-insights',
      })
    } finally {
      clearTimeout(timer)
    }
    const insights = parseInsights(reply, instructions, new Date().toISOString())
    if (!insights) throw new Error('The answer was not in the form asked for.')
    let changed: ThreadRecord | undefined
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th) return
      th.insights = insights
      changed = th
    })
    this.changed(workspaceId, config.id)
    this.host.log?.info(`[threads] ${config.slug}: What went wrong? for ${threadId}: ${insights.points.length} point(s)${insights.instructions ? ', an instructions change' : ''}`)
    return changed ?? { ...thread, insights }
  }

  /** THR-07: **Use this change**: the project's instructions with What went wrong?'s change made. */
  useInsightsChange(workspaceId: string, projectIdOrSlug: string, threadId: string): ThreadRecord {
    const { project, thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const { workspaceRootPath: root, config } = project
    const change = thread.insights?.instructions
    if (!change) throw new Error('What went wrong? suggested no change to the instructions.')
    // Used already (a second click, or another window): applied again, an "add at the end" change
    // would be in the instructions twice
    if (thread.insights?.usedAt) throw new Error('This change is in the instructions already.')
    const next = applyInstructionsChange(config.details ?? '', change)
    if (next === undefined) throw new Error("The workstream's instructions changed since: the text this change replaces is no longer there once.")
    updateProject(root, config.slug, { details: next })
    this.host.onProjectChanged?.(workspaceId)
    let changed: ThreadRecord | undefined
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th?.insights) return
      th.insights.usedAt = new Date().toISOString()
      changed = th
    })
    this.changed(workspaceId, config.id)
    return changed ?? thread
  }

  /**
   * THR-07: **Remember this**: What went wrong?'s fact goes to the project chat as the person's
   * message, once; `rememberedAt` keeps the button from coming back (a new What went wrong? is new).
   */
  async rememberInsights(workspaceId: string, projectIdOrSlug: string, threadId: string, text: string, author?: MessageAuthor): Promise<ThreadRecord> {
    const { project, thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    const { workspaceRootPath: root, config } = project
    if (!thread.insights?.memory) throw new Error('What went wrong? found nothing to remember.')
    if (thread.insights.rememberedAt) throw new Error('This was sent to the workstream chat already.')
    await this.tellCoordinator(workspaceId, config.id, text, author)
    let changed: ThreadRecord | undefined
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (!th?.insights) return
      th.insights.rememberedAt = new Date().toISOString()
      changed = th
    })
    this.changed(workspaceId, config.id)
    return changed ?? thread
  }

  // ─── Scheduled tasks (THR-20) ─────────────────────────────────────────────

  /**
   * THR-20: a run of a project's scheduled task (its time came, Run now, a wake link, a GitHub
   * event) starts a new thread titled with the task's name and the run's date, or, for a task whose
   * runs continue one thread (`inside_thread`), goes to the task's own thread until it is resolved.
   * A run that cannot start is skipped with its reason, as the Coding Agent's are: the project is
   * paused, the previous run is still going (its thread works, is queued or waits on the person;
   * a wake link's or a GitHub event's run is its own and is not held back), or the Daily cap.
   * Null while Threads is off or the project has no folder: the run is a session, as before.
   */
  startScheduledRun(
    workspaceId: string,
    projectIdOrSlug: string,
    input: {
      taskId: string; name: string; prompt: string; trigger: ScheduledRunTrigger; scriptText?: string; at?: Date
      event?: GitHubEvent; start?: TaskStart; runMode?: 'inside_thread' | 'new_thread'
      /** AUT-5: what this run may cost; null for no limit, absent where the caller asked for none. */
      runUsd?: number | null
      /** AUT-5: the id of a start that waited for the task's limits. */
      waited?: string
    },
  ): ScheduledThreadStart | null {
    if (!(this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).enabled) return null
    const project = this.project(workspaceId, projectIdOrSlug)
    if (project.config.archivedAt) throw new Error(`The project this task belongs to (${project.config.name}) is archived`)
    // A project without a folder runs no threads: its runs stay sessions, as before Threads.
    if (this.folderRefusal(project)?.reason === 'no_folder') return null
    const { workspaceRootPath: root, config } = project
    const skip = (skipped: string): ScheduledThreadStart => {
      this.host.log?.info(`[threads] ${config.slug}: scheduled task ${input.taskId} (${input.trigger}) skipped: ${skipped}`)
      return { skipped }
    }
    const index = readThreadsIndex(root, config.slug)
    if (index.paused) return skip('the project is paused')
    const at = input.at ?? new Date()
    // The task's latest run, and whether it is still going.
    const own = scheduledTaskThreads(index.threads, input.taskId)
    const latest = own[0]
    // AUT-5: a run that stopped at what it may cost holds back no other
    const going = (th: ThreadRecord | undefined) => !!th && !th.resolvedAt && !th.budget?.ask && SCHEDULED_RUN_OPEN.has(threadState(th))
    if (!isOwnRun(input.trigger) && going(latest)) return skip('the previous run is still going')

    if (input.runMode === 'inside_thread' && latest && !latest.resolvedAt) {
      const text = scheduledContinueMessage({
        name: input.name, instructions: input.prompt, trigger: input.trigger, at,
        ...(input.scriptText ? { scriptText: input.scriptText } : {}),
        ...(input.event ? { event: input.event } : {}),
        ...(input.start ? { start: input.start } : {}),
        ...(input.waited ? { waited: input.waited } : {}),
      })
      const before = scheduledRunThread(latest)
      if (input.start) {
        // What waits for a thread is read at once: a thread that takes nothing for a while does not collect without end
        if ((latest.pendingNotes?.length ?? 0) >= STARTS_THAT_WAIT) return skip(`${STARTS_THAT_WAIT} messages wait for its thread already: answer or resume the thread first`)
        if (!latest.sessionId && latest.task.length > QUEUED_TASK_MAX) return skip('its thread waits to start and has as much to read as fits')
      }
      const spentUsd = this.runner.spentUsdOf(latest)
      updateThreads(root, config.slug, threads => {
        const th = threads.find(t => t.id === latest.id)
        if (th?.scheduled) {
          const from = threadFrom(th)
          th.scheduled = {
            ...th.scheduled, trigger: keptTrigger(input.trigger), lastRunAt: at.toISOString(),
            start: input.start ? taskStartMark(input.start) : undefined,
            // the task began each run in a thread of its own until now
            ownThread: undefined,
          }
          // CTL-6: the thread has read what came through each door before
          th.from = fromField([...from, ...threadFrom(th)])
          if (input.runUsd !== undefined) th.budget = continuedBudget(th, input.runUsd, spentUsd)
        }
      })
      // What came from outside is the app's to hand on, never a bubble of the person's
      this.runner.wakeWithNote(workspaceId, config.id, latest.id, text, { ...(input.start ? { sender: 'app' as const } : {}), actsFor: [nobodyBehind(input.trigger)] })
      this.changed(workspaceId, config.id)
      this.host.log?.info(`[threads] ${config.slug}: scheduled task ${input.taskId} (${input.trigger}) continued thread ${latest.id}`)
      return { threadId: latest.id, continued: true, before }
    }

    const before = runsBeforeWords(runsOfThreads(own, isOwnRun(input.trigger)))
    try {
      const started = this.coordinator.startScheduledThread(workspaceId, project, {
        title: input.start ? taskStartTitle(input.name, input.start)
          : input.trigger === 'github' && input.event ? eventRunTitle(input.name, input.event) : scheduledRunTitle(input.name, at),
        task: scheduledRunTask({
          name: input.name, instructions: input.prompt, trigger: input.trigger,
          ...(before ? { before } : {}),
          ...(input.scriptText ? { scriptText: input.scriptText } : {}),
          ...(input.event ? { event: input.event } : {}),
          ...(input.start ? { start: input.start } : {}),
          ...(input.waited ? { waited: input.waited } : {}),
        }),
        scheduled: {
          taskId: input.taskId, name: input.name, trigger: keptTrigger(input.trigger),
          ...(input.start ? { start: taskStartMark(input.start) } : {}),
          ...(input.runMode === 'inside_thread' ? {} : { ownThread: true }),
        },
        ...(input.runUsd != null ? { budgetUsd: input.runUsd } : {}),
      })
      this.host.log?.info(`[threads] ${config.slug}: scheduled task ${input.taskId} (${input.trigger}) started thread ${started.threadId}`)
      return { threadId: started.threadId }
    } catch (error) {
      // The Daily cap is a skip with its reason, not a failed run.
      if (error instanceof ThreadStartRefusal) return skip(error.message)
      throw error
    }
  }

  /**
   * AUT-1: the thread that has this start already, or null: asked before `startScheduledRun`, since the platform hands a start over again
   * when it got no answer. A new thread has it in its task from its first write, so a runner that was
   * killed before it could answer finds it. A task whose runs continue one thread has it in what that thread was told: a note that
   * waits, or its chat. The mark alone says nothing there: it is written before the words are handed over. What the kill left out is
   * made good: the card in the project chat.
   */
  startedFor(workspaceId: string, projectIdOrSlug: string, taskId: string, start: StampedStart): Extract<ScheduledThreadStart, { threadId: string }> | null {
    const project = this.project(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    const stamp = taskStartStamp(start)
    const own = scheduledTaskThreads(readThreadsIndex(root, config.slug).threads, taskId)
    const thread = own.find(th => th.task.includes(stamp)) ?? own.filter(th => th.scheduled?.lastRunAt).slice(0, CONTINUED_THREADS_READ).find(th => this.hasStart(th, stamp))
    if (!thread) return null
    this.coordinator.keepThreadCard(workspaceId, project, thread)
    this.host.log?.info(`[threads] ${config.slug}: the start ${stamp} of scheduled task ${taskId} is thread ${thread.id} already`)
    return thread.task.includes(stamp)
      ? { threadId: thread.id, repeated: true }
      : { threadId: thread.id, continued: true, before: scheduledRunThread(thread), repeated: true }
  }

  /** Where a thread has the start with this stamp: in its record (its task, or a note that waits for it) or in its chat; null for nowhere. */
  private hasStart(thread: ThreadRecord, stamp: string): 'record' | 'chat' | null {
    if (thread.task.includes(stamp) || thread.pendingNotes?.some(note => note.includes(stamp))) return 'record'
    if (!thread.sessionId) return null
    const messages = this.host.sessions?.messagesInMemory?.(thread.sessionId)
    return messages?.some(message => message.role === 'user' && message.content.includes(stamp)) ? 'chat' : null
  }

  /** AUT-1: the chats that may hold a start of the task, to be read before `startedFor`: after a restart they are not in memory. */
  startChats(workspaceId: string, projectIdOrSlug: string, taskId: string): string[] {
    const project = this.project(workspaceId, projectIdOrSlug)
    return scheduledTaskThreads(readThreadsIndex(project.workspaceRootPath, project.config.slug).threads, taskId)
      .filter(th => th.scheduled?.lastRunAt).slice(0, CONTINUED_THREADS_READ).flatMap(th => (th.sessionId ? [th.sessionId] : []))
  }

  /** AUT-1: where the thread has the start, null while the message is still on its way to its chat. `chat`: to be written to the disk first. */
  startKeptIn(workspaceId: string, projectIdOrSlug: string, threadId: string, start: StampedStart): { chat?: string } | null {
    const project = this.project(workspaceId, projectIdOrSlug)
    const thread = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads.find(th => th.id === threadId)
    const where = thread ? this.hasStart(thread, taskStartStamp(start)) : null
    return where === 'chat' ? { chat: thread!.sessionId! } : where ? {} : null
  }

  /**
   * HND-02: a thread for a work item (`threads:startWorkItemThread`; HND-03 calls it on the desktop). The project is
   * `request.projectId` when given, else the project whose folder is `request.folder`, else a new one for that folder
   * (named after the repository, with `threadsOpenPullRequests` from `request.openPullRequest`, default on). The
   * thread is "NEX-12: <title>" in a worktree of its own, with the item's criteria as its "Done when" lines and
   * `workItem` on its record. A second call for the same run (`input.item.runId`) gets the first thread back, so a
   * retry never starts two. Refusals are codes (`WORK_ITEM_THREAD_REFUSALS`), never thrown.
   *
   * A cloud task (`request.task`, `startCloudTask` for SAG-04) is a thread titled by its prompt's first line with
   * `cloudTask` on its record. `openPullRequest: false` makes a thread that opens no pull request
   * (`ThreadRecord.noPullRequest`); a work item's `true` one that opens it whatever the project's landing is
   * (`opensPullRequest`), while a cloud task's only says that it may; `enabledSourceSlugs` the only sources its
   * session may use (`sources`).
   */
  async startWorkItemThread(workspaceId: string, request: StartWorkItemThreadRequest): Promise<StartWorkItemThreadResult> {
    const refuse = (code: WorkItemThreadRefusal, message: string): StartWorkItemThreadResult => {
      this.host.log?.info(`[threads] work item thread refused: ${code}`)
      return { ok: false, code, message }
    }
    if (!(this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).enabled) return refuse('threads_off', 'Threads is off in this workspace\'s settings.')
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
    const input = request?.input
    const task = request?.task
    const item = input?.item
    if (input && task) return refuse('invalid_input', 'A thread is started for a work item or for a task, not both.')
    if (task) {
      if (!text(task.runId) || !text(task.prompt) || !text(task.repository)) return refuse('invalid_input', 'A cloud task needs its run id, its prompt and the repository.')
    } else if (!item || !text(item.id) || !text(item.key) || !text(item.runId) || !text(input.title) || !/^https?:\/\//i.test(text(item.url))) {
      return refuse('invalid_input', 'A work item thread needs the item\'s id, key, address, title and run id.')
    } else if (!Array.isArray(input.acceptance) || typeof input.brief !== 'string' || !text(input.repository)) {
      return refuse('invalid_input', 'A work item thread needs the item\'s brief, its acceptance criteria and the repository.')
    }
    if (request.mode !== undefined && request.mode !== 'code' && request.mode !== 'chat') return refuse('invalid_input', `There is no mode "${String(request.mode)}" a work item thread runs in.`)
    // DSI-1: the API contracts its checkout gets as files
    const badContracts = contractsProblem(input?.contracts)
    if (badContracts) return refuse('invalid_input', badContracts)
    const sources = request.enabledSourceSlugs === undefined ? undefined : request.enabledSourceSlugs
    if (sources !== undefined && (!Array.isArray(sources) || sources.length > 100 || sources.some(slug => !text(slug)))) {
      return refuse('invalid_input', 'The sources a thread may use are a list of at most 100 source names.')
    }
    if (request.from !== undefined && (!Array.isArray(request.from) || request.from.length > 20 || request.from.some(one => !text(one) || one.length > 200))) return refuse('invalid_input', 'Where a thread comes from is a list of at most 20 names.')
    const budget = request.budgetUsd === undefined ? undefined : parseBudget(request.budgetUsd)
    if (request.budgetUsd !== undefined && (typeof request.budgetUsd !== 'number' || budget === undefined)) {
      return refuse('budget_invalid', `A budget is an amount in USD of at least $0.0001 and at most ${MAX_BUDGET_USD}.`)
    }
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!root) throw new Error(`Workspace not found: ${workspaceId}`)
    const workItem = input && item ? { id: text(item.id), key: text(item.key), url: text(item.url), runId: text(item.runId) } : undefined
    const runId = workItem?.runId ?? text(task?.runId)
    const repositoryName = text(input?.repository ?? task?.repository)
    const baseBranch = text(input?.baseBranch ?? task?.baseBranch)
    const readOnly = request.mode === 'chat'
    const noPullRequest = readOnly || request.openPullRequest === false
    const acceptance = (input?.acceptance ?? []).filter((line): line is string => typeof line === 'string')
    // CWK-2: a run that builds an item goes through its steps; one that reads only, or has no item, has none
    const steps = request.steps === true && !!workItem && !readOnly

    // CWK-7: a model that is not here any more is no reason to refuse the run
    const models = request.models === undefined ? undefined : modelsHere(parseRunModels(request.models) ?? {}, this.host.hasConnection ?? (slug => !!getLlmConnection(slug)))

    // The same run again (a retry after a lost answer): its first thread, wherever it is
    for (const project of loadWorkspaceProjects(root)) {
      let threads: ThreadRecord[]
      try {
        threads = readThreadsIndex(root, project.config.slug).threads
      } catch {
        continue
      }
      const same = threads.find(th => threadCloudRunId(th) === runId)
      if (same) {
        // Whoever asks for a change stands behind its work from now on too
        if (request.from?.some(one => !same.from?.includes(one))) {
          same.from = fromField([...same.from ?? [], ...request.from])
          updateThreads(root, project.config.slug, all => {
            const th = all.find(t => t.id === same.id)
            if (th) th.from = same.from
          })
        }
        if (request.change) return this.runChange(workspaceId, project, same, request.change, request.check === true, models)
        this.host.log?.info(`[threads] ${project.config.slug}: run ${runId} already has thread ${same.id}`)
        return { ok: true, projectId: project.config.id, threadId: same.id, ...(same.branch && same.mode !== 'chat' ? { branch: same.branch } : {}), ...(same.runSteps ? { round: same.runSteps.round } : {}) }
      }
    }
    // CWK-2: what is asked now goes to the thread that did the work; a new one would know nothing of it
    if (request.change) return refuse('thread_gone', 'The thread of this run is no longer in the workspace.')

    // The project: by id, else the one whose folder is the checkout, else a new one for it
    let project: LoadedProject | undefined
    if (request.projectId) {
      project = loadProjectById(root, request.projectId) ?? loadProject(root, request.projectId) ?? undefined
      if (!project) return refuse('project_not_found', `There is no project ${request.projectId} in this workspace.`)
    } else {
      const folder = text(request.folder)
      if (!folder) return refuse('invalid_input', 'A work item thread needs the project or the checkout\'s folder.')
      const found = this.projectOfCheckout(workspaceId, root, folder, repositoryName, request.openPullRequest ?? true)
      if ('code' in found) return refuse(found.code, found.message)
      project = found
    }
    const { config } = project
    const refusal = await this.startRefusal(workspaceId, project, request.from)
    if (refusal) return refuse(refusal.code, refusal.message)

    let started: { threadId: string }
    try {
      if (input?.contracts?.length) keepRunContracts(root, config.slug, runId, input.contracts)
      if (steps) keepRunFiles(root, config.slug, runId, runFilesOf(input!))
      const common = {
        ...(request.from ? { from: request.from } : {}),
        ...(budget !== undefined ? { budgetUsd: budget } : {}),
        ...(readOnly ? { mode: 'chat' as const } : {}),
        ...(baseBranch ? { baseBranch } : {}),
        ...(noPullRequest ? { noPullRequest: true } : workItem && request.openPullRequest === true ? { opensPullRequest: true } : {}),
        ...(sources !== undefined ? { sources: [...new Set(sources.map(text))] } : {}),
        ...(models ? { runModels: models } : {}),
        ...(steps ? {
          runSteps: beginRunRound({
            round: 1, at: new Date().toISOString(), opensPullRequest: !noPullRequest, checks: request.check === true,
            triesOut: this.runner.tryOuts.available(), lines: workItemTryLines(input!, acceptance),
          }),
        } : {}),
      }
      started = task
        ? await this.coordinator.startWorkItemThread(workspaceId, project, {
          title: cloudTaskThreadTitle(task.prompt),
          task: cloudTaskThreadTask({ ...task, noPullRequest, readOnly }),
          doneWhen: [],
          cloudTask: { runId },
          requestedBy: text(task.requestedBy),
          ...common,
        })
        : await this.coordinator.startWorkItemThread(workspaceId, project, {
          title: workItemThreadTitle(workItem!.key, input!.title),
          task: workItemThreadTask({ ...input!, item: workItem!, noPullRequest, readOnly }),
          doneWhen: readOnly ? workItemReadOnlyDoneWhen(workItem!.key, acceptance) : workItemDoneWhen(acceptance),
          workItem: workItem!,
          requestedBy: text(input!.requestedBy),
          ...common,
        })
    } catch (error) {
      if (input?.contracts?.length) dropRunContracts(root, config.slug, runId)
      if (steps) dropRunFiles(root, config.slug, runId)
      // The Daily cap was reached meanwhile, or RUN-09's full volume
      if (error instanceof ThreadStartRefusal) return refuse(error.code, error.message)
      if (isRuledOut(error)) return refuse('message_rules', error.message)
      throw error
    }
    this.host.log?.info(`[threads] ${config.slug}: run ${runId}${workItem ? ` of ${workItem.key}` : ' (a cloud task)'} started thread ${started.threadId}`)
    // Its branch, once the runner made its worktree (it starts at once when the project has a place)
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.runner.schedule(workspaceId, config.id), new Promise<void>(resolve => { timer = setTimeout(resolve, WORK_ITEM_BRANCH_WAIT_MS) })])
    clearTimeout(timer)
    const now = readThreadsIndex(root, config.slug).threads.find(th => th.id === started.threadId)
    return { ok: true, projectId: config.id, threadId: started.threadId, ...(now?.branch && now.mode !== 'chat' ? { branch: now.branch } : {}), ...(now?.runSteps ? { round: now.runSteps.round } : {}) }
  }

  /** The project whose folder is the checkout, an open one first; a new one named after the repository when there is none. */
  private projectOfCheckout(workspaceId: string, root: string, folder: string, repository: string, opensPullRequests: boolean): LoadedProject | StartRefusal {
    if (!existsSync(expandPath(folder))) return { code: 'folder_missing', message: `The folder ${folder} does not exist.` }
    const found = projectOfFolder(root, folder)
    if (found) return found
    const wanted = realFolder(folder)
    if (!isFolderTrusted(wanted)) return { code: 'folder_not_trusted', message: `The folder ${folder} is not trusted.` }
    const config = createProjectWithContext(root, { name: repository.slice(0, 100), workingDirectory: wanted, threadsOpenPullRequests: opensPullRequests })
    this.host.log?.info(`[threads] made the project ${config.slug} for the threads that the platform starts in ${wanted}`)
    this.host.onProjectChanged?.(workspaceId)
    return this.project(workspaceId, config.id)
  }

  /** Why the platform starts no thread in the project now, or null. */
  private async startRefusal(workspaceId: string, { config, workspaceRootPath: root }: LoadedProject, from: readonly string[] = []): Promise<StartRefusal | null> {
    const folder = config.workingDirectory?.trim()
    if (!folder || !existsSync(expandPath(folder))) return { code: 'folder_missing', message: `The project "${config.name}" has no folder on this computer.` }
    if (!isFolderTrusted(expandPath(folder))) return { code: 'folder_not_trusted', message: `The folder of "${config.name}" is not trusted.` }
    if (config.archivedAt) return { code: 'paused', message: `"${config.name}" is archived.` }
    if (readThreadsIndex(root, config.slug).paused) return { code: 'paused', message: `"${config.name}" is paused.` }
    const capRefusal = this.dailyCapRefusal(from)
    if (capRefusal) return { code: 'daily_cap', message: capRefusal }
    const usage = await this.host.sessions?.getProjectUsage?.(workspaceId, config.id).catch(() => null)
    return usage?.reached ? { code: 'cost_limit', message: `"${config.name}" has reached its cost limit.` } : null
  }

  /** DOR-1: the threads that somebody starts from outside the app (`threads:startOutsideThread`, `threads:sendToOutsideThread`, `threads:readOutsideThread`). */
  get outside(): OutsideThreads {
    this.outsideInstance ??= new OutsideThreads({
      root: (workspaceId) => {
        const root = this.host.resolveWorkspaceRoot(workspaceId)
        if (!root) throw new Error(`Workspace not found: ${workspaceId}`)
        return root
      },
      threadsOn: () => (this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).enabled,
      switchedOff: () => this.host.outsideOff?.() ?? false,
      projectOfCheckout: (workspaceId, root, folder, repository) => this.projectOfCheckout(workspaceId, root, folder, repository, true),
      startRefusal: (workspaceId, project, from) => this.startRefusal(workspaceId, project, from),
      coordinator: () => this.coordinator,
      runner: () => this.runner,
      chat: (sessionId) => this.sessionMessages(sessionId),
      folderOf: (project, thread) => this.threadFolder(project, thread),
      ...(this.host.log ? { log: this.host.log } : {}),
    })
    return this.outsideInstance
  }

  /** What threads from outside tell the platform; null where no one takes it. */
  private get outsideEvents(): OutsideThreadEvents | null {
    if (!this.host.outsideChanged || this.host.guest) return null
    this.outsideEventsInstance ??= new OutsideThreadEvents({
      project: (workspaceId, projectId) => {
        const root = this.host.resolveWorkspaceRoot(workspaceId)
        const project = root ? loadProjectById(root, projectId) : null
        return root && project ? { root, slug: project.config.slug } : null
      },
      // Read at each change: the cloud runner may install it after the service was made
      emit: changed => this.host.outsideChanged?.(changed),
      ...(this.host.log ? { log: this.host.log } : {}),
      ...(this.host.workItemEventTimers ? { timers: this.host.workItemEventTimers } : {}),
    })
    return this.outsideEventsInstance
  }

  /** Has every thread from outside in the project say how it stands, unless it did since the start; and the workstream itself, when it lives in a channel. */
  tellOutsideThreads(workspaceId: string, projectId: string): void {
    this.outsideEvents?.changed(workspaceId, projectId)
    this.inChannels?.changed(workspaceId, projectId)
  }

  /** AUT-8: the workstreams that live in a channel of a chat program (`threads:outsideWorkstream`); null where nobody takes their news. */
  get inChannels(): ChannelWorkstreams | null {
    if (!this.host.workstreamTold || this.host.guest) return null
    this.inChannelsInstance ??= new ChannelWorkstreams({
      root: (workspaceId) => {
        const root = this.host.resolveWorkspaceRoot(workspaceId)
        if (!root) throw new Error(`Workspace not found: ${workspaceId}`)
        return root
      },
      threadsOn: () => (this.host.settings?.() ?? DEFAULT_THREADS_SETTINGS).enabled,
      switchedOff: () => this.host.outsideOff?.() ?? false,
      coordinator: () => this.coordinator,
      runner: () => this.runner,
      pause: (workspaceId, projectId) => this.pauseProject(workspaceId, projectId),
      resume: (workspaceId, projectId) => this.resumeProject(workspaceId, projectId),
      spentUsd: async (workspaceId, project) => (await this.host.sessions?.getProjectUsage?.(workspaceId, project.config.id))?.spentUsd ?? null,
      tell: (told) => this.host.workstreamTold?.(told),
      changed: (workspaceId, projectId) => this.changed(workspaceId, projectId),
      timers: this.host.workItemEventTimers ?? { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
      ...(this.host.log ? { log: this.host.log } : {}),
    })
    return this.inChannelsInstance
  }

  /**
   * CWK-2: somebody asked for a change after the run ended: its thread gets the words, and the steps of the next round begin. The same round
   * again (the platform did not hear the answer) changes nothing, but words that did not reach the chat are sent. `checks`: a second agent
   * reads what comes of it (CWK-3).
   */
  private async runChange(workspaceId: string, project: LoadedProject, thread: ThreadRecord, change: WorkItemThreadAsk, checks: boolean, models?: RunModels): Promise<StartWorkItemThreadResult> {
    const { config, workspaceRootPath: root } = project
    const refuse = (code: WorkItemThreadRefusal, message: string): StartWorkItemThreadResult => {
      this.host.log?.info(`[threads] ${config.slug}: a change for thread ${thread.id} refused: ${code}`)
      return { ok: false, code, message }
    }
    const { round } = change
    const words = typeof change.text === 'string' ? change.text.trim() : ''
    const askedBy = typeof change.askedBy === 'string' ? change.askedBy : ''
    if (!words || words.length > RUN_STEP_LIMITS.changeChars * 2) return refuse('invalid_input', 'A change needs words.')
    if (!Number.isInteger(round) || round < 2 || round > RUN_STEP_LIMITS.rounds) return refuse('invalid_input', 'A change begins a round of the run after the first.')
    if (!thread.runSteps || !thread.sessionId || thread.movedToFolderAt) return refuse('thread_gone', 'The thread of this run cannot take a change.')
    if (config.archivedAt || readThreadsIndex(root, config.slug).paused) return refuse('paused', `"${config.name}" is paused.`)
    const answer = (th: ThreadRecord): StartWorkItemThreadResult => ({ ok: true, projectId: config.id, threadId: th.id, ...(th.branch ? { branch: th.branch } : {}), round: th.runSteps?.round ?? round })
    if (thread.runSteps.round > round || (thread.runSteps.round === round && thread.runSteps.asked)) return answer(thread)
    const usage = await this.host.sessions?.getProjectUsage?.(workspaceId, config.id).catch(() => null)
    if (usage?.reached) return refuse('cost_limit', `"${config.name}" has reached its cost limit.`)
    const held = thread.running ? undefined : this.runner.heldByRules(project, thread)
    if (held) return refuse('paused', heldBackRefusal(held))
    // One at a time: a second call while the first is under way finds its round
    const key = `${thread.id}:${round}`
    const running = this.runChanges.get(key)
    if (running) return running
    // MCH-2: the thread is on a machine of its own, and so is what the round begins with
    if (onOwnMachine(thread) && this.farThreads) {
      this.farThreads.note(workspaceId, project, thread.id, { do: 'round', change: { ...change, text: words, askedBy }, checks, ...(models ? { models } : {}) })
      return { ...answer(thread), round } as StartWorkItemThreadResult
    }
    const run = (async () => {
      if (models) await this.runner.takeModels(workspaceId, project, thread, models)
      const { began, takeBack } = await this.runner.runSteps.begin(thread.id, round, words, checks)
      try {
        await this.runner.sendFromPerson(workspaceId, config.id, thread.id, words, {
          turnNote: runRoundNote({ round, askedBy, opensPullRequest: !thread.noPullRequest, hasPullRequest: !!thread.pr, editsPullRequest: !!thread.pr && !requestHostOf(thread.pr.url), branch: thread.branch, checks, triesOut: !!runStepOf(thread.runSteps!, 'try') }),
        })
      } catch (error) {
        if (began) takeBack()
        throw error
      }
      updateThreads(root, config.slug, threads => {
        const th = threads.find(t => t.id === thread.id)
        if (th?.runSteps?.round === round) th.runSteps.asked = true
      })
      this.host.log?.info(`[threads] ${config.slug}: round ${round} of thread ${thread.id} began`)
      this.changed(workspaceId, config.id)
      return answer(readThreadsIndex(root, config.slug).threads.find(th => th.id === thread.id) ?? thread)
    })().finally(() => { this.runChanges.delete(key) })
    this.runChanges.set(key, run)
    return run
  }

  /** MCH-2: the next round of a cloud run, on the machine of its thread: its workspace took it (`runChange`). */
  async runRound(workspaceId: string, projectId: string, threadId: string, asked: { change: WorkItemThreadAsk; checks: boolean; models?: RunModels }): Promise<void> {
    const { project, thread } = this.thread(workspaceId, projectId, threadId)
    const result = await this.runChange(workspaceId, project, thread, asked.change, asked.checks, asked.models)
    if (!result.ok) throw new Error(result.message)
  }

  /**
   * THR-20: **Copy wake link**: a scheduled task's link (its row on the Scheduled tasks tab) or a
   * thread's own (its More actions), with a random token kept in the project's own records, made
   * the first time it is copied; the same link after that.
   */
  wakeLink(workspaceId: string, projectIdOrSlug: string, id: string, scheme: string, kind: 'task' | 'thread' = 'task'): string {
    const project = this.project(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    if (kind === 'thread') {
      if (!readThreadsIndex(root, config.slug).threads.some(th => th.id === id)) throw new Error('Thread not found')
    } else if (!projectTaskIds(root, config.id).includes(id)) {
      throw new Error('Scheduled task not found')
    }
    const key = wakeTokenKey(id, kind)
    let token = readThreadsIndex(root, config.slug).wakeTokens?.[key]
    if (!token) {
      const fresh = randomBytes(24).toString('base64url')
      token = updateThreadsIndex(root, config.slug, index => {
        index.wakeTokens = { ...(index.wakeTokens ?? {}), [key]: index.wakeTokens?.[key] ?? fresh }
      }).wakeTokens![key]!
    }
    return kind === 'thread'
      ? buildWakeLink(scheme, { workspace: workspaceId, project: config.id, thread: id, token })
      : buildWakeLink(scheme, { workspace: workspaceId, project: config.id, task: id, token })
  }

  /**
   * THR-20: a wake link a script opened: null when its token is its task's or thread's, else why it
   * does nothing (a missing or wrong token, an unknown project, task or thread). Never says what
   * the token is.
   */
  wakeLinkRefusal(link: WakeLink): string | null {
    let project: LoadedProject
    try {
      project = this.project(link.workspace, link.project)
    } catch {
      return 'its project was not found'
    }
    const { workspaceRootPath: root, config } = project
    const index = readThreadsIndex(root, config.slug)
    if (link.thread !== undefined) {
      if (!index.threads.some(th => th.id === link.thread)) return 'the project has no thread with that id'
    } else if (!projectTaskIds(root, config.id).includes(link.task)) {
      return 'its scheduled task was not found in the project'
    }
    const token = index.wakeTokens?.[link.thread !== undefined ? wakeTokenKey(link.thread, 'thread') : wakeTokenKey(link.task)]
    if (!token || !sameToken(token, link.token)) return 'its token is missing or wrong'
    return null
  }

  /**
   * THR-20: a script opened a thread's own wake link (its token checked): its text goes to the
   * thread as a script's data, never the person's words. A resolved thread, one the person
   * stopped, or an archived project's takes none; in a paused project it waits for Resume.
   */
  wakeThreadFromScript(workspaceId: string, projectIdOrSlug: string, threadId: string, text?: string): void {
    const { project, thread } = this.thread(workspaceId, projectIdOrSlug, threadId)
    if (project.config.archivedAt) throw new Error('the project is archived')
    if (thread.resolvedAt) throw new Error('the thread is resolved')
    if (thread.stopped?.reason === 'person') throw new Error('the person stopped the thread')
    this.runner.wakeWithNote(workspaceId, project.config.id, threadId, threadWakeMessage(text), { sender: 'app' })
    this.host.log?.info(`[threads] ${project.config.slug}: a script's wake link woke thread ${threadId}`)
  }

  // ─── Review changes, Apply to my folder, Move to a thread (THR-11) ────────

  /**
   * A thread, with its work where this workspace can read it. MCH-2: one on a machine of its own hands over what it has now. `whole`: a
   * machine that stopped before it could tell everything starts for it.
   */
  private async withWork(workspaceId: string, projectIdOrSlug: string, threadId: string, whole = false): Promise<{ project: LoadedProject; thread: ThreadRecord }> {
    const at = this.thread(workspaceId, projectIdOrSlug, threadId)
    if (!onOwnMachine(at.thread) || !this.farThreads) return at
    await this.farThreads.settle(workspaceId, at.project, threadId, whole)
    return this.thread(workspaceId, projectIdOrSlug, threadId)
  }

  /** The project folder a thread works in (expanded), or '' when it has none. */
  private threadFolder(project: LoadedProject, thread: ThreadRecord): string {
    return expandPath((thread.folder || project.config.workingDirectory || '').trim())
  }

  /**
   * THR-11: **Review changes**: what a thread changed. With a worktree, everything since its
   * branch left its base (or where it met the branch picked in **Compared with**), committed or
   * not; in the person's folder, the folder's uncommitted changes. `last_turn`: only what its last
   * turn changed. Only reads.
   */
  async getThreadChanges(workspaceId: string, projectIdOrSlug: string, threadId: string, options: { show?: ThreadChangesShow; compareWith?: string } = {}): Promise<ThreadChanges> {
    const { project, thread } = await this.withWork(workspaceId, projectIdOrSlug, threadId)
    const show: ThreadChangesShow = options.show === 'last_turn' ? 'last_turn' : 'all'
    const compareWith = typeof options.compareWith === 'string' ? options.compareWith : undefined
    return this.runner.review.changes({ thread, folder: this.threadFolder(project, thread), show, compareWith })
  }

  /**
   * THR-11: **Apply to my folder**: the thread's work (its commits since it left its base, plus
   * what it has not committed) into the project's folder as uncommitted changes. Refused, naming
   * the files, while one has uncommitted edits there that are the person's own (not what an earlier
   * Apply put there) or unsaved changes in an editor (`unsavedPaths`, absolute), and while the thread works.
   */
  async applyToFolder(workspaceId: string, projectIdOrSlug: string, threadId: string, unsavedPaths?: readonly string[]): Promise<ApplyResult> {
    const { project, thread } = await this.withWork(workspaceId, projectIdOrSlug, threadId, true)
    if (!applyOffered(thread)) return { outcome: 'refused', reason: 'no_worktree' }
    const result = await this.runner.review.applyToFolder({ thread, folder: this.threadFolder(project, thread), unsavedPaths })
    this.host.log?.info(`[threads] ${project.config.slug}: Apply to my folder for ${threadId}: ${result.outcome === 'applied' ? `${result.files.length} file(s)` : `refused (${result.reason})`}`)
    return result
  }

  /**
   * THR-11: **Move back to my folder**: the thread's work is applied to the folder (as Apply to my
   * folder, with its refusals), its chat leaves the project and works in the folder from then on,
   * and the thread is resolved, marked Moved to your folder. Its branch and pull request stay.
   */
  async moveBackToFolder(workspaceId: string, projectIdOrSlug: string, threadId: string, unsavedPaths?: readonly string[]): Promise<ApplyResult> {
    const { project, thread } = await this.withWork(workspaceId, projectIdOrSlug, threadId, true)
    const { workspaceRootPath: root, config } = project
    const offered = moveBackState(thread)
    if (thread.running) return { outcome: 'refused', reason: 'working' }
    if (offered === 'worktree_removed') return { outcome: 'refused', reason: 'no_worktree' }
    if (offered === 'several_repositories') return { outcome: 'refused', reason: 'several_repositories' }
    if (offered !== 'offered') return { outcome: 'refused', reason: 'not_offered' }
    const sessions = this.host.sessions
    const sessionId = thread.sessionId!
    if (!sessions?.updateWorkingDirectory || !sessions.setSessionProjectId) return { outcome: 'refused', reason: 'not_offered' }
    const folder = this.threadFolder(project, thread)
    const applied = await this.runner.review.applyToFolder({ thread, folder, unsavedPaths })
    if (applied.outcome !== 'applied' && applied.reason !== 'nothing' && applied.reason !== 'already_there') return applied
    const files = applied.outcome === 'applied' ? applied.files : []
    // MCH-2: a chat that is on the machine of its thread comes to this one first
    if (onOwnMachine(thread) && this.runner instanceof HomeThreadRunner) await this.runner.bringBack(workspaceId, project, thread)
    // The chat leaves the project and works in the folder.
    this.runner.letGoOfChat(sessionId)
    sessions.updateWorkingDirectory(sessionId, folder)
    await sessions.setSessionProjectId(sessionId, null)
    const at = new Date().toISOString()
    updateThreads(root, config.slug, threads => {
      const th = threads.find(t => t.id === threadId)
      if (th) th.movedToFolderAt = at
    })
    appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at, kind: 'event', event: 'moved_to_folder', threadId, folder, detail: files.join(', ') })
    await this.runner.resolveThread(workspaceId, config.id, threadId, 'person')
    // Its first line in the folder: it answers that it is ready, and nothing more runs.
    void Promise.resolve().then(() => sessions.sendMessage(sessionId, movedBackMessage({ folder, files }), undefined, undefined, { sender: 'app' })).catch((error: unknown) => {
      this.host.log?.warn(`[threads] could not tell ${sessionId} it is back in ${folder}: ${error instanceof Error ? error.message : String(error)}`)
    })
    this.changed(workspaceId, config.id)
    this.host.log?.info(`[threads] ${config.slug}: thread ${threadId} moved back to ${folder} (${files.length} file(s))`)
    return { outcome: 'applied', files }
  }

  /** The projects whose folder holds `folder` (the same folder, or one it is inside), the nearest folder first. */
  private projectsHolding(root: string, folder: string): LoadedProject[] {
    const norm = (p: string) => {
      let out = resolvePath(p)
      try { out = realpathSync.native(out) } catch { /* gone */ }
      return process.platform === 'win32' ? out.toLowerCase() : out
    }
    const target = norm(folder)
    return loadWorkspaceProjects(root)
      .map(project => ({ project, own: (project.config.workingDirectory ?? '').trim() }))
      .filter(({ project, own }) => own && !project.config.archivedAt)
      .map(({ project, own }) => ({ project, dir: norm(expandPath(own)) }))
      .filter(({ dir }) => target === dir || target.startsWith(dir + sep))
      .sort((a, b) => b.dir.length - a.dir.length)
      .map(({ project }) => project)
  }

  /**
   * THR-11: where **Move This Chat to a Thread** can take a chat: the projects that hold its folder,
   * or why it cannot move (it works, it is a sub-task or already a project's, its folder is not in
   * git with a commit, or on no branch).
   */
  async getMoveTargets(workspaceId: string, sessionId: string): Promise<MoveToThreadTargets> {
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!root) throw new Error(`Workspace not found: ${workspaceId}`)
    const session = this.host.sessions?.getSessionSnapshot?.(sessionId)
    if (!session) throw new Error(`Session not found: ${sessionId}`)
    const info = session as typeof session & { parentSessionId?: string; projectId?: string; isProcessing?: boolean; hidden?: boolean }
    if (info.parentSessionId) return { projects: [], refusal: 'subtask' }
    if (info.hidden || this.isProjectThreadOrCoordinator(root, sessionId)) return { projects: [], refusal: 'in_project' }
    const folder = (this.host.sessions?.getSessionWorkingDirectory?.(sessionId) ?? session.workingDirectory ?? '').trim()
    if (!folder || folder === 'none' || !existsSync(folder)) return { projects: [], refusal: 'no_folder' }
    const inspected = await this.runner.review.inspectFolder(folder)
    if (!inspected.top || !inspected.hasCommits) return { projects: [], folder, refusal: 'not_git' }
    if (!inspected.branch) return { projects: [], folder, refusal: 'no_branch' }
    // The chat's own project first: the dialog offers the first one.
    const holding = this.projectsHolding(root, folder)
    const projects = [...holding.filter(p => p.config.id === info.projectId), ...holding.filter(p => p.config.id !== info.projectId)]
      .map(({ config }) => ({ id: config.id, slug: config.slug, name: config.name }))
    if (projects.length === 0) return { projects, folder, branch: inspected.branch, refusal: 'no_project' }
    if (info.isProcessing) return { projects, folder, branch: inspected.branch, refusal: 'working' }
    return { projects, folder, branch: inspected.branch }
  }

  /** Whether a session is one of a project's threads or a project's coordinator. A thread that moved back to the person's folder is a chat of their own again. */
  private isProjectThreadOrCoordinator(root: string, sessionId: string): boolean {
    for (const { config } of loadWorkspaceProjects(root)) {
      try {
        const index = readThreadsIndex(root, config.slug)
        if (index.coordinatorSessionId === sessionId) return true
        if (index.threads.some(th => th.sessionId === sessionId && !th.movedToFolderAt)) return true
      } catch {
        // an unreadable threads.json holds nothing we can match
      }
    }
    return false
  }

  /**
   * THR-11: **Move This Chat to a Thread**: the chat becomes a thread of the project. The folder's
   * uncommitted changes are saved in the repository first (`refs/nexgile/moves/<thread8>`), put
   * into a new worktree on a branch started from the branch the folder is on, then leave the
   * folder. The chat carries on in the worktree as the thread and reports when its work is done.
   */
  async moveChatToThread(workspaceId: string, sessionId: string, projectIdOrSlug: string, unsavedPaths?: readonly string[]): Promise<MoveToThreadResult> {
    const targets = await this.getMoveTargets(workspaceId, sessionId)
    if (targets.refusal) return { outcome: 'refused', reason: targets.refusal }
    const project = this.project(workspaceId, projectIdOrSlug)
    const { workspaceRootPath: root, config } = project
    if (!targets.projects.some(p => p.id === config.id)) return { outcome: 'refused', reason: 'no_project' }
    // THR-24: a paused project takes no chat, and a moved chat is a new thread under the Daily cap.
    if (readThreadsIndex(root, config.slug).paused) return { outcome: 'refused', reason: 'failed', detail: `"${config.name}" is paused. Resume it to move a chat into it.` }
    const cap = this.dailyCapRefusal(this.host.sessions?.comesFrom?.(sessionId))
    if (cap) return { outcome: 'refused', reason: 'failed', detail: cap }
    const sessions = this.host.sessions!
    if (!sessions.updateWorkingDirectory || !sessions.setSessionProjectId) return { outcome: 'refused', reason: 'failed', detail: 'This app cannot move a chat' }
    const folder = targets.folder!
    const review = this.runner.review
    const top = (await review.topOf(folder))!
    const threadId = newThreadsId('thr')
    const title = (validThreadTitle(this.host.sessions?.getSessionSnapshot?.(sessionId)?.name ?? '') ?? 'Moved chat')
    let saved: Awaited<ReturnType<typeof review.saveFolderChanges>>
    try {
      saved = await review.saveFolderChanges(top, threadId)
    } catch (error) {
      return { outcome: 'refused', reason: 'failed', detail: error instanceof Error ? error.message : String(error) }
    }
    const files = saved?.files ?? []
    const unsaved = review.unsavedAmong(top, files.map(f => f.path), unsavedPaths)
    if (unsaved.length) return { outcome: 'refused', reason: 'unsaved', files: unsaved }
    // A worktree on a new branch from the branch the folder is on, with the changes put in.
    let made
    try {
      made = await this.runner.worktrees.prepare({ projectId: config.id, threadId, title, folder, base: targets.branch, changesFollow: true })
      if (made.kind !== 'worktree') throw new Error(`${folder} is not a git repository`)
      if (saved) await review.restoreInto(made.worktree, saved.commit)
    } catch (error) {
      return { outcome: 'refused', reason: 'failed', detail: error instanceof Error ? error.message : String(error) }
    }
    // Then they leave the folder (saved first, so a failure here loses nothing). A project's own folder stays, though empty.
    let stayed: string[] = []
    try {
      if (saved) stayed = await review.clearFolderChanges(top, saved, [folder, ...loadWorkspaceProjects(root).map(p => expandPath((p.config.workingDirectory ?? '').trim())).filter(Boolean)])
    } catch (error) {
      stayed = files.map(f => f.path)
      this.host.log?.warn(`[threads] the moved changes stay in ${folder} too: ${error instanceof Error ? error.message : String(error)}`)
    }
    const at = new Date().toISOString()
    const record: ThreadRecord = {
      id: threadId,
      title,
      task: movedChatTask(title),
      createdAt: at,
      lastActivityAt: at,
      sessionId,
      folder: config.workingDirectory?.trim() ?? folder,
      isolation: 'worktree',
      worktree: made.worktree,
      workDir: made.workDir,
      branch: made.branch,
      base: made.base,
      waitsFor: [],
      doneWhen: [],
      labels: [],
      movedFromChat: { at, folder },
      from: fromField(sessions.comesFrom?.(sessionId) ?? []),
    }
    updateThreads(root, config.slug, threads => { threads.push(record) })
    appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at, kind: 'event', event: 'moved_to_thread', threadId, folder, detail: title })
    appendProjectChatEntry(root, config.slug, { id: newThreadsId('msg'), at, kind: 'thread_card', threadId, title })
    await sessions.setSessionProjectId(sessionId, config.id)
    sessions.updateWorkingDirectory(sessionId, made.workDir)
    this.changed(workspaceId, config.id)
    const landing = projectLanding(config)
    await this.runner.adoptMovedChat(workspaceId, config.id, threadId, movedChatMessage({
      projectName: config.name,
      title,
      worktree: made.workDir,
      branch: made.branch,
      base: made.base,
      folder,
      files: files.map(f => f.path),
      trailer: threadTrailer(config.id, threadId),
      landing: threadLandingReminder({ ...landing, requests: await requestsByOf(this.githubCli, made.workDir) }),
    }))
    this.host.log?.info(`[threads] ${config.slug}: chat ${sessionId} moved to thread ${threadId} in ${made.worktree} on ${made.branch} (${files.length} file(s))`)
    return { outcome: 'moved', projectId: config.id, projectSlug: config.slug, threadId, files: files.map(f => f.path), ...(stayed.length ? { stayed } : {}) }
  }

  /** THR-18: the person opened these threads, or chose Mark all as read: their unread dots go. */
  markThreadsRead(workspaceId: string, projectIdOrSlug: string, threadIds: readonly string[]): void {
    const { workspaceRootPath: root, config } = this.project(workspaceId, projectIdOrSlug)
    const ids = new Set(threadIds)
    const unread = readThreadsIndex(root, config.slug).threads.some(th => th.unread && ids.has(th.id))
    if (!unread) return
    updateThreads(root, config.slug, threads => {
      for (const th of threads) if (ids.has(th.id)) th.unread = undefined
    })
    this.changed(workspaceId, config.id)
  }

  /**
   * Each project's thread counts, by project id, for its row on the Projects page (THR-02). A
   * project whose `threads.json` cannot be read is marked so; the page still opens it.
   */
  getSummaries(workspaceId: string): Record<string, ProjectThreadsSummary> {
    const root = this.host.resolveWorkspaceRoot(workspaceId)
    if (!root) throw new Error(`Workspace not found: ${workspaceId}`)
    const out: Record<string, ProjectThreadsSummary> = {}
    for (const { config } of loadWorkspaceProjects(root)) {
      try {
        const index = readThreadsIndex(root, config.slug)
        out[config.id] = { ...summarizeProjectThreads(index.threads), ...(index.paused ? { paused: true } : {}) }
      } catch (error) {
        if (!(error instanceof ThreadsRecordError)) throw error
        this.host.log?.warn(`[threads] ${error.message}`)
        out[config.id] = { working: 0, needsYou: 0, idle: 0, total: 0, unreadable: true }
      }
    }
    return out
  }

  /** Why a thread may not work in the project's folder, or null when it may. */
  folderRefusal(project: LoadedProject): ThreadFolderRefusal | null {
    const folder = project.config.workingDirectory?.trim()
    if (!folder) return { reason: 'no_folder' }
    if (!isFolderTrusted(folder)) return { reason: 'untrusted', folder }
    return null
  }

  /** Settings of the workspace's projects changed: the machines that its threads have hear of it (MCH-2). */
  projectsSaved(projectIds: readonly string[]): void {
    for (const id of projectIds) this.farThreads?.projectChanged(id)
  }

  /** CLI-8: called at each change of a thread. */
  readonly changeListeners = new Set<() => void>()

  changed(workspaceId: string, projectId: string): void {
    this.host.onChanged({ workspaceId, projectId })
    for (const listener of this.changeListeners) listener()
    this.runner.followRunSteps(workspaceId, projectId)
    this.host.guest?.changed()
    this.farThreads?.projectChanged(projectId)
    this.notifier?.changed(workspaceId, projectId)
    this.statusBoards?.changed(workspaceId, projectId)
    this.goals?.changed(workspaceId, projectId)
    this.workItemEvents?.changed(workspaceId, projectId)
    this.taskRunEvents?.changed(workspaceId, projectId)
    this.outsideEvents?.changed(workspaceId, projectId)
    this.inChannels?.changed(workspaceId, projectId)
    this.host.tasksChanged?.(workspaceId, projectId)
  }

  /** AUT-1: what the runs of starts from outside tell the platform; null where no one takes it. */
  get taskRunEvents(): TaskRunEvents | null {
    if (!this.host.taskRunChanged || this.host.guest) return null
    this.taskRunEventsInstance ??= new TaskRunEvents({
      project: (workspaceId, projectId) => {
        const root = this.host.resolveWorkspaceRoot(workspaceId)
        const project = root ? loadProjectById(root, projectId) : null
        return project ? { root: project.workspaceRootPath, slug: project.config.slug } : null
      },
      emit: change => this.host.taskRunChanged?.(change),
      spentUsd: thread => this.runner.spentUsdOf(thread),
      ...(this.host.log ? { log: this.host.log } : {}),
      ...(this.host.workItemEventTimers ? { timers: this.host.workItemEventTimers } : {}),
    })
    return this.taskRunEventsInstance
  }

  /**
   * HND-03: follow work item threads' changes in this process (the desktop app's runs of its work items, which the
   * host's `workItemChanged` does not take there). Same changes, same 2 s spacing. Returns the unsubscribe.
   */
  onWorkItemThreadChanged(listener: (change: WorkItemThreadChanged) => void): () => void {
    this.workItemListeners.add(listener)
    return () => {
      this.workItemListeners.delete(listener)
    }
  }

  /** HND-02: what work item threads tell the platform (and HND-03's listeners); null where no one takes them. */
  get workItemEvents(): WorkItemThreadEvents | null {
    if ((!this.host.workItemChanged && this.workItemListeners.size === 0) || this.host.guest) return null
    this.workItemEventsInstance ??= new WorkItemThreadEvents({
      project: (workspaceId, projectId) => {
        const root = this.host.resolveWorkspaceRoot(workspaceId)
        const project = root ? loadProjectById(root, projectId) : null
        return root && project ? { root, slug: project.config.slug } : null
      },
      // The host's hook is read at each change (the cloud runner may install it after the service was made)
      emit: (change) => {
        this.host.workItemChanged?.(change)
        for (const listener of [...this.workItemListeners]) {
          try {
            listener(change)
          } catch (error) {
            this.host.log?.warn(`[threads] a work item listener failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      },
      emitSteps: steps => this.host.workItemStepsChanged?.(steps),
      emitTry: tried => this.host.workItemTried?.(tried),
      ...(this.host.log ? { log: this.host.log } : {}),
      ...(this.host.workItemEventTimers ? { timers: this.host.workItemEventTimers } : {}),
    })
    return this.workItemEventsInstance
  }
}

/**
 * The one service of this process, made on first use. `threadsServiceStarted()` says whether
 * anything has asked for it yet (the start-up test checks that nothing does).
 */
let instance: ThreadsService | null = null
let hostFactory: (() => ThreadsServiceHost) | null = null

/** Says how to make the service; makes nothing. */
export function configureThreadsService(factory: () => ThreadsServiceHost): void {
  hostFactory = factory
}

const startListeners = new Set<(service: ThreadsService) => void>()

export function getThreadsService(): ThreadsService {
  if (!instance) {
    if (!hostFactory) throw new Error('Threads service is not configured')
    const made = new ThreadsService(hostFactory())
    instance = made
    made.host.log?.info('[threads] service started')
    for (const listener of [...startListeners]) listener(made)
  }
  return instance
}

/**
 * HND-03: `fn` runs once the service is made (at once when it already is), without making it: the desktop's work
 * items follow their threads only once something started the service. Returns the unsubscribe.
 */
export function whenThreadsServiceStarts(fn: (service: ThreadsService) => void): () => void {
  if (instance) {
    fn(instance)
    return () => {}
  }
  const once = (service: ThreadsService) => {
    startListeners.delete(once)
    fn(service)
  }
  startListeners.add(once)
  return () => {
    startListeners.delete(once)
  }
}

/** Whether `getThreadsService` can make the service here: every app with a session manager says how; a test may not. */
export function threadsServiceConfigured(): boolean {
  return instance !== null || hostFactory !== null
}

export function threadsServiceStarted(): boolean {
  return instance !== null
}

/** Tests only: forget the service. */
export function resetThreadsServiceForTests(): void {
  instance = null
  hostFactory = null
  startListeners.clear()
}
