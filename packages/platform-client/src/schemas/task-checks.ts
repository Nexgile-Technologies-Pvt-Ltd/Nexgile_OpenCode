/**
 * AUT-4: **Only when …**: what comes in for a task of a Cowork workspace is looked at before it starts a run. A sentence is answered by a small model,
 * which the platform asks while the workspace sleeps; a script is a file of the workspace, which has to be awake for it. Behind `cloud.task_starts`;
 * the guide is docs/cloud/start-a-task.md.
 *
 * GET    …/workspaces/:workspaceId/tasks/:taskId/check                        tasks.check.read       workspace.tasks.manage (with the models to choose from)
 * PUT    …/workspaces/:workspaceId/tasks/:taskId/check                        tasks.check.save       workspace.tasks.manage
 * DELETE …/workspaces/:workspaceId/tasks/:taskId/check                        tasks.check.remove     workspace.tasks.manage
 * POST   …/workspaces/:workspaceId/tasks/:taskId/check/try                    tasks.check.try        workspace.tasks.manage (starts nothing, changes nothing)
 * POST   …/workspaces/:workspaceId/tasks/:taskId/messages/:messageId/decide   tasks.messages.decide  workspace.tasks.run
 *
 * - The check holds for what comes in from outside: to the address, through a trigger, or as an event of GitHub that the task looks for itself. Its
 *   times, **Run now** and a wake link carry no event, and start it always.
 * - What the check says is the word of a model or of a program about a text that somebody else wrote. It starts a run or it does not, and gives no right.
 * - A check that fails never starts a run: the message is skipped with the reason, or a person is asked.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'

export const TASK_CHECK_LIMITS = {
  sentence: 1_000,
  /** Characters of a script's path. */
  script: 300,
  /** Characters of a reason. */
  reason: 300,
  /** Values that a script works out for the run, and the characters of one. */
  results: 50,
  resultChars: 1_000,
  /** How long a script may take. */
  scriptSeconds: 10,
  /** The latest messages that a check is tried on. */
  tried: 10,
  /** Questions of a task that wait for a person; what comes after them is skipped. */
  asking: 100,
  /** Messages that the check skipped whose content is kept, so that they can be run anyway, and for how many days. */
  kept: 200,
  keptDays: 7,
  /** From so many decisions on the page says how many of them a person turned around. */
  decided: 20,
  monthUsd: 10_000,
} as const

export const TASK_CHECK_KINDS = ['sentence', 'script'] as const
export type TaskCheckKind = (typeof TASK_CHECK_KINDS)[number]
/** What a check said of a message. `unsure`: neither yes nor no. `failed`: it could not say anything. */
export const TASK_CHECK_ANSWERS = ['yes', 'no', 'unsure', 'failed'] as const
export type TaskCheckAnswer = (typeof TASK_CHECK_ANSWERS)[number]
/** What becomes of a message that the check is not sure about. */
export const TASK_CHECK_UNSURE = ['run', 'skip', 'ask'] as const
export type TaskCheckUnsure = (typeof TASK_CHECK_UNSURE)[number]
/** What becomes of a message whose check failed: it never runs by itself. */
export const TASK_CHECK_FAILED = ['ask', 'skip'] as const
export type TaskCheckFailed = (typeof TASK_CHECK_FAILED)[number]
/**
 * Why a check failed. Of a sentence: no model can be asked (`no_model`), its provider refused the key or has no money left (`model_refused`), it did not
 * answer several times (`model_away`), it answered with something else (`other_answer`), or the checks of this month cost as much as they may (`month`). Of a script: it is not there (`no_script`), it took too long (`too_slow`), it ended with an error (`script_error`),
 * the workspace has no disk space left (`no_disk`), or it could not be started (`not_started`).
 */
export const TASK_CHECK_PROBLEMS = [
  'no_model', 'model_refused', 'model_away', 'other_answer', 'month', 'no_script', 'too_slow', 'script_error', 'no_disk', 'not_started',
] as const
export type TaskCheckProblem = (typeof TASK_CHECK_PROBLEMS)[number]
/** Why messages wait for their check now: its model does not answer, or a budget in money is used up. */
export const TASK_CHECK_WAITS = ['model_away', 'budget'] as const
export type TaskCheckWait = (typeof TASK_CHECK_WAITS)[number]

const Name = z.string().max(300)
const Count = z.int().min(0)
const Line = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** The kinds of file that a workspace runs as a check (`CHECK_RUNTIMES` of `packages/shared/src/automations/run-check.ts`, which a test compares). */
export const TASK_CHECK_SCRIPT_ENDS = ['.ts', '.mts', '.js', '.mjs', '.cjs', '.py', '.sh'] as const
/** A file of the workspace, from the folder in which the task works: no way out of it. */
export const TaskCheckScript = Line(TASK_CHECK_LIMITS.script).refine((path) => !/^[/~\\]|^[a-z]:|[\u0000-\u001f\\]/i.test(path) && !path.split('/').includes('..'), {
  message: 'is a file of the workspace, named from the folder in which the task works, such as checks/severity.ts',
}).refine((path) => TASK_CHECK_SCRIPT_ENDS.some((end) => path.toLowerCase().endsWith(end) && !/(^|\/)$/.test(path.slice(0, -end.length))), { message: `ends with ${TASK_CHECK_SCRIPT_ENDS.join(', ')}` })

