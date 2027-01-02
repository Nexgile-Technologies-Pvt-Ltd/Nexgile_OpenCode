/**
 * Run in cloud (HND-02): a work item runs as a thread in a cloud workspace of the person who asked, which opens a pull
 * request titled `<KEY>: …`; the item follows the thread (In progress, In review, Blocked) through SPC-10's rules.
 *
 * GET    /api/v1/orgs/:orgId/work-items/:key/cloud-run-options   specs.cloudRuns.options   specs.project.view
 * POST   /api/v1/orgs/:orgId/work-items/:key/cloud-runs           specs.cloudRuns.create    specs.workItem.write + owner or editor of the workspace (202; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/work-items/:key/cloud-runs           specs.cloudRuns.list      specs.project.view
 * GET    /api/v1/orgs/:orgId/specs/:specId/cloud-run-options      specs.cloudRuns.storyOptions  specs.project.view
 * POST   /api/v1/orgs/:orgId/specs/:specId/cloud-runs             specs.cloudRuns.createForStories  as `create` (202; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/cloud-runs/:runId                    specs.cloudRuns.get       specs.project.view
 * POST   /api/v1/orgs/:orgId/cloud-runs/:runId/stop               specs.cloudRuns.stop      the person who asked, the workspace's owner or a project Admin
 * POST   /api/v1/orgs/:orgId/cloud-runs/:runId/try-now            specs.cloudRuns.tryNow    who may change the item and work in the run's workspace
 * POST   /api/v1/orgs/:orgId/cloud-runs/:runId/changes            specs.cloudRuns.askForChange  as `create` (202; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/cloud-runs/:runId/films/:filmId                  specs.cloudRuns.film         specs.project.view (CWK-5)
 * GET    /api/v1/orgs/:orgId/cloud-runs/:runId/films/:filmId/video            specs.cloudRuns.filmVideo    the same; 302 to the object storage
 * GET    /api/v1/orgs/:orgId/cloud-runs/:runId/films/:filmId/pictures/:place  specs.cloudRuns.filmPicture  the same
 * GET    /api/v1/orgs/:orgId/run-pictures/:file                   specs.cloudRuns.publicPicture  whoever has the address: the picture in a pull request
 * GET    /api/v1/me/cloud-runs/:runId                             specs.cloudRuns.find      where the run is, for who may see it
 *
 * `createForStories` hands over several stories of a spec at once: each gets a run, a pull request and a budget of its own, and
 * one whose tasks wait for tasks outside the run stays `queued` (`waitsFor`) until those are done.
 *
 * CWK-2: a run that builds has steps (`cloud-run-steps.ts`) and rounds. `askForChange` gives the run's thread another round once
 * it has ended; the run is the same one and works on the same branch and pull request.
 *
 * A run is never merged by anyone but a person: no channel platform-api calls for it merges a pull request, and SPC-12
 * moves the item to Done only once a person merged it on GitHub.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { isGitBranchName } from '../git-branch.ts'
import { AskForChangeBody, CLOUD_RUN_STEP_LIMITS, CLOUD_RUN_STEPS, CloudRunChange, CloudRunLeft, CloudRunStep } from './cloud-run-steps.ts'
import { CloudRunFilm, CloudRunPlace } from './cloud-run-film.ts'
import { CloudRunTry } from './cloud-run-try.ts'
import { Id, Timestamp } from './common.ts'
import { LabelOfRun, LabelStart } from './label-starts.ts'
import { MODEL_WORDS, ModelNameSaid, ModelWordChoice, RUN_MODEL_ROLES } from './model-words.ts'
import { PROJECT_REPOSITORIES_MAX } from './specs.ts'
import { WorkItemRef } from './specs-work-items.ts'
import { WORKSPACE_STATES } from './workspaces.ts'
import { CLOUD_RUN_STATUSES, CLOUD_RUN_ACTIVE_STATUSES } from './limits-and-names.ts'

export { CLOUD_RUN_STATUSES, CLOUD_RUN_ACTIVE_STATUSES } from './limits-and-names.ts'

export type CloudRunStatus = (typeof CLOUD_RUN_STATUSES)[number]
export const CLOUD_RUN_FINAL_STATUSES = ['finished', 'failed', 'stopped', 'refused'] as const satisfies readonly CloudRunStatus[]

export function isActiveCloudRunStatus(status: string): boolean {
  return (CLOUD_RUN_ACTIVE_STATUSES as readonly string[]).includes(status)
}

/** The run's mode: `code` works and opens a pull request; `chat` is "Read only" (no edit or command tools). */
export const CLOUD_RUN_MODES = ['code', 'chat'] as const
export type CloudRunMode = (typeof CLOUD_RUN_MODES)[number]

