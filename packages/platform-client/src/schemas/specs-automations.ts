/**
 * Cloud automations (SAG-04): an automation of a spec project runs one action (an agent job, a cloud task or a
 * webhook) when its trigger fires, as a named member who agreed to it, within its restrictions. The shapes of the
 * trigger, the action and the restrictions are in ../automations.ts.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/automations          specs.automations.list       automations.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/automations          specs.automations.create     automations.manage
 * GET    /api/v1/orgs/:orgId/automations/:automationId                     specs.automations.get        automations.read
 * PATCH  /api/v1/orgs/:orgId/automations/:automationId                     specs.automations.update     automations.manage
 * DELETE /api/v1/orgs/:orgId/automations/:automationId                     specs.automations.delete     automations.manage
 * POST   /api/v1/orgs/:orgId/automations/:automationId/enable              specs.automations.enable     automations.manage
 * POST   /api/v1/orgs/:orgId/automations/:automationId/disable             specs.automations.disable    automations.manage
 * POST   /api/v1/orgs/:orgId/automations/:automationId/run-now             specs.automations.runNow     automations.manage
 * GET    /api/v1/orgs/:orgId/automations/:automationId/test-records        specs.automations.testRecords  automations.manage
 * POST   /api/v1/orgs/:orgId/automations/:automationId/test                specs.automations.test       automations.manage
 * POST   /api/v1/orgs/:orgId/automations/:automationId/run-as/accept       specs.automations.acceptRunAs  the pending run-as member
 * GET    /api/v1/orgs/:orgId/automations/:automationId/runs                specs.automations.runs       automations.read
 * GET    /api/v1/orgs/:orgId/automation-runs/:runId                        specs.automations.run        automations.read
 * POST   /api/v1/orgs/:orgId/automation-runs/:runId/pending-calls/:callId/approve  specs.automations.approveCall  the run-as person, project Admins
 * POST   /api/v1/orgs/:orgId/automation-runs/:runId/pending-calls/:callId/reject   specs.automations.rejectCall   the run-as person, project Admins
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/recommended-automations             specs.automations.recommended     automations.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/recommended-automations/:entryId/add specs.automations.addRecommended  automations.manage
 * POST   /api/v1/orgs/:orgId/automations/:automationId/recommended-update                  specs.automations.updateRecommended automations.manage
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/code-drift-offer                      specs.automations.codeDriftOffer  automations.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/code-drift-offer/turn-on              specs.automations.turnOnCodeDrift automations.manage
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/code-drift-offer/not-now              specs.automations.hideCodeDriftOffer automations.manage
 * GET    /api/v1/orgs/:orgId/automations-pause                             specs.automations.pauseState automations.read on any project (members)
 * POST   /api/v1/orgs/:orgId/automations/pause                             specs.automations.pauseAll   automations.pause (owners and admins)
 * POST   /api/v1/orgs/:orgId/automations/resume                            specs.automations.resumeAll  automations.pause (owners and admins)
 *
 * `automations.read` is every role on the project; `automations.manage` is Editor and above. The risky settings
 * (`RISKY_RESTRICTIONS` and a webhook action) need the project's Admin or Owner role (403 `forbidden`, `details.reason`
 * `risky_setting`, `details.settings`). Naming someone else as run-as, or widening a risky restriction, takes effect
 * only when that member presses Take over (`run-as/accept`); until then runs use the previous person and the
 * restrictions they agreed to. Field limits answer 400 `validation_failed`, an agent job kind that cannot be automated
 * 422 `invalid_action`, the 101st automation of a project 422 `limit_reached` (PLT-01's statuses of these codes). The
 * kill switch `specs.automations` answers create, enable and run-now with 403 `feature_disabled`.
 *
 * AUTO-1.2: an `agent_prompt` run's call of a tool set to Confirm waits as a pending call; the run is `waiting` once its
 * answer ended. The run's page lists its calls (`pendingCalls`; their arguments and the agent's reason only for those
 * who may decide, `canDecide`). Approve runs the call as the run-as person and answers what the tool did; reject takes an
 * optional note for the agent. Once no call waits, the run's conversation continues with the outcomes. A call decided
 * already, or whose run no longer waits, answers 409 `conflict` (`details.reason`: `decided`, `expired`, `run_ended`);
 * anyone else than the run-as person and the project's Admins and Owners 403 `forbidden`.
 *
 * AUTO-2: the Recommended catalogue lists ready automations that ship with the app (an entry's skill must ship too).
 * Add creates one from an entry, as the caller and turned off, and records the entry and its version
 * (`recommended`); an entry that runs on code pushes names no repository, so its add takes the project's repository
 * (`{ repositoryId }`, else 400). An entry added to the project already (for code pushes: on that repository) answers
 * 409 `conflict` (`details.reason` `already_added`, with the automation's id); an entry the app does not offer, 404.
 * Once the entry's version rises, `recommended.updateAvailable` is true and the update replaces the action's
 * instructions, skill and tools with the entry's (`{ version }`: the version the person confirmed; another answers 409
 * `conflict`, `details.reason` `version_changed`; nothing newer, `up_to_date`); the trigger, the restrictions and the
 * run-as person stay.
 *
 * AUTO-3: an automation has one to five triggers (`triggers`, any mix of the types; `trigger` is the first, for older
 * clients). A create or an edit sends `triggers`, or `trigger` for one (never both). One event that matches several of
 * them starts one run, whose `triggerSummary.triggerIndex` says which fired (the first that matched). **Test** runs the
 * automation once on a real record of one trigger's type (`testRecords` lists them: documents, work items, feedback
 * items, knowledge files, or pushes the project received), as its run-as person, also while it is off: the run is
 * marked `test`, does not count towards `maxRunsPerDay`, and what it writes says "Test run". A record that is not one
 * of the project's (or a push the project never received) answers 404; a schedule or once trigger tests without one.
 *
 * RPO-13: a project whose design documents link code that no **Detect code drift** checks gets an offer to turn it on
 * (`codeDriftOffer`, for people who may; the others get whom to ask). `turnOnCodeDrift` adds the automation for each of
 * those repositories, turns it on as the caller and starts the first checks, in one step. `hideCodeDriftOffer` is **Not
 * now**: the offer stays away for `CODE_DRIFT_OFFER_HIDDEN_DAYS` days, for the project and not for one person.
 */
