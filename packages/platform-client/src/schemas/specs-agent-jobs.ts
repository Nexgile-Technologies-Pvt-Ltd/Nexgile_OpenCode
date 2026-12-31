/**
 * Specs agent jobs (SAG-01): the project's agent drafts or refines one spec document, and its answer becomes SPC-04
 * suggestions a person accepts or rejects. The agent never edits, accepts or approves anything itself.
 *
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/agent-jobs   specs.agentJobs.create   specs.document.edit (202; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/agent-jobs   specs.agentJobs.list     specs.project.view
 * GET    /api/v1/orgs/:orgId/agent-jobs/:jobId                      specs.agentJobs.get      specs.project.view
 * POST   /api/v1/orgs/:orgId/agent-jobs/:jobId/cancel               specs.agentJobs.cancel   the person who asked, or an Admin
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/agent-readiness  specs.agentJobs.readiness  specs.project.view (ACC-2)
 *
 * The web app polls `specs.agentJobs.get` every 2 seconds until the job is final; the suggestions reach every open
 * editor through SPC-02's sync.
 *
 * SAG-08 adds two checks of the same pipeline: `analyze_requirements` (`{ kind, specId }`: the deterministic findings
 * are in the job's `result` at once, the agent's are added, and its EARS rewrites become suggestions) and
 * `check_against_code` (`{ kind, specId, workItemIds? }`: a read-only turn on the default branch of the project's
 * repository; its verdict becomes status proposals, `specs-status-proposals.ts`).
 *
 * GRN-6.1: Draft and Refine take `sources`, the items a person picked for the agent to work from ("Use these
 * sources"): AGT-4's references but a member, at most 20, each checked with the person's rights before the job is
 * queued (404 `not_found`, `details.reason` `source_not_found` and the `index` of the first one refused).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { AnswerModel, ModelWordChoice } from './model-words.ts'
import { SUGGESTION_LIMITS } from './specs-suggestions.ts'

/**
 * SAG-01's `draft` and `refine`, SAG-08's two checks, DOC-1.2's `feature_update`, DPH-1's `requirement_form`; SAG-05 and
 * SAG-06 add theirs on the server (`registerAgentJobKind`).
 */
export const AGENT_JOB_KINDS = ['draft', 'refine', 'analyze_requirements', 'check_against_code', 'feature_update', 'requirement_form'] as const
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
  /** The agent's workspace could not start: as many run as the plan allows (`runners.running.max`). */
  running_limit: 'specs.agent.errors.runningLimit',
  /** The agent's workspace could not start: the month's runner time of the plan is used (`runner.seconds.monthly`). */
  runner_time_limit: 'specs.agent.errors.runnerTimeLimit',
  /** The agent's workspace could not start because of another limit of the plan. */
  plan_limit: 'specs.agent.errors.planLimit',
  /** A budget in money of the person or the organisation is used up (CTL-1). */
  budget_ended: 'specs.agent.errors.budgetEnded',
  /** The model or the runner failed the turn (`errorDetail` holds the provider's or runner's code only). */
  turn_failed: 'specs.agent.errors.turnFailed',
  /** The agent's calls failed again and again, one after another, so it was stopped. */
  mistakes: 'specs.agent.errors.mistakes',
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
  /** SAG-08: the agent's answer held no findings or verdict block (an analysis keeps its deterministic findings). */
  no_verdict: 'specs.agent.errors.noVerdict',
  /** SAG-08: the runner could not check out the repository at its default branch (`errorDetail`: `fetch_failed` or `ref_not_found`). */
  checkout_failed: 'specs.agent.errors.checkoutFailed',
  /** SAG-08: the project has no connected repository any more. */
  no_repository: 'specs.agent.errors.noRepository',
  /** ACC-2: an automation's job found no AI connection the project's agent can use (`errorDetail`: the reason). */
  no_ai_connection: 'specs.agent.errors.noAiConnection',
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
  /** SAG-08: work items one check reads (more answers 422 `too_many_items`). */
  checkItemsMax: 100,
  /** SAG-08: a proposal's evidence, masked and cut to this many characters. */
  evidenceChars: 500,
  /** GRN-6.1: the sources one Draft or Refine may name ("Use these sources"). */
  sourcesMax: 20,
  /** GRN-6.1: the passages among them, in UTF-8 bytes in all (AGT-4's Add to chat limit). */
  sourcePassageBytes: SUGGESTION_LIMITS.textBytes,
  /** GRN-6.1: characters of a source's name as the job's answer gives it (a document's title, › and its heading). */
  sourceLabelChars: 700,
  /** GRN-6.2: the guesses one Draft or Refine leaves as comments (`SPEC_AGENT_GUESSES_MAX`). */
  guessesMax: 10,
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

/**
 * Half of an emoji becomes U+FFFD, as in every other text of a body (a selection or a client's cut can end inside one):
 * the schema does it itself, because the server shows it the body as it came (bind-routes.ts), and refuses only NUL.
 */
export const repairedText = (text: string): string => text.toWellFormed()

const StorableText = (max: number, min = 0) => z.string().min(min).max(max).overwrite(repairedText).refine(isStorableText, 'must not contain NUL')

