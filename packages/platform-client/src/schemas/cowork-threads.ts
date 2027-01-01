/**
 * Threads of Cowork that somebody starts from outside the app (DOR-1, docs/cloud/threads-from-outside.md): with an API token,
 * from another AI tool, a chat program, a comment or the terminal. Behind `cloud.start_outside`.
 *
 * Every door uses the same part of the platform (`apps/platform-api/src/cowork/threads`), so the rights, the limits, the states
 * and the record are the same for all of them. Here are the words that they share; each door has routes of its own.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'

/** Where a thread came from. */
export const COWORK_THREAD_DOORS = ['api', 'mcp', 'slack', 'teams', 'comment', 'cli', 'security', 'ticket', 'alert', 'voice'] as const
export type CoworkThreadDoor = (typeof COWORK_THREAD_DOORS)[number]

/**
 * The states that a caller can rely on. `queued`: it waits for its turn (`waitsFor` says for what). `starting`: its workspace
 * wakes and its thread is made. `needs_you`: it waits for a person (`question`). `finished`, `failed` and `stopped` have an end;
 * a message sends the thread to work again, and so does somebody who goes on with it in the app.
 */
export const COWORK_THREAD_STATES = ['queued', 'starting', 'working', 'needs_you', 'finished', 'failed', 'stopped'] as const
export type CoworkThreadState = (typeof COWORK_THREAD_STATES)[number]
export const COWORK_THREAD_ENDED = ['finished', 'failed', 'stopped'] as const satisfies readonly CoworkThreadState[]
export const isEndedCoworkThread = (state: string): boolean => (COWORK_THREAD_ENDED as readonly string[]).includes(state)

/** What a thread may do without asking. It narrows what the threads of the workspace do anyway, and never widens it. */
export const COWORK_THREAD_PERMISSION_MODES = ['safe', 'ask', 'guarded'] as const
export type CoworkThreadPermissionMode = (typeof COWORK_THREAD_PERMISSION_MODES)[number]

/**
 * What a queued thread waits for: a place among the threads and cloud runs of the organisation, one in the line for a workspace,
 * or its turn among the threads of its workspace.
 */
export const COWORK_THREAD_WAITS = ['active_runs', 'workspace', 'threads'] as const

/**
 * What a thread that needs somebody waits for. A message answers `question` and `blocked`; the others are decided in the app.
 * `trust`: its workspace's owner has not trusted the repository yet; the thread begins once they did.
 */
export const COWORK_THREAD_NEEDS = ['question', 'blocked', 'approval', 'folder', 'budget', 'setup', 'other_thread', 'trust'] as const

/** How the workspace was found. */
export const COWORK_THREAD_WORKSPACE_CHOICES = ['named', 'holds_repository', 'made'] as const
export type CoworkThreadWorkspaceChoice = (typeof COWORK_THREAD_WORKSPACE_CHOICES)[number]

export const COWORK_THREAD_LIMITS = {
  /** Characters. */
  task: 50_000,
  title: 80,
  message: 50_000,
  /** What a door may send along, as text that asks for nothing. */
  contextItems: 50,
  context: 100_000,
  contextTitle: 200,
  /** Files of one message; bytes of each and of all together. */
  files: 5,
  fileBytes: 5 * 1024 * 1024,
  filesBytes: 10 * 1024 * 1024,
  /** The key of a door: the same key twice starts one thread. */
  key: 300,
  from: 100,
  url: 2_000,
  report: 4_000,
  question: 1_000,
  choices: 4,
  choice: 200,
  /** Threads of an organisation that wait for a place, and messages of a thread that wait for its runner. */
  waitingPerOrg: 100,
  waitingMessages: 20,
  /** Steps of a plan, and characters of one. */
  planSteps: 20,
  planStep: 200,
  sources: 100,
  page: 100,
  /** A thread from outside is the first level; one that such a thread starts from its workspace is the second, and starts no other (DOR-3). */
  levels: 2,
} as const

/**
 * Why a thread did not start, or why it ended (its `error.code`). `stopped_by_person`: somebody pressed Stop, in the app or at a
 * door. `access_lost`: the person it worked for may no longer work in the workspace. `silent`: its runner said nothing any more.
 */
