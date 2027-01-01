/**
 * The runner's host hooks (RUN-10 step 7): what the desktop main process installs into server-core
 * (`apps/electron/src/main/index.ts`), and what the runner does instead. Every hook is either installed
 * here or named with the issue that installs it (`RUNNER_HOSTS`, also the table in README.md).
 */
import type { PlatformServices } from '@nexgile/server-core/runtime'
import type { setSessionRuntimeHooks } from '@nexgile/server-core/sessions'

export interface RunnerHost {
  /** The desktop's hook or setter. */
  hook: string
  /** `installed` here, or the issue that installs it, or `not installed` (the feature is not offered). */
  runner: 'installed' | 'not installed' | `RUN-${string}`
  note: string
}

export const RUNNER_HOSTS: readonly RunnerHost[] = [
  { hook: 'updateBadgeCount', runner: 'installed', note: 'No-op: a runner has no dock badge.' },
  { hook: 'threadsFocus', runner: 'installed', note: 'Returns `{ focused: false, clientId: null }`, so no notice is dropped; WEB-15 avoids double alerts in the browser.' },
  { hook: 'captureException', runner: 'installed', note: 'The platform\'s `captureError`: an `error` line with the stack (RUN-12).' },
  { hook: 'keepThreadsAwake', runner: 'installed', note: 'The activity tracker (RUN-08): a thread that keeps the computer awake keeps the runner busy, so an idle stop waits.' },
  { hook: 'onSessionStarted, onSessionStopped', runner: 'installed', note: 'The activity tracker (RUN-08): a session\'s turn keeps the runner busy.' },
  { hook: 'notifyThreads', runner: 'installed', note: 'Runner events to PLT-15 (RUN-08), turned into notifications by PLT-12 and shown by WEB-15.' },
  { hook: 'threadWaitOver', runner: 'installed', note: 'Runner-only: a thread does not wait on the person any more, as the runner event `thread.wait_over` (EVR-1), which takes the message about it off their phone. The desktop installs none.' },
  { hook: 'workItemThreadChanged', runner: 'installed', note: 'Runner-only: a work item thread\'s changes as the runner event `work_item_thread.changed` (HND-02), which moves the item on the platform. The desktop installs none.' },
  { hook: 'workItemThreadStepsChanged', runner: 'installed', note: 'Runner-only: the steps of a work item thread\'s run as the runner event `work_item_thread.steps` (CWK-2). The desktop installs none.' },
  { hook: 'workItemThreadTried', runner: 'installed', note: 'Runner-only: how a work item thread\'s change was tried out in the running application, as the runner event `work_item_thread.tried` (CWK-4), and the film of it in parts (CWK-5, `run-films.ts`). The desktop installs none.' },
  { hook: 'taskRunChanged', runner: 'installed', note: 'Runner-only: how a run stands that something from outside started, as the runner event `task_start.changed` (AUT-1, `task-starts.ts`). The desktop installs none.' },
  { hook: 'taskEventSeen', runner: 'installed', note: 'Runner-only: an event of GitHub that a task with a check looks for itself, as the runner event `task_event.seen` (AUT-4, `task-starts.ts`): the platform asks the check before a run begins. The desktop installs none, and starts the task at once.' },
  { hook: 'taskLimitReached, taskLimitsSet, taskFullChanged', runner: 'installed', note: 'Runner-only: the limits of the tasks (AUT-5, `task-starts.ts`): a message for the owners of the workspace (`task_limits.reached`), what a person changed for the audit log (`task_limits.changed`), and which tasks are full now, for the platform (`POST /internal/v1/runner/tasks`). The desktop shows the first one as a notification of the system and installs neither of the others.' },
  { hook: 'memoryTidy', runner: 'installed', note: 'The look through the notes of a memory (WIS-7): whether it is on (`cloud.memory_tidy`), and whether whoever turned the weekly look on may still start work here. The desktop installs none: there it is on.' },
  { hook: 'lookBack', runner: 'installed', note: 'The look back at chats (WIS-6, `look-back.ts`): whether it is on (`cloud.look_back`, and the organisation did not switch it off), whether whoever wrote last may still start work here, what a model costs, the databases beside the workspace, and what people decided, which goes to the platform for the audit log. The desktop installs none: there it is on.' },
  { hook: 'stackedPullRequests', runner: 'installed', note: 'Stacks of pull requests (PRQ-10, `stacked-prs.ts`): whether they are on (`cloud.stacked_prs`). The desktop installs none: there they are on.' },
  { hook: 'workstreamGoals', runner: 'installed', note: 'Runner-only: goals of workstreams that are a number (AUT-7, `workstream-goals.ts`): whether they are on (`cloud.workstream_goal`), whether whoever set one may still start work here, and what people do with one, as the runner event `workstream_goal.changed`. The desktop installs none.' },
  { hook: 'outsideThreadChanged', runner: 'installed', note: 'Runner-only: the changes of a thread that somebody started from outside the app, as the runner event `outside_thread.changed` (DOR-1). The desktop installs none.' },
  { hook: 'outsideThreadsOff', runner: 'installed', note: 'Runner-only: whether the platform switched work from outside the app off (`cloud.start_outside`, DOR-1). The desktop installs none.' },
  { hook: 'workstreamTold', runner: 'installed', note: 'Runner-only: news of a workstream that lives in a channel of a chat program, as the runner event `workstream.news` (AUT-8, `workstream-news.ts`). The desktop installs none.' },
  { hook: 'platformAddress', runner: 'installed', note: 'Runner-only: the public address of the platform. A thread from outside the app that calls the platform\'s own MCP server says which one it is (DOR-3). The desktop installs none.' },
  { hook: 'setBrowserPaneManager, setProjectFolderResolver', runner: 'installed', note: 'The agent\'s browser on headless Chromium (RUN-06): `browser.ts`, set up by index.ts, with the project folder from the session\'s workspace.' },
  { hook: 'setChromeBrowserBridge, setBrowserPaneFnsOverride, setArtifactWebHost', runner: 'not installed', note: 'The person\'s Chrome and the desktop\'s artifact web host are not offered.' },
  { hook: 'setComputerUseHost', runner: 'installed', note: 'The workspace\'s own screen (MCH-7): `screen/computer-use-host.ts`, set by index.ts once the switch `cloud.desktop_screen` gives the workspace one.' },
  { hook: 'setPhoneToolHost', runner: 'installed', note: 'The phones of the workspace (MCH-8): `phone/tool.ts`, set by index.ts; `phone_tool` is offered while the switch `cloud.phone_emulator` and the machine give the workspace one. The desktop has none.' },
  { hook: 'setPageThumbnailer, setArtifactThumbnailer, setArtifactVisualExporter, setArtifactRenderChecker', runner: 'installed', note: 'Sealed pages on a Chromium of their own (RUN-15): `artifacts.ts` `installRunnerArtifactHosts`, set up by index.ts with the session manager; posters push the same events as on desktop.' },
  { hook: 'setDevServerHost', runner: 'installed', note: 'The runner\'s terminals (RUN-07): `terminal.ts`, set by index.ts; the `dev_server` tool, thread apps and a project\'s Run start their commands in terminals in the sandbox.' },
  { hook: 'setOsSecretProtector', runner: 'installed', note: 'The cloud secret protector (RUN-04), registered by index.ts before the engine reads the store.' },
]

