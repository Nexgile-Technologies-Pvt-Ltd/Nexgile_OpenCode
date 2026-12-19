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
 * POST   /api/v1/orgs/:orgId/automations/:automationId/run-as/accept       specs.automations.acceptRunAs  the pending run-as member
 * GET    /api/v1/orgs/:orgId/automations/:automationId/runs                specs.automations.runs       automations.read
 * GET    /api/v1/orgs/:orgId/automation-runs/:runId                        specs.automations.run        automations.read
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
 */
import { z } from 'zod'
import {
  AGENT_PROMPT_TOOL_POLICIES,
  AUTOMATION_PAUSED_REASONS,
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_SKIP_REASONS,
  AutomationAction,
  AutomationName,
  AutomationRestrictions,
  AutomationTrigger,
} from '../automations.ts'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const AutomationParams = z.strictObject({ orgId: Id, automationId: Id })
const RunParams = z.strictObject({ orgId: Id, runId: Id })
const OrgParams = z.strictObject({ orgId: Id })

/** A member as an automation shows them (null `name` for a deleted account). */
export const AutomationPerson = z.strictObject({ userId: Id, name: z.string().max(200).nullable() })

/** Why an automation does not run now: disabled, paused (`pausedReason`), or the organisation paused them all. */
export const AUTOMATION_STATES = ['active', 'disabled', 'paused', 'org_paused'] as const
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
  trigger: AutomationTrigger,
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

export const CreateAutomationBody = z.strictObject({
  name: AutomationName,
  enabled: z.boolean().default(true),
  trigger: AutomationTrigger,
  action: AutomationAction,
  restrictions: AutomationRestrictions.default(AutomationRestrictions.parse({})),
  /** Another member to run as (they press Take over); left out, the creator. */
  runAsUserId: Id.optional(),
})
export type CreateAutomationBody = z.input<typeof CreateAutomationBody>

export const UpdateAutomationBody = z
  .strictObject({
    name: AutomationName.optional(),
    trigger: AutomationTrigger.optional(),
    action: AutomationAction.optional(),
    restrictions: AutomationRestrictions.optional(),
    runAsUserId: Id.optional(),
    /** The `updatedAt` the editor read: a later change answers 409 `version_conflict`. */
    expectedUpdatedAt: Timestamp.optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'expectedUpdatedAt'), { message: 'changes nothing' })
export type UpdateAutomationBody = z.input<typeof UpdateAutomationBody>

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
  createdAt: Timestamp,
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
})
export type AutomationRun = z.infer<typeof AutomationRun>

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
  'specs.automations.acceptRunAs': defineRoute({
    id: 'specs.automations.acceptRunAs',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/automations/:automationId/run-as/accept',
    params: AutomationParams,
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
    response: z.strictObject({ run: AutomationRun, automation: Automation, orgPause: AutomationsPause }),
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