import { z } from 'zod'
import {
  AGENT_PROMPT_TOOL_POLICIES,
  AUTOMATION_LIMITS,
  AUTOMATION_PENDING_CALL_STATUSES,
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_SKIP_REASONS,
  AutomationAction,
  AutomationName,
  AutomationRestrictions,
  AutomationTrigger,
  AutomationTriggers,
  BranchGlob,
  PendingCallNote,
} from '../automations.ts'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { AUTOMATION_PAUSED_REASONS } from './names-in-addresses.ts'
import { PROJECT_REPOSITORIES_MAX } from './specs.ts'

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const AutomationParams = z.strictObject({ orgId: Id, automationId: Id })
const RunParams = z.strictObject({ orgId: Id, runId: Id })
const PendingCallParams = z.strictObject({ orgId: Id, runId: Id, callId: Id })
const OrgParams = z.strictObject({ orgId: Id })
/** AUTO-2: a Recommended entry's id: lower-case words joined by dashes (`detect-code-drift`). */
export const RecommendedEntryId = z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'is not a recommended automation').max(64)
const RecommendedParams = z.strictObject({ orgId: Id, projectId: Id, entryId: RecommendedEntryId })

/** A member as an automation shows them (null `name` for a deleted account). */
export const AutomationPerson = z.strictObject({ userId: Id, name: z.string().max(200).nullable() })

/** Why an automation does not run now: disabled, paused (`pausedReason`), the organisation paused them all, or its project is read only (RPL-9). */
export const AUTOMATION_STATES = ['active', 'disabled', 'paused', 'org_paused', 'project_read_only'] as const
export type AutomationState = (typeof AUTOMATION_STATES)[number]

