/**
 * What starts a task of a Cowork workspace from outside (AUT-1, docs/cloud/start-a-task.md): an address with a secret in it, one for a
 * task, that any tool can send a message to. Each message starts one run. Behind `cloud.task_starts`.
 *
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks                                     tasks.list            workspace.tasks.read
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId                             tasks.read            workspace.tasks.read
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/address                     tasks.address.make    workspace.tasks.manage (also a new address in the place of the old one)
 * PATCH  /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/address                     tasks.address.update  workspace.tasks.manage
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/address                     tasks.address.remove  workspace.tasks.manage
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/messages                    tasks.messages.list   workspace.tasks.read
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/messages/:messageId         tasks.messages.read   workspace.tasks.read
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/messages/:messageId/again   tasks.messages.again  workspace.tasks.run
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/messages/:messageId/decide  tasks.messages.decide workspace.tasks.run (a message that asks a person, AUT-4)
 * POST   /api/v1/starts/:secret                                                                starts.receive        the secret in the address
 *
 * - The tasks themselves live in the workspace. The platform knows of each its name, whether it is on, and which fields its instructions
 *   ask for, as the workspace told it last. Its instructions stay in the workspace.
 * - A message is masked before anything of it is kept: what looks like a key, and what stands under a name such as `token`, is hidden,
 *   for the run too.
 * - `starts.receive` answers a wrong, an old and a guessed address alike: 404.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { TaskCheck, TaskMessageCheck } from './task-checks.ts'
import { ShownTaskTrigger, TASK_TRIGGER_LIMITS, TaskMessageTrigger } from './task-triggers.ts'

export const TASK_START_LIMITS = {
  /** A message at most: 413 beyond. */
  messageBytes: 256 * 1024,
  /** Levels of a JSON: 422 beyond. */
  levels: 64,
  /** Messages that one address takes in a minute: 429 beyond, with `Retry-After`. */
  messagesPerMinute: 3_600,
  /** Messages of a task that wait for its workspace, and their bytes together: 429 beyond. */
  waiting: 1_000,
  waitingBytes: 32 * 1024 * 1024,
  /** A message waits for its workspace at most this long. */
  waitingHours: 24,
  /** The latest messages of a task whose content is kept. */
  contents: 10,
  /** Days that the list of messages goes back; the same id within them is the same message. */
  days: 30,
  /** Refused messages (a wrong signature, a task that was off) that the list keeps. */
  refused: 20,
  /** Hours that a message which asks a person waits for the answer (AUT-4). */
  askingHours: 7 * 24,
  /** Messages that a limit of the task skipped (AUT-5) that the list keeps. */
  skipped: 100,
  /** Fields that a person picks for a task at most. */
  fields: 100,
  fieldName: 200,
  /** Tasks of a workspace that the platform knows of at most. */
  tasks: 2_000,
} as const

/** `nxs_`, then the organisation's id (16 bytes) and 24 random bytes in base64url. A secret: whoever has it can start the task. */
export const TASK_START_SECRET = /^nxs_[A-Za-z0-9_-]{54}$/

/** What a run of the task is: a thread of its own, one more turn of the task's thread, or a chat. As `@nexgile/shared/threads/task-starts`. */
export const TASK_RUN_KINDS = ['thread', 'continue', 'chat'] as const
/** How a run stands. As `@nexgile/shared/threads/task-starts`. */
export const TASK_RUN_STATES = ['queued', 'working', 'needs_you', 'finished', 'blocked', 'failed', 'stopped'] as const
/**
 * How a message stands: `checking`: the check of the task is asked about it (AUT-4); `asking`: a person has to say whether it runs; `waiting` for its
 * workspace; then how its run stands; or `skipped` (the task wanted no run now), `refused` (it was not taken, or the workspace could not start it) and
 * `expired` (the workspace did not come back in a day, or nobody answered in a week).
 */
export const TASK_MESSAGE_STATES = ['checking', 'asking', 'waiting', ...TASK_RUN_STATES, 'skipped', 'refused', 'expired'] as const
export type TaskMessageState = (typeof TASK_MESSAGE_STATES)[number]
/**
 * AUT-5: the limit of a task that a start met: what a run may cost, runs in an hour or a day, the money of a month, runs at once; `unknown`: what
 * the task used so far cannot be read. As `TASK_LIMIT_NAMES` of `@nexgile/shared/automations/task-limits`.
 */