export const COWORK_THREAD_ERRORS = [
  'feature_disabled', 'runner_unavailable', 'quota_exceeded', 'workspace_unavailable', 'workspace_gone', 'workspace_too_old', 'person_gone', 'access_lost', 'repository_gone', 'start_failed',
  'threads_off', 'invalid_input', 'folder_missing', 'folder_not_trusted', 'paused', 'daily_cap', 'cost_limit', 'budget_invalid', 'disk_full', 'thread_gone', 'moved', 'message_rules',
  'thread_failed', 'stopped_by_person', 'budget_reached', 'thread_stopped', 'silent',
] as const
export type CoworkThreadError = (typeof COWORK_THREAD_ERRORS)[number]

/** Why a thread that is `working` does nothing for a while: its AI model did not answer, and it asks again by itself. */
export const COWORK_THREAD_PAUSES = ['ai_limit', 'ai_failed', 'ai_budget'] as const

export const CoworkThreadQuestion = z.strictObject({
  needs: z.enum(COWORK_THREAD_NEEDS),
  text: z.string().max(COWORK_THREAD_LIMITS.question),
  /** Answers that the thread suggests. */
  choices: z.array(z.string().max(COWORK_THREAD_LIMITS.choice)).max(COWORK_THREAD_LIMITS.choices),
})
export type CoworkThreadQuestion = z.infer<typeof CoworkThreadQuestion>

/** A step of the plan of a thread whose door shows it (DOR-7: a ticket): the agent's own to-do list. */
export const COWORK_THREAD_PLAN_STATES = ['waits', 'now', 'done'] as const
export const CoworkThreadPlanStep = z.strictObject({ text: z.string().min(1).max(COWORK_THREAD_LIMITS.planStep), state: z.enum(COWORK_THREAD_PLAN_STATES) })
export type CoworkThreadPlanStep = z.infer<typeof CoworkThreadPlanStep>

export const CoworkThreadPullRequest = z.strictObject({
  url: z.string().max(2_000),
  number: z.int().positive(),
  state: z.enum(['open', 'draft', 'merged', 'closed']),
  checks: z.enum(['none', 'pending', 'passing', 'failing']),
})
export type CoworkThreadPullRequest = z.infer<typeof CoworkThreadPullRequest>

export const CoworkThread = z.strictObject({
  id: Id,
  title: z.string(),
  state: z.enum(COWORK_THREAD_STATES),
  /** Since when it is in this state. */
  since: Timestamp,
  /** Rises with each change: two answers with the same version say the same, but for what it cost (`costUsd`, `updatedAt`), which grows while it works. */
  version: z.int().min(1),
  door: z.enum(COWORK_THREAD_DOORS),
  /** The token, channel or tool it came from, and a page to go back to. */
  from: z.string().nullable(),
  fromUrl: z.string().nullable(),
  /** The person it works for; null: their account was deleted. `service`: a token of the organisation started it for them. */
  person: z.strictObject({ userId: Id, name: z.string().nullable() }).nullable(),
  service: z.boolean(),
  workspace: z.strictObject({ id: Id, name: z.string(), choice: z.enum(COWORK_THREAD_WORKSPACE_CHOICES) }),
  /** `owner/name`; null: the repository was removed. */
  repository: z.string().nullable(),
  /** The page of the thread in the app, null until it is there; of one that waits for `trust`, the page of its workspace. */
  link: z.string().nullable(),
  /** Of a queued one. */
  waitsFor: z.enum(COWORK_THREAD_WAITS).nullable(),
  /** Of a working one whose AI model does not answer now. */
  pause: z.enum(COWORK_THREAD_PAUSES).nullable(),
  question: CoworkThreadQuestion.nullable(),
  /** What it said last about its work. */
  report: z.string().nullable(),
  error: z.strictObject({ code: z.enum(COWORK_THREAD_ERRORS), message: z.string() }).nullable(),
  stoppedBy: z.strictObject({ userId: Id, name: z.string().nullable() }).nullable(),
  permissionMode: z.enum(COWORK_THREAD_PERMISSION_MODES),
  openPullRequest: z.boolean(),
  baseBranch: z.string().nullable(),
  branch: z.string().nullable(),
  pullRequest: CoworkThreadPullRequest.nullable(),
  budgetUsd: z.number(),
  costUsd: z.number(),
  /** False: its model has no price. Then `costUsd` says nothing, and the budget does not stop it. */
  costKnown: z.boolean(),
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  /** Of one that has an end now. */
  endedAt: Timestamp.nullable(),
  updatedAt: Timestamp,
})
export type CoworkThread = z.infer<typeof CoworkThread>
