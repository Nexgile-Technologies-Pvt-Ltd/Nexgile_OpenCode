/**
 * Specs agent jobs (SAG-01): the project's agent drafts or refines one spec document, and its answer becomes SPC-04
 * suggestions a person accepts or rejects. The agent never edits, accepts or approves anything itself.
 *
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/agent-jobs   specs.agentJobs.create   specs.document.edit (202; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/agent-jobs   specs.agentJobs.list     specs.project.view
 * GET    /api/v1/orgs/:orgId/agent-jobs/:jobId                      specs.agentJobs.get      specs.project.view
 * POST   /api/v1/orgs/:orgId/agent-jobs/:jobId/cancel               specs.agentJobs.cancel   the person who asked, or an Admin
 *
 * The web app polls `specs.agentJobs.get` every 2 seconds until the job is final; the suggestions reach every open
 * editor through SPC-02's sync.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The kinds this issue registers; SAG-05, SAG-06 and SAG-08 add theirs on the server (`registerAgentJobKind`). */
export const AGENT_JOB_KINDS = ['draft', 'refine'] as const
export type AgentJobKindName = (typeof AGENT_JOB_KINDS)[number]

/** The documents an agent job drafts or refines: a spec's document, or one of the project's three steering documents. */
export const AGENT_JOB_TARGETS = ['requirements', 'bugfix', 'design', 'tasks', 'steering-product', 'steering-tech', 'steering-structure'] as const
export type AgentJobTarget = (typeof AGENT_JOB_TARGETS)[number]

export const AGENT_JOB_STATUSES = ['queued', 'dispatched', 'running', 'succeeded', 'failed', 'canceled', 'refused'] as const
export type AgentJobStatus = (typeof AGENT_JOB_STATUSES)[number]

/** Statuses a job never leaves. */
export const AGENT_JOB_FINAL_STATUSES = ['succeeded', 'failed', 'canceled', 'refused'] as const satisfies readonly AgentJobStatus[]

export function isFinalAgentJobStatus(status: string): boolean {
  return (AGENT_JOB_FINAL_STATUSES as readonly string[]).includes(status)
}

/**
 * Why a job ended without suggestions, with the words the job panel shows (`specs.agent.errors.<code in camelCase>`).
 * These are a job's `errorCode`, never an HTTP answer, so they are not in `ERROR_CODES` (whose `timeout` would also
 * collide with the client's own `timeout`); the refusals of the create route are (`invalid_target`,
 * `document_too_large`, `phase_gate`, `phase_approved`, `job_running`).
 */
export const AGENT_JOB_ERRORS = {
  /** The project's agent runner could not be reached after 4 attempts, or its workspace could not be made. */
  runner_unavailable: 'specs.agent.errors.runnerUnavailable',
  /** The model or the runner failed the turn (`errorDetail` holds the provider's or runner's code only). */
  turn_failed: 'specs.agent.errors.turnFailed',
  /** The turn reached the job's cost cap and was stopped. */
  cost_limit: 'specs.agent.errors.costLimit',
  /** The turn ran past `SPECS_AGENT_JOB_TIMEOUT_MS`. */
  timeout: 'specs.agent.errors.timeout',
  /** Someone cancelled the job. */
  canceled: 'specs.agent.errors.canceled',
  /** The answer held no fenced `markdown` block, an empty one, or one over 200,000 characters. */
  no_document: 'specs.agent.errors.noDocument',
  /** platform-api restarted while the job ran: no answer arrived within the timeout and a minute. */
  lost: 'specs.agent.errors.lost',
  /** The document would pass its 500 pending suggestions: none was made. */
  too_many_pending: 'specs.agent.errors.tooManyPending',
  /** The kill switch `specs.agent_drafting` was off when the job was about to start or while it ran. */
  feature_disabled: 'specs.agent.errors.featureDisabled',
  /** The document or its spec was deleted, or the target is no longer valid, before the job started. */
  target_gone: 'specs.agent.errors.targetGone',
} as const
export type AgentJobErrorCode = keyof typeof AGENT_JOB_ERRORS
export const AGENT_JOB_ERROR_CODES = Object.keys(AGENT_JOB_ERRORS) as AgentJobErrorCode[]

/** Input limits of the create route (SAG-01 step 4; the selection's are SPC-04's anchor limits). */
export const AGENT_JOB_LIMITS = {
  instructionChars: 4000,
  selectionExactChars: 2000,
  selectionContextChars: 64,
  /** The longest document a refine without a selection works on, and the longest answer taken (characters). */
  replyChars: 200_000,
  /** Jobs of one list page. */
  listMax: 100,
} as const

/**
 * Whether PostgreSQL can store `s`: no NUL, and no half of a UTF-16 surrogate pair (a quote's context cut inside an
 * emoji). Both are refused there, in `text` and `jsonb`, so the route answers 400 instead of failing.
 */
export function isStorableText(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c === 0) return false
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++
        continue
      }
      return false
    }
    if (c >= 0xdc00 && c <= 0xdfff) return false
  }
  return true
}