export const AutomationRunSummary = z.strictObject({
  id: Id,
  status: z.enum(AUTOMATION_RUN_STATUSES),
  skippedReason: z.enum(AUTOMATION_SKIP_REASONS).nullable(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable(),
})

export const Automation = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string(),
  enabled: z.boolean(),
  state: z.enum(AUTOMATION_STATES),
  pausedReason: z.enum(AUTOMATION_PAUSED_REASONS).nullable(),
  /** The first of `triggers` (for clients from before AUTO-3). */
  trigger: AutomationTrigger,
  /** AUTO-3: every trigger, in the order the person set them (one to `AUTOMATION_LIMITS.triggers`). */
  triggers: z.array(AutomationTrigger).min(1).max(AUTOMATION_LIMITS.triggers),
  action: AutomationAction,
  /** What the automation's editors asked for. */
  restrictions: AutomationRestrictions,
  /** What runs use: what the run-as person agreed to, narrowed by any later change. */
  acceptedRestrictions: AutomationRestrictions,
  runAs: AutomationPerson.extend({ acceptedAt: Timestamp }).nullable(),
  /** The member asked to press Take over (a new run-as person, or the same one for wider restrictions). */
  pendingRunAs: AutomationPerson.nullable(),
  nextRunAt: Timestamp.nullable(),
  lastRun: AutomationRunSummary.nullable(),
  createdBy: AutomationPerson.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /**
   * AUTO-2: the Recommended entry it was added from and that entry's version then; `latestVersion` is the entry's
   * version now (null once the app no longer ships it). Null: made from scratch.
   */
  recommended: z
    .strictObject({ entryId: RecommendedEntryId, version: z.number().int().positive(), latestVersion: z.number().int().positive().nullable(), updateAvailable: z.boolean() })
    .nullable(),
})
export type Automation = z.infer<typeof Automation>

/** The organisation's Pause all automations: when and by whom, or null. */
export const AutomationsPause = z.strictObject({ pausedAt: Timestamp, pausedBy: AutomationPerson.nullable() }).nullable()
export type AutomationsPause = z.infer<typeof AutomationsPause>

export const AutomationAnswer = z.strictObject({ automation: Automation, orgPause: AutomationsPause })

export const AutomationList = z.strictObject({
  items: z.array(Automation).max(1000),
  orgPause: AutomationsPause,
  /** Whether the caller may create and edit automations here (Editor and above). */
  canManage: z.boolean(),
  /** Whether the caller may set the risky settings here (Admin and Owner). */
  canSetRisky: z.boolean(),
})

/** AUTO-2: a Recommended entry as the catalogue lists it, with the automations of the project added from it. */
/**
 * AUTO-2: a Recommended entry's trigger: an automation's, except that a code push names no repository (the person picks
 * the project's repository when they add it).
 */
export const RecommendedTrigger = z.union([
  z.strictObject({ type: z.literal('code_push'), branches: z.array(BranchGlob).max(AUTOMATION_LIMITS.branches), linkedFilesOnly: z.boolean().optional() }),
  AutomationTrigger,
])

/** SYNC-1.2: what a Recommended entry's first run checks (`design_documents_with_code_links`). */
export const RECOMMENDED_FIRST_RUN_SCOPES = ['design_documents_with_code_links'] as const

/** SYNC-1.2: the documents a first run checks at most (the rest are named as not checked in its summary). */
export const RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS = 30

/** SYNC-1.2: a first run's documents and estimate on one of the project's repositories. */
export const RecommendedFirstRunRepository = z.strictObject({
  repositoryId: Id,
  documents: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0),
  /** RPO-13: what a month typically costs once the automation is on for this repository (0 without a document). */
  monthlyCostUsd: z.number().min(0),
})

/**
 * SYNC-1.2: the first run **Add** starts once the person confirmed its estimated cost: what it checks in this project
 * (`documents`: the design documents with code links), the estimate (`documents`, at most 30, times the entry's cost
 * per document) and the cost limit of a run of the added automation, where the run stops. An entry that runs on code
 * pushes is added for one repository and its first run checks the documents whose links point into it: `repositories`
 * gives each repository's count and estimate (the totals above are of the project). RPO-13: `monthlyCostUsd` is what a
 * month typically costs once it is on, counted on `monthlyRuns` runs that reach the agent (for a code push: pushes that
 * change a linked file).
 */