const Rest = {
  notSure: z.enum(TASK_CHECK_UNSURE),
  failed: z.enum(TASK_CHECK_FAILED),
}
export const TaskCheckSettings = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('sentence'),
    sentence: Line(TASK_CHECK_LIMITS.sentence),
    /** Null: the smallest one that is offered. */
    model: z.string().min(1).max(200).nullable(),
    /** What the answers of a calendar month may cost at most; null: only the budgets hold. */
    monthUsd: z.number().min(0).max(TASK_CHECK_LIMITS.monthUsd).nullable(),
    ...Rest,
  }),
  z.strictObject({
    kind: z.literal('script'),
    script: TaskCheckScript,
    /** It may reach what the workspace may reach; else nothing. */
    network: z.boolean(),
    ...Rest,
  }),
])
export type TaskCheckSettings = z.infer<typeof TaskCheckSettings>

export const TaskCheck = z.strictObject({
  settings: TaskCheckSettings,
  /** Goes up with each change; a change names the one it was made from. */
  version: z.int().min(1),
  madeAt: Timestamp,
  madeBy: z.strictObject({ id: Id, name: Name }).nullable(),
  /** Messages that it decided since what it asks was changed last, and how many of these a person decided otherwise. */
  since: Timestamp,
  decided: Count,
  turned: Count,
  /** What its answers cost in this month (UTC). */
  spentUsd: z.number().min(0),
  /** Messages that wait for its answer, why and until when, when they wait for something; and those that wait for a person. */
  waiting: Count,
  waitsFor: z.enum(TASK_CHECK_WAITS).nullable(),
  nextTryAt: Timestamp.nullable(),
  asking: Count,
})
export type TaskCheck = z.infer<typeof TaskCheck>

/** What the check said of a message. */
export const TaskMessageCheck = z.strictObject({
  answer: z.enum(TASK_CHECK_ANSWERS),
  /** In the words of the model or of the script. */
  reason: z.string().max(TASK_CHECK_LIMITS.reason).nullable(),
  problem: z.enum(TASK_CHECK_PROBLEMS).nullable(),
  /** The person who said that it runs, or that it does not, and when. */
  decidedBy: z.strictObject({ id: Id, name: Name }).nullable(),
  decidedAt: Timestamp.nullable(),
})
export type TaskMessageCheck = z.infer<typeof TaskMessageCheck>

const ResultField = z.strictObject({ name: z.string().max(200), value: z.string().max(TASK_CHECK_LIMITS.resultChars) })
export const TaskCheckTried = z.strictObject({
  /** `messages`: the latest ones that came in. `examples`: nothing came in yet, so what its triggers would bring stands in. */
  from: z.enum(['messages', 'examples']),
  results: z
    .array(
      z.strictObject({
        /** Of a message that came in. */
        number: z.int().min(1).nullable(),
        title: z.string().max(200).nullable(),
        at: Timestamp.nullable(),
        answer: z.enum(TASK_CHECK_ANSWERS),
        reason: z.string().max(TASK_CHECK_LIMITS.reason).nullable(),
        problem: z.enum(TASK_CHECK_PROBLEMS).nullable(),
        result: z.array(ResultField).max(TASK_CHECK_LIMITS.results),
      }),
    )
    .max(TASK_CHECK_LIMITS.tried),
  /** So many more were left out, because the script takes long. */
  left: z.int().min(0),
  /** What one answer cost on average; null for a script, and for a model without a known price. */
  usdEach: z.number().min(0).nullable(),
  model: z.string().max(200).nullable(),
})
export type TaskCheckTried = z.infer<typeof TaskCheckTried>

export const TaskCheckRead = z.strictObject({
  check: TaskCheck.nullable(),
  /** The models that the platform can ask here, the usual one first: the smallest. None: a sentence cannot be used. */
  models: z.array(z.string().max(200)).max(100),
})
export type TaskCheckRead = z.infer<typeof TaskCheckRead>

/** `version` as the person saw it (null for none): when another one was saved since, 409 `stale` and nothing changes. */
export const SaveTaskCheckBody = z.strictObject({ version: z.int().min(1).nullable(), check: TaskCheckSettings })
export type SaveTaskCheckBody = z.infer<typeof SaveTaskCheckBody>
export const TryTaskCheckBody = z.strictObject({ check: TaskCheckSettings })

const TaskParams = z.strictObject({ orgId: Id, workspaceId: Id, taskId: z.string().min(1).max(100) })
const PATH = '/api/v1/orgs/:orgId/workspaces/:workspaceId/tasks/:taskId/check'
const write = { auth: 'session_or_token', scopes: ['workspaces:write'], scope: 'org' } as const
const One = z.strictObject({ check: TaskCheck })

export const TASK_CHECK_ROUTES = {
  'tasks.check.read': defineRoute({ id: 'tasks.check.read', method: 'GET', path: PATH, params: TaskParams, response: TaskCheckRead, ...write }),
  'tasks.check.save': defineRoute({ id: 'tasks.check.save', method: 'PUT', path: PATH, params: TaskParams, body: SaveTaskCheckBody, response: One, ...write, idempotency: 'supported' }),
  'tasks.check.remove': defineRoute({ id: 'tasks.check.remove', method: 'DELETE', path: PATH, params: TaskParams, response: z.strictObject({ deleted: z.literal(true) }), ...write, idempotency: 'supported' }),
  'tasks.check.try': defineRoute({
    id: 'tasks.check.try', method: 'POST', path: `${PATH}/try`, params: TaskParams, body: TryTaskCheckBody, response: TaskCheckTried, ...write,
    idempotency: { refuse: 'It changes nothing, and its answer is about the messages of now.' },
    // a model may take a minute, and a script ten seconds
    answerSeconds: 90,
  }),
} as const