/**
 * Why a run ended `failed`, `stopped` or `refused` (its `errorCode`), with the words the run panel shows. The refusals
 * of the runner's start method (`threads:startWorkItemThread`, M1) keep their own codes; the HTTP refusals of the
 * create route are `ERROR_CODES` (`run_active`, `item_closed`, `waits_for_open`, `budget_invalid`).
 */
export const CLOUD_RUN_ERRORS = {
  /** The workspace's runner did not start or answer in time (after 3 attempts, or past the start timeout and a minute). */
  runner_unavailable: 'specs.cloudRun.errors.runnerUnavailable',
  /** Waking the runner was refused by the organisation's plan (PLT-11's `runners.running.max`, `runner.seconds.monthly`). */
  quota_exceeded: 'specs.cloudRun.errors.quotaExceeded',
  /** The kill switch `specs.run_in_cloud` was off when the run was about to start. */
  feature_disabled: 'specs.cloudRun.errors.featureDisabled',
  /** The workspace cannot run now: its owner left, it or the organisation is suspended, or waking is off. */
  workspace_unavailable: 'specs.cloudRun.errors.workspaceUnavailable',
  /** The workspace was deleted before the run started. */
  workspace_gone: 'specs.cloudRun.errors.workspaceGone',
  /** The person who asked was deleted before the run started. */
  requester_gone: 'specs.cloudRun.errors.requesterGone',
  /** The repository is no longer in the workspace or no longer connected to the item's project. */
  repository_gone: 'specs.cloudRun.errors.repositoryGone',
  repository_archived: 'specs.cloudRun.errors.repositoryArchived',
  /** RPL-9: the system of the item's project was switched off before the run started or while it worked; the project can only be read. */
  project_read_only: 'specs.cloudRun.errors.projectReadOnly',
  /** The runner answered the start with an error. */
  start_failed: 'specs.cloudRun.errors.startFailed',
  /** The runner's refusals (M1's `WORK_ITEM_THREAD_REFUSALS`). */
  threads_off: 'specs.cloudRun.errors.threadsOff',
  invalid_input: 'specs.cloudRun.errors.invalidInput',
  project_not_found: 'specs.cloudRun.errors.projectNotFound',
  folder_missing: 'specs.cloudRun.errors.folderMissing',
  folder_not_trusted: 'specs.cloudRun.errors.folderNotTrusted',
  paused: 'specs.cloudRun.errors.paused',
  daily_cap: 'specs.cloudRun.errors.dailyCap',
  cost_limit: 'specs.cloudRun.errors.costLimit',
  budget_invalid: 'specs.cloudRun.errors.budgetInvalid',
  disk_full: 'specs.cloudRun.errors.diskFull',
  /** CWK-2: a change was asked for, and the workspace no longer has the run's thread. */
  thread_gone: 'specs.cloudRun.errors.threadGone',
  /** A rule of the organisation for messages refuses the text (CTL-13); its sentence is the run's `errorMessage`. */
  message_rules: 'specs.cloudRun.errors.messageRules',
  /** The thread failed (its summary is the run's `errorMessage`). */
  thread_failed: 'specs.cloudRun.errors.threadFailed',
  /** The thread was stopped by a person (Stop on the run or in its pane). */
  stopped_by_person: 'specs.cloudRun.errors.stoppedByPerson',
  /** The thread stopped at the run's budget ("Stopped at its budget"). */
  budget_reached: 'specs.cloudRun.errors.budgetReached',
  /** The thread stopped for another reason (the workspace stopped while it worked, the project was paused, …). */
  thread_stopped: 'specs.cloudRun.errors.threadStopped',
  /** Its project was archived while it worked or waited: nobody could have stopped it there. */
  project_archived: 'specs.cloudRun.errors.projectArchived',
  /** A story's run waited for other work, and by the time that was done nothing of the story was left to do. */
  nothing_left: 'specs.cloudRun.errors.nothingLeft',
  /** A story's run waited 30 days for other work. */
  waited_too_long: 'specs.cloudRun.errors.waitedTooLong',
} as const
export type CloudRunErrorCode = keyof typeof CLOUD_RUN_ERRORS