export const TASK_LIMITED_BY = ['run', 'hour', 'day', 'month', 'at_once', 'unknown'] as const
export type TaskLimitedBy = (typeof TASK_LIMITED_BY)[number]
/** The same as people hear of it: `zero` is a limit that somebody set to 0. */
export const TASK_FULL_BY = ['hour', 'day', 'month', 'at_once', 'zero', 'unknown'] as const
export type TaskFullBy = (typeof TASK_FULL_BY)[number]
/**
 * Why a message is `refused`, `skipped` or `expired`. `limit_…`: a limit of the task skipped it, `limit_zero` one that somebody set to 0.
 * `not_readable` and `other`: `detail` says it in words. `loop_guard` (AUT-2): what happened came from a run of the task itself, from a chain of tasks
 * and automations that is too long, or from the same thing again and again. `check_no`, `check_unsure`, `check_failed` (AUT-4): what the check of the task
 * said; `person_no`: a person who was asked said no; `questions_full`: too many questions wait for a person already; `nobody_answered`: a question waited for a week; `no_check`: no model could be asked for a day.
 */
export const TASK_MESSAGE_REASONS = [
  'signature_missing', 'signature_wrong', 'signature_old', 'not_readable', 'task_off', 'task_gone', 'waited_too_long', 'rights',
  'limit_hour', 'limit_day', 'limit_month', 'limit_zero', 'limit_unknown', 'loop_guard', 'no_write_access',
  'check_no', 'check_unsure', 'check_failed', 'person_no', 'questions_full', 'nobody_answered', 'no_check', 'other',
] as const
export type TaskMessageReason = (typeof TASK_MESSAGE_REASONS)[number]
/**
 * Why the messages of a workspace wait: it wakes up (`waking`), all workspaces of the plan are busy (`line`), its minutes are used up
 * (`quota`), a budget in money is used up (`budget`), it is stopped by the operator or the organisation (`off`), the person who made the address may not start tasks here any more
 * (`rights`), nobody owns the workspace (`owner_left`), it does not answer (`unreachable`), or it runs a version that knows no starts
 * (`old_version`), or a limit of the task lets nothing start before the next hour or day, or before one of its runs ends (`limit`).
 */
export const TASK_WAIT_REASONS = ['waking', 'line', 'quota', 'budget', 'off', 'rights', 'owner_left', 'unreachable', 'old_version', 'limit'] as const
export type TaskWaitReason = (typeof TASK_WAIT_REASONS)[number]

const TaskId = z.string().min(1).max(100)
const Name = z.string().max(300)
const FieldName = z.string().trim().min(1).max(TASK_START_LIMITS.fieldName).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Count = z.int().min(0)

export const CoworkTask = z.strictObject({
  id: TaskId,
  name: Name,
  project: z.strictObject({ id: z.string().max(200), slug: z.string().max(100), name: Name }).nullable(),
  /** Off: a message is refused with 409. */
  enabled: z.boolean(),
  runs: z.enum(TASK_RUN_KINDS),
  /** The fields its instructions ask for with `{{event.<name>}}`. */
  uses: z.array(z.string().max(TASK_START_LIMITS.fieldName)).max(200),
  /** Whether it has an address. */
  hasAddress: z.boolean(),
  lastMessageAt: Timestamp.nullable(),
})
export type CoworkTask = z.infer<typeof CoworkTask>

/** Where the id of a message stands that tells a repeated one. */
export const TaskMessageIdPlace = z.strictObject({ in: z.enum(['header', 'field']), name: FieldName })
export type TaskMessageIdPlace = z.infer<typeof TaskMessageIdPlace>

export const TaskAddress = z.strictObject({
  /** The last four characters of the secret, to tell two addresses apart. The whole is shown once, when it is made. */
  ends: z.string().length(4),
  madeAt: Timestamp,
  madeBy: z.strictObject({ id: Id, name: Name }).nullable(),
  lastUsedAt: Timestamp.nullable(),
  /** The fields a run gets; null for all of them, as far as they fit. The ones that the instructions ask for come always. */
  fields: z.array(FieldName).max(TASK_START_LIMITS.fields).nullable(),
  /** Null: the headers that the usual tools send (`Idempotency-Key`, `webhook-id`, …). */
  idFrom: TaskMessageIdPlace.nullable(),
  /** Set: only messages with a right signature are taken. `ends`: the last four characters of its secret. */
  signature: z.strictObject({ ends: z.string().max(4), since: Timestamp }).nullable(),
  /** Goes up with each change; a change names the one it was made from. */
  version: z.int().min(1),
})
export type TaskAddress = z.infer<typeof TaskAddress>