export const RecommendedFirstRun = z.strictObject({
  scope: z.enum(RECOMMENDED_FIRST_RUN_SCOPES),
  documents: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0),
  maxCostUsd: z.number().gt(0),
  monthlyRuns: z.number().int().positive(),
  monthlyCostUsd: z.number().min(0),
  repositories: z.array(RecommendedFirstRunRepository).max(PROJECT_REPOSITORIES_MAX),
})
export type RecommendedFirstRun = z.infer<typeof RecommendedFirstRun>

export const RecommendedAutomation = z.strictObject({
  id: RecommendedEntryId,
  version: z.number().int().positive(),
  name: AutomationName,
  description: z.string().max(1000),
  /** The built-in skill its instructions follow (null: none). */
  skill: z.string().max(64).nullable(),
  trigger: RecommendedTrigger,
  action: AutomationAction,
  /** The restrictions an added automation starts with. */
  restrictions: AutomationRestrictions,
  /** This project's automations made from it: whether each has an update, and whether that changes what starts it, too (CWK-6: only what nobody changed). */
  added: z.array(z.strictObject({ automationId: Id, name: z.string(), version: z.number().int().positive(), updateAvailable: z.boolean(), changesTrigger: z.boolean() })).max(PROJECT_REPOSITORIES_MAX),
  /** SYNC-1.2: the first run Add may start, with its estimate for this project (null: the entry has none). */
  firstRun: RecommendedFirstRun.nullable(),
  /**
   * SYNC-5: Add needs a knowledge file of the project or its organisation (`knowledgeFileId`), which the added
   * automation checks against (Architecture standards: the team's standards).
   */
  knowledgeFileRequired: z.boolean(),
  /** LRN-1: only Owners and Admins of the project may add it (its settings let it open pull requests by itself). */
  adminsOnly: z.boolean(),
})
export type RecommendedAutomation = z.infer<typeof RecommendedAutomation>

export const RecommendedAutomationList = z.strictObject({
  items: z.array(RecommendedAutomation).max(100),
  /** Whether the caller may add and update (Editor and above). */
  canManage: z.boolean(),
})

/**
 * AUTO-2: what Add takes: the project's repository, for an entry that runs on code pushes (only then). SYNC-1.2:
 * `firstRun: true` starts the entry's first run at once (only for an entry with one; nothing starts when the project
 * has nothing for it to check). SYNC-5: `knowledgeFileId`, a knowledge file of the project or its organisation that the
 * caller may read, for an entry that checks against one (`knowledgeFileRequired`; only then).
 */
export const AddRecommendedBody = z.strictObject({ repositoryId: Id.optional(), firstRun: z.boolean().optional(), knowledgeFileId: Id.optional() })

/** RPO-13: how long **Not now** keeps the offer of the code drift check away, for the project. */
export const CODE_DRIFT_OFFER_HIDDEN_DAYS = 60

/** RPO-13: a repository whose code no check compares with the design documents that link it. */
export const CodeDriftOfferRepository = z.strictObject({
  repositoryId: Id,
  fullName: z.string().min(1).max(512),
  /** The project's design documents whose code links point into it. */
  documents: z.number().int().positive(),
  /** Whether Turn on starts its first check (false: an automation that was added before and is off made it already). */
  firstCheck: z.boolean(),
})

/**
 * RPO-13: what **Turn on** does and costs: the repositories it adds the automation for, how many of the design
 * documents nobody checks (`documents`: each once, whichever repositories it links), the first checks (`checked`
 * documents at most, `estimatedCostUsd`, both 0 when each was made before; a run stops at `maxCostUsd`) and a typical
 * month (`monthlyCostUsd`, counted on `monthlyRuns` pushes to each repository that change a linked file). The figures of
 * a repository are those of the Recommended list (`RecommendedFirstRun`).
 */
export const CodeDriftOffer = z.strictObject({
  documents: z.number().int().positive(),
  repositories: z.array(CodeDriftOfferRepository).min(1).max(PROJECT_REPOSITORIES_MAX),
  checked: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0),
  maxCostUsd: z.number().gt(0),
  monthlyRuns: z.number().int().positive(),
  monthlyCostUsd: z.number().min(0),
})
export type CodeDriftOffer = z.infer<typeof CodeDriftOffer>