/** The passage a person selected for Ask agent: a quote as SPC-04 anchors it. */
export const AgentJobSelection = z.strictObject({
  exact: StorableText(AGENT_JOB_LIMITS.selectionExactChars, 1),
  prefix: StorableText(AGENT_JOB_LIMITS.selectionContextChars).optional(),
  suffix: StorableText(AGENT_JOB_LIMITS.selectionContextChars).optional(),
})
export type AgentJobSelection = z.infer<typeof AgentJobSelection>

/** GRN-6.1: what a person may pick as a source: AGT-4's reference kinds (`AGENT_CHAT_REFERENCE_KINDS`) but a member. */
export const AGENT_JOB_SOURCE_KINDS = ['document', 'workItem', 'feedbackItem', 'theme', 'knowledgeFile'] as const
export type AgentJobSourceKind = (typeof AGENT_JOB_SOURCE_KINDS)[number]

const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length

/** A heading of a document as its slug (AGT-4's `HeadingSlug`, the `#<heading>` of a `[doc:…]` citation). */
const SourceHeading = z.string().regex(/^[\p{L}\p{N}-]{1,100}$/u)

/** Text the person selected in a document (AGT-4's Add to chat passage). */
const SourcePassage = z
  .string()
  .min(1)
  .max(AGENT_JOB_LIMITS.sourcePassageBytes)
  .overwrite(repairedText)
  .refine((t) => t.trim().length > 0, { message: 'must not be empty' })
  .refine(isStorableText, 'must not contain NUL')
  .refine((t) => utf8Bytes(t) <= AGENT_JOB_LIMITS.sourcePassageBytes, { message: `must be at most ${AGENT_JOB_LIMITS.sourcePassageBytes} bytes` })

/**
 * GRN-6.1: a source of Draft or Refine, as AGT-4's `AgentChatReference` names it (the same picker makes both): a
 * `document` (the whole of it, the section under `headingId`, or `passage`: text the person selected in it), a work item,
 * a feedback item, a theme or a knowledge file, by id. The platform reads it as the person who asked.
 */
export const AgentJobSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('document'), id: Id, headingId: SourceHeading.optional(), passage: SourcePassage.optional() }),
  z.strictObject({ kind: z.literal('workItem'), id: Id }),
  z.strictObject({ kind: z.literal('feedbackItem'), id: Id }),
  z.strictObject({ kind: z.literal('theme'), id: Id }),
  z.strictObject({ kind: z.literal('knowledgeFile'), id: Id }),
])
export type AgentJobSource = z.infer<typeof AgentJobSource>

/** GRN-6.1: a source of a job as its answer names it: its kind and id, its name when it was picked, whether it is a passage. */
export const AgentJobSourceView = z.strictObject({
  kind: z.enum(AGENT_JOB_SOURCE_KINDS),
  id: Id,
  label: z.string().max(AGENT_JOB_LIMITS.sourceLabelChars),
  passage: z.boolean(),
})
export type AgentJobSourceView = z.infer<typeof AgentJobSourceView>

/**
 * `draft` and `refine` need `target`: `specId` is required for the spec documents (the spec's document of the target's
 * kind); `documentId` for the three steering targets (a project-level steering document named `product`, `tech` or
 * `structure`). `selection` is for `refine` only. SAG-08's checks take `specId` (and `workItemIds` for
 * `check_against_code`: the spec's open work items when absent), no target, instruction or selection. DOC-1.2's
 * `feature_update` takes `specId` (a spec the feature is linked to) and `documentId` (the feature document), nothing
 * else: the agent suggests the edits that bring the feature up to date with that spec, as it does by itself when the
 * spec is finished. DPH-1's `requirement_form` takes `documentId` (a feature document), nothing else.
 */
