/**
 * Threads in projects (THR-01, issue #142): the `threads.*` settings and a project's chat and
 * threads for the project page's Chat, Threads and Overview tabs.
 *
 * Registering these handlers reads nothing: the threads service starts on the first request
 * that needs it (lazy start, so app start-up does not change with the number of projects).
 */

import { parseReplyRef } from '@nexgile/shared/sessions/reply-to'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { mayRaiseTaskLimits } from '../task-limit-rights'
import { getThreadsSettings, getWorkspaceByNameOrId, getWorkspaces, isPathInside, normalizeFolderPath } from '@nexgile/shared/config'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { expandPath } from '@nexgile/shared/utils'
import { GOAL_ACTIONS, goalInputSchema, type GoalMeasure, type GoalNumbers } from '@nexgile/shared/threads/goals'
import { threadWorksOnSchema } from '@nexgile/shared/threads/machines'
import type { ThreadsSettings } from '@nexgile/shared/threads/settings'
import type { ThreadMarksPatch } from '@nexgile/shared/threads/types'
import type { CardAction } from '@nexgile/shared/threads/cards'
import { THREAD_ASK_ANSWERS, type ThreadAskAnswer } from '@nexgile/shared/threads/approvals'
import { isThreadPrButton } from '@nexgile/shared/threads/pull-requests'
import { isStackAction } from '@nexgile/shared/threads/stacks'
import { setStacksHost } from '@nexgile/shared/threads/stacks-offered'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import { isTheirWorkspace } from '@nexgile/shared/protocol/cloud-rights'
import type { HandlerDeps } from '../handler-deps'
import { fromPerson } from '../../sessions/session-manager/turn-persons'
import { authorOf, personBehind } from '../message-author'
import { readCardJob, readCardPr } from '../../threads/failed-checks'
import { aboutRulesOf, isRuledOut, lookAtWords, lookAtWordsIn } from '../../message-rules/words'
import { workstreamChat } from '@nexgile/shared/message-rules'
import { NUMBERS_AWAY, NUMBERS_OFF } from '../../threads/goal-numbers'
import { goalSources } from '../../threads/goal-source'
import { configureThreadsService, getThreadsService, threadsServiceStarted } from '../../threads/service'
import { sessionRuntimeHooks, setSessionRuntimeHooks } from '../../sessions/session-manager/runtime'
import { setThreadSessionTools } from '../../sessions/session-manager/project-tools'
import { onDefaultBranchRenamed } from '../../services/coding-repos/default-branch'
import { followRenamedDefaultBranch } from './threads-background'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.threads.GET_SETTINGS,
  RPC_CHANNELS.threads.SET_SETTINGS,
  RPC_CHANNELS.threads.GET_PROJECT,
  RPC_CHANNELS.threads.GET_SUMMARIES,
  RPC_CHANNELS.threads.CHECK_GITHUB_CLI,
  RPC_CHANNELS.threads.SEND_MESSAGE,
  RPC_CHANNELS.threads.OPEN_PROJECT,
  RPC_CHANNELS.threads.STOP_THREAD,
  RPC_CHANNELS.threads.SET_THREAD_MARKS,
  RPC_CHANNELS.threads.MARK_READ,
  RPC_CHANNELS.threads.RESOLVE_THREAD,
  RPC_CHANNELS.threads.REOPEN_THREAD,
  RPC_CHANNELS.threads.UPDATE_FROM_BASE,
  RPC_CHANNELS.threads.RETRY_SETUP,
  RPC_CHANNELS.threads.START_ANYWAY,
  RPC_CHANNELS.threads.UPDATE_PROJECT_SETTINGS,
  RPC_CHANNELS.threads.GET_SETTINGS_INFO,
  RPC_CHANNELS.threads.RESTART_COORDINATOR,
  RPC_CHANNELS.threads.STOP_COORDINATOR,
  RPC_CHANNELS.threads.SAVE_PASTED_FILE,
  RPC_CHANNELS.threads.MEASURE_WORKTREES,
  RPC_CHANNELS.threads.SET_DONE_WHEN,
  RPC_CHANNELS.threads.CARD_ACTION,
  RPC_CHANNELS.threads.GET_THREAD_STEPS,
  RPC_CHANNELS.threads.REWIND_THREAD,
  RPC_CHANNELS.threads.UNDO_REWIND,
  RPC_CHANNELS.threads.RUN_APP,
  RPC_CHANNELS.threads.STOP_APP,
  RPC_CHANNELS.threads.GET_APPS,
  RPC_CHANNELS.threads.OPEN_TRACE,
  RPC_CHANNELS.threads.RECORDING_PREVIEW,
  RPC_CHANNELS.threads.GET_THREAD_STEP,
  RPC_CHANNELS.threads.SEND_TO_THREAD,
  RPC_CHANNELS.threads.SET_THREAD_PROFILE,
  RPC_CHANNELS.threads.SET_THREAD_MACHINE,
  RPC_CHANNELS.threads.ANSWER_MEMORY_NOTE,
  RPC_CHANNELS.threads.GET_GOAL,
  RPC_CHANNELS.threads.SET_GOAL,
  RPC_CHANNELS.threads.ACT_ON_GOAL,
  RPC_CHANNELS.threads.TRY_GOAL,
  RPC_CHANNELS.threads.FIND_GOAL_NUMBERS,
  RPC_CHANNELS.threads.RUN_INSIGHTS,
  RPC_CHANNELS.threads.USE_INSIGHTS_CHANGE,
  RPC_CHANNELS.threads.REMEMBER_INSIGHTS,
  RPC_CHANNELS.threads.PR_ACTION,
  RPC_CHANNELS.threads.SET_PR_SWITCH,
  RPC_CHANNELS.threads.STACK_ACTION,
  RPC_CHANNELS.threads.GET_PR_JOB_LOG,
  RPC_CHANNELS.threads.GET_PR_TEXT,
  RPC_CHANNELS.threads.GET_WAKE_LINK,
  RPC_CHANNELS.threads.ANSWER_BUDGET,
  RPC_CHANNELS.threads.ANSWER_ASK,
  RPC_CHANNELS.threads.ANSWER_FOLDER_REQUEST,
  RPC_CHANNELS.threads.RESUME_THREADS,
  RPC_CHANNELS.threads.SET_VIEWING,
  RPC_CHANNELS.threads.EDIT_MESSAGE,
  RPC_CHANNELS.threads.DELETE_MESSAGE,
  RPC_CHANNELS.threads.TOGGLE_REACTION,
  RPC_CHANNELS.threads.RETRY_COORDINATOR,
  RPC_CHANNELS.threads.ASK_SIDE_QUESTION,
  RPC_CHANNELS.threads.STOP_SIDE_QUESTION,
  RPC_CHANNELS.threads.GET_SIDE_QUESTIONS,
  RPC_CHANNELS.threads.CLEAR_SIDE_QUESTIONS,
  RPC_CHANNELS.threads.GET_THREAD_CHANGES,
  RPC_CHANNELS.threads.APPLY_TO_FOLDER,
  RPC_CHANNELS.threads.MOVE_BACK_TO_FOLDER,
  RPC_CHANNELS.threads.GET_MOVE_TARGETS,
  RPC_CHANNELS.threads.MOVE_CHAT_TO_THREAD,
  RPC_CHANNELS.threads.SET_PAUSED,
  RPC_CHANNELS.threads.CONTINUE_CHAT,
  RPC_CHANNELS.threads.COMPARE_THREADS,
  RPC_CHANNELS.threads.KEEP_ATTEMPT,
] as const