export const CodeDriftOfferAnswer = z.strictObject({
  /** Null: nothing to offer, or the caller may not turn it on. */
  offer: CodeDriftOffer.nullable(),
  /** For a caller who may not turn it on, while there is something to offer: some of the people who may, by name. */
  ask: z.strictObject({ documents: z.number().int().positive(), people: z.array(z.string().max(200)).max(3) }).nullable(),
  /** The caller's own chat and the answer in which the project's Reverse engineering run ended; the offer shows under it. */
  runAnswer: z.strictObject({ chatId: Id, messageId: Id }).nullable(),
})
export type CodeDriftOfferAnswer = z.infer<typeof CodeDriftOfferAnswer>

/** AUTO-2: update an automation to its entry's version, which the person saw and confirmed. */
export const UpdateRecommendedBody = z.strictObject({ version: z.number().int().positive() })

export const CreateAutomationBody = z
  .strictObject({
    name: AutomationName.refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
    enabled: z.boolean().default(true),
    /** One trigger; or `triggers` (AUTO-3). Exactly one of the two. */
    trigger: AutomationTrigger.optional(),
    triggers: AutomationTriggers.optional(),
    action: AutomationAction,
    restrictions: AutomationRestrictions.default(AutomationRestrictions.parse({})),
    /** Another member to run as (they press Take over); left out, the creator. */
    runAsUserId: Id.optional(),
  })
  .refine((b) => (b.trigger === undefined) !== (b.triggers === undefined), { message: 'needs either trigger or triggers', path: ['triggers'] })
export type CreateAutomationBody = z.input<typeof CreateAutomationBody>

export const UpdateAutomationBody = z
  .strictObject({
    name: AutomationName.refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
    /** One trigger in place of all; or `triggers` (AUTO-3), never both. */
    trigger: AutomationTrigger.optional(),
    triggers: AutomationTriggers.optional(),
    action: AutomationAction.optional(),
    restrictions: AutomationRestrictions.optional(),
    runAsUserId: Id.optional(),
    /** The `updatedAt` the editor read: a later change answers 409 `version_conflict`. */
    expectedUpdatedAt: Timestamp.optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'expectedUpdatedAt'), { message: 'changes nothing' })
  .refine((b) => b.trigger === undefined || b.triggers === undefined, { message: 'sends trigger or triggers, not both', path: ['triggers'] })
export type UpdateAutomationBody = z.input<typeof UpdateAutomationBody>

/** `seen`: the `updatedAt` of the automation that the person read before they took it over; 409 `version_conflict` when it was changed since. */
export const AcceptRunAsBody = z.strictObject({ seen: Timestamp.optional() })
export type AcceptRunAsBody = z.input<typeof AcceptRunAsBody>

/**
 * AUTO-3: the records a Test may run on, by trigger type: a document for the document triggers, a work item for the
 * work item triggers, a feedback item, a knowledge file, a push the project received, and (TST-6's Tests triggers) a
 * test case, a completed test run or a bug; the document of a phase for the approval triggers and a frozen release for
 * the release trigger; none for a schedule or once.
 */
export const AUTOMATION_TEST_RECORD_TYPES = ['document', 'work_item', 'feedback', 'knowledge_file', 'push', 'test_case', 'test_run', 'test_bug', 'release'] as const
export type AutomationTestRecordType = (typeof AUTOMATION_TEST_RECORD_TYPES)[number]

/** The record type a trigger's Test runs on (null: none, a schedule or once trigger). Pure. */
export function testRecordTypeOf(trigger: Pick<z.output<typeof AutomationTrigger>, 'type'>): AutomationTestRecordType | null {
  switch (trigger.type) {
    case 'document_created':
    case 'document_edited':
    case 'review_requested':
    case 'phase_approved':
    case 'phase_reopened':
      return 'document'
    case 'work_item_created':
    case 'work_item_labeled':
    case 'work_item_status':
      return 'work_item'
    case 'feedback_created':
      return 'feedback'
    case 'knowledge_file_added':
    case 'knowledge_file_changed':
      return 'knowledge_file'
    case 'code_push':
      return 'push'
    case 'test_case_created':
    case 'test_case_edited':
      return 'test_case'
    case 'test_run_completed':
      return 'test_run'
    case 'bug_reported':
      return 'test_bug'
    case 'release_frozen':
      return 'release'
    default:
      return null
  }
}