/**
 * Why a run that is `running` does nothing for a while (its `errorCode` then): its AI model did not answer, and it asks again by itself.
 * What the provider said is its `errorMessage`. Both are gone once it goes on.
 */
export const CLOUD_RUN_AI_WAITS = {
  /** The provider takes no more requests for now: it goes on when that is over, for about a day. */
  ai_limit: 'specs.cloudRun.waits.aiLimit',
  /** Another failure: tried again three times at most, within some minutes. */
  ai_failed: 'specs.cloudRun.waits.aiFailed',
  /** A budget in money is used up (CTL-1): it goes on with the next one, or when somebody raises it. */
  ai_budget: 'specs.cloudRun.waits.aiBudget',
} as const
export type CloudRunAiWait = keyof typeof CLOUD_RUN_AI_WAITS

/** Why it waits to ask its AI model again, or null. */
export const cloudRunAiWait = (run: { status: CloudRunStatus; errorCode: string | null }): CloudRunAiWait | null => (run.status === 'running' && run.errorCode !== null && Object.hasOwn(CLOUD_RUN_AI_WAITS, run.errorCode) ? (run.errorCode as CloudRunAiWait) : null)

export const CLOUD_RUN_ERROR_CODES = Object.keys(CLOUD_RUN_ERRORS) as CloudRunErrorCode[]

/** The `details.limitKey` of the organisation's daily budget refusal (402 `quota_exceeded`). */
export const CLOUD_RUN_DAILY_BUDGET_LIMIT_KEY = 'handoff.cloud_run.daily_budget'
/** The `details.limitKey` of the organisation's active runs refusal (402 `quota_exceeded`). */
export const CLOUD_RUN_ACTIVE_LIMIT_KEY = 'handoff.cloud_run.active_runs'
/** The `details.limitKey` when as many runs wait in the organisation as may (402 `quota_exceeded`). */
export const CLOUD_RUN_WAITING_LIMIT_KEY = 'handoff.cloud_run.waiting_runs'

export const CLOUD_RUN_LIMITS = {
  /** Runs of an organisation that wait: for other work, for one of its runs to end or for a new day's budget. */
  waitingPerOrg: 500,
  /** Runs of one list page. */
  listMax: 100,
  /** A run's `errorMessage` (masked thread text or the runner's message). */
  errorMessageChars: 2000,
  /** Stories of one request. */
  stories: 20,
  /** Tasks of one story's run. */
  storyItems: 200,
  storyTitleChars: 300,
  /** A base branch name. */
  branchChars: 255,
} as const

const BranchName = z.string().min(1).max(CLOUD_RUN_LIMITS.branchChars).refine(isGitBranchName, { message: 'is not a branch name' })

/** Above 0 and at most `HND_CLOUD_RUN_MAX_BUDGET_USD` (the server checks the maximum: 422 `budget_invalid`). */
const BudgetUsd = z.number().finite()

export const CreateCloudRunBody = z.strictObject({
  workspaceId: Id,
  /** One of the workspace's repositories that is connected to the item's project. */
  repositoryId: Id,
  /** The branch the thread starts from (absent: the repository's default branch). */
  baseBranch: BranchName.optional(),
  /** US dollars (default `HND_CLOUD_RUN_DEFAULT_BUDGET_USD`). */
  budgetUsd: BudgetUsd.optional(),
  mode: z.enum(CLOUD_RUN_MODES).optional(),
  /** A new runner project's "Threads open pull requests on GitHub" (default on). */
  openPullRequest: z.boolean().optional(),
  /** CWK-7: how hard it is (default: what the item says). */
  model: ModelWordChoice.optional(),
  /** Reassign an item assigned to someone else to the requester (they are told). */
  takeOver: z.boolean().optional(),
  /** Start although items the item waits for are not done (the task says so). */
  force: z.boolean().optional(),
})
export type CreateCloudRunBody = z.input<typeof CreateCloudRunBody>

/** The limits of an organisation that a run waits for: how many run at once, and the budget of the day (UTC). */
export const CLOUD_RUN_HELD_BY = ['active_runs', 'daily_budget'] as const
export type CloudRunHeldBy = (typeof CLOUD_RUN_HELD_BY)[number]