type HookSetter = typeof setSessionRuntimeHooks
type Hooks = Parameters<HookSetter>[0]

/** RUN-08's hooks: the activity tracker and the thread notifications (absent in tests about the others). */
export interface RunnerHostHooks {
  onSessionStarted: () => void
  onSessionStopped: () => void
  keepThreadsAwake: (on: boolean) => void
  notifyThreads: NonNullable<Hooks['notifyThreads']>
  /** EVR-1: threads that wait on nobody any more. */
  threadWaitOver?: NonNullable<Hooks['threadWaitOver']>
  /** HND-02: work item threads' changes to the platform. */
  workItemThreadChanged?: NonNullable<Hooks['workItemThreadChanged']>
  /** CWK-2: the steps of their runs. */
  workItemThreadStepsChanged?: NonNullable<Hooks['workItemThreadStepsChanged']>
  /** CWK-4: how their changes were tried out. */
  workItemThreadTried?: NonNullable<Hooks['workItemThreadTried']>
  /** AUT-1: how the runs stand that something from outside started. */
  taskRunChanged?: NonNullable<Hooks['taskRunChanged']>
  /** AUT-5: the limits of the tasks. */
  taskLimitReached?: NonNullable<Hooks['taskLimitReached']>
  taskLimitsSet?: NonNullable<Hooks['taskLimitsSet']>
  taskFullChanged?: NonNullable<Hooks['taskFullChanged']>
  /** DOR-1: the changes of threads from outside the app, and whether such work is switched off. */
  workstreamGoals?: NonNullable<Hooks['workstreamGoals']>
  memoryTidy?: NonNullable<Hooks['memoryTidy']>
  lookBack?: NonNullable<Hooks['lookBack']>
  stackedPullRequests?: NonNullable<Hooks['stackedPullRequests']>
  outsideThreadChanged?: NonNullable<Hooks['outsideThreadChanged']>
  outsideThreadsOff?: NonNullable<Hooks['outsideThreadsOff']>
  workstreamTold?: NonNullable<Hooks['workstreamTold']>
  /** DOR-3: the platform's public address. */
  platformAddress?: NonNullable<Hooks['platformAddress']>
}