/** AUTO-3: at most this many records are offered to a Test, the newest first. */
export const AUTOMATION_TEST_RECORDS_MAX = 50

/** A record a Test may run on: its id (a commit for a push), its title or name, and what tells it apart. */
export const AutomationTestRecord = z.strictObject({
  id: z.string().max(100),
  /**
   * A document's title, a work item's key and title, a feedback item's number and title, a file's name, a push's short
   * commit, a test case's or bug's key and title, a test run's name.
   */
  label: z.string().max(400),
  /** A document's kind, a work item's, test case's or bug's status (codes the app translates); null for the others. */
  kind: z.string().max(64).nullable(),
  /** The spec of a document or work item, a feedback item's theme, a push's repository, a test run's environment; null when there is none. */
  context: z.string().max(300).nullable(),
  /** When it was last changed, pushed, or (a test run) ended. */
  at: Timestamp.nullable(),
})
export type AutomationTestRecord = z.infer<typeof AutomationTestRecord>

export const AutomationTestRecordsQuery = z.strictObject({
  triggerIndex: z.coerce.number().int().min(0).max(AUTOMATION_LIMITS.triggers - 1).default(0),
  /** Words of the label to look for (case ignored). */
  q: z.string().max(200).optional(),
})

export const AutomationTestRecords = z.strictObject({
  /** The type the trigger's Test runs on (null: it needs no record). */
  type: z.enum(AUTOMATION_TEST_RECORD_TYPES).nullable(),
  items: z.array(AutomationTestRecord).max(AUTOMATION_TEST_RECORDS_MAX),
})
export type AutomationTestRecords = z.infer<typeof AutomationTestRecords>

/** AUTO-3: a Test of one trigger on one record (`recordId` null only for a trigger that takes none). */
export const TestAutomationBody = z.strictObject({
  triggerIndex: z.number().int().min(0).max(AUTOMATION_LIMITS.triggers - 1).default(0),
  recordId: z.string().max(100).nullable().default(null),
})
export type TestAutomationBody = z.input<typeof TestAutomationBody>

/** What a run was allowed: the run-as person's rights then, narrowed by the restrictions. */
export const AutomationEffectivePermissions = z.strictObject({
  runAsUserId: Id.nullable(),
  /** The run-as person's effective role on the project when the run was checked (null: none). */
  projectRole: z.string().max(20).nullable(),
  mayRunAgentJob: z.boolean(),
  mayStartCloudTask: z.boolean(),
  maySendWebhook: z.boolean(),
  mayChangeWorkItemStatus: z.boolean(),
  mayOpenPullRequests: z.boolean(),
  cloudTaskPermissionMode: z.string().max(20),
  maxCostUsd: z.number(),
  webhookAllowedHosts: z.array(z.string()).max(20),
  allowedSourceSlugs: z.array(z.string()).max(20),
  /** AUTO-1: whether the run-as person may run the project agent (a role on the project); absent before AUTO-1. */
  mayRunAgentPrompt: z.boolean().optional(),
  /**
   * AUTO-1: an `agent_prompt` run's tools as it ran them: the action's policy with its defaults, each write the run-as
   * person's role does not allow set to `deny`.
   */
  agentTools: z.record(z.string().max(64), z.enum(AGENT_PROMPT_TOOL_POLICIES)).optional(),
})
export type AutomationEffectivePermissions = z.infer<typeof AutomationEffectivePermissions>

export const AutomationRun = z.strictObject({
  id: Id,
  automationId: Id,
  status: z.enum(AUTOMATION_RUN_STATUSES),
  skippedReason: z.enum(AUTOMATION_SKIP_REASONS).nullable(),
  /** What fired the run: the trigger's type and ids (an activity, a delivery and commit, a due time), never content. */
  triggerSummary: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  chainDepth: z.number().int().min(0),
  effectivePermissions: AutomationEffectivePermissions.nullable(),
  agentJobId: Id.nullable(),
  threadRef: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).nullable(),
  webhookStatus: z.number().int().nullable(),
  costUsd: z.number().nullable(),
  errorCode: z.string().max(64).nullable(),
  requestedBy: AutomationPerson.nullable(),
  /** AUTO-3: a person's Test on a real record (not counted in runs per day; what it writes says "Test run"). */
  test: z.boolean(),
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
})
export type AutomationRun = z.infer<typeof AutomationRun>

