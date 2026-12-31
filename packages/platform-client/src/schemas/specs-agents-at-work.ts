/**
 * "Agents at work" on the home of a project (SHL-4): what agents do in it right now, what waits for a person, and what ended in the
 * last {@link AGENT_WORK_LIMITS.endedHours} hours, over the five places where agents work ({@link AGENT_WORK_KINDS}).
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/agents-at-work    specs.projects.agentsAtWork    specs.project.view (session)
 *
 * is the list by itself, which an open page reads again when it hears of a change; the home's answer has its first entries
 * (`agentsAtWork`). The project's event stream tells that something changed with a named
 * event, {@link AGENTS_AT_WORK_EVENT}, which holds nothing: whoever asks again gets what they may see.
 *
 * - An entry is what a person needs to know and to open it, never what was asked or written: no prompt, no code, no words of a
 *   chat. Failures come as codes.
 * - A chat is its person's own: only they have an entry of it, and no number tells anybody else.
 * - Each piece of work is there once. The cloud run or the document job that an automation started stands for its run where it says more
 *   (a cloud run), or its run stands for it (a document job, an answer of the agent).
 */
import { z } from 'zod'
import { AUTOMATION_ACTION_TYPES } from '../automations.ts'
import { CLOUD_RUN_STEPS } from './cloud-run-steps.ts'
import { Id, Timestamp } from './common.ts'
import { AGENT_CHAT_STEP_KINDS } from './specs-agent-chat-steps.ts'
import { AGENT_JOB_KINDS } from './specs-agent-jobs.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SpecDocumentKindSchema } from './specs.ts'
import { RecoveryWriting } from './specs-recovery-work.ts'

export const AGENT_WORK_LIMITS = {
  /** The entries on the home, and those of a list that somebody opened. */
  shown: 5,
  listed: 50,
  /** How long an entry stays once its work ended. */
  endedHours: 24,
  /** An answer of the agent that took less than this leaves the list with its end. */
  longAnswerSeconds: 60,
  /** The items that a cloud run waits for, by name. */
  waitsForKeys: 3,
} as const

/** The name of the server-sent event that says "something of the agents' work changed". Pages from before it never hear it. */
export const AGENTS_AT_WORK_EVENT = 'agents-at-work'

export const AGENT_WORK_KINDS = ['cloud_run', 'automation_run', 'chat_answer', 'recovery_run', 'document_job'] as const
export type AgentWorkKind = (typeof AGENT_WORK_KINDS)[number]

/**
 * In the order of the list. `needs_you`: it goes on when a person does something. `waits`: it goes on by itself later. The last three
 * ended.
 */
export const AGENT_WORK_STATES = ['needs_you', 'running', 'waits', 'done', 'failed', 'stopped'] as const
export type AgentWorkState = (typeof AGENT_WORK_STATES)[number]
export const isAgentWorkOver = (state: AgentWorkState): boolean => state === 'done' || state === 'failed' || state === 'stopped'

const Count = z.int().min(0)
const Progress = z.strictObject({ done: Count, total: z.int().min(1) })

const WorkFields = {
  /** `<kind>:<id>`: the same work each time it is read. */
  id: z.string().max(80),
  state: z.enum(AGENT_WORK_STATES),
  /** Since when it is so: when it began, when it stopped to wait, or when it ended. */
  since: Timestamp,
  /** `failed` and `stopped`: why, as a code of the kind's own. */
  errorCode: z.string().max(64).nullable(),
  /** It failed, and this person may have it done again. */
  mayRetry: z.boolean(),
  /** `waits`: all workspaces are busy, and it begins by itself once one is free (TIM-4, workspace-line.ts). */
  inLine: z.literal(true).optional(),
}

const WorkDocument = z.strictObject({
  documentId: Id,
  /** The spec, its slug and name; null for a project document. */
  specId: Id.nullable(),
  specSlug: z.string().max(200).nullable(),
  specName: z.string().max(200).nullable(),
  kind: SpecDocumentKindSchema,
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  title: z.string().max(200),
})
export type AgentWorkDocument = z.infer<typeof WorkDocument>

/** What a cloud run waits for: an answer in its thread; or other work, a place among the runs of the organisation, its budget of the day, its turn in the workspace, its AI model, which it asks again by itself. */
export const CLOUD_RUN_WAITS = ['answer', 'work', 'place', 'budget', 'turn', 'ai'] as const
/** What a recovery run waits for: that somebody starts it, has it go on or approves the rest of its tree (`part`), or the next day. */
export const RECOVERY_RUN_WAITS = ['start', 'person', 'budget', 'failures', 'agent_unavailable', 'part', 'model_away', 'next_day'] as const