export const CreateAgentJobBody = z.strictObject({
  kind: z.enum(AGENT_JOB_KINDS),
  target: z.enum(AGENT_JOB_TARGETS).optional(),
  specId: Id.optional(),
  documentId: Id.optional(),
  instruction: StorableText(AGENT_JOB_LIMITS.instructionChars).optional(),
  selection: AgentJobSelection.optional(),
  /** `check_against_code` only: work item ids or keys (`NEX-12`) of the spec; more than 100 answers 422 `too_many_items`. */
  workItemIds: z.array(z.string().min(1).max(64)).min(1).max(1000).optional(),
  /**
   * GRN-6.1, `draft` and `refine` only: what the agent works from besides the spec's documents (the same one twice
   * counts once); their passages `sourcePassageBytes` in all. Each is checked with the person's rights: one that is not
   * in the project or not theirs to read answers 404 and nothing is queued.
   */
  sources: z
    .array(AgentJobSource)
    .min(1)
    .max(AGENT_JOB_LIMITS.sourcesMax)
    .refine((list) => list.reduce((n, r) => n + (r.kind === 'document' && r.passage ? utf8Bytes(r.passage) : 0), 0) <= AGENT_JOB_LIMITS.sourcePassageBytes, {
      message: `the passages must be at most ${AGENT_JOB_LIMITS.sourcePassageBytes} bytes in all`,
    })
    .optional(),
  /** TIM-2: Recommended, Strong or Quick; absent: the model that such jobs always took. */
  model: ModelWordChoice.optional(),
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
  /** TIM-2: the word that was chosen for it, and what that word stood for when it began. */
  modelWord: ModelWordChoice.optional(),
  answerModel: AnswerModel.optional(),
  inputTokens: z.number().int().min(0).nullable(),
  outputTokens: z.number().int().min(0).nullable(),
  /** US dollars, when the runner reported it. */
  costUsd: z.number().min(0).nullable(),
  maxCostUsd: z.number().positive(),
  suggestionCount: z.number().int().min(0),
  /** Changes not suggested: the text changed while the agent worked, outside the selection, or not placeable. */
  skippedCount: z.number().int().min(0),
  /** GRN-6.2: the comment threads a draft or refine left on passages where the agent had to guess. */
  guessCount: z.number().int().min(0),
  /** One of `AGENT_JOB_ERRORS` for `failed`, `canceled` and `refused`. */
  errorCode: z.string().max(40).nullable(),
  /** A short code (a limit key, the runner's or provider's code); never text from the model or a document. */
  errorDetail: z.string().max(200).nullable(),
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  /** SAG-08: the commit a check read (40 or 64 hexadecimal digits). */
  baseCommit: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/).nullable().optional(),
  /** SAG-08: a check's report, on `specs.agentJobs.get` only, and what a draft in full depth left to people, everywhere (null before there is one, and 90 days after the job ended). */
  result: z.lazy(() => AgentJobReport).nullable().optional(),
  /** TRC-9: its texts rest on a restricted file and wait for you, who started it (`specs.heldTexts.list` with the job). */
  textWaits: z.literal(true).optional(),
  /** GRN-6.1: the sources the person picked, as they were named then (empty: none). */
  sources: z.array(AgentJobSourceView).max(AGENT_JOB_LIMITS.sourcesMax).optional(),
})
export type AgentJob = z.infer<typeof AgentJob>

// ── SAG-08: the reports of the checks ──────────────────────────────────────

export const ANALYZE_FINDING_CATEGORIES = ['inconsistency', 'ambiguity', 'missing-edge-case', 'structure', 'ears'] as const
export const ANALYZE_FINDING_SEVERITIES = ['error', 'warning', 'info'] as const
const ReportId = z.string().min(1).max(40)

/** A finding of `analyzeRequirements` (the deterministic report, as the desktop's Analyze Requirements shows it). */
/**
 * The key of the words that a finding of an analysis is about, as they were read (`@nexgile/spec-editor/finding-words`): the page says
 * so when the criterion, the requirement or the line has other words by now. Absent: a finding about the whole document, and one from
 * before the key was kept.
 */
const FindingWordsKey = z.string().max(40)

export const DeterministicFinding = z.object({
  id: z.string().max(40),
  category: z.enum(ANALYZE_FINDING_CATEGORIES),
  severity: z.enum(ANALYZE_FINDING_SEVERITIES),
  message: z.string().max(2000),
  suggestion: z.string().max(4000).optional(),
  requirementId: ReportId.optional(),
  criterionId: ReportId.optional(),
  line: z.number().int().min(0).optional(),
  words: FindingWordsKey.optional(),
})
export type DeterministicFinding = z.infer<typeof DeterministicFinding>

/** DSI-5: the agent also says where the document and the frames beside it differ. */
export const AGENT_FINDING_CATEGORIES = [...ANALYZE_FINDING_CATEGORIES, 'frames'] as const

/** Why an agent finding's rewrite was not proposed (it is listed as "No fix proposed"). */
export const ANALYZE_REWRITE_DROPPED = ['not_ears', 'unknown_criterion', 'no_criterion', 'too_long', 'not_placed'] as const

/** A finding of the agent pass, with the suggestion its rewrite became. */
export const AgentFinding = z.object({
  category: z.enum(AGENT_FINDING_CATEGORIES),
  severity: z.enum(ANALYZE_FINDING_SEVERITIES),
  requirementId: ReportId.optional(),
  criterionId: ReportId.optional(),
  message: z.string().max(1000),
  rewrite: z.string().max(2000).optional(),
  rewriteDropped: z.enum(ANALYZE_REWRITE_DROPPED).optional(),
  suggestionId: Id.optional(),
  words: FindingWordsKey.optional(),
})
export type AgentFinding = z.infer<typeof AgentFinding>

export const AnalyzeReport = z.object({
  kind: z.literal('analyze_requirements'),
  /** At the request, before any runner call. */
  deterministic: z.object({
    requirementCount: z.number().int().min(0),
    criterionCount: z.number().int().min(0),
    earsCount: z.number().int().min(0),
    counts: z.record(z.string(), z.number().int().min(0)),
    findings: z.array(DeterministicFinding).max(2000),
  }),
  /** After the agent pass. */
  agent: z.object({ findings: z.array(AgentFinding).max(200) }).optional(),
  counts: z.record(z.string(), z.number().int().min(0)),
  /** Findings left out of the lists so the report stays under 256 KB (the counts are whole). */
  truncated: z.number().int().min(0).optional(),
  /** Set when retention cleared the findings (90 days after the job ended). */
  cleared: z.literal(true).optional(),
})
export type AnalyzeReport = z.infer<typeof AnalyzeReport>