/** SYNC-1.2: Add's answer: the automation, and the first run it started (null: none asked, or nothing to check). */
export const AddRecommendedAnswer = z.strictObject({ automation: Automation, orgPause: AutomationsPause, firstRun: AutomationRun.nullable() })

/**
 * RPO-13: what Turn on did, a repository each: its automation (on now) and the first check it started (null: made
 * before; `skippedReason`: recorded but not run). Empty when somebody else turned every check on meanwhile.
 */
export const TurnOnCodeDriftAnswer = z.strictObject({
  turnedOn: z
    .array(
      z.strictObject({
        repositoryId: Id,
        fullName: z.string().min(1).max(512),
        automationId: Id,
        firstCheck: z.strictObject({ runId: Id, skippedReason: z.enum(AUTOMATION_SKIP_REASONS).nullable() }).nullable(),
      }),
    )
    .max(100),
})
export type TurnOnCodeDriftAnswer = z.infer<typeof TurnOnCodeDriftAnswer>

/**
 * AUTO-1.2: a tool call of an `agent_prompt` run that waited for a person. `arguments` and `reason` (the agent's `note`)
 * are null for a reader who may not decide; `result` is what the tool answered once approved (its code and its short
 * text), `note` what the person who rejected it told the agent. `document` is the document the arguments name by its id
 * (null without one, for a document that is gone or another project's, and for a reader who may not decide).
 */