/**
 * Installs the hooks marked `installed`. `setHooks` is server-core's `setSessionRuntimeHooks` (passed
 * in, so this module loads nothing of the engine before the runner's config folder is set).
 */
export function installRunnerHosts(_sessionManager: unknown, platform: PlatformServices, setHooks: HookSetter, runner?: RunnerHostHooks): void {
  setHooks({
    updateBadgeCount: () => {},
    threadsFocus: () => ({ focused: false, clientId: null }),
    keepThreadsAwake: runner?.keepThreadsAwake ?? null,
    captureException: (error) => {
      const err = error instanceof Error ? error : new Error(String(error))
      platform.captureError?.(err)
    },
    ...(runner ? { onSessionStarted: runner.onSessionStarted, onSessionStopped: runner.onSessionStopped, notifyThreads: runner.notifyThreads } : {}),
    ...(runner?.threadWaitOver ? { threadWaitOver: runner.threadWaitOver } : {}),
    ...(runner?.workItemThreadChanged ? { workItemThreadChanged: runner.workItemThreadChanged } : {}),
    ...(runner?.workItemThreadStepsChanged ? { workItemThreadStepsChanged: runner.workItemThreadStepsChanged } : {}),
    ...(runner?.workItemThreadTried ? { workItemThreadTried: runner.workItemThreadTried } : {}),
    ...(runner?.taskRunChanged ? { taskRunChanged: runner.taskRunChanged } : {}),
    ...(runner?.taskLimitReached ? { taskLimitReached: runner.taskLimitReached } : {}),
    ...(runner?.taskLimitsSet ? { taskLimitsSet: runner.taskLimitsSet } : {}),
    ...(runner?.workstreamGoals ? { workstreamGoals: runner.workstreamGoals } : {}),
    ...(runner?.memoryTidy ? { memoryTidy: runner.memoryTidy } : {}),
    ...(runner?.lookBack ? { lookBack: runner.lookBack } : {}),
    ...(runner?.stackedPullRequests ? { stackedPullRequests: runner.stackedPullRequests } : {}),
    ...(runner?.taskFullChanged ? { taskFullChanged: runner.taskFullChanged } : {}),
    ...(runner?.outsideThreadChanged ? { outsideThreadChanged: runner.outsideThreadChanged } : {}),
    ...(runner?.outsideThreadsOff ? { outsideThreadsOff: runner.outsideThreadsOff } : {}),
    ...(runner?.workstreamTold ? { workstreamTold: runner.workstreamTold } : {}),
    ...(runner?.platformAddress ? { platformAddress: runner.platformAddress } : {}),
  })
}