export const CheckReport = z.object({
  kind: z.literal('check_against_code'),
  /** The work items the check reads, by key and by id. */
  items: z.array(z.string().max(64)).max(AGENT_JOB_LIMITS.checkItemsMax),
  itemIds: z.array(Id).max(AGENT_JOB_LIMITS.checkItemsMax),
  /** The repository whose code was read, by its full name (since 26 December 2026). */
  repository: z.string().max(512).optional(),
  verdict: z.object({ done: z.array(z.string().max(64)), partial: z.array(z.string().max(64)) }).optional(),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type CheckReport = z.infer<typeof CheckReport>

/** SYNC-6: the changed files a drift check's report lists by path (the rest are counted). */
export const DRIFT_UNCOVERED_LISTED_MAX = 50

/** DSI-1: the API contracts a drift check compares with the repository's API files, and the changes it lists of each. */
export const DRIFT_CONTRACTS_MAX = 10
export const DRIFT_CONTRACT_CHANGES_MAX = 10

/** IMP-2: the files, and the rules held by tests, that a drift check lists. */
export const DRIFT_HELD_FILES_MAX = 20
export const DRIFT_HELD_RULES_MAX = 50
/** MAP-5: what is not to be touched, in the files that a pull request changes. */
export const DRIFT_MARKS_MAX = 20
const heldFiles = z.array(z.string().max(1000)).max(DRIFT_HELD_FILES_MAX)

/** SAG-06: a drift check's verdict on one work item. */
export const DRIFT_ITEM_VERDICTS = ['matches', 'partial', 'differs', 'not_addressed'] as const

/**
 * SAG-06's `drift_check` report: the pull request, the linked items it compared, and after the agent pass each item's
 * verdict with its evidence (masked, at most 500 characters), the changes no item covers, and the spec sections it
 * proposed to update (by heading, with the suggestions they became). Members of the project read it; GitHub gets
 * less (a public repository only the counts).
 */
export const DriftReport = z.object({
  kind: z.literal('drift_check'),
  driftCheckId: Id,
  pullRequest: z.object({ repository: z.string().max(512), number: z.number().int().min(1), headSha: z.string().max(64) }),
  /** The linked work items, by key and by id (at most 50). */
  items: z.array(z.string().max(64)).max(50),
  itemIds: z.array(Id).max(50),
  verdict: z
    .object({
      items: z.array(z.object({ key: z.string().max(64), verdict: z.enum(DRIFT_ITEM_VERDICTS), evidence: z.string().max(500) })).max(50),
      unexpected: z.array(z.object({ path: z.string().max(300), why: z.string().max(500) })).max(50),
      specUpdates: z
        .array(z.object({ document: z.enum(['requirements', 'bugfix', 'design']), heading: z.string().max(300), reason: z.string().max(500), suggestions: z.number().int().min(0) }))
        .max(20),
      /**
       * SYNC-6: the changed files no document's code link covers (BRN-2's coverage), information only: at most
       * `DRIFT_UNCOVERED_LISTED_MAX` paths of `total`; `truncated` when the pull request changes more files than were read.
       * Absent when they could not be read, and on checks made before.
       */
      uncovered: z.object({ paths: z.array(z.string().max(1000)).max(DRIFT_UNCOVERED_LISTED_MAX), total: z.number().int().min(0), truncated: z.boolean() }).optional(),
      /**
       * DSI-1: the project's API contracts that name an API file of this repository, against that file at the head
       * commit. `breaking` is what a client that follows the contract does not find; `changed` says that the pull request
       * changes the file (only then is a difference part of the conclusion). Absent when there is none, or when the files
       * could not be read.
       */
      contracts: z
        .object({
          items: z
            .array(
              z.object({
                documentId: Id,
                /** The spec's slug and the contract's file name. */
                spec: z.string().max(100),
                name: z.string().max(100),
                /** The file in the repository. */
                path: z.string().max(1000),
                changed: z.boolean(),
                state: z.enum(['compared', 'file_missing', 'file_unreadable', 'contract_unreadable', 'other_format']),
                breaking: z.number().int().min(0),
                notes: z.number().int().min(0),
                changes: z.array(z.object({ breaking: z.boolean(), message: z.string().max(500) })).max(DRIFT_CONTRACT_CHANGES_MAX),
              }),
            )
            .max(DRIFT_CONTRACTS_MAX),
          total: z.number().int().min(0),
        })
        .optional(),
      /**
       * IMP-2: tests that hold how the code behaves today. `product`, of a pull request for an item that asks for such
       * tests: the files it changes that are neither tests nor texts; `others` are those of the build, such as a list of
       * packages. `kept`, of another one: the test files it changes that hold only rules which its specs do not change.
       * `rules`: the rules of the items that ask for tests, or else those that the specs change or whose tests are
       * changed, by their id (null without one). `isChanged`: a spec changes the rule, so its test needs a new value.
       * `isTouched`: the pull request changes a test of it. `tests`: the files of its tests in this repository. Absent when
       * no such test is about the pull request.
       */
      heldBehavior: z
        .object({
          product: z.object({ files: heldFiles, total: z.number().int().min(0), others: heldFiles }).nullable(),
          kept: z.object({ files: heldFiles, total: z.number().int().min(0) }),
          rules: z.array(z.object({ rule: z.string().max(80).nullable(), isChanged: z.boolean(), isTouched: z.boolean(), tests: heldFiles })).max(DRIFT_HELD_RULES_MAX),
          total: z.number().int().min(0),
        })
        .optional(),
      /**
       * MAP-5: the oddities that are not to be touched (docs/specs/oddities.md) in files that the pull request changes: the very `lines`,
       * other lines of the `file`, or `unknown` when the host shows no difference. Never part of the conclusion. Absent without one.
       */
      doNotTouch: z
        .object({
          items: z.array(z.object({ pointId: Id, path: z.string().max(1024), lineFrom: z.number().int().min(1).nullable(), lineTo: z.number().int().min(1).nullable(), touch: z.enum(['lines', 'file', 'unknown']) })).max(DRIFT_MARKS_MAX),
          total: z.number().int().min(0),
        })
        .optional(),
    })
    .optional(),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type DriftReport = z.infer<typeof DriftReport>

/** A cleared report keeps only its kind and counts. */
export const ClearedReport = z.object({ kind: z.string().max(40), counts: z.record(z.string(), z.number().int().min(0)), cleared: z.literal(true) })

/**
 * SAG-05's `group_feedback` report (Suggest themes): counts only. `items` is how many New items the prompt holds (at
 * most 200) and `more` how many wait for another run, both at once; `proposals`, `newThemes` and `skipped` come with
 * the agent's answer. The proposals themselves are rows (`specs.themeProposals.list`).
 */
export const GroupFeedbackReport = z.object({
  kind: z.literal('group_feedback'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type GroupFeedbackReport = z.infer<typeof GroupFeedbackReport>

/**
 * DRD-8's `describe_drawings` report (Describe the drawings): the knowledge file and counts. `pictures` is how many the
 * agent is asked about (at most 20) and `more` how many wait for another run; `proposals` and `skipped` come with its
 * answer. The proposals themselves are in `specs.knowledge.pictures.list`.
 */
export const DescribeDrawingsReport = z.object({
  kind: z.literal('describe_drawings'),
  fileId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
})

/**
 * IMP-5's `urgent_fix` report: which urgent fix the agent wrote down, and counts. What it wrote is kept with the fix
 * (`specs.urgentFixes.get`), because an audit reads it after this report is cleared.
 */
export const UrgentFixJobReport = z.object({
  kind: z.literal('urgent_fix'),
  urgentFixId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type UrgentFixJobReport = z.infer<typeof UrgentFixJobReport>

/**
 * JSY-5's `read_past_versions` report (Read the approvals in a file): the knowledge file and, with the answer, how many
 * entries it proposed and how many it left out. The entries themselves are in `specs.pastVersions.list`.
 */
export const ReadPastVersionsReport = z.object({
  kind: z.literal('read_past_versions'),
  fileId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
})

/** TRC-8's `describe_chapters` report (what each chapter of a long file is about): the file, which reading of it, and counts. The sentences are in the file's outline. */
export const DescribeChaptersReport = z.object({
  kind: z.literal('describe_chapters'),
  fileId: Id,
  reading: z.string(),
  counts: z.record(z.string(), z.number().int().min(0)),
})

/** REG-4's `point_changes` report (an assumption that was wrong): counts only here. What it changed is on the point's page (`specs.openPoints.restsOnIt`). */
export const PointChangesJobReport = z.object({
  kind: z.literal('point_changes'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type PointChangesJobReport = z.infer<typeof PointChangesJobReport>

/** DFT-4's `difference_changes` report (what documents have to say after somebody answered a difference): counts only here. What it suggested is on the difference's page (`specs.differences.get`). */
export const DifferenceChangesJobReport = z.object({
  kind: z.literal('difference_changes'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type DifferenceChangesJobReport = z.infer<typeof DifferenceChangesJobReport>

/** DBR-3.2's `explain_rule` report ("Why?" beside a rule): counts only here. The answer is beside its rule (`specs.ruleWhy.get`). */
export const ExplainRuleJobReport = z.object({
  kind: z.literal('explain_rule'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type ExplainRuleJobReport = z.infer<typeof ExplainRuleJobReport>

/** FDB-1's `theme_verdict` report (what a feedback theme is): the theme, and what the prompt held. The verdict is with the theme (`ThemeDetail.look`). */
export const ThemeVerdictJobReport = z.object({
  kind: z.literal('theme_verdict'),
  themeId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type ThemeVerdictJobReport = z.infer<typeof ThemeVerdictJobReport>

/** LRN-5's `skill_try` report (a question asked with a skill as it is, or as a proposal would make it): counts only here. The answers are in `specs.skillProposals.tried`. */
export const SkillTryJobReport = z.object({
  kind: z.literal('skill_try'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type SkillTryJobReport = z.infer<typeof SkillTryJobReport>

/** RUL-7's `feature_recheck` report (what changed in the code of a feature): counts. What was found is in `specs.rechecks.latest`. */
export const FeatureRecheckJobReport = z.object({
  kind: z.literal('feature_recheck'),
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type FeatureRecheckJobReport = z.infer<typeof FeatureRecheckJobReport>

/** RPO-15's `fork_difference` report (what a fork does differently in a feature or a folder of code): counts. What was found is in `specs.forks.cell`. */
export const ForkDifferenceJobReport = z.object({
  kind: z.literal('fork_difference'),
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type ForkDifferenceJobReport = z.infer<typeof ForkDifferenceJobReport>

/** RUL-6's `feature_second_look` report: counts only here. What was found is beside its feature (`specs.secondLook.get`). */
export const SecondLookJobReport = z.object({
  kind: z.literal('feature_second_look'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type SecondLookJobReport = z.infer<typeof SecondLookJobReport>

/** RVW-5's `review_questions` report: for how many findings a question was written. The questions are in `specs.reviewWalk.get`. */
export const ReviewQuestionsJobReport = z.object({
  kind: z.literal('review_questions'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type ReviewQuestionsJobReport = z.infer<typeof ReviewQuestionsJobReport>

/** KNW-4's `meeting_points` report: how much was found in one part of a meeting. The points are in `specs.meetings.get`, for who may open the file. */
export const MeetingPointsJobReport = z.object({
  kind: z.literal('meeting_points'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type MeetingPointsJobReport = z.infer<typeof MeetingPointsJobReport>

/** SOU-4's `meeting_cases` report: how many decisions the agent went through, and how many criteria and questions it found. They are in `specs.meetings.get`, for who may open the file. */
export const MeetingCasesJobReport = z.object({
  kind: z.literal('meeting_cases'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type MeetingCasesJobReport = z.infer<typeof MeetingCasesJobReport>

/** RVW-6's `comment_checks` report: how many comments the agent looked at, and what it said. The answers are in the threads (`SpecComment.check`). */
export const CommentChecksJobReport = z.object({
  kind: z.literal('comment_checks'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type CommentChecksJobReport = z.infer<typeof CommentChecksJobReport>

/** WHL-2's `change_feature_tree` report: how many features the tree had, and how many were changed. What was asked and answered is in the tree (`RecoveryTree.ask`). */
export const FeatureTreeJobReport = z.object({
  kind: z.literal('change_feature_tree'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type FeatureTreeJobReport = z.infer<typeof FeatureTreeJobReport>

/** WHL-5's `weigh_report` report: how many lines of the report of a run it was asked about, and how many it weighed. What it said of them is in the report. */
export const RunReportJobReport = z.object({
  kind: z.literal('weigh_report'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type RunReportJobReport = z.infer<typeof RunReportJobReport>

/** WHL-5's `report_change` report: how many decisions of the report of a run it wrote on the page. What it suggested stands on the page. */
export const ReportChangeJobReport = z.object({
  kind: z.literal('report_change'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type ReportChangeJobReport = z.infer<typeof ReportChangeJobReport>

/** MAP-4's `design_update` report (how a feature works inside, or a part or piece of the system): how many finished specs it read. The suggestions are on the design. */
export const DesignUpdateJobReport = z.object({
  kind: z.literal('design_update'),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type DesignUpdateJobReport = z.infer<typeof DesignUpdateJobReport>

/** DPH-1's `requirement_form` report (Bring this page to the new form): how many rules became requirements, how many stay as they are, and how many are left for another job. */
export const RequirementFormJobReport = z.object({
  kind: z.literal('requirement_form'),
  counts: z.object({ rules: z.number().int().min(0), left: z.number().int().min(0), more: z.number().int().min(0) }),
  cleared: z.literal(true).optional(),
})
export type RequirementFormJobReport = z.infer<typeof RequirementFormJobReport>

/** RPO-16's `compare_features` report (the same capability in several systems): counts. The table is in `specs.comparisons.get`, for who may read every one of them. */
export const CompareFeaturesJobReport = z.object({
  kind: z.literal('compare_features'),
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type CompareFeaturesJobReport = z.infer<typeof CompareFeaturesJobReport>

/** RUL-5's `expert_questions` and `expert_answers`: which interview. The questions and what was made of the answers are with it (`specs.expertInterviews.get`). */
export const ExpertInterviewJobReport = z.object({
  kind: z.enum(['expert_questions', 'expert_answers']),
  interviewId: Id.optional(),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type ExpertInterviewJobReport = z.infer<typeof ExpertInterviewJobReport>

/** RUL-9's `compare_old_specs` and OLD-4's `find_rules_in_old_specs` reports (one run of a plan): counts. What was found is in `specs.oldSpecs.findings` and `specs.oldSpecs.differences`. */
export const CompareOldSpecsJobReport = z.object({
  kind: z.enum(['compare_old_specs', 'find_rules_in_old_specs']),
  counts: z.record(z.string(), z.number().int().min(0)),
  cleared: z.literal(true).optional(),
})
export type CompareOldSpecsJobReport = z.infer<typeof CompareOldSpecsJobReport>

/** OLD-2's `sort_code` report (which pieces of code are about the business): counts. What each piece is, is in `specs.codeSorts.pieces`. */
export const SortCodeJobReport = z.object({
  kind: z.literal('sort_code'),
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type SortCodeJobReport = z.infer<typeof SortCodeJobReport>

/** PAS-1's `read_past_work` report (what merged work was, items put together, or phases): counts. What was made of it is in `specs.pastWork.items`. */
export const PastWorkJobReport = z.object({
  kind: z.literal('read_past_work'),
  step: z.enum(['read', 'gather', 'phases']),
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type PastWorkJobReport = z.infer<typeof PastWorkJobReport>

/** SOU-5's `match_tickets` report (how well tickets and change requests fit some rules): counts. How well each fits is in `specs.ruleReasons.rules`. */
export const MatchTicketsJobReport = z.object({
  kind: z.literal('match_tickets'),
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type MatchTicketsJobReport = z.infer<typeof MatchTicketsJobReport>

/** OLD-3's `check_rules` and `rewrite_rules` reports (some rules of a recovery run): counts. What each rule came to is in `specs.ruleVerdicts.list`. */
export const RuleVerdictJobReport = z.object({
  kind: z.enum(['check_rules', 'rewrite_rules']),
  runId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type RuleVerdictJobReport = z.infer<typeof RuleVerdictJobReport>

/** WHL-1's `read_product` and `product_tree` reports (a part of the reading of a recovery run, and its tree): counts. The tree is the run's. */
export const ProductReadingJobReport = z.object({
  kind: z.enum(['read_product', 'product_tree']),
  runId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type ProductReadingJobReport = z.infer<typeof ProductReadingJobReport>

/** OLD-6's `check_sentences`, `reword_rules` and `check_new_words` reports (some rules of a change of words): counts. The words are in `specs.wordChanges.texts`. */
export const WordChangeJobReport = z.object({
  kind: z.enum(['check_sentences', 'reword_rules', 'check_new_words']),
  changeId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type WordChangeJobReport = z.infer<typeof WordChangeJobReport>

/** SOU-3's `same_value` report (which places of a changed value mean the same): counts. The places are in `specs.valueChanges.get`. */
export const ValueChangeJobReport = z.object({
  kind: z.literal('same_value'),
  changeId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type ValueChangeJobReport = z.infer<typeof ValueChangeJobReport>

/** NXT-1's `outside_actions` report (what follows in other systems): counts. The entries are in `specs.outsideActions.get`. */
export const OutsideActionsJobReport = z.object({
  kind: z.literal('outside_actions'),
  listId: Id,
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type OutsideActionsJobReport = z.infer<typeof OutsideActionsJobReport>

/** DPH-5's `check_depth` report (is a page complete): which check, and how many requirements it looks at. What it found is in `specs.depthCheck.get`. */
export const DepthCheckJobReport = z.object({
  kind: z.literal('check_depth'),
  checkId: Id,
  documentId: Id.optional(),
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type DepthCheckJobReport = z.infer<typeof DepthCheckJobReport>

/** NXT-2's `several_answers` report (several models answer and judge each other): how many models. What they said is in `specs.severalAnswers.get`, for the person who asked. */
export const SeveralAnswersJobReport = z.object({
  kind: z.literal('several_answers'),
  counts: z.record(z.string(), z.number().int().min(0)),
})
export type SeveralAnswersJobReport = z.infer<typeof SeveralAnswersJobReport>

/** What a report of Draft says of the requirements that its page does not have. */
export const DRAFT_REPORT_TITLES = { max: 60, chars: 200 } as const
/** DPH-4: what a Draft or a Refine in full depth left to people: the open questions that stand at their requirements, and those of its plan that it did not write. */
export const DraftJobReport = z.object({
  kind: z.literal('draft_depth'),
  questions: z.number().int().min(0),
  missing: z.array(z.string().max(DRAFT_REPORT_TITLES.chars)).max(DRAFT_REPORT_TITLES.max),
})
export type DraftJobReport = z.infer<typeof DraftJobReport>

export const AgentJobReport = z.union([DraftJobReport, DepthCheckJobReport, SeveralAnswersJobReport, DesignUpdateJobReport, RequirementFormJobReport, AnalyzeReport, CheckReport, DriftReport, GroupFeedbackReport, ThemeVerdictJobReport, DescribeDrawingsReport, UrgentFixJobReport, FeatureRecheckJobReport, ForkDifferenceJobReport, ReadPastVersionsReport, DescribeChaptersReport, PointChangesJobReport, ExplainRuleJobReport, SecondLookJobReport, ReviewQuestionsJobReport, MeetingPointsJobReport, MeetingCasesJobReport, CommentChecksJobReport, FeatureTreeJobReport, RunReportJobReport, ReportChangeJobReport, WordChangeJobReport, ValueChangeJobReport, OutsideActionsJobReport, CompareFeaturesJobReport, ExpertInterviewJobReport, CompareOldSpecsJobReport, SortCodeJobReport, PastWorkJobReport, MatchTicketsJobReport, SkillTryJobReport, ClearedReport, RuleVerdictJobReport, ProductReadingJobReport, DifferenceChangesJobReport])
export type AgentJobReport = z.infer<typeof AgentJobReport>

export const AgentJobAnswer = z.strictObject({ job: AgentJob })

export const ListAgentJobsQuery = z.strictObject({
  specId: Id.optional(),
  /** One document's jobs (the job panel of a spec or steering document). */
  documentId: Id.optional(),
  /** `active` is queued, dispatched and running; `final` the others. */
  status: z.enum([...AGENT_JOB_STATUSES, 'active', 'final']).optional(),
  /** One kind's jobs (`group_feedback`: the inbox's newest Suggest themes run, SAG-05). */
  kind: z.string().regex(/^[a-z][a-z_]{0,39}$/).optional(),
  limit: z.coerce.number().int().min(1).max(AGENT_JOB_LIMITS.listMax).default(20),
  cursor: z.string().min(1).max(512).optional(),
})

export const AgentJobList = z.strictObject({
  jobs: z.array(AgentJob).max(AGENT_JOB_LIMITS.listMax),
  /** The cursor of the next page (older jobs), null on the last. */
  next: z.string().min(1).max(512).nullable(),
})

/**
 * ACC-2: why the project's agent cannot work now. `no_default_connection`: the organisation's AI policy names no shared
 * connection as the workspaces' default (or names one that is gone). `connection_not_shared`: the default connection is
 * shared with selected workspaces only, and the project's agent workspace is not one of them (or does not exist yet).
 * `connection_failing`: a workspace reported an error of the default connection that lasts until a person changes it
 * (`AGENT_BLOCKING_CONNECTION_ERRORS`; replacing the key or editing the models clears it). `feature_disabled`: the kill
 * switch `specs.agent_drafting` is off. `guests_off`: the caller is a guest, and the organisation does not let its guests ask
 * the agent (SGN-10).
 */
export const AGENT_NOT_READY_REASONS = ['no_default_connection', 'connection_not_shared', 'connection_failing', 'feature_disabled', 'guests_off'] as const
export type AgentNotReadyReason = (typeof AGENT_NOT_READY_REASONS)[number]

/**
 * The connection errors (`AI_CONNECTION_ERROR_CODES`) that stop the agent: a refused or expired key or a model the
 * provider does not offer fails every turn. It stops it for 15 minutes after the newest report, or until a person replaces
 * the key or edits the models, and either clears the error (`docs/cloud/organisation-ai.md`, "What clears it"). The others (a rate limit, an outage, the network, billing
 * or a data policy settled at the provider) may pass without a change of the connection, so they do not stop it.
 */
export const AGENT_BLOCKING_CONNECTION_ERRORS = ['invalid_api_key', 'invalid_credentials', 'expired_oauth_token', 'token_expired', 'invalid_model', 'model_no_tool_support'] as const

/**
 * `GET …/agent-readiness`: whether the project's agent can work, and who can fix it. `connection` names the default
 * connection when there is one; its `lastError` (the newest error a workspace reported, WEB-17) only for those who may
 * change the connection (`canFix`), as the AI settings page shows it. Only an error of
 * `AGENT_BLOCKING_CONNECTION_ERRORS` stops the agent (`connection_failing`); any other is shown and the agent goes on.
 * Never a key, its last four characters or an address.
 */
export const AgentReadiness = z.strictObject({
  ready: z.boolean(),
  reason: z.enum(AGENT_NOT_READY_REASONS).nullable(),
  /** The person may set up the organisation's AI connections (`secret.org.manage`: owners and admins). */
  canFix: z.boolean(),
  connection: z
    .strictObject({
      name: z.string(),
      lastError: z.strictObject({ code: z.string(), at: Timestamp }).nullable(),
    })
    .nullable(),
  /**
   * ACC-5: present only while the platform offers Nexgile's model to the organisation
   * (`docs/adr/0018-hosted-default-model.md`): `in_use` when the agent works on it (no default shared connection; ready),
   * `turned_off` when an owner turned it off and nothing else is set up, so the card can say so.
   */
  hostedModel: z.enum(['in_use', 'turned_off']).optional(),
  /**
   * Nobody entered a price for the model that the agent works with (one of a server of the organisation's own): what it does counts as
   * 0 US dollars, so no estimate says what it costs and no amount stops it. Present only then, and never for a guest.
   */
  withoutPrice: z.literal(true).optional(),
})
export type AgentReadiness = z.infer<typeof AgentReadiness>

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
    /** GRN-6.1: 20 sources with 64 KB of passages, even when JSON writes each character of them as six (`\u0001`). */
    maxBodyBytes: 524_288,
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
  'specs.agentJobs.readiness': defineRoute({
    id: 'specs.agentJobs.readiness',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-readiness',
    params: ProjectParams,
    response: AgentReadiness,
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