const StorableText = (max: number, min = 0) => z.string().min(min).max(max).refine(isStorableText, 'must not contain NUL or half of a surrogate pair')

/** The passage a person selected for Ask agent: a quote as SPC-04 anchors it. */
export const AgentJobSelection = z.strictObject({
  exact: StorableText(AGENT_JOB_LIMITS.selectionExactChars, 1),
  prefix: StorableText(AGENT_JOB_LIMITS.selectionContextChars).optional(),
  suffix: StorableText(AGENT_JOB_LIMITS.selectionContextChars).optional(),
})
export type AgentJobSelection = z.infer<typeof AgentJobSelection>

/**
 * `specId` is required for the spec documents (the spec's document of the target's kind); `documentId` for the three
 * steering targets (a project-level steering document named `product`, `tech` or `structure`). `selection` is for
 * `refine` only.
 */
export const CreateAgentJobBody = z.strictObject({
  kind: z.enum(AGENT_JOB_KINDS),
  target: z.enum(AGENT_JOB_TARGETS),
  specId: Id.optional(),
  documentId: Id.optional(),
  instruction: StorableText(AGENT_JOB_LIMITS.instructionChars).optional(),
  selection: AgentJobSelection.optional(),
})
export type CreateAgentJobBody = z.input<typeof CreateAgentJobBody>

export const AgentJob = z.strictObject({
  id: Id,
  projectId: Id,
  /** Null for a steering document, and once the spec or document was deleted. */
  specId: Id.nullable(),
  documentId: Id.nullable(),
  /** `draft`, `refine`, or a kind a later issue registers. */
  kind: z.string().min(1).max(40),
  target: z.enum(AGENT_JOB_TARGETS).nullable(),
  source: z.enum(['person', 'automation']),
  /** Null once that person's account is deleted. */
  requestedBy: Id.nullable(),
  requestedByName: z.string().max(200).nullable(),
  automationId: Id.nullable(),
  status: z.enum(AGENT_JOB_STATUSES),
  /** The person's words; null once the job is final (they are not kept). */
  instruction: z.string().max(AGENT_JOB_LIMITS.instructionChars).nullable(),
  /** Whether the job is limited to a selected passage (Ask agent). False once the job is final: the passage is not kept. */
  hasSelection: z.boolean(),
  model: z.string().max(200).nullable(),
  inputTokens: z.number().int().min(0).nullable(),
  outputTokens: z.number().int().min(0).nullable(),
  /** US dollars, when the runner reported it. */
  costUsd: z.number().min(0).nullable(),
  maxCostUsd: z.number().positive(),
  suggestionCount: z.number().int().min(0),
  /** Changes not suggested: the text changed while the agent worked, outside the selection, or not placeable. */
  skippedCount: z.number().int().min(0),
  /** One of `AGENT_JOB_ERRORS` for `failed`, `canceled` and `refused`. */
  errorCode: z.string().max(40).nullable(),
  /** A short code (a limit key, the runner's or provider's code); never text from the model or a document. */
  errorDetail: z.string().max(200).nullable(),
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
})
export type AgentJob = z.infer<typeof AgentJob>

export const AgentJobAnswer = z.strictObject({ job: AgentJob })

export const ListAgentJobsQuery = z.strictObject({
  specId: Id.optional(),
  /** One document's jobs (the job panel of a spec or steering document). */
  documentId: Id.optional(),
  /** `active` is queued, dispatched and running; `final` the others. */
  status: z.enum([...AGENT_JOB_STATUSES, 'active', 'final']).optional(),
  limit: z.coerce.number().int().min(1).max(AGENT_JOB_LIMITS.listMax).default(20),
  cursor: z.string().min(1).max(512).optional(),
})

export const AgentJobList = z.strictObject({
  jobs: z.array(AgentJob).max(AGENT_JOB_LIMITS.listMax),
  /** The cursor of the next page (older jobs), null on the last. */
  next: z.string().min(1).max(512).nullable(),
})

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const JobParams = z.strictObject({ orgId: Id, jobId: Id })

export const SPECS_AGENT_JOB_ROUTES = {
  'specs.agentJobs.create': defineRoute({
    id: 'specs.agentJobs.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-jobs',
    params: ProjectParams,
    body: CreateAgentJobBody,
    response: AgentJobAnswer,
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
    maxBodyBytes: 32_768,
  }),
  'specs.agentJobs.list': defineRoute({
    id: 'specs.agentJobs.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-jobs',
    params: ProjectParams,
    query: ListAgentJobsQuery,
    response: AgentJobList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentJobs.get': defineRoute({
    id: 'specs.agentJobs.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-jobs/:jobId',
    params: JobParams,
    response: AgentJobAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.agentJobs.cancel': defineRoute({
    id: 'specs.agentJobs.cancel',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/agent-jobs/:jobId/cancel',
    params: JobParams,
    response: AgentJobAnswer,
    auth: 'session',
    scope: 'org',
  }),
} as const