/** The app's own link scheme (`nexgilecode`, or the dev instance's `NEXGILE_DEEPLINK_SCHEME`). */
function deepLinkScheme(): string {
  return process.env.NEXGILE_DEEPLINK_SCHEME || 'nexgilecode'
}

/** What runs a wake link's task, once the handlers are registered. */
let wakeLinkRunner: {
  run: (input: { workspaceId: string; taskId: string; trigger: 'wake_link'; text?: string }) => Promise<{ threadId?: string; sessionId?: string; skipped?: string }>
  log: { info(message: string): void; warn(message: string): void }
} | null = null

/** Whether a link is a scheduled task's wake link (`<scheme>://threads/wake?...`). */
export function isThreadsWakeLink(url: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\/threads\/wake(\?|$)/i.test(url.trim())
}

/**
 * THR-20: a script opened a scheduled task's wake link. With the task's token, it starts one run of
 * the task, as Run now does, with the script's text in its first message as data; the task's
 * history says a script's wake link started it, and its next scheduled time stays. A missing or
 * wrong token, an unknown task or a task switched Off starts nothing, and the reason goes to the log.
 */
export async function acceptThreadsWakeLink(url: string): Promise<{ ok: true; threadId?: string; sessionId?: string; skipped?: string } | { ok: false; reason: string }> {
  const { parseWakeLink } = await import('@nexgile/shared/threads/scheduled-tasks')
  const runner = wakeLinkRunner
  const refuse = (reason: string) => {
    runner?.log.warn(`[threads] wake link did nothing: ${reason}`)
    return { ok: false as const, reason }
  }
  if (!runner) return refuse('the app is not ready to run scheduled tasks')
  const link = parseWakeLink(url)
  if (!link) return refuse('it is not a whole wake link (workspace, project, one task or one thread, and token)')
  const workspace = getWorkspaceByNameOrId(link.workspace)
  if (!workspace) return refuse('its workspace was not found')
  const refusal = getThreadsService().wakeLinkRefusal({ ...link, workspace: workspace.id })
  if (refusal) return refuse(refusal)
  // A thread's own wake link: the script's text goes to the thread as data.
  if (link.thread !== undefined) {
    try {
      getThreadsService().wakeThreadFromScript(workspace.id, link.project, link.thread, link.text)
      runner.log.info(`[threads] wake link woke thread ${link.thread}`)
      return { ok: true, threadId: link.thread }
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error))
    }
  }
  try {
    const started = await runner.run({ workspaceId: workspace.id, taskId: link.task, trigger: 'wake_link', ...(link.text ? { text: link.text } : {}) })
    if (started.skipped) runner.log.info(`[threads] wake link's run of scheduled task ${link.task} was skipped: ${started.skipped}`)
    else runner.log.info(`[threads] wake link started a run of scheduled task ${link.task}${started.threadId ? ` (thread ${started.threadId})` : started.sessionId ? ` (session ${started.sessionId})` : ''}`)
    return { ok: true, ...started }
  } catch (error) {
    return refuse(error instanceof Error ? error.message : String(error))
  }
}

/**
 * THR-23: a window closed or reloaded (its RPC client went): the projects it ran are free for the
 * next window that opens them. Starts nothing when no thread service runs.
 */
export function releaseThreadsClient(clientId: string): void {
  if (threadsServiceStarted()) getThreadsService().releaseClient(clientId)
}

/** The projects (of every workspace) whose folder is `folder` or inside it. */
function projectsInFolder(folder: string): Array<{ workspaceId: string; projectId: string }> {
  const root = normalizeFolderPath(expandPath(folder))
  const out: Array<{ workspaceId: string; projectId: string }> = []
  for (const workspace of getWorkspaces()) {
    for (const { config } of loadWorkspaceProjects(workspace.rootPath)) {
      const dir = config.workingDirectory?.trim()
      if (dir && isPathInside(root, normalizeFolderPath(expandPath(dir)))) out.push({ workspaceId: workspace.id, projectId: config.id })
    }
  }
  return out
}

/** Runs `step` for each project; one that fails does not keep the others from it (the first error is thrown after). */
async function eachProject(projects: Array<{ workspaceId: string; projectId: string }>, step: (workspaceId: string, projectId: string) => Promise<unknown>): Promise<void> {
  let first: unknown = null
  for (const { workspaceId, projectId } of projects) {
    try {
      await step(workspaceId, projectId)
    } catch (error) {
      first ??= error
    }
  }
  if (first) throw first
}

/**
 * RUN-05: the cloud runner trusted `folder` (a repository's checkout). The Queued threads of each project in it
 * start if they have a place, as opening the project does on the desktop. Does nothing while Threads is not set up
 * (no handlers registered). Returns the projects it scheduled.
 */
export async function scheduleThreadsInFolder(folder: string): Promise<Array<{ workspaceId: string; projectId: string }>> {
  let service: ReturnType<typeof getThreadsService>
  try {
    service = getThreadsService()
  } catch {
    return []
  }
  const projects = projectsInFolder(folder)
  await eachProject(projects, (workspaceId, projectId) => service.runner.schedule(workspaceId, projectId))
  return projects
}

/**
 * RUN-05: the cloud runner stopped trusting `folder`. Each project in it is paused (Threads: Pause), so its
 * working threads stop and nothing new starts until Resume; a new thread also stays Queued while the folder is
 * untrusted. Starts nothing when no thread service runs (then no thread works). Returns the projects it paused.
 */
export async function pauseThreadsInFolder(folder: string): Promise<Array<{ workspaceId: string; projectId: string }>> {
  if (!threadsServiceStarted()) return []
  const service = getThreadsService()
  const projects = projectsInFolder(folder)
  await eachProject(projects, (workspaceId, projectId) => service.pauseProject(workspaceId, projectId))
  return projects
}

/** PRQ-10: a cloud workspace follows the switch `cloud.stacked_prs`; the desktop app always has stacks of pull requests. */
const stacksOn = (): boolean => sessionRuntimeHooks.stackedPullRequests?.isOn() ?? true