export const AgentWork = z.discriminatedUnion('kind', [
  z.strictObject({
    ...WorkFields,
    kind: z.literal('cloud_run'),
    runId: Id,
    /** Its (first) item; null for a task without one. */
    item: z.strictObject({ key: z.string().max(40), title: z.string().max(300) }).nullable(),
    /** The story that it builds, and how many more items than the first. */
    story: z.string().max(300).nullable(),
    moreItems: Count,
    /** The automation that started it. */
    automation: z.strictObject({ runId: Id, name: z.string().max(200) }).nullable(),
    /** `chat`: the agent answers and changes nothing. */
    mode: z.enum(['code', 'chat']),
    step: z.enum(['starting', ...CLOUD_RUN_STEPS]).nullable(),
    waitsFor: z.enum(CLOUD_RUN_WAITS).nullable(),
    /** `work`: the first of the items, and how many there are. */
    waitsForItems: z.strictObject({ keys: z.array(z.string().max(40)).max(AGENT_WORK_LIMITS.waitsForKeys), count: Count }).nullable(),
    pullRequest: z.strictObject({ url: z.url({ protocol: /^https?$/ }).max(2000), number: z.int().min(1).nullable() }).nullable(),
    /** It came to its end with a step that failed, such as the tests. */
    failedStep: z.enum(CLOUD_RUN_STEPS).nullable(),
    /** How long the video of its last try in the running application is, while it can be watched on the run's page. */
    recordingSeconds: Count.nullable(),
    /** For who asked for a task without an item: its workspace, the only place that shows it. */
    workspaceId: Id.nullable(),
  }),
  z.strictObject({
    ...WorkFields,
    kind: z.literal('automation_run'),
    runId: Id,
    automation: z.strictObject({ id: Id, name: z.string().max(200) }),
    action: z.enum(AUTOMATION_ACTION_TYPES),
    /** Somebody tries it out. */
    test: z.boolean(),
    step: z.enum(['starting', ...AGENT_CHAT_STEP_KINDS]).nullable(),
    /** `needs_you`: the calls that wait for a decision, the tool of the first, and whether this person may decide. */
    decisions: z.strictObject({ count: z.int().min(1), tool: z.string().max(64), mayDecide: z.boolean() }).nullable(),
    webhookStatus: z.int().nullable(),
  }),
  z.strictObject({
    ...WorkFields,
    kind: z.literal('chat_answer'),
    chatId: Id,
    messageId: Id,
    /** The document that the chat was opened on. */
    about: z.strictObject({ title: z.string().max(200), specName: z.string().max(200).nullable() }).nullable(),
    step: z.enum(AGENT_CHAT_STEP_KINDS).nullable(),
    /** The agent's own list of what it has to do. */
    progress: Progress.nullable(),
    /** `needs_you`: how many questions it asked. */
    questions: Count,
  }),
  z.strictObject({
    ...WorkFields,
    kind: z.literal('recovery_run'),
    runId: Id,
    /** `check`: it checks rules that are there, and writes nothing. */
    of: z.enum(['write', 'check']),
    /** It writes a whole product from one tree of its features, whether there is code of it or not. */
    isWhole: z.literal(true).optional(),
    /** `reading`: helpers read the code and the documents for one tree of features (WHL-1). */
    step: z.enum(['planning', 'reading', 'working']).nullable(),
    waitsFor: z.enum(RECOVERY_RUN_WAITS).nullable(),
    /** The areas of the code that are done, of those that are not left out; while it reads, the parts that are read. */
    progress: Progress.nullable(),
    /** WHL-4: while it writes, with `specs.full_depth`: the pages of features and who works on them. */
    writing: RecoveryWriting.optional(),
  }),
  z.strictObject({
    ...WorkFields,
    kind: z.literal('document_job'),
    jobId: Id,
    job: z.enum(AGENT_JOB_KINDS),
    document: WorkDocument.nullable(),
    spec: z.strictObject({ slug: z.string().max(200), name: z.string().max(200) }).nullable(),
    step: z.enum(['starting', 'working']).nullable(),
    /** `done`: how many changes it suggests. */
    suggestions: Count.nullable(),
  }),
])
export type AgentWork = z.infer<typeof AgentWork>

export const AgentsAtWork = z.strictObject({
  /** How many there are, ended ones of the last day included, and how many of them have not ended. */
  total: Count,
  active: Count,
  items: z.array(AgentWork).max(AGENT_WORK_LIMITS.listed),
  /** The automations of the project that are switched on, and when the next of them runs by its schedule; null: something has to happen first. */
  automations: z.strictObject({ on: Count, nextAt: Timestamp.nullable() }),
  /** Kinds that could not be read this time. */
  missing: z.array(z.enum(AGENT_WORK_KINDS)).max(AGENT_WORK_KINDS.length),
})
export type AgentsAtWork = z.infer<typeof AgentsAtWork>

export const AgentsAtWorkQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(AGENT_WORK_LIMITS.listed).default(AGENT_WORK_LIMITS.listed),
})