export const CloudRun = z.strictObject({
  id: Id,
  /** Null for a cloud task's run (`startCloudTask` without a work item, SAG-04). */
  workItemId: Id.nullable(),
  itemKey: z.string().max(20).nullable(),
  /** A cloud task's title (its prompt's first line); null for a work item's run. */
  taskTitle: z.string().max(200).nullable(),
  /** The story of the spec that the run does as a whole; null for a run of one item. */
  story: z.strictObject({ id: z.string().max(100), title: z.string().max(CLOUD_RUN_LIMITS.storyTitleChars) }).nullable(),
  /** The keys of the items the run does, `itemKey` first; none for a cloud task. */
  itemKeys: z.array(z.string().max(20)).max(CLOUD_RUN_LIMITS.storyItems),
  /** The run is `queued` until these items are done; none: it waits for nothing. */
  waitsFor: z.array(z.string().max(20)).max(1000),
  /** The run is `queued` until this limit of the organisation leaves room for it; null: it does not wait for that. */
  heldBy: z.enum(CLOUD_RUN_HELD_BY).nullable(),
  projectId: Id,
  workspaceId: Id,
  /** Null once the workspace was deleted. */
  workspaceName: z.string().max(200).nullable(),
  /** You can open that workspace. A workspace is a person's own, so most who see the item cannot. */
  mayOpen: z.boolean(),
  repositoryId: Id,
  /** `owner/name`; null once the repository was removed. */
  repository: z.string().max(300).nullable(),
  baseBranch: z.string().max(CLOUD_RUN_LIMITS.branchChars).nullable(),
  /** Null once that person's account is deleted ("Deleted user"). */
  requestedBy: Id.nullable(),
  requestedByName: z.string().max(200).nullable(),
  source: z.enum(['person', 'automation']),
  automationRunId: Id.nullable(),
  /** CWK-6: a label on the item started it; null: something else did. */
  startedByLabel: LabelOfRun.nullable(),
  budgetUsd: z.number().min(0),
  mode: z.enum(CLOUD_RUN_MODES),
  /** CWK-7: the word it works by. */
  model: ModelWordChoice,
  /** Models that stand behind a word and were no longer offered when its last round began, with the one that did their work. */
  replacedModels: z.array(z.strictObject({ model: ModelNameSaid, insteadOf: ModelNameSaid })).max(RUN_MODEL_ROLES.length),
  status: z.enum(CLOUD_RUN_STATUSES),
  /** `off` once a person changed the item's status by hand during the run: the run no longer changes it. */
  statusSync: z.enum(['on', 'off']),
  /** The thread's state on the runner (Working, Needs you, …), once it sent one. */
  threadState: z.string().max(20).nullable(),
  threadId: z.string().max(200).nullable(),
  /** The runner's project the thread is in (WEB-05's thread route needs it). */
  runnerProjectId: z.string().max(200).nullable(),
  branch: z.string().max(300).nullable(),
  prUrl: z.string().max(2000).nullable(),
  /** What the thread spent so far, in US dollars; null before it said so, and for who may not see costs (`seesCosts`). */
  spentUsd: z.number().min(0).nullable(),
  /** You see what the run costs: you may change the project's work items. */
  seesCosts: z.boolean(),
  /** It is at work, and nobody entered a price for its model: what it spends is not known, and `budgetUsd` stops nothing. For who sees costs. */
  hasNoPrice: z.literal(true).optional(),
  /** CWK-2: which pass this is; a change that a person asked for begins the next one. */
  round: z.int().min(1).max(CLOUD_RUN_STEP_LIMITS.rounds),
  /** Its steps, round by round, each round in the order of `CLOUD_RUN_STEPS`; none for a run without steps (a cloud task, one that only reads, an old one). */
  steps: z.array(CloudRunStep).max(CLOUD_RUN_STEPS.length * CLOUD_RUN_STEP_LIMITS.rounds),
  /** CWK-4: how it was tried out in the running application, the last time of each round; none for a round that was not. */
  tries: z.array(CloudRunTry).max(CLOUD_RUN_STEP_LIMITS.rounds),
  /** CWK-3: what the second agent's checks of the last round left for the person; null until that round's work is over, and for a round that is not checked. */
  left: CloudRunLeft.nullable(),
  /** What people asked to be changed, the first one first. */
  changes: z.array(CloudRunChange).max(CLOUD_RUN_STEP_LIMITS.rounds),
  /** You can ask for a change now (`askForChange`). */
  mayAskForChange: z.boolean(),
  /** It waits to ask its AI model again, and you can have it asked now (`tryNow`). Absent from an older server. */
  mayTryNow: z.boolean().optional(),
  /** One of `CLOUD_RUN_ERRORS` for `failed`, `stopped` and `refused` (a thread stopped at its budget: `budget_reached`); one of `CLOUD_RUN_AI_WAITS` while a running one waits for its AI model. */
  errorCode: z.string().max(40).nullable(),
  /** Masked thread text or the runner's message, at most 2,000 characters (a run that finished without a pull request: its summary; one that waits for its AI model: what the provider said). */
  errorMessage: z.string().max(CLOUD_RUN_LIMITS.errorMessageChars).nullable(),
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  updatedAt: Timestamp,
})
export type CloudRun = z.infer<typeof CloudRun>