export const TaskMessage = z.strictObject({
  id: Id,
  /** Counted for each task from 1; null for one that was not taken. */
  number: z.int().min(1).nullable(),
  receivedAt: Timestamp,
  /** How often it came, by its id: only the first time starts a run. `lastCameAt`: of the last time, when there was more than one. */
  times: z.int().min(1),
  lastCameAt: Timestamp.nullable(),
  /** Its first words. */
  title: z.string().max(200).nullable(),
  /** AUT-2: the trigger that it came through and why it matched; null for a message to the address. */
  trigger: TaskMessageTrigger.nullable(),
  state: z.enum(TASK_MESSAGE_STATES),
  reason: z.enum(TASK_MESSAGE_REASONS).nullable(),
  /** The reason in the words of the workspace. */
  detail: z.string().max(300).nullable(),
  /** The run said that there was nothing new. */
  nothingNew: z.boolean(),
  run: z
    .strictObject({ projectSlug: z.string().max(100).nullable(), threadId: z.string().max(200).nullable(), sessionId: z.string().max(200).nullable() })
    .nullable(),
  spentUsd: z.number().min(0).nullable(),
  /** AUT-4: what the check of the task said of it; null when it was not asked. */
  check: TaskMessageCheck.nullable(),
  /** The message it was started again from, and who did that. */
  againOf: z.int().min(1).nullable(),
  againBy: z.strictObject({ id: Id, name: Name }).nullable(),
  /** Its content is kept, so that it can be read, and the task started again from it. */
  hasContent: z.boolean(),
})
export type TaskMessage = z.infer<typeof TaskMessage>

export const TaskOverview = z.strictObject({
  task: CoworkTask,
  address: TaskAddress.nullable(),
  /** AUT-2: what else starts it, in the order in which it was added. */
  triggers: z.array(ShownTaskTrigger).max(TASK_TRIGGER_LIMITS.perTask),
  /** AUT-4: "Only when …"; null: everything that comes in starts it. */
  check: TaskCheck.nullable(),
  /** Messages that wait, and why; null when none does. */
  waiting: z.strictObject({ count: z.int().min(1), reason: z.enum(TASK_WAIT_REASONS), since: Timestamp, nextTryAt: Timestamp.nullable() }).nullable(),
  /** Messages that were skipped here because a limit of the task was reached, since it began: the workspace hears of them when it is up. */
  skipped: Count,
  /** The latest messages, the newest first. */
  messages: z.array(TaskMessage).max(TASK_START_LIMITS.contents),
  more: z.boolean(),
  /** The fields that the latest messages had, with a value of one of them, to pick from. */
  known: z.array(z.strictObject({ name: z.string().max(TASK_START_LIMITS.fieldName), example: z.string().max(200) })).max(200),
  /** What the person may do. */
  may: z.strictObject({ run: z.boolean(), manage: z.boolean() }),
})
export type TaskOverview = z.infer<typeof TaskOverview>

/** The only time that the address, or a secret for signatures that was made here, is shown. */
export const TaskAddressMade = z.strictObject({ address: TaskAddress, url: z.string().max(2048) })
export type TaskAddressMade = z.infer<typeof TaskAddressMade>
export const TaskAddressChanged = z.strictObject({ address: TaskAddress, signingSecret: z.string().max(200).nullable() })
export type TaskAddressChanged = z.infer<typeof TaskAddressChanged>

/** `madeAt` as the person saw it (null for none): when another address was made since, 409 `stale` and nothing changes. */
export const MakeTaskAddressBody = z.strictObject({ madeAt: Timestamp.nullable() })
export const UpdateTaskAddressBody = z.strictObject({
  version: z.int().min(1),
  fields: z.array(FieldName).max(TASK_START_LIMITS.fields).nullable().optional(),
  idFrom: TaskMessageIdPlace.nullable().optional(),
  /** `off`: none is asked for. `new`: a secret is made, and answered once. An object: the secret that the tool made. */
  signature: z.union([z.enum(['off', 'new']), z.strictObject({ secret: z.string().min(8).max(200) })]).optional(),
})
export type UpdateTaskAddressBody = z.infer<typeof UpdateTaskAddressBody>

/** What a message held, with keys hidden. */
export const TaskMessageContent = z.strictObject({
  message: TaskMessage,
  /** `json` and `form` as JSON with two spaces, `text` as it came. Null when it is not kept any more. */
  content: z.strictObject({ kind: z.enum(['json', 'form', 'text', 'empty']), text: z.string().max(4 * 1024 * 1024) }).nullable(),
})
export type TaskMessageContent = z.infer<typeof TaskMessageContent>