export function registerThreadsHandlers(server: RpcServer, deps: HandlerDeps): void {
  setStacksHost(stacksOn)
  const log = deps.platform.logger
  onDefaultBranchRenamed(renamed => followRenamedDefaultBranch(renamed).catch((error: unknown) => {
    log.warn(`[threads] The branch ${renamed.was} is ${renamed.now} now, and not everything that names it could follow: ${error instanceof Error ? error.message : String(error)}`)
  }))

  configureThreadsService(() => ({
    resolveWorkspaceRoot: (workspaceId) => getWorkspaceByNameOrId(workspaceId)?.rootPath ?? null,
    // THR-24: the Daily cap counts the new threads of every workspace's projects.
    workspaceRoots: () => getWorkspaces().map(workspace => workspace.rootPath),
    sessions: deps.sessionManager,
    settings: getThreadsSettings,
    // THR-14: threads' apps run where the project's own Run does (the desktop app's named terminals).
    devServers: () => deps.sessionManager.devServerHost ?? null,
    onChanged: (event) => {
      pushTyped(server, RPC_CHANNELS.threads.CHANGED, { to: 'workspace', workspaceId: event.workspaceId }, event)
    },
    // THR-03/07: the coordinator or Use this change changed a project's instructions or folder.
    onProjectChanged: (workspaceId) => {
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (!workspace) return
      void import('@nexgile/shared/projects').then(({ loadWorkspaceProjects }) => {
        pushTyped(server, RPC_CHANNELS.projects.CHANGED, { to: 'workspace', workspaceId }, workspaceId, loadWorkspaceProjects(workspace.rootPath))
      }).catch(() => { /* the page reloads on its next read */ })
    },
    // THR-21: Keep the computer awake while threads work (the desktop app's power manager), and a
    // thread's session keeps the project's Tools as they were when it started.
    keepAwake: (on) => sessionRuntimeHooks.keepThreadsAwake?.(on),
    setSessionTools: setThreadSessionTools,
    // THR-23: a project's notifications (the desktop app's native ones), and where the person is.
    notify: (notification) => sessionRuntimeHooks.notifyThreads?.(notification),
    waitOver: (over) => sessionRuntimeHooks.threadWaitOver?.(over),
    focus: () => sessionRuntimeHooks.threadsFocus?.() ?? { focused: false, clientId: null },
    // HND-02: a work item thread's changes, for the platform (only the cloud runner installs the hook, maybe after
    // the service was made, so it is read at each change).
    get workItemChanged() {
      return sessionRuntimeHooks.workItemThreadChanged
    },
    // CWK-2: the steps of its run
    get workItemStepsChanged() {
      return sessionRuntimeHooks.workItemThreadStepsChanged
    },
    // CWK-4: and how its change was tried out
    get workItemTried() {
      return sessionRuntimeHooks.workItemThreadTried
    },
    // AUT-1: how the runs stand that something from outside started
    get taskRunChanged() {
      return sessionRuntimeHooks.taskRunChanged
    },
    // AUT-5: a run may have ended or cost more: its task may have room again
    tasksChanged: (workspaceId, projectId) => deps.sessionManager.threadsOfTasksChanged?.(workspaceId, projectId),
    // DOR-1: the changes of a thread from outside the app, for the platform, and whether such work is switched off there
    get outsideChanged() {
      return sessionRuntimeHooks.outsideThreadChanged
    },
    stacks: { isOn: stacksOn },
    outsideOff: () => sessionRuntimeHooks.outsideThreadsOff?.() ?? false,
    // AUT-8: the news of a workstream that lives in a channel
    get workstreamTold() {
      return sessionRuntimeHooks.workstreamTold
    },
    // ART-47: each project's status board.
    statusBoards: true,
    // THR-20: a GitHub event a project's scheduled task's trigger matched runs the task.
    runScheduledTask: async (input) => {
      if (!deps.sessionManager.runScheduledTask) throw new Error('This server runs no scheduled tasks')
      return deps.sessionManager.runScheduledTask(input)
    },
    // THR-09: tests shorten "hasn't responded in over 5 minutes".
    ...(Number(process.env.NEXGILE_COORDINATOR_SILENT_MS) > 0 ? { coordinatorSilentMs: Number(process.env.NEXGILE_COORDINATOR_SILENT_MS) } : {}),
    // RUN-08: the cloud runner runs every project itself, not one window
    ...(deps.threads?.singleWindowOwner === false ? { singleWindowOwner: false } : {}),
    ...(deps.threads?.trustRefusal ? { trustRefusal: deps.threads.trustRefusal } : {}),
    // RUN-17: the cloud runner checks a thread's app and its port in the dev servers' sandboxes
    ...(deps.threads?.apps ? { apps: { ...deps.threads.apps } } : {}),
    // CWK-4: only a host whose browser keeps such a session to the application
    ...(deps.threads?.triesOut ? { tryOutBrowser: () => deps.browserPaneManager ?? null } : {}),
    // AUT-7: goals that are a number, where the host has them (the cloud runner, which installs them before the service is made)
    ...(sessionRuntimeHooks.workstreamGoals ? { goals: { ...sessionRuntimeHooks.workstreamGoals, askSource: goalSources({ log }) } } : {}),
    // MCH-2: threads on machines of their own, or the machine of one
    ...(deps.threads?.far ? { far: deps.threads.far } : {}),
    ...(deps.threads?.guest ? { guest: deps.threads.guest } : {}),
    log: { info: (m) => log.info(m), warn: (m) => log.warn(m) },
  }))

  // THR-20: a project's scheduled run starts a thread while Threads is on (the service starts only then).
  setSessionRuntimeHooks({
    startScheduledThread: async (input) => {
      if (!getThreadsSettings().enabled) return null
      // CTL-13: before a thread keeps it. Nobody is there to ask, so what a rule asks about stays hidden
      const { prompt, scriptText, event, start } = input
      let words = { prompt, scriptText, event, start }
      try {
        words = await lookAtWordsIn(words, { chat: workstreamChat(input.projectId), work: [`task:${input.taskId}`, ...(start ? ['door:address'] : [])] })
      } catch (error) {
        if (isRuledOut(error)) return { skipped: error.message }
        throw error
      }
      return getThreadsService().startScheduledRun(input.workspaceId, input.projectId, {
        taskId: input.taskId,
        name: input.name,
        prompt: words.prompt,
        trigger: input.trigger ?? 'schedule',
        ...(words.scriptText ? { scriptText: words.scriptText } : {}),
        ...(words.event ? { event: words.event } : {}),
        ...(words.start ? { start: words.start } : {}),
        ...(input.runMode ? { runMode: input.runMode } : {}),
        ...(input.runUsd !== undefined ? { runUsd: input.runUsd } : {}),
        ...(input.waited ? { waited: input.waited } : {}),
      })
    },
    // AUT-1: the thread that a start from outside has already, and whether that thread has it for good.
    threadOfStart: async ({ workspaceId, projectId, taskId, start }) => {
      if (!getThreadsSettings().enabled) return null
      const service = getThreadsService()
      // Whether a chat has it is only to be seen in its messages, which are not in memory after a restart
      for (const chat of service.startChats(workspaceId, projectId, taskId)) await deps.sessionManager.getSession(chat)
      return service.startedFor(workspaceId, projectId, taskId, start)
    },
    tellThreadRun: ({ workspaceId, ...asked }) => getThreadsService().taskRunEvents?.tell(workspaceId, asked),
    startKeptIn: ({ workspaceId, projectId, threadId, start }) => getThreadsService().startKeptIn(workspaceId, projectId, threadId, start),
  })
  wakeLinkRunner = {
    run: (input) => {
      if (!deps.sessionManager.runScheduledTask) throw new Error('This server runs no scheduled tasks')
      return deps.sessionManager.runScheduledTask(input)
    },
    log: { info: (m) => log.info(m), warn: (m) => log.warn(m) },
  }

  // THR-20 Copy wake link: the link a script opens to start a run of the task.
  // THR-20: with kind 'thread', a thread's own wake link (its More actions).
  server.handle(RPC_CHANNELS.threads.GET_WAKE_LINK, async (_ctx, workspaceId: string, projectIdOrSlug: string, id: string, kind?: 'task' | 'thread') => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return getThreadsService().wakeLink(workspace.id, projectIdOrSlug, id, deepLinkScheme(), kind === 'thread' ? 'thread' : 'task')
  })

  server.handle(RPC_CHANNELS.threads.GET_SETTINGS, async () => {
    const { getThreadsSettings } = await import('@nexgile/shared/config/storage')
    return getThreadsSettings()
  })

  server.handle(RPC_CHANNELS.threads.SET_SETTINGS, async (_ctx, patch: Partial<ThreadsSettings> | null) => {
    const { setThreadsSettings } = await import('@nexgile/shared/config/storage')
    const next = setThreadsSettings(patch ?? {})
    pushTyped(server, RPC_CHANNELS.threads.SETTINGS_CHANGED, { to: 'all' }, next)
    // THR-04: Threads at once may have grown: Queued threads of the open projects start if they
    // now have a place. Nothing starts the threads service just for this.
    if (patch && typeof patch === 'object' && 'maxAtOnce' in patch && threadsServiceStarted()) getThreadsService().scheduleOpenProjects()
    return next
  })

  // The project page's Chat, Threads and Overview: the project's chat, its threads, and whether
  // its folder may take a thread. Starts the threads service on first use.
  // THR-23: the first window that shows a project runs it; another shows it read-only.
  server.handle(RPC_CHANNELS.threads.GET_PROJECT, async (ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const service = getThreadsService()
    const machines = await service.machinesOffer()
    const state = { ...service.getProjectState(workspace.id, projectIdOrSlug), ...(machines ? { machines } : {}) }
    return service.claimProject(workspace.id, state.projectId, ctx.clientId) ? state : { ...state, runningElsewhere: true }
  })

  // THR-02: each project's line on the Projects page ("2 working · 1 needs you").
  server.handle(RPC_CHANNELS.threads.GET_SUMMARIES, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return getThreadsService().getSummaries(workspace.id)
  })

  // THR-02: New project's "Before you start" while "Threads open pull requests on GitHub" is
  // ticked: is gh installed and signed in. Runs where the workspace lives, like the folder check.
  server.handle(RPC_CHANNELS.threads.CHECK_GITHUB_CLI, async (_ctx, _workspaceId: string, folder?: string) => {
    const { checkGitHubCli } = await import('../../threads/github-cli-check')
    const { defaultThreadGitHost, requestsByOf } = await import('../../threads/git-host')
    return checkGitHubCli(folder, undefined, cwd => requestsByOf(defaultThreadGitHost(), cwd))
  })

  // THR-03: the person writes to the project's coordinator. The message is recorded at once and
  // the coordinator answers in the background (its reply and thread cards arrive as threads:changed).
  // THR-03: with **Attach files**, the files the person picked (absolute paths of files that exist).
  // THR-23: refused in a window that shows the project read-only.
  server.handle(RPC_CHANNELS.threads.SEND_MESSAGE, async (ctx, workspaceId: string, projectIdOrSlug: string, text: string, files?: unknown, replyTo?: unknown, said?: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof text !== 'string') throw new Error('The message is empty')
    getThreadsService().refuseElsewhere(workspace.id, projectIdOrSlug, ctx.clientId)
    const { attachedFilesOf } = await import('../../threads/attached-files')
    const author = authorOf(ctx.principal)
    // CTL-13: before the chat keeps it; where a rule asks, the person says so in the same call once more
    const words = await lookAtWords([text], { chat: workstreamChat(getThreadsService().project(workspace.id, projectIdOrSlug).config.id), ...(author && { work: [`person:${author.id}`] }), canSay: true, said: aboutRulesOf(said) })
    return getThreadsService().coordinator.postMessage(workspace.id, projectIdOrSlug, words.texts[0]!, attachedFilesOf(files), replyTo, author, words)
  })

  // THR-03: a project page opened. A project made while Threads was on takes its first look once.
  // THR-23: only in the window that runs it (another window shows it read-only and starts nothing).
  server.handle(RPC_CHANNELS.threads.OPEN_PROJECT, async (ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const service = getThreadsService()
    const projectId = service.project(workspace.id, projectIdOrSlug).config.id
    if (!service.claimProject(workspace.id, projectId, ctx.clientId)) return { firstLook: false }
    const result = service.coordinator.firstOpen(workspace.id, projectIdOrSlug)
    // THR-16: the app has this project open now: its threads' pull requests are watched.
    service.watchProject(workspace.id, projectId)
    // THR-04: Queued threads start once they have a place (after a restart, or once the folder is trusted).
    void service.runner.schedule(workspace.id, projectIdOrSlug)
    // THR-23: after Unarchive, the coordinator goes on with what waited for it.
    service.coordinator.resume(workspace.id, projectId)
    return result
  })

  // THR-23: Resume on a thread the app's closing, Pause or Archive stopped, or Resume all.
  server.handle(RPC_CHANNELS.threads.RESUME_THREADS, async (ctx, workspaceId: string, projectIdOrSlug: string, threadIds?: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (threadIds !== undefined && threadIds !== null && (!Array.isArray(threadIds) || !threadIds.every(id => typeof id === 'string'))) throw new Error('Threads are named by id')
    const service = getThreadsService()
    service.refuseElsewhere(workspace.id, projectIdOrSlug, ctx.clientId)
    return service.runner.resumeStopped(workspace.id, projectIdOrSlug, (threadIds as string[] | null | undefined) ?? undefined)
  })

  // THR-23: the project page a window shows, so a project on screen sends no notifications.
  server.handle(RPC_CHANNELS.threads.SET_VIEWING, async (ctx, workspaceId: string, projectIdOrSlug: string | null) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const service = getThreadsService()
    service.setViewing(ctx.clientId, workspace.id, projectIdOrSlug ? service.project(workspace.id, projectIdOrSlug).config.id : null)
  })

  registerThreadsProjectSettingsHandlers(server)

  // THR-08: the person's action on a card in the project chat. Only the page sends these: a card's
  // decision is the person's, never the coordinator's.
  server.handle(RPC_CHANNELS.threads.CARD_ACTION, async (ctx, workspaceId: string, projectIdOrSlug: string, cardId: string, action: CardAction) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (!action || typeof action !== 'object' || typeof action.action !== 'string') throw new Error('Nothing to do')
    const from = fromPerson(personBehind(ctx.principal))
    // THR-24: Update setup applies a Setup recommendations card's rows (some of them async).
    if (action.action === 'update_setup') return getThreadsService().coordinator.updateSetupCard(workspace.id, projectIdOrSlug, cardId, action.selected, from)
    return getThreadsService().coordinator.press(workspace.id, projectIdOrSlug, cardId, action, from)
  })

  // THR-04: Stop on a thread's card. A Working thread is interrupted; a Queued one leaves the queue.
  server.handle(RPC_CHANNELS.threads.STOP_THREAD, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    await getThreadsService().runner.stop(workspace.id, projectIdOrSlug, threadId)
  })

  // THR-18: the person's Rename…, Pin, Color and Snooze on a thread's Overview row. Only the page
  // sends these; the coordinator has no tool that sets them.
  server.handle(RPC_CHANNELS.threads.SET_THREAD_MARKS, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, patch: ThreadMarksPatch | null) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (!patch || typeof patch !== 'object') throw new Error('Nothing to change')
    return getThreadsService().setThreadMarks(workspace.id, projectIdOrSlug, threadId, patch)
  })

  // THR-06: Edit / Add on a thread's card: its "Done when" lines, one per line.
  server.handle(RPC_CHANNELS.threads.SET_DONE_WHEN, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, text: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const threads = getThreadsService()
    return threads.setDoneWhen(workspace.id, projectIdOrSlug, threadId, typeof text === 'string' ? await threads.keepable(workspace.id, projectIdOrSlug, text, authorOf(ctx.principal)?.id) : text)
  })

  // THR-07: the thread pane and What went wrong?.
  const service = (workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return { id: workspace.id, threads: getThreadsService() }
  }
  server.handle(RPC_CHANNELS.threads.GET_THREAD_STEPS, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const { id, threads } = service(workspaceId)
    return threads.getThreadSteps(id, projectIdOrSlug, threadId)
  })
  // THR-12: only the person rewinds a thread (no tool reaches this).
  server.handle(RPC_CHANNELS.threads.REWIND_THREAD, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, messageId: unknown, mode: unknown) => {
    const { id, threads } = service(workspaceId)
    if (typeof messageId !== 'string' || !messageId) throw new Error('No message named')
    if (mode !== 'files' && mode !== 'conversation') throw new Error('Files and conversation, or Conversation only')
    return threads.rewindThread(id, projectIdOrSlug, threadId, messageId, mode, authorOf(ctx.principal)?.id)
  })
  // THR-12: Undo rewind, in the thread's pane until it runs again (only the person).
  server.handle(RPC_CHANNELS.threads.UNDO_REWIND, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const { id, threads } = service(workspaceId)
    return threads.undoRewind(id, projectIdOrSlug, threadId)
  })
  // THR-14: Run / Stop on a thread's card, the apps running, Open trace on a recording.
  server.handle(RPC_CHANNELS.threads.RUN_APP, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const { id, threads } = service(workspaceId)
    return threads.runApp(id, projectIdOrSlug, threadId)
  })
  server.handle(RPC_CHANNELS.threads.STOP_APP, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const { id, threads } = service(workspaceId)
    return threads.stopApp(id, projectIdOrSlug, threadId)
  })
  server.handle(RPC_CHANNELS.threads.GET_APPS, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const { id, threads } = service(workspaceId)
    return threads.getApps(id, projectIdOrSlug)
  })
  server.handle(RPC_CHANNELS.threads.OPEN_TRACE, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, trace: unknown) => {
    const { id, threads } = service(workspaceId)
    if (typeof trace !== 'string' || !trace) throw new Error('No trace named')
    threads.openTrace(id, projectIdOrSlug, threadId, trace)
  })
  // THR-14: a recording's animation, played as its thumbnail on the report card.
  server.handle(RPC_CHANNELS.threads.RECORDING_PREVIEW, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, video: unknown) => {
    const { id, threads } = service(workspaceId)
    if (typeof video !== 'string' || !video) throw new Error('No video named')
    return threads.recordingPreview(id, projectIdOrSlug, threadId, video)
  })
  server.handle(RPC_CHANNELS.threads.GET_THREAD_STEP, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, stepId: string) => {
    const { id, threads } = service(workspaceId)
    return threads.getThreadStep(id, projectIdOrSlug, threadId, stepId)
  })
  server.handle(RPC_CHANNELS.threads.SEND_TO_THREAD, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, text: string, replyTo?: unknown) => {
    const { id, threads } = service(workspaceId)
    threads.refuseElsewhere(id, projectIdOrSlug, ctx.clientId)
    // A reply to a message of the thread's chat (checked again where it is stored)
    const reply = replyTo == null ? undefined : parseReplyRef(replyTo) ?? undefined
    const author = authorOf(ctx.principal)
    return threads.sendToThread(id, projectIdOrSlug, threadId, text, reply || author ? { ...(reply ? { replyTo: reply } : {}), ...(author ? { author } : {}) } : undefined)
  })
  server.handle(RPC_CHANNELS.threads.SET_THREAD_PROFILE, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, profile: { connection?: string; effort?: string }) => {
    const { id, threads } = service(workspaceId)
    return threads.setThreadProfile(id, projectIdOrSlug, threadId, profile as never)
  })
  // MCH-2: **Works on** of a thread that did not start; null: as its workstream says
  server.handle(RPC_CHANNELS.threads.SET_THREAD_MACHINE, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, worksOn: unknown) => {
    const { id, threads } = service(workspaceId)
    threads.refuseElsewhere(id, projectIdOrSlug, ctx.clientId)
    const choice = worksOn == null ? null : threadWorksOnSchema.safeParse(worksOn)
    if (choice && !choice.success) throw new Error('Unknown machine')
    return threads.setThreadMachine(id, projectIdOrSlug, threadId, choice?.data ?? null)
  })
  server.handle(RPC_CHANNELS.threads.ANSWER_MEMORY_NOTE, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, noteId: string, isKept: unknown) => {
    const { id, threads } = service(workspaceId)
    threads.refuseElsewhere(id, projectIdOrSlug, ctx.clientId)
    return threads.answerMemoryNote(id, projectIdOrSlug, threadId, noteId, isKept === true)
  })
  // AUT-7: the goal of a workstream that is a number
  const goalsOf = (workspaceId: string, projectIdOrSlug: string, ctx: Parameters<Parameters<RpcServer['handle']>[1]>[0]) => {
    const { id, threads } = service(workspaceId)
    threads.refuseElsewhere(id, projectIdOrSlug, ctx.clientId)
    if (!threads.goals?.isOn()) throw new Error('Workstreams have no goals here.')
    const personId = personBehind(ctx.principal)
    return { id, goals: threads.goals, by: personId ? { id: personId, name: authorOf(ctx.principal)?.name ?? '' } : undefined }
  }
  const goalWords = (input: unknown) => {
    const read = goalInputSchema.safeParse(input)
    if (!read.success) throw new Error(`This goal is not complete: ${read.error.issues[0]?.path.join('.') || 'its shape'}: ${read.error.issues[0]?.message ?? ''}`)
    return read.data
  }
  server.handle(RPC_CHANNELS.threads.GET_GOAL, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const { id, threads } = service(workspaceId)
    return threads.goals?.isOn() ? threads.goals.view(id, projectIdOrSlug) : null
  })
  server.handle(RPC_CHANNELS.threads.SET_GOAL, async (ctx, workspaceId: string, projectIdOrSlug: string, input: unknown, version: unknown) => {
    const { id, goals, by } = goalsOf(workspaceId, projectIdOrSlug, ctx)
    const goal = goalWords(input)
    // CTL-13: the coordinator reads these in each round
    const titles = [goal.measure, ...goal.guards.map(({ measure }) => measure)].flatMap(measure => (measure.kind === 'map' ? [measure.title] : []))
    const { texts } = await lookAtWords([goal.title, goal.unit, ...goal.guards.map(({ name }) => name), ...titles], { chat: workstreamChat(getThreadsService().project(id, projectIdOrSlug).config.id), ...(by && { work: [`person:${by.id}`] }) })
    const [title, unit, ...names] = texts
    const called = names.splice(goal.guards.length)
    const measured = (measure: GoalMeasure): GoalMeasure => (measure.kind === 'map' ? { ...measure, title: called.shift()! } : measure)
    goals.set(id, projectIdOrSlug, goalWords({ ...goal, title, unit, measure: measured(goal.measure), guards: goal.guards.map((guard, i) => ({ ...guard, name: names[i], measure: measured(guard.measure) })) }), typeof version === 'number' ? version : null, by)
    return goals.view(id, projectIdOrSlug)
  })
  server.handle(RPC_CHANNELS.threads.ACT_ON_GOAL, async (ctx, workspaceId: string, projectIdOrSlug: string, action: unknown, version: unknown) => {
    const { id, goals, by } = goalsOf(workspaceId, projectIdOrSlug, ctx)
    const act = GOAL_ACTIONS.find(one => one === action)
    if (!act || typeof version !== 'number') throw new Error('Unknown action')
    goals.act(id, projectIdOrSlug, act, version, by)
    return goals.view(id, projectIdOrSlug)
  })
  server.handle(RPC_CHANNELS.threads.TRY_GOAL, async (ctx, workspaceId: string, projectIdOrSlug: string, input: unknown) => {
    const { id, goals, by } = goalsOf(workspaceId, projectIdOrSlug, ctx)
    return goals.tryMeasure(id, projectIdOrSlug, goalWords(input), new AbortController().signal, by)
  })
  server.handle(RPC_CHANNELS.threads.FIND_GOAL_NUMBERS, async (ctx, workspaceId: string, projectIdOrSlug: string, words: unknown): Promise<GoalNumbers> => {
    const { by } = goalsOf(workspaceId, projectIdOrSlug, ctx)
    const numbers = sessionRuntimeHooks.workstreamGoals?.numbers
    const found = !numbers?.isOn() ? 'off' : !by ? { numbers: [], isMore: false } : await numbers.find(by.id, typeof words === 'string' ? words.trim().slice(0, 200) : '')
    if (typeof found === 'string') throw new Error(found === 'off' ? NUMBERS_OFF : NUMBERS_AWAY)
    return found
  })
  server.handle(RPC_CHANNELS.threads.RUN_INSIGHTS, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const { id, threads } = service(workspaceId)
    return threads.runInsights(id, projectIdOrSlug, threadId)
  })
  server.handle(RPC_CHANNELS.threads.USE_INSIGHTS_CHANGE, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const { id, threads } = service(workspaceId)
    return threads.useInsightsChange(id, projectIdOrSlug, threadId)
  })
  // THR-07: Remember this: the person's message to the coordinator, once (a window that shows the
  // project read-only sends nothing, as with the project chat's own message box).
  server.handle(RPC_CHANNELS.threads.REMEMBER_INSIGHTS, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, text: string) => {
    const { id, threads } = service(workspaceId)
    if (typeof text !== 'string' || !text.trim()) throw new Error('The message is empty')
    threads.refuseElsewhere(id, projectIdOrSlug, ctx.clientId)
    return threads.rememberInsights(id, projectIdOrSlug, threadId, text, authorOf(ctx.principal))
  })

  // THR-18: a thread opened from the Overview, or Mark all as read.
  server.handle(RPC_CHANNELS.threads.MARK_READ, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadIds: string[]) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const ids = Array.isArray(threadIds) ? threadIds.filter((id): id is string => typeof id === 'string') : []
    getThreadsService().markThreadsRead(workspace.id, projectIdOrSlug, ids)
  })

  // THR-05: a thread's worktree. Resolve removes it unless it must stay; Reopen brings it back;
  // Update from base merges the base into its branch; a failed setup is retried or skipped.
  const threadAction = <T>(channel: string, run: (workspaceId: string, projectIdOrSlug: string, threadId: string) => Promise<T>) => {
    server.handle(channel, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
      if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
      return run(workspace.id, projectIdOrSlug, threadId)
    })
  }
  threadAction(RPC_CHANNELS.threads.RESOLVE_THREAD, (ws, p, t) => getThreadsService().runner.resolveThread(ws, p, t, 'person'))
  threadAction(RPC_CHANNELS.threads.REOPEN_THREAD, (ws, p, t) => getThreadsService().runner.reopenThread(ws, p, t))
  threadAction(RPC_CHANNELS.threads.UPDATE_FROM_BASE, (ws, p, t) => getThreadsService().runner.updateFromBase(ws, p, t))
  threadAction(RPC_CHANNELS.threads.RETRY_SETUP, (ws, p, t) => getThreadsService().runner.retrySetup(ws, p, t))
  threadAction(RPC_CHANNELS.threads.START_ANYWAY, (ws, p, t) => getThreadsService().runner.startAnyway(ws, p, t))
  // THR-15: a PR card's button, checked against the buttons the thread shows now.
  server.handle(RPC_CHANNELS.threads.PR_ACTION, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, action: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
    if (!isThreadPrButton(action)) throw new Error(`Not a pull request button: ${String(action)}`)
    return getThreadsService().runner.prAction(workspace.id, projectIdOrSlug, threadId, action, personBehind(ctx.principal), authorOf(ctx.principal))
  })

  // THR-16: a PR card's switch. Only the page sends these: Merge when ready is the person's choice.
  server.handle(RPC_CHANNELS.threads.SET_PR_SWITCH, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, name: unknown, on: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
    if (typeof on !== 'boolean') throw new Error('A switch is on or off')
    const watcher = getThreadsService().prWatcher
    if (name === 'watch') return watcher.setWatching(workspace.id, projectIdOrSlug, threadId, on)
    if (name === 'mergeWhenReady') return watcher.setMergeWhenReady(workspace.id, projectIdOrSlug, threadId, on, personBehind(ctx.principal))
    throw new Error(`Not a pull request switch: ${String(name)}`)
  })

  // PRQ-10: only a person merges a stack, or decides about a part whose part below was closed.
  server.handle(RPC_CHANNELS.threads.STACK_ACTION, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, action: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
    if (!isStackAction(action)) throw new Error(`Nothing to do with a stack: ${String(action)}`)
    await getThreadsService().stackAction(workspace.id, projectIdOrSlug, threadId, action, personBehind(ctx.principal))
  })

  // PRQ-8: the lines around the failure of a job that a pull request's card names.
  server.handle(RPC_CHANNELS.threads.GET_PR_JOB_LOG, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, job: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
    return getThreadsService().runner.prJobLog(workspace.id, projectIdOrSlug, threadId, readCardJob(job))
  })

  // PRQ-11: what the pull request on a card says.
  server.handle(RPC_CHANNELS.threads.GET_PR_TEXT, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, pr: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
    return getThreadsService().runner.prText(workspace.id, projectIdOrSlug, threadId, readCardPr(pr))
  })

  // THR-10: only the person's answer moves a budget. AUT-5: that of a task's run is one of the task's limits.
  server.handle(RPC_CHANNELS.threads.ANSWER_BUDGET, async (ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, approve: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
    if (typeof approve !== 'boolean') throw new Error('Approve or Deny')
    return getThreadsService().runner.answerBudget(workspace.id, projectIdOrSlug, threadId, approve, { mayRaiseTaskLimits: mayRaiseTaskLimits(ctx) })
  })
  // THR-22: only the person answers what a thread asks (no tool reaches this).
  server.handle(RPC_CHANNELS.threads.ANSWER_ASK, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, askId: unknown, answer: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
    if (typeof askId !== 'string' || !askId) throw new Error('No ask named')
    if (typeof answer !== 'string' || !(THREAD_ASK_ANSWERS as readonly string[]).includes(answer)) throw new Error('Approve, Allow for this thread or Deny')
    return getThreadsService().runner.answerAsk(workspace.id, projectIdOrSlug, threadId, askId, answer as ThreadAskAnswer)
  })

  // THR-13: only the person answers a thread's folder request (no session tool reaches this).
  server.handle(RPC_CHANNELS.threads.ANSWER_FOLDER_REQUEST, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, requestId: string, answer: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof threadId !== 'string' || !threadId) throw new Error('No thread named')
    if (typeof requestId !== 'string' || !requestId) throw new Error('No folder request named')
    if (answer !== 'read' && answer !== 'change' && answer !== 'deny') throw new Error('Allow reading, Allow changes or Deny')
    return getThreadsService().runner.answerFolderRequest(workspace.id, projectIdOrSlug, threadId, requestId, answer)
  })
  // THR-11: Review changes (only reads), Apply to my folder and Move back to my folder (refused,
  // naming the files, while one has local edits or unsaved changes in an editor), and Move This
  // Chat to a Thread.
  const pathList = (value: unknown): string[] => Array.isArray(value) ? value.filter((p): p is string => typeof p === 'string') : []
  server.handle(RPC_CHANNELS.threads.GET_THREAD_CHANGES, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, options?: { show?: string; compareWith?: string }) => {
    const { id, threads } = service(workspaceId)
    const show = options?.show === 'last_turn' ? 'last_turn' : 'all'
    const compareWith = typeof options?.compareWith === 'string' ? options.compareWith : undefined
    return threads.getThreadChanges(id, projectIdOrSlug, threadId, { show, compareWith })
  })
  server.handle(RPC_CHANNELS.threads.APPLY_TO_FOLDER, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, unsavedPaths?: unknown) => {
    const { id, threads } = service(workspaceId)
    return threads.applyToFolder(id, projectIdOrSlug, threadId, pathList(unsavedPaths))
  })
  server.handle(RPC_CHANNELS.threads.MOVE_BACK_TO_FOLDER, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string, unsavedPaths?: unknown) => {
    const { id, threads } = service(workspaceId)
    return threads.moveBackToFolder(id, projectIdOrSlug, threadId, pathList(unsavedPaths))
  })
  server.handle(RPC_CHANNELS.threads.GET_MOVE_TARGETS, async (_ctx, workspaceId: string, sessionId: string) => {
    const { id, threads } = service(workspaceId)
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('No chat named')
    return threads.getMoveTargets(id, sessionId)
  })
  server.handle(RPC_CHANNELS.threads.MOVE_CHAT_TO_THREAD, async (_ctx, workspaceId: string, sessionId: string, projectIdOrSlug: string, unsavedPaths?: unknown) => {
    const { id, threads } = service(workspaceId)
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('No chat named')
    return threads.moveChatToThread(id, sessionId, projectIdOrSlug, pathList(unsavedPaths))
  })

  // THR-24: Threads: Pause / Resume, from the command palette or the line above the project chat.
  server.handle(RPC_CHANNELS.threads.SET_PAUSED, async (ctx, workspaceId: string, projectIdOrSlug: string, paused: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof paused !== 'boolean') throw new Error('Paused is true or false')
    const service = getThreadsService()
    // THR-23: only the window that runs the project pauses or resumes it.
    service.refuseElsewhere(workspace.id, projectIdOrSlug, ctx.clientId)
    if (paused) await service.pauseProject(workspace.id, projectIdOrSlug)
    else await service.resumeProject(workspace.id, projectIdOrSlug)
  })

  // THR-24: Threads: Continue This Chat as a Project. Only the person's command sends it.
  server.handle(RPC_CHANNELS.threads.CONTINUE_CHAT, async (_ctx, workspaceId: string, sessionId: string, target: unknown) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('No chat named')
    const projectId = target && typeof target === 'object' && typeof (target as { projectId?: unknown }).projectId === 'string' ? (target as { projectId: string }).projectId : undefined
    const result = await getThreadsService().continueChatAsProject(workspace.id, sessionId, { projectId })
    log.info(`[threads] chat ${sessionId} continued as project ${result.projectSlug}${result.created ? ' (new)' : ''}`)
    return result
  })
}