export const CloudRunAnswer = z.strictObject({ run: CloudRun })

export const ListCloudRunsQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(CLOUD_RUN_LIMITS.listMax).default(20),
})
export const CloudRunList = z.strictObject({
  runs: z.array(CloudRun).max(CLOUD_RUN_LIMITS.listMax),
  /** CWK-6: what came of the last label that starts the agent on this item; null: none was put on it. */
  labelStart: LabelStart.nullable(),
})

export const CloudRunOptions = z.strictObject({
  /** The person's workspaces (owner or editor) that hold one of the project's connected repositories. */
  workspaces: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string().max(200),
        state: z.enum(WORKSPACE_STATES),
        /** The ids of the project's connected repositories this workspace holds. */
        repositories: z.array(Id).max(PROJECT_REPOSITORIES_MAX),
      }),
    )
    .max(500),
  /** The person's most recently used workspace that holds a repository of the project, else the first; null without any. */
  defaultWorkspaceId: Id.nullable(),
  /** The project's connected repositories. */
  repositories: z.array(z.strictObject({ id: Id, fullName: z.string().max(300), defaultBranch: z.string().max(255).nullable() })).max(PROJECT_REPOSITORIES_MAX),
  /** The names of the project's repositories that are archived at their Git host: nothing can be pushed there, so no run starts in them. Only when there are some. */
  archivedRepositories: z.array(z.string().max(300)).min(1).max(PROJECT_REPOSITORIES_MAX).optional(),
  /** The one of them where the work of the item's spec went so far (its last run with a pull request, else its last run); null when nothing says so. */
  defaultRepositoryId: Id.nullable(),
  defaultBudgetUsd: z.number().positive(),
  maxBudgetUsd: z.number().positive(),
  /** The words whose run is worked by a model of the organisation's own server that nobody entered a price for: what it spends counts as 0, so no budget stops it. Absent: none. */
  withoutPrice: z.array(ModelWordChoice).min(1).max(MODEL_WORDS.length).optional(),
  openPullRequestDefault: z.boolean(),
  /** Items this one waits for that are not done (the dialog warns; a run needs `force` then). */
  waitsForOpen: z.array(z.strictObject({ key: z.string().max(20), title: z.string().max(500), status: z.string().max(20) })).max(1000),
  /** The item's active run, when there is one (the button reads "View run"). */
  activeRunId: Id.nullable(),
})
export type CloudRunOptions = z.infer<typeof CloudRunOptions>

const StoryId = z.string().min(1).max(100)

export const CreateStoryRunsBody = z.strictObject({
  /** The stories (requirements of the spec), in the order they should start in. */
  stories: z.array(StoryId).min(1).max(CLOUD_RUN_LIMITS.stories),
  workspaceId: Id,
  repositoryId: Id,
  baseBranch: BranchName.optional(),
  /** US dollars for each story (default `HND_CLOUD_RUN_DEFAULT_BUDGET_USD`). */
  budgetUsd: BudgetUsd.optional(),
  /** CWK-7: how hard they are (default: what their tasks say). */
  model: ModelWordChoice.optional(),
  /** Reassign tasks assigned to someone else to the requester (they are told). */
  takeOver: z.boolean().optional(),
})
export type CreateStoryRunsBody = z.input<typeof CreateStoryRunsBody>

/** The runs that were made, in the order of the request. */
export const StoryRunsAnswer = z.strictObject({ runs: z.array(CloudRun).max(CLOUD_RUN_LIMITS.stories) })