const Page = z.strictObject({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) })
export const TaskMessagesQuery = Page.extend({ q: z.string().trim().max(200).optional(), state: z.enum(TASK_MESSAGE_STATES).optional() })
export const TaskList = z.strictObject({ tasks: z.array(CoworkTask).max(100), nextCursor: z.string().max(200).nullable() })
export const TaskMessageList = z.strictObject({ messages: z.array(TaskMessage).max(100), nextCursor: z.string().max(200).nullable() })
export type TaskMessageList = z.infer<typeof TaskMessageList>

/** `number`: of the message at this task. `repeated`: it came before, and starts nothing again. `skipped`: a limit of the task was reached, and it starts nothing. */
export const TaskMessageReceived = z.strictObject({ number: z.int().min(1), repeated: z.boolean(), skipped: z.literal(true).optional() })
export type TaskMessageReceived = z.infer<typeof TaskMessageReceived>

const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
const TaskParams = WorkspaceParams.extend({ taskId: TaskId })
const MessageParams = TaskParams.extend({ messageId: Id })
/** Checked against its pattern by the handler (404 for anything else), so a wrong one says nothing. */
const SecretParams = z.strictObject({ secret: z.string().min(1).max(256) })
const PATH = '/api/v1/orgs/:orgId/workspaces/:workspaceId/tasks'
const read = { auth: 'session_or_token', scopes: ['workspaces:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['workspaces:write'], scope: 'org' } as const

export const TASK_START_ROUTES = {
  'tasks.list': defineRoute({ id: 'tasks.list', method: 'GET', path: PATH, params: WorkspaceParams, query: Page, response: TaskList, ...read }),
  'tasks.read': defineRoute({ id: 'tasks.read', method: 'GET', path: `${PATH}/:taskId`, params: TaskParams, response: TaskOverview, ...read }),
  'tasks.address.make': defineRoute({
    id: 'tasks.address.make',
    method: 'POST',
    path: `${PATH}/:taskId/address`,
    params: TaskParams,
    body: MakeTaskAddressBody,
    response: TaskAddressMade,
    status: 201,
    idempotency: { refuse: 'the answer holds the secret address, which is shown once' },
    ...write,
  }),
  'tasks.address.update': defineRoute({ id: 'tasks.address.update', method: 'PATCH', path: `${PATH}/:taskId/address`, params: TaskParams, body: UpdateTaskAddressBody, response: TaskAddressChanged, ...write }),
  'tasks.address.remove': defineRoute({ id: 'tasks.address.remove', method: 'DELETE', path: `${PATH}/:taskId/address`, params: TaskParams, response: z.strictObject({ deleted: z.literal(true) }), ...write, idempotency: 'supported' }),
  'tasks.messages.list': defineRoute({ id: 'tasks.messages.list', method: 'GET', path: `${PATH}/:taskId/messages`, params: TaskParams, query: TaskMessagesQuery, response: TaskMessageList, ...read }),
  'tasks.messages.read': defineRoute({ id: 'tasks.messages.read', method: 'GET', path: `${PATH}/:taskId/messages/:messageId`, params: MessageParams, response: TaskMessageContent, ...read }),
  'tasks.messages.again': defineRoute({
    id: 'tasks.messages.again',
    method: 'POST',
    path: `${PATH}/:taskId/messages/:messageId/again`,
    params: MessageParams,
    body: z.strictObject({}),
    response: z.strictObject({ message: TaskMessage }),
    status: 202,
    idempotency: 'supported',
    ...write,
  }),
  'tasks.messages.decide': defineRoute({
    id: 'tasks.messages.decide',
    method: 'POST',
    path: `${PATH}/:taskId/messages/:messageId/decide`,
    params: MessageParams,
    body: z.strictObject({ run: z.boolean() }),
    response: z.strictObject({ message: TaskMessage }),
    idempotency: 'supported',
    ...write,
  }),
  'starts.receive': defineRoute({
    id: 'starts.receive',
    method: 'POST',
    path: '/api/v1/starts/:secret',
    params: SecretParams,
    response: TaskMessageReceived,
    status: 202,
    auth: 'webhook',
    scope: 'none',
    maxBodyBytes: TASK_START_LIMITS.messageBytes,
    idempotency: { byHandler: 'the id of a message tells a repeated one for 30 days, and starts nothing again' },
  }),
} as const