export const AutomationPendingCall = z.strictObject({
  id: Id,
  runId: Id,
  tool: z.string().max(64),
  arguments: z.record(z.string(), z.unknown()).nullable(),
  document: z.strictObject({ kind: z.string().max(64), name: z.string().max(200).nullable(), title: z.string().max(400), specSlug: z.string().max(200).nullable(), specTitle: z.string().max(400).nullable() }).nullable(),
  /** What the other documents are that the arguments name by id (`documents` of `report_difference`): only for those who see the arguments. */
  names: z.array(z.strictObject({ id: Id, name: z.string().max(1000) })).max(20).optional(),
  reason: z.string().max(4000).nullable(),
  status: z.enum(AUTOMATION_PENDING_CALL_STATUSES),
  result: z.strictObject({ code: z.string().max(64), text: z.string().max(4000) }).nullable(),
  note: z.string().max(AUTOMATION_LIMITS.pendingCallNoteChars * 2).nullable(),
  decidedBy: AutomationPerson.nullable(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  decidedAt: Timestamp.nullable(),
})
export type AutomationPendingCall = z.infer<typeof AutomationPendingCall>

export const RejectPendingCallBody = z.strictObject({ note: PendingCallNote.optional() })
export type RejectPendingCallBody = z.input<typeof RejectPendingCallBody>

/** A run's page: the run, its automation, its pending calls (AUTO-1.2) and whether the reader may decide them. */
export const AutomationRunAnswer = z.strictObject({
  run: AutomationRun,
  automation: Automation,
  orgPause: AutomationsPause,
  pendingCalls: z.array(AutomationPendingCall).max(AUTOMATION_LIMITS.pendingCallsPerRun * 10),
  canDecide: z.boolean(),
})

export const PendingCallAnswer = z.strictObject({ pendingCall: AutomationPendingCall, run: AutomationRun })

export const AutomationRunsQuery = PageQuery.extend({
  status: z.enum(AUTOMATION_RUN_STATUSES).optional(),
})

export const SPECS_AUTOMATIONS_ROUTES = {
  'specs.automations.list': defineRoute({
    id: 'specs.automations.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/automations',
    params: ProjectParams,
    response: AutomationList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.create': defineRoute({
    id: 'specs.automations.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/automations',
    params: ProjectParams,
    body: CreateAutomationBody,
    response: AutomationAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.get': defineRoute({
    id: 'specs.automations.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/automations/:automationId',
    params: AutomationParams,
    response: AutomationAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.update': defineRoute({
    id: 'specs.automations.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/automations/:automationId',
    params: AutomationParams,
    body: UpdateAutomationBody,
    response: AutomationAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.delete': defineRoute({
    id: 'specs.automations.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/automations/:automationId',
    params: AutomationParams,
    response: z.strictObject({ deleted: z.literal(true) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.enable': defineRoute({
    id: 'specs.automations.enable',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/:automationId/enable',
    params: AutomationParams,
    response: AutomationAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.disable': defineRoute({
    id: 'specs.automations.disable',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/:automationId/disable',
    params: AutomationParams,
    response: AutomationAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.runNow': defineRoute({
    id: 'specs.automations.runNow',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/:automationId/run-now',
    params: AutomationParams,
    response: z.strictObject({ run: AutomationRun }),
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.testRecords': defineRoute({
    id: 'specs.automations.testRecords',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/automations/:automationId/test-records',
    params: AutomationParams,
    query: AutomationTestRecordsQuery,
    response: AutomationTestRecords,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.test': defineRoute({
    id: 'specs.automations.test',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/:automationId/test',
    params: AutomationParams,
    body: TestAutomationBody,
    response: z.strictObject({ run: AutomationRun }),
    status: 202,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.acceptRunAs': defineRoute({
    id: 'specs.automations.acceptRunAs',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/:automationId/run-as/accept',
    params: AutomationParams,
    body: AcceptRunAsBody.optional(),
    response: AutomationAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.runs': defineRoute({
    id: 'specs.automations.runs',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/automations/:automationId/runs',
    params: AutomationParams,
    query: AutomationRunsQuery,
    response: Page(AutomationRun),
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.run': defineRoute({
    id: 'specs.automations.run',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/automation-runs/:runId',
    params: RunParams,
    response: AutomationRunAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.recommended': defineRoute({
    id: 'specs.automations.recommended',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/recommended-automations',
    params: ProjectParams,
    response: RecommendedAutomationList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.addRecommended': defineRoute({
    id: 'specs.automations.addRecommended',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/recommended-automations/:entryId/add',
    params: RecommendedParams,
    body: AddRecommendedBody.optional(),
    response: AddRecommendedAnswer,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.updateRecommended': defineRoute({
    id: 'specs.automations.updateRecommended',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/:automationId/recommended-update',
    params: AutomationParams,
    body: UpdateRecommendedBody,
    response: AutomationAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.codeDriftOffer': defineRoute({
    id: 'specs.automations.codeDriftOffer',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-drift-offer',
    params: ProjectParams,
    response: CodeDriftOfferAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.turnOnCodeDrift': defineRoute({
    id: 'specs.automations.turnOnCodeDrift',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-drift-offer/turn-on',
    params: ProjectParams,
    response: TurnOnCodeDriftAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.automations.hideCodeDriftOffer': defineRoute({
    id: 'specs.automations.hideCodeDriftOffer',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/code-drift-offer/not-now',
    params: ProjectParams,
    response: CodeDriftOfferAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.approveCall': defineRoute({
    id: 'specs.automations.approveCall',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automation-runs/:runId/pending-calls/:callId/approve',
    params: PendingCallParams,
    response: PendingCallAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.rejectCall': defineRoute({
    id: 'specs.automations.rejectCall',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automation-runs/:runId/pending-calls/:callId/reject',
    params: PendingCallParams,
    body: RejectPendingCallBody,
    response: PendingCallAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.pauseState': defineRoute({
    id: 'specs.automations.pauseState',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/automations-pause',
    params: OrgParams,
    response: z.strictObject({ orgPause: AutomationsPause, canPause: z.boolean() }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.pauseAll': defineRoute({
    id: 'specs.automations.pauseAll',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/pause',
    params: OrgParams,
    response: z.strictObject({ orgPause: AutomationsPause, canceledRuns: z.number().int().min(0) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.resumeAll': defineRoute({
    id: 'specs.automations.resumeAll',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/resume',
    params: OrgParams,
    response: z.strictObject({ orgPause: AutomationsPause }),
    auth: 'session',
    scope: 'org',
  }),
} as const