export const StoryRunOptions = CloudRunOptions.pick({ workspaces: true, defaultWorkspaceId: true, repositories: true, archivedRepositories: true, defaultRepositoryId: true, defaultBudgetUsd: true, maxBudgetUsd: true, withoutPrice: true })
export type StoryRunOptions = z.infer<typeof StoryRunOptions>

const ItemParams = z.strictObject({ orgId: Id, key: WorkItemRef })
const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const RunParams = z.strictObject({ orgId: Id, runId: Id })
const FilmParams = RunParams.extend({ filmId: Id })

export const HANDOFF_ROUTES = {
  'specs.cloudRuns.options': defineRoute({
    id: 'specs.cloudRuns.options',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/cloud-run-options',
    params: ItemParams,
    response: CloudRunOptions,
    auth: 'session',
    scope: 'org',
  }),
  'specs.cloudRuns.create': defineRoute({
    id: 'specs.cloudRuns.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/work-items/:key/cloud-runs',
    params: ItemParams,
    body: CreateCloudRunBody,
    response: CloudRunAnswer,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 4096,
  }),
  'specs.cloudRuns.list': defineRoute({
    id: 'specs.cloudRuns.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work-items/:key/cloud-runs',
    params: ItemParams,
    query: ListCloudRunsQuery,
    response: CloudRunList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.cloudRuns.storyOptions': defineRoute({
    id: 'specs.cloudRuns.storyOptions',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/specs/:specId/cloud-run-options',
    params: SpecParams,
    response: StoryRunOptions,
    auth: 'session',
    scope: 'org',
  }),
  'specs.cloudRuns.createForStories': defineRoute({
    id: 'specs.cloudRuns.createForStories',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/specs/:specId/cloud-runs',
    params: SpecParams,
    body: CreateStoryRunsBody,
    response: StoryRunsAnswer,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 8192,
  }),
  'specs.cloudRuns.get': defineRoute({
    id: 'specs.cloudRuns.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/cloud-runs/:runId',
    params: RunParams,
    response: CloudRunAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.cloudRuns.askForChange': defineRoute({
    id: 'specs.cloudRuns.askForChange',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/cloud-runs/:runId/changes',
    params: RunParams,
    body: AskForChangeBody,
    response: CloudRunAnswer,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 32768,
  }),
  'specs.cloudRuns.stop': defineRoute({
    id: 'specs.cloudRuns.stop',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/cloud-runs/:runId/stop',
    params: RunParams,
    response: CloudRunAnswer,
    auth: 'session',
    scope: 'org',
  }),
  /** Its thread was told to ask the AI model again now. A run that waits no more is answered as it is, and nothing is told; 503 `unavailable`: its workspace does not answer. */
  'specs.cloudRuns.tryNow': defineRoute({
    id: 'specs.cloudRuns.tryNow',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/cloud-runs/:runId/try-now',
    params: RunParams,
    response: CloudRunAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.cloudRuns.film': defineRoute({
    id: 'specs.cloudRuns.film',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/cloud-runs/:runId/films/:filmId',
    params: FilmParams,
    response: CloudRunFilm,
    auth: 'session',
    scope: 'org',
  }),
  'specs.cloudRuns.filmVideo': defineRoute({
    id: 'specs.cloudRuns.filmVideo',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/cloud-runs/:runId/films/:filmId/video',
    params: FilmParams,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'session',
    scope: 'org',
  }),
  'specs.cloudRuns.filmPicture': defineRoute({
    id: 'specs.cloudRuns.filmPicture',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/cloud-runs/:runId/films/:filmId/pictures/:place',
    params: FilmParams.extend({ place: z.coerce.number().int().min(0).max(100) }),
    response: { kind: 'redirect' },
    status: 302,
    auth: 'session',
    scope: 'org',
  }),
  'specs.cloudRuns.publicPicture': defineRoute({
    id: 'specs.cloudRuns.publicPicture',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/run-pictures/:file',
    params: z.strictObject({ orgId: Id, file: z.string().regex(/^[\w-]{32,100}\.jpg$/) }),
    response: { kind: 'stream', contentTypes: ['image/jpeg'] },
    auth: 'public',
    scope: 'org',
    cors: 'any',
  }),
  'specs.cloudRuns.find': defineRoute({
    id: 'specs.cloudRuns.find',
    method: 'GET',
    path: '/api/v1/me/cloud-runs/:runId',
    params: z.strictObject({ runId: Id }),
    response: CloudRunPlace,
    auth: 'session',
    scope: 'user',
  }),
} as const
