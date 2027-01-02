/**
 * One list of all chats and threads of a person (CLI-8, docs/cloud/all-work.md). The runner of each workspace tells what its chats and
 * threads are now (`internal/all-work.ts`), so the list is read here without waking a workspace.
 *
 * GET  /api/v1/orgs/:orgId/work                                 allWork.list     the entries of the workspaces that the person may open; with `after` only what changed
 * GET  /api/v1/orgs/:orgId/work/waiting                         allWork.waiting  how many of them wait for the person
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/work/answer  allWork.answer   a person's answer to what one of them asks; it wakes the workspace
 *
 * The same shape as `WorkEntry` in `packages/shared/src/all-work/types.ts`; a test holds them together.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'

/** `WORK_LIMITS` of `@nexgile/shared/all-work/types`. */
export const ALL_WORK_LIMITS = {
  id: 200,
  title: 200,
  question: 1_000,
  choices: 4,
  choice: 200,
  doing: 200,
  result: 600,
  place: 300,
  answer: 10_000,
  entries: 2_000,
  /** What one answer holds: what waits and works, then what changed last. The search finds the others. */
  listed: 1_000,
  found: 200,
  words: 200,
} as const

/** `THREAD_WORDS` of `@nexgile/shared/all-work/types`: the answer to a question with such an `id` begins a turn of the thread, which needs the right to start work. */
export const ALL_WORK_THREAD_WORDS = 'words:'

const Name = z.string().max(ALL_WORK_LIMITS.title).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Place = z.string().max(ALL_WORK_LIMITS.place).nullable()
const AskId = z.string().min(1).max(400)
const Words = z.string().max(ALL_WORK_LIMITS.question)

export const AllWorkKind = z.enum(['chat', 'thread'])
export type AllWorkKind = z.infer<typeof AllWorkKind>
export const AllWorkState = z.enum(['waits', 'works', 'queued', 'finished', 'failed', 'stopped'])
export type AllWorkState = z.infer<typeof AllWorkState>

export const AllWorkAsk = z.discriminatedUnion('kind', [
  z.object({ id: AskId, kind: z.literal('question'), text: Words, choices: z.array(z.string().min(1).max(ALL_WORK_LIMITS.choice)).max(ALL_WORK_LIMITS.choices) }),
  z.object({ id: AskId, kind: z.literal('approve'), does: z.enum(['run', 'use']), text: Words, reason: Words.nullable() }),
  z.object({ id: AskId, kind: z.literal('open'), why: z.enum(['edit', 'long', 'careful', 'plan', 'form', 'sign_in', 'folder', 'budget', 'setup', 'other']), text: Words.nullable() }),
])
export type AllWorkAsk = z.infer<typeof AllWorkAsk>

export const AllWorkEntry = z.object({
  kind: AllWorkKind,
  id: z.string().min(1).max(ALL_WORK_LIMITS.id),
  project: z.object({ id: z.string().min(1).max(ALL_WORK_LIMITS.id), name: Name }).nullable(),
  title: Name,
  state: AllWorkState,
  isWaiting: z.boolean(),
  isInTurn: z.boolean(),
  ask: AllWorkAsk.nullable(),
  doing: z.string().max(ALL_WORK_LIMITS.doing).nullable(),
  result: z.string().max(ALL_WORK_LIMITS.result).nullable(),
  repository: Place,
  /** Always null in the cloud: a folder of a workspace says nothing to a person. */
  folder: Place,
  branch: Place,
  costUsd: z.number().min(0).max(1_000_000_000),
  pullRequest: z.object({ number: z.number().int().min(1), url: z.url({ protocol: /^https?$/ }).max(2_000), state: z.enum(['open', 'draft', 'merged', 'closed']).nullable() }).nullable(),
  isClosed: z.boolean(),
  startedAt: Timestamp,
  changedAt: Timestamp,
})
export type AllWorkEntry = z.infer<typeof AllWorkEntry>

export const AllWorkWorkspace = z.object({
  id: Id,
  name: z.string(),
  /** Its runner works. While it does not, no turn runs there (`isInTurn`), and what was asked in one waits for nobody. */
  isAwake: z.boolean(),
  /** Whether the person may answer what an agent asks in the middle of a turn. */
  mayApprove: z.boolean(),
  /** Whether they may send it a message, with which its next turn begins. */
  mayStart: z.boolean(),
})
export type AllWorkWorkspace = z.infer<typeof AllWorkWorkspace>

export const AllWorkList = z.object({
  /** For the next question: everything that changed since comes with it. */
  cursor: z.string().min(1).max(100),
  /** These are all entries, and what the reader has of before is over; false: only those that changed. */
  isWhole: z.boolean(),
  /** There are older ones, which the search finds. */
  hasMore: z.boolean(),
  /** Always all that the person may open: what lies in another one is over. */
  workspaces: z.array(AllWorkWorkspace),
  entries: z.array(AllWorkEntry.extend({ workspaceId: Id })),
  gone: z.array(z.object({ workspaceId: Id, kind: AllWorkKind, id: z.string() })),
})
export type AllWorkList = z.infer<typeof AllWorkList>

export const AllWorkQuery = z.strictObject({
  after: z.string().min(1).max(100).optional(),
  /** Entries in which every one of these words stands, also older ones. Without `after`. */
  words: z.string().trim().min(1).max(ALL_WORK_LIMITS.words).optional(),
})
export type AllWorkQuery = z.infer<typeof AllWorkQuery>

export const AllWorkWaiting = z.object({ waiting: z.number().int().min(0) })
export type AllWorkWaiting = z.infer<typeof AllWorkWaiting>

export const AllWorkAnswerRequest = z.strictObject({
  kind: AllWorkKind,
  id: z.string().min(1).max(ALL_WORK_LIMITS.id),
  /** Which question: an answer to another one is not taken. */
  askId: AskId,
  answer: z.union([z.strictObject({ text: z.string().trim().min(1).max(ALL_WORK_LIMITS.answer) }), z.strictObject({ isAllowed: z.boolean() })]),
})
export type AllWorkAnswerRequest = z.infer<typeof AllWorkAnswerRequest>

/** `over`: somebody was first, or it waits for something else by now. */
export const AllWorkAnswerResult = z.object({ result: z.enum(['taken', 'over']) })
export type AllWorkAnswerResult = z.infer<typeof AllWorkAnswerResult>

const READS = { auth: 'session_or_token', scope: 'org', scopes: ['workspaces:read', 'workspaces:connect'] } as const

export const ALL_WORK_ROUTES = {
  'allWork.list': defineRoute({
    id: 'allWork.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work',
    params: z.strictObject({ orgId: Id }),
    query: AllWorkQuery,
    response: AllWorkList,
    ...READS,
  }),
  'allWork.waiting': defineRoute({
    id: 'allWork.waiting',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/work/waiting',
    params: z.strictObject({ orgId: Id }),
    response: AllWorkWaiting,
    ...READS,
  }),
  'allWork.answer': defineRoute({
    id: 'allWork.answer',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/work/answer',
    params: z.strictObject({ orgId: Id, workspaceId: Id }),
    body: AllWorkAnswerRequest,
    response: AllWorkAnswerResult,
    auth: 'session_or_token',
    scope: 'org',
    scopes: ['workspaces:write', 'workspaces:connect'],
    /** A workspace that sleeps wakes up first. */
    answerSeconds: 110,
    idempotency: 'supported',
  }),
} as const