/**
 * THR-21: Project settings for threads. Registered with the other threads handlers; split out so
 * the settings' RPCs read as one group.
 */
export function registerThreadsProjectSettingsHandlers(server: RpcServer): void {
  const workspaceOf = (workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return workspace
  }

  // Saves a change from Project settings. Only this writes `threadSettings` (projects:update
  // leaves it alone), so no coordinator tool, project file or repository sets them.
  server.handle(RPC_CHANNELS.threads.UPDATE_PROJECT_SETTINGS, async (_ctx, workspaceId: string, projectIdOrSlug: string, patch: unknown) => {
    const workspace = workspaceOf(workspaceId)
    const { loadProject, loadProjectById, updateProject, loadWorkspaceProjects } = await import('@nexgile/shared/projects')
    const { applyProjectThreadSettingsPatch, projectThreadSettings } = await import('@nexgile/shared/threads/project-settings')
    const project = loadProject(workspace.rootPath, projectIdOrSlug) ?? loadProjectById(workspace.rootPath, projectIdOrSlug)
    if (!project) throw new Error(`Project not found: ${projectIdOrSlug}`)
    const threadSettings = applyProjectThreadSettingsPatch(project.config.threadSettings, patch)
    const updated = updateProject(workspace.rootPath, project.config.slug, { threadSettings })
    pushTyped(server, RPC_CHANNELS.projects.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id, loadWorkspaceProjects(workspace.rootPath))
    // ART-47: the status board turned on again is brought up to date; turned off, the page shows the project without it.
    if (patch && typeof patch === 'object' && 'statusBoard' in patch && threadsServiceStarted()) {
      getThreadsService().changed(workspace.id, updated.id)
    }
    // Threads at once may have grown: Queued threads start if they now have a place.
    if (patch && typeof patch === 'object' && 'threadsAtOnce' in patch) {
      try {
        void getThreadsService().runner.schedule(workspace.id, updated.id)
      } catch {
        // A host that runs no threads has nothing to start.
      }
    }
    // New issues start threads: read now, so the page says at once when the repository's issues cannot be read.
    if (patch && typeof patch === 'object' && 'issueThreads' in patch && threadSettings.issueThreads?.on) {
      try {
        void getThreadsService().issues.readNow(workspace.id, updated.id)
      } catch {
        // A host that runs no threads reads no issues.
      }
    }
    return projectThreadSettings(updated)
  })

  // What the settings show beside the values: keep awake available here, the folder's kind.
  server.handle(RPC_CHANNELS.threads.GET_SETTINGS_INFO, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = workspaceOf(workspaceId)
    const project = getThreadsService().project(workspace.id, projectIdOrSlug)
    const raw = project.config.workingDirectory?.trim()
    let folder: { path: string; isGit: boolean; branches?: { default: string; names: string[] } } | null = null
    if (raw) {
      const { expandPath } = await import('@nexgile/shared/utils')
      const { existsSync } = await import('@nexgile/shared/utils/guarded-fs')
      const { findGitRoot } = await import('../../services/project-folder-check')
      const path = expandPath(raw)
      const isGit = existsSync(path) && findGitRoot(path) !== null
      // THR-05: the Base branch picker's choices (read from the repository, no fetch).
      const { ownBranchesOf } = await import('@nexgile/shared/threads/worktrees')
      const branches = isGit ? await getThreadsService().runner.worktrees.branchChoices(path, ownBranchesOf((await import('@nexgile/shared/threads')).readThreadsIndex(project.workspaceRootPath, project.config.slug).threads)).catch(() => null) : null
      folder = { path, isGit, ...(branches ? { branches } : {}) }
    }
    const issueThreadsProblem = getThreadsService().issues.problem(project)
    const machines = await getThreadsService().machinesOffer()
    const { readThreadsIndex } = await import('@nexgile/shared/threads')
    const channels = readThreadsIndex(project.workspaceRootPath, project.config.slug).channelHomes?.map(({ room }) => room)
    return { ...(machines ? { machines } : {}), ...(stacksOn() ? { stacks: true } : {}), keepAwakeAvailable: sessionRuntimeHooks.keepThreadsAwake !== null, folder, ...(issueThreadsProblem ? { issueThreadsProblem } : {}), ...(channels?.length ? { channels } : {}) }
  })

  // Restart coordinator: the reply it is writing is lost; threads are not affected.
  server.handle(RPC_CHANNELS.threads.RESTART_COORDINATOR, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = workspaceOf(workspaceId)
    await getThreadsService().coordinator.restart(workspace.id, projectIdOrSlug)
  })

  // Stop (or Esc) in the project chat's box: the coordinator's reply stops, as Stop does in a chat.
  server.handle(RPC_CHANNELS.threads.STOP_COORDINATOR, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = workspaceOf(workspaceId)
    await getThreadsService().coordinator.stop(workspace.id, projectIdOrSlug)
  })

  // THR-03: a file pasted into the project chat's box with no path of its own (a screenshot) is saved
  // in the project's threads folder; the message attaches it by the path returned.
  server.handle(RPC_CHANNELS.threads.SAVE_PASTED_FILE, async (_ctx, workspaceId: string, projectIdOrSlug: string, name: unknown, base64: unknown) => {
    const workspace = workspaceOf(workspaceId)
    const project = getThreadsService().project(workspace.id, projectIdOrSlug)
    const { getProjectThreadsPath } = await import('@nexgile/shared/threads')
    const { savePastedFile } = await import('../../threads/attached-files')
    return savePastedFile(getProjectThreadsPath(workspace.rootPath, project.config.slug), name, base64)
  })

  // THR-09: Edit and Delete of the person's own messages; nothing is rewound.
  server.handle(RPC_CHANNELS.threads.EDIT_MESSAGE, async (ctx, workspaceId: string, projectIdOrSlug: string, entryId: string, text: string, files?: unknown, said?: unknown) => {
    const workspace = workspaceOf(workspaceId)
    if (typeof text !== 'string') throw new Error('An edit needs the message\'s words')
    const by = authorOf(ctx.principal)?.id
    const words = await lookAtWords([text], { chat: workstreamChat(getThreadsService().project(workspace.id, projectIdOrSlug).config.id), ...(by && { work: [`person:${by}`] }), canSay: true, said: aboutRulesOf(said) })
    const kept = Array.isArray(files) ? files.filter((f): f is string => typeof f === 'string') : undefined
    return getThreadsService().coordinator.editMessage(workspace.id, projectIdOrSlug, entryId, words.texts[0]!, kept, by, words)
  })
  server.handle(RPC_CHANNELS.threads.DELETE_MESSAGE, async (ctx, workspaceId: string, projectIdOrSlug: string, entryId: string) => {
    const workspace = workspaceOf(workspaceId)
    // The workspace's owner may take out anybody's message (a password somebody pasted, say)
    const by = ctx.principal && isTheirWorkspace(ctx.principal) ? undefined : authorOf(ctx.principal)?.id
    getThreadsService().coordinator.deleteMessage(workspace.id, projectIdOrSlug, entryId, by)
  })
  // Emoji reactions in the project chat: the person's own, added or taken back.
  server.handle(RPC_CHANNELS.threads.TOGGLE_REACTION, async (ctx, workspaceId: string, projectIdOrSlug: string, entryId: string, emoji: unknown) => {
    const workspace = workspaceOf(workspaceId)
    if (typeof emoji !== 'string') throw new Error('A reaction needs an emoji')
    return getThreadsService().coordinator.toggleReaction(workspace.id, projectIdOrSlug, entryId, emoji, authorOf(ctx.principal))
  })
  // THR-09: Retry on a coordinator turn that failed.
  server.handle(RPC_CHANNELS.threads.RETRY_COORDINATOR, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = workspaceOf(workspaceId)
    getThreadsService().coordinator.retry(workspace.id, projectIdOrSlug)
  })
  // THR-09: /btw side questions about the project, in the side pane; they change nothing.
  server.handle(RPC_CHANNELS.threads.ASK_SIDE_QUESTION, async (ctx, workspaceId: string, projectIdOrSlug: string, question: string, exchangeId: string) => {
    const workspace = workspaceOf(workspaceId)
    if (typeof question !== 'string' || typeof exchangeId !== 'string' || !exchangeId) throw new Error('A side question needs its words and an id')
    return getThreadsService().askSideQuestion(workspace.id, projectIdOrSlug, question, exchangeId, authorOf(ctx.principal)?.id)
  })
  server.handle(RPC_CHANNELS.threads.STOP_SIDE_QUESTION, async (_ctx, workspaceId: string, _projectIdOrSlug: string, exchangeId: string) => {
    workspaceOf(workspaceId)
    getThreadsService().stopSideQuestion(exchangeId)
  })
  server.handle(RPC_CHANNELS.threads.GET_SIDE_QUESTIONS, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = workspaceOf(workspaceId)
    return getThreadsService().getSideQuestions(workspace.id, projectIdOrSlug)
  })
  server.handle(RPC_CHANNELS.threads.CLEAR_SIDE_QUESTIONS, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = workspaceOf(workspaceId)
    getThreadsService().clearSideQuestions(workspace.id, projectIdOrSlug)
  })

  // THR-17: Compare side by side, and Keep this one.
  server.handle(RPC_CHANNELS.threads.COMPARE_THREADS, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadIds: string[]) => {
    const workspace = workspaceOf(workspaceId)
    return getThreadsService().compareThreads(workspace.id, projectIdOrSlug, threadIds)
  })
  server.handle(RPC_CHANNELS.threads.KEEP_ATTEMPT, async (_ctx, workspaceId: string, projectIdOrSlug: string, threadId: string) => {
    const workspace = workspaceOf(workspaceId)
    return getThreadsService().keepAttempt(workspace.id, projectIdOrSlug, threadId)
  })

  // Check disk use: what the project's thread worktrees take on disk, measured on request.
  server.handle(RPC_CHANNELS.threads.MEASURE_WORKTREES, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = workspaceOf(workspaceId)
    const project = getThreadsService().project(workspace.id, projectIdOrSlug)
    const { readThreadsIndex } = await import('@nexgile/shared/threads')
    const { measureWorktreeDiskUse, threadWorktreePaths } = await import('../../threads/worktree-disk-use')
    const threads = readThreadsIndex(project.workspaceRootPath, project.config.slug).threads as unknown as Array<Record<string, unknown>>
    return measureWorktreeDiskUse(threadWorktreePaths(threads))
  })
}
