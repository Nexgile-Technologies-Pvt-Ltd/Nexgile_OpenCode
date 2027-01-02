/**
 * Cloud automations (SAG-04 steps 2, 3, 6, 7 and 13): create, edit, delete, turn on and off, Take over, Run now, and
 * the organisation's Pause all. Every change writes its `automations.*` audit row in the same transaction, with ids,
 * types, field names and codes only (never the prompt, instruction, body template, header values or URL).
 *
 * Checks of a create or an edit, besides the shapes of platform-client's automations.ts (400 `validation_failed`):
 * the cron and timezone of a schedule, a once time in the future, the repository, spec, document and theme of the
 * project, the agent job kind (one SAG-01's registry marks automatable, else 422 `invalid_action`), the cost per run
 * (at most SAG-01's per-job cap), an agent job on a Tests trigger names its spec or document (and a refine its document
 * kind), the run-as member (a member of the project), the number of automations in the project
 * (422 `limit_reached`), and the risky settings (403 `forbidden`, `risky_setting`, unless the caller is the project's
 * Admin or Owner).
 *
 * `startRun` is the one way a run begins (Run now here; the triggers of M2): it works out whether the run may start
 * (the switches, the pauses, the loop guard, the run-as person's access, the limits) and stores it `queued` with its
 * effective permissions and its `automations.run` job (actions/), or `skipped` with the reason. `endRun` is the one way
 * a run ends: the status and code, the `automations.run_finished` audit row, the failure count (five failures or
 * refusals in a row pause the automation `failing`; a success resets it), the notes it leaves for the next run (LRN-3,
 * notes.ts), the log line and the metrics.
 */
import { isIP } from 'node:net'
import type { OrgTx } from '@nexgile/db'
import {
  AGENT_WORKS_LABEL,
  AUTOMATION_LIMITS,
  buildsLabeledItems,
  LABELED_ITEM_LIMITS,
  labelWords,
  type Automation,
  type AutomationAction,
  type AutomationEffectivePermissions,
  type AutomationEditField,
  type AutomationPausedReason,
  type AutomationRestrictions,
  type AutomationRun,
  type AutomationSkipReason,
  type AutomationTrigger,
  type AutomationsPause,
  type CreateAutomationBody,
  type UpdateAutomationBody,
  jobFieldsMissing,
  webhookHost,
  webhookHostNotAllowed,
  webhookHostUnnamed,
} from '@nexgile/platform-client'
import { entryOf, RECOMMENDED_AUTOMATIONS } from '@nexgile/spec-model/automations/recommended'
import type { z } from 'zod'
import type { AuditSink } from '../audit/sink.ts'
import { agentLimit } from '../agent-limits/limits.ts'
import { ApiError } from '../http/errors.ts'
import { blockedRange } from '../http/safe-fetch.ts'
import { mayOnKnowledgeFile, type WhenUnchecked } from '../knowledge/authz.ts'
import { filesInProject } from '../knowledge/shared/rule.ts'
import type { Notifier } from '../notifications/notify.ts'
import type { Logger } from '../observability/logger.ts'
import type { Counter, Histogram } from '../observability/metrics.ts'
import { agentJobKind } from '../specs/agent-jobs/service.ts'
import { refuseReadOnly } from '../specs/authz.ts'
import { learnsSkills } from '../specs/skill-learning/runs.ts'
import type { SpecsLimits } from '../specs/store.ts'
import type { WorkItemsContext } from '../specs/work-items/service.ts'
import { enqueueRun, enqueueStop } from './actions/queue.ts'
import { agentToolWords, toolsThatAlwaysAsk, toolsTheRoleMayNotAllow, unknownAgentTools } from './agent-prompt.ts'
import { projectRoleOf, roleMayUseRiskySettings } from './authz.ts'
import { labelRunEnded, lineChanged } from './label-starts/service.ts'
import { startOfRun } from './label-starts/store.ts'
import { settleRunNotes, type NotesChanged } from './notes.ts'
import { recommendedViewOf, SHIPPED_CATALOGUE, type RecommendedCatalogue } from './recommended-catalogue.ts'
import { automationState, effectivePermissions, isTimezone, loopGuardTrips, monthRoom, nextRunAs, nextRunTimeOf, permitsAction, riskyChanges, sameJson, scheduleProblem, startersWidened, startOfUtcDay, startOfUtcMonth } from './rules.ts'
import {
  automationMonthSpend,
  automationTypes,
  cancelActiveRuns,
  countAutomationRunsSince,
  countForCreate,
  countOrgRunsSince,
  deleteAutomation as deleteRow,
  documentOfProject,
  endRunRow,
  insertAutomation,
  insertRun,
  lastRuns,
  listAutomations,
  lockAutomationsWithRuns,
  peopleNames,
  phaseOfProject,
  firstUnwatchedFailure,
  projectAdmins,
  projectKeyOf,
  readAutomation,
  readOrgPause,
  repositoryOfProject,
  restReason,
  saveAutomation,
  skippedForLimitSince,
  specOfProject,
  themeOfProject,
  writeOrgPause,
  type AutomationChange,
  type AutomationRow,
  type OrgPauseRow,
  type PersonName,
  type RunEnd,
  type RunRow,
} from './store.ts'
import { enqueueSchedule } from './triggers/queue.ts'

/** What the service writes besides the tables, and the limits it applies. */
export interface AutomationsEnv {
  audit: AuditSink
  notifier: Notifier
  now(): number
  log: Logger
  /** AUTOMATION_PROJECT_MAX, AUTOMATION_ORG_RUNS_PER_HOUR, AUTOMATIONS_DISABLED and SAG-01's per-job cap. */
  /** `jobMaxCostUsd`, `cloudRunMaxCostUsd`: what one run may cost at most, of an agent job or answer and of a task in the cloud. */
  limits: { projectMax: number; orgRunsPerHour: number; disabled: boolean; jobMaxCostUsd: number; cloudRunMaxCostUsd: number }
  /** OPS-16's `specs.automations` for the organisation (false: runs are skipped `feature_disabled`). */
  featureEnabled(orgId: string): boolean
  /**
   * SYNC-1.2: another switch for the organisation, by key: a Recommended entry's own (`flag`), whose automations' runs
   * are skipped `feature_disabled` while it is off. Absent (unit tests): every switch is on.
   */
  flagEnabled?(key: string, orgId: string): boolean
  /**
   * SYNC-1.2: the specs limits, for the built-in skill copy Add gives a project made before the entry's skill shipped
   * (absent in unit tests: no copy is made).
   */
  specsLimits?: SpecsLimits
  /**
   * RPO-2.2: every path a push to a project's connection changed, by the host's comparison; null when the host cannot tell
   * them all, throws when it may answer later. Absent (unit tests): not known.
   */
  pushedPaths?(orgId: string, push: { projectId: string; connectionId: string; before: string; after: string }): Promise<readonly string[] | null>
  /** CWK-6: what the labels and comments of items are written with. Absent (unit tests): a label starts nothing. */
  workItems?: WorkItemsContext
  /** Step 13's metrics (none in unit tests). */
  metrics?: AutomationMetrics
  /** The request of a person's change (null for a trigger). */
  meta?: { requestId?: string | null; ip?: string | null; userAgent?: string | null }
}

/** SAG-04's metrics (step 13). No label carries an organisation, user or automation id. */
export interface AutomationMetrics {
  /** `automation_runs_total{trigger,action,status}`: runs that ended, by final status. */
  runs: Pick<Counter, 'inc'>
  /** `automation_skips_total{reason}`. */
  skips: Pick<Counter, 'inc'>
  /** `automation_label_starts_total{result}` (CWK-6): the labels that asked for a run, by `started` or why nothing started. */
  labelStarts?: Pick<Counter, 'inc'>
  /** `automation_scheduler_lag_seconds`: from a schedule's due time to its run. */
  schedulerLag: Pick<Histogram, 'observe'>
  /** `automation_webhook_requests_total{result}`: each send (2xx, 4xx, 5xx, timeout, refused, error). */
  webhookRequests: Pick<Counter, 'inc'>
}

const invalid = (path: string, message: string, more: Record<string, string | number> = {}) => new ApiError('validation_failed', undefined, { details: [{ path, message, ...more }] })

const iso = (d: Date | string): string => new Date(d).toISOString()

// ── checks of a create or an edit ───────────────────────────────────────────

/** `at` is the trigger's path in the body (`body.trigger`, or `body.triggers.<i>`). */
async function checkTrigger(tx: OrgTx, env: AutomationsEnv, projectId: string, trigger: AutomationTrigger, at: string): Promise<void> {
  switch (trigger.type) {
    case 'schedule': {
      const problem = scheduleProblem(trigger)
      if (problem) throw invalid(`${at}.${problem.path}`, problem.message)
      return
    }
    case 'once':
      if (new Date(trigger.runAt).getTime() <= env.now()) throw invalid(`${at}.runAt`, 'must be in the future')
      return
    case 'code_push':
      if (!(await repositoryOfProject(tx, projectId, trigger.repositoryId))) throw invalid(`${at}.repositoryId`, 'is not a repository connected to this project')
      return
    case 'work_item_created':
      if (trigger.specId && !(await specOfProject(tx, projectId, trigger.specId))) throw invalid(`${at}.specId`, 'is not a spec of this project')
      return
    case 'work_item_labeled': {
      if (trigger.specId && !(await specOfProject(tx, projectId, trigger.specId))) throw invalid(`${at}.specId`, 'is not a spec of this project')
      if (trigger.phaseId && !(await phaseOfProject(tx, projectId, trigger.phaseId))) throw invalid(`${at}.phaseId`, 'is not a phase of this project')
      for (const [i, userId] of (trigger.startedBy?.people ?? []).entries()) if (!(await projectRoleOf(tx, userId, projectId))) throw invalid(`${at}.startedBy.people.${i}`, 'is not a member of this project')
      return
    }
    case 'feedback_created':
      if (trigger.themeId && !(await themeOfProject(tx, projectId, trigger.themeId))) throw invalid(`${at}.themeId`, 'is not a feedback theme of this project')
      return
    default:
      return
  }
}

/**
 * AUTO-3: the triggers a create or an edit sends (`triggers`, or `trigger` for one), each checked; a time trigger an
 * edit leaves as it was is not checked again (a once time that has passed stays until the person changes it).
 */
async function checkTriggers(
  tx: OrgTx,
  env: AutomationsEnv,
  projectId: string,
  body: { trigger?: AutomationTrigger | undefined; triggers?: AutomationTrigger[] | undefined },
  before: readonly AutomationTrigger[] = [],
): Promise<AutomationTrigger[] | undefined> {
  const triggers = body.triggers ?? (body.trigger ? [body.trigger] : undefined)
  if (!triggers) return undefined
  const kept = new Set(before.map((t) => JSON.stringify(t)))
  for (const [i, t] of triggers.entries()) {
    if (kept.has(JSON.stringify(t))) continue
    await checkTrigger(tx, env, projectId, t, body.triggers ? `body.triggers.${i}` : 'body.trigger')
  }
  return triggers
}

/**
 * SYNC-5: the knowledge file an `agent_prompt` action checks against (`knowledgeFileId`), or Add of a Recommended entry
 * names: a file of the project, or of its organisation, not deleted, that the caller may read, while knowledge is on
 * for the organisation; else 400 at `path`.
 */
export async function checkKnowledgeFile(tx: OrgTx, env: Pick<AutomationsEnv, 'flagEnabled'>, callerId: string, projectId: string, fileId: string, path: string): Promise<void> {
  if (env.flagEnabled?.('specs.knowledge', tx.orgId) === false) throw invalid(path, 'cannot be used: knowledge is turned off for this organisation')
  if (!(await knowledgeFileReadable(tx, env, callerId, projectId, fileId, 'refuse'))) throw invalid(path, 'is not a knowledge file of this project or its organisation that you may read')
}

/**
 * SYNC-5: whether a person may read a knowledge file for an automation of a project: a file of the project or of its
 * organisation, not deleted, theirs to read, while knowledge is on for the organisation. A run checks it as the run-as
 * person when it starts. `whenUnchecked`: SRC-6.3, for a file whose source could not say just now who may open it.
 */
export async function knowledgeFileReadable(tx: OrgTx, env: Pick<AutomationsEnv, 'flagEnabled'>, userId: string, projectId: string, fileId: string, whenUnchecked: WhenUnchecked = 'leave_out'): Promise<boolean> {
  if (env.flagEnabled?.('specs.knowledge', tx.orgId) === false) return false
  if (!(await tx.readFilesAs({ userId }, () => filesInProject(tx, projectId, [fileId]))).has(fileId)) return false
  return mayOnKnowledgeFile(tx, userId, fileId, 'knowledge.read', whenUnchecked)
}

/**
 * An action's checks. `previous`: the action it replaces (an edit), whose knowledge file is not checked again when it
 * stays (another Editor may change the instructions of an automation whose file only its maker may read).
 */
async function checkAction(tx: OrgTx, env: Pick<AutomationsEnv, 'flagEnabled'>, callerId: string, projectId: string, action: AutomationAction, previous: AutomationAction | null = null): Promise<void> {
  if (action.type === 'agent_prompt') {
    const unknown = unknownAgentTools(action.tools)
    if (unknown.length > 0) throw invalid(`body.action.tools.${unknown[0]}`, 'is not a tool of the project agent')
    const asks = toolsThatAlwaysAsk(action.tools)
    if (asks.length > 0) throw invalid(`body.action.tools.${asks[0]}`, 'must be confirm or deny: a person approves each call of this tool')
    const before = previous?.type === 'agent_prompt' ? (previous.knowledgeFileId ?? null) : null
    if (action.knowledgeFileId && action.knowledgeFileId !== before) await checkKnowledgeFile(tx, env, callerId, projectId, action.knowledgeFileId, 'body.action.knowledgeFileId')
    return
  }
  if (action.type !== 'agent_job') return
  if (!agentJobKind(action.kind)?.automatable) {
    throw new ApiError('invalid_action', 'This agent job kind cannot be run by an automation.', { details: { path: 'body.action.kind', kind: action.kind } })
  }
  if (action.specId && !(await specOfProject(tx, projectId, action.specId))) throw invalid('body.action.specId', 'is not a spec of this project')
  if (action.documentId) {
    const doc = await documentOfProject(tx, projectId, action.documentId)
    if (!doc) throw invalid('body.action.documentId', 'is not a document of this project')
    if (action.specId && doc.specId !== action.specId) throw invalid('body.action.documentId', 'is not a document of that spec')
  }
}

/**
 * TST-6: an agent job works on a spec's document. What fires a schedule, a push, a file, a feedback item or a Tests
 * trigger names neither, so the job names its own spec, and a refine its document kind (`target`): otherwise every run
 * would fail (`agentJobInput` has nothing to fall back on). 400 `validation_failed` at the missing field.
 * AUTO-3: with several triggers, one of them is enough to need it (its runs name no spec either).
 */
export function checkJobFields(triggers: readonly AutomationTrigger[], action: AutomationAction): void {
  const missing = jobFieldsMissing(triggers, action)
  if (missing.includes('specId')) throw invalid('body.action.specId', 'is required: what fires a trigger names no spec')
  if (missing.includes('target')) throw invalid('body.action.target', 'is required: nothing else names the document')
}

/**
 * AUTO-1: an `agent_prompt` action may set a write tool to Allow only when everyone who would run it (the run-as person,
 * and a member asked to take it over) may make that write on the project; else 422 `invalid_action` naming the tool
 * and the person. Confirm and Deny are always accepted: a write the role does not allow is never made (the run's
 * tools set it to `deny`).
 */
async function checkAgentToolRights(tx: OrgTx, projectId: string, action: AutomationAction, people: ReadonlyArray<string | null>): Promise<void> {
  if (action.type !== 'agent_prompt') return
  for (const userId of new Set(people.filter((p): p is string => p !== null))) {
    const tool = toolsTheRoleMayNotAllow(action, await projectRoleOf(tx, userId, projectId))[0]
    if (!tool) continue
    const name = (await peopleNames(tx, [userId])).get(userId)?.name ?? 'The run-as person'
    throw new ApiError('invalid_action', `${name} may not ${agentToolWords(tool)} in this project, so ${tool} cannot be set to Allow.`, {
      details: { path: `body.action.tools.${tool}`, reason: 'run_as_not_allowed', tool, userId },
    })
  }
}

/** The most one run of `action` may cost: a task in the cloud has the organisation's limit for a run there, all else that of an agent job. */
async function mostOfARun(tx: OrgTx, env: AutomationsEnv, action: AutomationAction): Promise<{ usd: number; of: 'agent_job' | 'cloud_run' }> {
  if (action.type !== 'cloud_task') return { usd: env.limits.jobMaxCostUsd, of: 'agent_job' }
  return { usd: await agentLimit(tx, 'runUsd', env.limits.cloudRunMaxCostUsd), of: 'cloud_run' }
}

async function checkRestrictions(tx: OrgTx, env: AutomationsEnv, action: AutomationAction, r: AutomationRestrictions): Promise<void> {
  const most = await mostOfARun(tx, env, action)
  if (r.maxCostUsdPerRun > most.usd) throw invalid('body.restrictions.maxCostUsdPerRun', `must be at most ${most.usd} (the cost limit of ${most.of === 'cloud_run' ? 'one run in the cloud' : 'one agent job'})`, { max: most.usd, of: most.of })
  // LRN-1: a month that holds less than one run would start none
  if (r.maxCostUsdPerMonth !== undefined && r.maxCostUsdPerMonth < r.maxCostUsdPerRun) throw invalid('body.restrictions.maxCostUsdPerMonth', `must be at least ${r.maxCostUsdPerRun} (the cost limit of one run)`)
}

/** CWK-6: who may start with a label, and the limits of a day, belong to an automation that builds the items its label is put on. */
function checkLabelSettings(triggers: readonly AutomationTrigger[], action: AutomationAction, r: AutomationRestrictions): void {
  const at = (i: number) => (triggers.length > 1 ? `body.triggers.${i}` : 'body.trigger')
  if (!buildsLabeledItems({ triggers, action })) {
    const index = triggers.findIndex((t) => t.type === 'work_item_labeled' && t.startedBy !== undefined)
    if (index >= 0) throw invalid(`${at(index)}.startedBy`, 'is only for an automation that builds the item its label is put on')
    const limit = LABELED_ITEM_LIMITS.find((name) => r[name] !== undefined)
    if (limit) throw invalid(`body.restrictions.${limit}`, 'is only for an automation that builds the item its label is put on')
    return
  }
  for (const [i, t] of triggers.entries()) {
    const label = t.type === 'work_item_labeled' ? t.labels.findIndex((name) => labelWords(name) === labelWords(AGENT_WORKS_LABEL)) : -1
    if (label >= 0) throw invalid(`${at(i)}.labels.${label}`, 'is the label that an item has while the agent works on it')
  }
  if (r.maxCostUsdPerDay !== undefined && r.maxCostUsdPerDay < r.maxCostUsdPerRun) throw invalid('body.restrictions.maxCostUsdPerDay', `must be at least ${r.maxCostUsdPerRun} (the cost limit of one run)`)
  if (r.hours && !isTimezone(r.hours.timezone)) throw invalid('body.restrictions.hours.timezone', 'is not a known timezone')
}

/** A webhook whose host the restrictions do not name, or that is an address of a private network, could only be refused in each of its runs. */
function checkWebhookHost(action: AutomationAction, restrictions: AutomationRestrictions): void {
  const host = webhookHostNotAllowed(action, restrictions)
  if (host !== null) throw invalid('body.restrictions.webhookAllowedHosts', `must name the host of the webhook's address (${host})`)
  if (webhookHostUnnamed(action, restrictions)) throw invalid('body.restrictions.webhookAllowedHosts', "must name the host of the address in the webhook's secret")
  if (action.type !== 'webhook' || typeof action.url !== 'string') return
  const address = webhookHost(action.url)
  if (isIP(address) !== 0 && blockedRange(address) !== null) throw invalid('body.action.url', 'is an address inside a network that webhooks are never sent to')
}

/** LRN-4: 403 for whoever is neither Owner nor Admin of the project, for an automation that only they add and switch on, whatever its settings are. */
export async function refuseUnlessAdmin(tx: OrgTx, callerId: string, row: Pick<AutomationRow, 'projectId' | 'recommendedId'>): Promise<void> {
  if (!learnsSkills(row) || roleMayUseRiskySettings(await projectRoleOf(tx, callerId, row.projectId))) return
  throw new ApiError('forbidden', 'Only an Owner or an Admin of the project may switch this on: it learns from what everybody in the project said to the agents.', { details: { reason: 'admins_only' } })
}

/** 403 when the caller may not set the risky settings this change sets (step 13), or let more people start it with a label (CWK-6). */
async function checkRisky(tx: OrgTx, callerId: string, projectId: string, prev: Parameters<typeof riskyChanges>[0], next: Parameters<typeof riskyChanges>[1], widensStarters = false): Promise<void> {
  const changes: string[] = [...riskyChanges(prev, next), ...(widensStarters ? ['startedBy'] : [])]
  if (changes.length === 0) return
  if (roleMayUseRiskySettings(await projectRoleOf(tx, callerId, projectId))) return
  throw new ApiError('forbidden', 'Only an Admin or Owner of the project may set these: allow-all, pull requests, work item status, sources and webhooks, and who may start it with a label.', {
    details: { reason: 'risky_setting', settings: changes },
  })
}

/** A member asked to run an automation must have a role on the project. */
async function checkRunAsCandidate(tx: OrgTx, projectId: string, userId: string): Promise<void> {
  if (!(await projectRoleOf(tx, userId, projectId))) throw invalid('body.runAsUserId', 'is not a member of this project')
}

// ── audit and notices ─────────────────────────────────────────────────────────

type AuditAction =
  | 'automations.created'
  | 'automations.updated'
  | 'automations.deleted'
  | 'automations.enabled'
  | 'automations.disabled'
  | 'automations.paused_itself'
  | 'automations.run_requested'
  | 'automations.run_as_requested'
  | 'automations.run_as_accepted'
  | 'automations.paused'
  | 'automations.resumed'
  | 'automations.run_finished'
  | 'automations.recommended_updated'
  | 'automations.notes_changed'

export async function audit(
  tx: OrgTx,
  env: Pick<AutomationsEnv, 'audit' | 'meta'>,
  action: AuditAction,
  actor: { type: 'user'; id: string } | { type: 'system'; id: null },
  target: { type: 'automation' | 'automation_run' | 'organization'; id: string },
  details: Record<string, unknown>,
  /** The name of an automation that is deleted, for the history of its project. */
  name?: string,
): Promise<void> {
  await env.audit.record(
    {
      action,
      ...(name ? { feed: { name } } : {}),
      orgId: tx.orgId,
      actor,
      target,
      outcome: 'success',
      details: details as never,
      requestId: env.meta?.requestId ?? null,
      ip: env.meta?.ip ?? null,
      userAgent: env.meta?.userAgent ?? null,
    },
    tx,
  )
}

export const personActor = (userId: string) => ({ type: 'user' as const, id: userId })

async function requestRunAs(tx: OrgTx, env: AutomationsEnv, row: AutomationRow, callerId: string, request: { userId: string; reason: 'new_person' | 'wider_restrictions' }): Promise<void> {
  await audit(tx, env, 'automations.run_as_requested', personActor(callerId), { type: 'automation', id: row.id }, {
    project_id: row.projectId,
    requested_user_id: request.userId,
    reason: request.reason,
  })
  const projectKey = await projectKeyOf(tx, row.projectId)
  if (!projectKey) return
  const names = await peopleNames(tx, [callerId])
  await env.notifier.notify(tx, {
    type: 'automations.run_as_requested',
    orgId: tx.orgId,
    recipients: [request.userId],
    payload: {
      automationId: row.id,
      projectId: row.projectId,
      projectKey,
      automationName: row.name,
      requestedBy: callerId,
      requestedByName: names.get(callerId)?.name ?? null,
      reason: request.reason,
    },
    actorId: callerId,
    dedupeKey: `automation-run-as:${row.id}:${request.userId}:${row.updatedAt.getTime()}`,
  })
}

/** Who made it and whose rights it has, unless the project is closed to them: a notice would lead them to no page. */
async function theirPeople(tx: OrgTx, row: AutomationRow, people: ReadonlyArray<string | null> = [row.createdBy, row.runAsUserId]): Promise<string[]> {
  const theirs: string[] = []
  for (const id of new Set(people)) if (id && (await projectRoleOf(tx, id, row.projectId))) theirs.push(id)
  return theirs
}

/** The day `YYYY-MM-DD` of a moment, in UTC as the limits count. */
const utcDay = (at: Date): string => at.toISOString().slice(0, 10)

/**
 * QAL-1: a run that no person started did not do its work, and nobody looks at it: whoever made the automation and whoever it runs as are told
 * (the project's Admins and Owners when neither is there any more). Of failures the first of a row, and one a day at most for an automation that
 * fails now and then; of a limit the first time in a month. A thread that failed is told to the person it runs as already (`thread.failed`).
 */
async function tellOfRun(tx: OrgTx, env: AutomationsEnv, row: AutomationRow, run: RunRow, reason: 'failed' | 'month_limit' | 'day_limit'): Promise<void> {
  const projectKey = await projectKeyOf(tx, row.projectId)
  if (!projectKey) return
  const theirs = await theirPeople(tx, row)
  const told = run.errorCode === 'thread_failed' ? theirs.filter((id) => id !== row.runAsUserId) : theirs
  const recipients = theirs.length > 0 ? told : await projectAdmins(tx, row.projectId)
  if (recipients.length === 0) return
  const now = new Date(env.now())
  const again = reason === 'failed' ? null : reason === 'month_limit' ? startOfUtcMonth(now, 1) : new Date(startOfUtcDay(now).getTime() + 86_400_000)
  await env.notifier.notify(tx, {
    type: 'automations.needs_look',
    orgId: tx.orgId,
    recipients,
    payload: { automationId: row.id, projectId: row.projectId, projectKey, automationName: row.name, runId: run.id, reason, date: again && utcDay(again) },
    dedupeKey: `automation-${reason}:${row.id}:${reason === 'failed' ? utcDay(now) : utcDay(now).slice(0, 7)}`,
  })
}

/**
 * QAL-1: calls of a run wait for a person (actions/run.ts looks when the answer ends, and hourly): the person it runs as is told once for each
 * answer of the agent, and on the last day before the run is canceled so are the project's Admins and Owners, who may decide as well.
 */
export async function tellOfWaitingCalls(tx: OrgTx, env: AutomationsEnv, row: AutomationRow, run: RunRow, calls: ReadonlyArray<{ messageId: string; expiresAt: Date }>): Promise<void> {
  const first = Math.min(...calls.map((c) => c.expiresAt.getTime()))
  const projectKey = calls.length > 0 ? await projectKeyOf(tx, row.projectId) : null
  if (!projectKey) return
  const lastDay = first - env.now() <= LAST_DAY_MS
  const theirs = await theirPeople(tx, row, [row.runAsUserId])
  const recipients = lastDay || theirs.length === 0 ? [...new Set([...theirs, ...(await projectAdmins(tx, row.projectId))])] : theirs
  if (recipients.length === 0) return
  await env.notifier.notify(tx, {
    type: 'automations.run_waits',
    orgId: tx.orgId,
    recipients,
    payload: { automationId: row.id, projectId: row.projectId, projectKey, automationName: row.name, runId: run.id, kind: lastDay ? 'last_day' : 'first', count: calls.length, date: utcDay(new Date(first)) },
    dedupeKey: `automation-waits:${run.id}:${calls.at(-1)!.messageId}:${lastDay ? 'last_day' : 'first'}`,
  })
}

/** The last day before a waiting run is canceled. */
const LAST_DAY_MS = 86_400_000

/** Pause an automation by itself (its run-as person lost access or left, or five runs in a row failed or were refused) and tell the people who care. */
export async function pauseAutomation(tx: OrgTx, env: AutomationsEnv, row: AutomationRow, reason: AutomationPausedReason): Promise<AutomationRow> {
  if (row.pausedReason === reason) return row
  const saved = await saveAutomation(tx, row, { pausedReason: reason, nextRunAt: null, updatedAt: new Date(env.now()) })
  env.log.info('Automation paused', { event: 'automations.paused', automation_id: row.id, project_id: row.projectId, reason })
  await audit(tx, env, 'automations.paused_itself', { type: 'system', id: null }, { type: 'automation', id: row.id }, { project_id: row.projectId, reason })
  const projectKey = await projectKeyOf(tx, row.projectId)
  // one that a person turned off did nothing before either: nobody has to look at it
  if (!projectKey || !row.enabled) return saved
  // whoever's account is being deleted is told nothing
  const theirs = await theirPeople(tx, row, reason === 'run_as_left' ? [row.createdBy] : undefined)
  const recipients = [...new Set([...theirs, ...(await projectAdmins(tx, row.projectId))])].filter((id) => reason !== 'run_as_left' || id !== row.runAsUserId)
  if (recipients.length > 0) {
    await env.notifier.notify(tx, {
      type: 'automations.paused',
      orgId: tx.orgId,
      recipients,
      payload: { automationId: row.id, projectId: row.projectId, projectKey, automationName: row.name, reason },
      dedupeKey: `automation-paused:${row.id}:${reason}:${saved.updatedAt.getTime()}`,
    })
  }
  return saved
}

// ── views ────────────────────────────────────────────────────────────────────

export function orgPauseJson(pause: OrgPauseRow | null, names: Map<string, { name: string | null }>): z.input<typeof AutomationsPause> {
  if (!pause) return null
  return { pausedAt: iso(pause.pausedAt), pausedBy: pause.pausedBy ? { userId: pause.pausedBy, name: names.get(pause.pausedBy)?.name ?? null } : null }
}

export async function orgPauseView(tx: OrgTx): Promise<{ row: OrgPauseRow | null; json: z.input<typeof AutomationsPause> }> {
  const row = await readOrgPause(tx)
  return { row, json: orgPauseJson(row, await peopleNames(tx, [row?.pausedBy ?? null])) }
}

const runSummaryJson = (r: RunRow) => ({ id: r.id, status: r.status, skippedReason: r.skippedReason, createdAt: iso(r.createdAt), finishedAt: r.finishedAt ? iso(r.finishedAt) : null })

/** Automations of one project as the API shows them (with names, last runs and state; `catalogue` tells whether an update waits). */
export async function automationsJson(
  tx: OrgTx,
  rows: readonly AutomationRow[],
  orgPaused: boolean,
  catalogue: RecommendedCatalogue = SHIPPED_CATALOGUE,
): Promise<Array<z.input<typeof Automation>>> {
  const names = await peopleNames(tx, rows.flatMap((r) => [r.runAsUserId, r.pendingRunAsUserId, r.createdBy]))
  const last = await lastRuns(tx, rows.map((r) => r.id))
  const readOnly = rows[0] !== undefined && (await restReason(tx, rows[0].projectId)) === 'project_read_only'
  const person = (id: string | null) => (id ? { userId: id, name: names.get(id)?.name ?? null } : null)
  return rows.map((r) => {
    const lastRun = last.get(r.id)
    return {
      id: r.id,
      projectId: r.projectId,
      name: r.name,
      enabled: r.enabled,
      state: automationState(r, orgPaused, readOnly),
      pausedReason: r.pausedReason,
      trigger: r.trigger,
      triggers: r.triggers,
      action: r.action,
      restrictions: r.restrictions,
      acceptedRestrictions: r.acceptedRestrictions,
      runAs: r.runAsUserId ? { userId: r.runAsUserId, name: names.get(r.runAsUserId)?.name ?? null, acceptedAt: iso(r.runAsAcceptedAt) } : null,
      pendingRunAs: person(r.pendingRunAsUserId),
      nextRunAt: r.nextRunAt ? iso(r.nextRunAt) : null,
      lastRun: lastRun ? runSummaryJson(lastRun) : null,
      createdBy: person(r.createdBy),
      createdAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
      recommended: recommendedViewOf(r, catalogue),
    }
  })
}

export async function automationJson(tx: OrgTx, row: AutomationRow, orgPaused: boolean, catalogue: RecommendedCatalogue = SHIPPED_CATALOGUE): Promise<z.input<typeof Automation>> {
  const [one] = await automationsJson(tx, [row], orgPaused, catalogue)
  if (!one) throw new Error('automations: no view of the row')
  return one
}

export async function runJson(tx: OrgTx, run: RunRow): Promise<z.input<typeof AutomationRun>> {
  return (await runsJson(tx, [run]))[0]!
}

/** In the same order. The people of all of them are read at once. */
export async function runsJson(tx: OrgTx, runs: readonly RunRow[]): Promise<z.input<typeof AutomationRun>[]> {
  const names = await peopleNames(tx, runs.map((r) => r.requestedBy))
  return runs.map((r) => runView(r, names))
}

function runView(r: RunRow, names: ReadonlyMap<string, PersonName>): z.input<typeof AutomationRun> {
  const perms = 'runAsUserId' in r.effectivePermissions ? (r.effectivePermissions as AutomationEffectivePermissions) : null
  return {
    id: r.id,
    automationId: r.automationId,
    status: r.status,
    skippedReason: r.skippedReason,
    triggerSummary: r.triggerSummary,
    chainDepth: r.chainDepth,
    effectivePermissions: perms,
    agentJobId: r.agentJobId,
    threadRef: r.threadRef,
    webhookStatus: r.webhookStatus,
    costUsd: r.costUsd,
    errorCode: r.errorCode,
    requestedBy: r.requestedBy ? { userId: r.requestedBy, name: names.get(r.requestedBy)?.name ?? null } : null,
    test: r.test,
    createdAt: iso(r.createdAt),
    startedAt: r.startedAt ? iso(r.startedAt) : null,
    finishedAt: r.finishedAt ? iso(r.finishedAt) : null,
  }
}

export async function listProjectAutomations(tx: OrgTx, env: AutomationsEnv, projectId: string): Promise<{ rows: AutomationRow[]; orgPaused: boolean }> {
  const rows = await listAutomations(tx, projectId, Math.min(env.limits.projectMax, 1000))
  return { rows, orgPaused: (await readOrgPause(tx)) !== null }
}

// ── create and edit ──────────────────────────────────────────────────────────

/** 403 `feature_disabled` while the platform operator's switch is on (OPS-16's switch is the routes' gate). */
export function refuseWhileDisabled(env: AutomationsEnv): void {
  if (env.limits.disabled) throw new ApiError('feature_disabled', 'Automations are turned off on this platform for now.', { details: { flag: 'specs.automations' } })
}

type CreateInput = z.output<typeof CreateAutomationBody>
type UpdateInput = z.output<typeof UpdateAutomationBody>

/** AUTO-2: the Recommended entry an automation is added from, and its version. */
export interface RecommendedOrigin {
  entryId: string
  version: number
}

export async function createAutomation(
  tx: OrgTx,
  env: AutomationsEnv,
  callerId: string,
  projectId: string,
  body: CreateInput,
  from: RecommendedOrigin | null = null,
): Promise<AutomationRow> {
  refuseWhileDisabled(env)
  const count = await countForCreate(tx, projectId)
  if (count === null) throw new ApiError('not_found')
  if (count >= env.limits.projectMax) {
    throw new ApiError('limit_reached', `This project has as many automations as it may (${env.limits.projectMax}); delete one first.`, {
      details: { limit: 'automations_per_project', max: env.limits.projectMax },
    })
  }
  const triggers = await checkTriggers(tx, env, projectId, body)
  if (!triggers) throw invalid('body.triggers', 'needs either trigger or triggers')
  await checkAction(tx, env, callerId, projectId, body.action)
  checkJobFields(triggers, body.action)
  // a Recommended one proposes a cost limit that this organisation may have set lower for all its runs
  const most = from ? (await mostOfARun(tx, env, body.action)).usd : Infinity
  const restrictions = { ...body.restrictions, maxCostUsdPerRun: Math.min(body.restrictions.maxCostUsdPerRun, most) }
  await checkRestrictions(tx, env, body.action, restrictions)
  checkLabelSettings(triggers, body.action, restrictions)
  await checkRisky(tx, callerId, projectId, null, { action: body.action, restrictions })
  checkWebhookHost(body.action, restrictions)
  const asks = body.runAsUserId !== undefined && body.runAsUserId !== callerId ? body.runAsUserId : null
  if (asks) await checkRunAsCandidate(tx, projectId, asks)
  await checkAgentToolRights(tx, projectId, body.action, [callerId, asks])

  const now = new Date(env.now())
  const row = await insertAutomation(tx, {
    id: Bun.randomUUIDv7(),
    projectId,
    name: body.name,
    enabled: body.enabled,
    runAsUserId: callerId,
    runAsAcceptedAt: now,
    pendingRunAsUserId: asks,
    triggers,
    action: body.action,
    restrictions,
    acceptedRestrictions: restrictions,
    pausedReason: null,
    nextRunAt: body.enabled ? nextRunTimeOf(triggers, now) : null,
    createdBy: callerId,
    updatedBy: callerId,
    createdAt: now,
    updatedAt: now,
    recommendedId: from?.entryId ?? null,
    recommendedVersion: from?.version ?? null,
    // LRN-1: made on, the person who made it switched it on
    switchedBy: body.enabled ? callerId : null,
    switchedAt: body.enabled ? now : null,
  })
  await audit(tx, env, 'automations.created', personActor(callerId), { type: 'automation', id: row.id }, {
    project_id: projectId,
    trigger: row.trigger.type,
    ...(row.triggers.length > 1 ? { triggers: row.triggers.map((t) => t.type) } : {}),
    action: row.action.type,
    run_as_user_id: callerId,
    enabled: row.enabled,
    ...(from ? { recommended_id: from.entryId, recommended_version: from.version } : {}),
  })
  if (asks) await requestRunAs(tx, env, row, callerId, { userId: asks, reason: 'new_person' })
  await enqueueSchedule(tx, row)
  return row
}

export async function lockedAutomation(tx: OrgTx, id: string, opts: { goes?: boolean } = {}): Promise<AutomationRow> {
  const row = await readAutomation(tx, id, { forUpdate: true, ...opts })
  if (!row) throw new ApiError('not_found')
  return row
}

/** Run-as states that end when someone with access takes the automation over. */
const RUN_AS_PAUSES: ReadonlyArray<AutomationPausedReason> = ['run_as_no_access', 'run_as_left']

export async function updateAutomation(tx: OrgTx, env: AutomationsEnv, callerId: string, id: string, body: UpdateInput): Promise<AutomationRow> {
  const row = await lockedAutomation(tx, id)
  if (body.expectedUpdatedAt !== undefined && new Date(body.expectedUpdatedAt).getTime() !== row.updatedAt.getTime()) {
    throw new ApiError('version_conflict', 'Someone else changed this automation since you opened it; nothing was changed.', { details: { updatedAt: iso(row.updatedAt) } })
  }
  const fields: AutomationEditField[] = []
  const next = { name: row.name, triggers: row.triggers, action: row.action, restrictions: row.restrictions }
  if (body.name !== undefined && body.name !== row.name) {
    next.name = body.name
    fields.push('name')
  }
  const sent = body.triggers ?? (body.trigger !== undefined ? [body.trigger] : undefined)
  if (sent !== undefined && !sameJson(sent, row.triggers)) {
    next.triggers = (await checkTriggers(tx, env, row.projectId, body, row.triggers)) ?? row.triggers
    fields.push('trigger')
  }
  if (body.action !== undefined && !sameJson(body.action, row.action)) {
    await checkAction(tx, env, callerId, row.projectId, body.action, row.action)
    next.action = body.action
    fields.push('action')
  }
  if (body.restrictions !== undefined && !sameJson(body.restrictions, row.restrictions)) {
    next.restrictions = body.restrictions
    fields.push('restrictions')
  }
  if (fields.includes('restrictions') || next.action.type !== row.action.type) await checkRestrictions(tx, env, next.action, next.restrictions)
  if (fields.includes('trigger') || fields.includes('action')) checkJobFields(next.triggers, next.action)
  if (fields.some((f) => f === 'trigger' || f === 'action' || f === 'restrictions')) checkLabelSettings(next.triggers, next.action, next.restrictions)
  await checkRisky(tx, callerId, row.projectId, { action: row.action, restrictions: row.restrictions }, { action: next.action, restrictions: next.restrictions }, fields.includes('trigger') && startersWidened(row.triggers, next.triggers))
  if (fields.includes('action') || fields.includes('restrictions')) checkWebhookHost(next.action, next.restrictions)

  const runAsChange = body.runAsUserId !== undefined && (body.runAsUserId !== row.runAsUserId || row.pendingRunAsUserId !== null) ? body.runAsUserId : undefined
  if (runAsChange !== undefined && runAsChange !== callerId && runAsChange !== row.runAsUserId) await checkRunAsCandidate(tx, row.projectId, runAsChange)
  const outcome = nextRunAs(row, callerId, {
    ...(runAsChange !== undefined ? { runAsUserId: runAsChange } : {}),
    ...(fields.includes('restrictions') ? { restrictions: next.restrictions } : {}),
  })
  if (fields.includes('action') || runAsChange !== undefined) await checkAgentToolRights(tx, row.projectId, next.action, [outcome.runAsUserId, outcome.pendingRunAsUserId])
  // `runAs` is a field the editor changed; a wider-restrictions request it caused shows as `awaiting_take_over`
  const runAsChanged = outcome.runAsUserId !== row.runAsUserId || outcome.pendingRunAsUserId !== row.pendingRunAsUserId
  if (runAsChange !== undefined && runAsChanged) fields.push('runAs')
  if (fields.length === 0 && sameJson(outcome.acceptedRestrictions, row.acceptedRestrictions)) return row

  const now = new Date(env.now())
  const change: AutomationChange = {
    name: next.name,
    triggers: next.triggers,
    action: next.action,
    restrictions: outcome.restrictions,
    acceptedRestrictions: outcome.acceptedRestrictions,
    runAsUserId: outcome.runAsUserId,
    pendingRunAsUserId: outcome.pendingRunAsUserId,
    updatedBy: callerId,
    updatedAt: now,
  }
  if (outcome.tookOver) {
    change.runAsAcceptedAt = now
    if (row.pausedReason && RUN_AS_PAUSES.includes(row.pausedReason)) change.pausedReason = null
  }
  const pausedAfter = 'pausedReason' in change ? change.pausedReason : row.pausedReason
  if (fields.includes('trigger') || pausedAfter !== row.pausedReason) {
    change.nextRunAt = row.enabled && pausedAfter === null ? nextRunTimeOf(next.triggers, now) : null
  }
  const saved = await saveAutomation(tx, row, change)
  if (fields.length > 0) {
    await audit(tx, env, 'automations.updated', personActor(callerId), { type: 'automation', id: row.id }, {
      project_id: row.projectId,
      fields,
      awaiting_take_over: saved.pendingRunAsUserId !== null,
    })
  }
  if (outcome.tookOver && row.runAsUserId !== callerId) {
    await audit(tx, env, 'automations.run_as_accepted', personActor(callerId), { type: 'automation', id: row.id }, { project_id: row.projectId, previous_user_id: row.runAsUserId })
  }
  if (outcome.request) await requestRunAs(tx, env, saved, callerId, outcome.request)
  await enqueueSchedule(tx, saved)
  await lineChanged(tx, [row.id])
  return saved
}

export async function removeAutomation(tx: OrgTx, env: AutomationsEnv, callerId: string, id: string): Promise<void> {
  const row = await lockedAutomation(tx, id, { goes: true })
  // its runs go with it; the agent jobs and cloud runs they started are stopped
  for (const run of await cancelActiveRuns(tx, new Date(env.now()), { automationId: row.id })) {
    observeRunEnd(env, row, run)
    if (run.startedAt) await enqueueStop(tx, run)
    await labelRunEnded(tx, env, row, run)
  }
  if (!(await deleteRow(tx, row.id))) throw new ApiError('not_found')
  await audit(tx, env, 'automations.deleted', personActor(callerId), { type: 'automation', id: row.id }, { project_id: row.projectId }, row.name)
}

/**
 * Turn an automation on or off. Turning it on also ends an automatic pause: `failing` at once, a run-as pause only
 * when its run-as person has access to the project again (409 `conflict`, `run_as_no_access`, otherwise: someone must
 * take it over first). Nothing changes, and nothing is audited, when it already is as asked.
 */
export async function setEnabled(tx: OrgTx, env: AutomationsEnv, callerId: string, id: string, enabled: boolean): Promise<AutomationRow> {
  if (enabled) refuseWhileDisabled(env)
  const row = await lockedAutomation(tx, id)
  if (enabled) await refuseUnlessAdmin(tx, callerId, row)
  const now = new Date(env.now())
  if (!enabled) {
    if (!row.enabled) return row
    const saved = await saveAutomation(tx, row, { enabled: false, nextRunAt: null, updatedBy: callerId, updatedAt: now, switchedBy: callerId, switchedAt: now })
    await lineChanged(tx, [row.id])
    await audit(tx, env, 'automations.disabled', personActor(callerId), { type: 'automation', id: row.id }, { project_id: row.projectId })
    return saved
  }
  if (row.enabled && row.pausedReason === null) return row
  if (row.pausedReason && RUN_AS_PAUSES.includes(row.pausedReason)) {
    const access = row.runAsUserId ? await projectRoleOf(tx, row.runAsUserId, row.projectId) : null
    if (!access) {
      throw new ApiError('conflict', 'The person this automation runs as has no access to the project. Ask a member to take it over first.', { details: { reason: 'run_as_no_access' } })
    }
  }
  const saved = await saveAutomation(tx, row, { enabled: true, pausedReason: null, failureStreak: 0, nextRunAt: nextRunTimeOf(row.triggers, now), updatedBy: callerId, updatedAt: now, switchedBy: callerId, switchedAt: now })
  await audit(tx, env, 'automations.enabled', personActor(callerId), { type: 'automation', id: row.id }, { project_id: row.projectId, was_paused: row.pausedReason })
  await enqueueSchedule(tx, saved)
  await lineChanged(tx, [row.id])
  return saved
}

/**
 * Take over: the member asked to run the automation agrees, with the restrictions as they now are. `seen` is the `updatedAt` of the automation
 * that they read: 409 `version_conflict` when somebody changed it since, because it works with their rights from then on.
 */
export async function acceptRunAs(tx: OrgTx, env: AutomationsEnv, callerId: string, id: string, seen?: string): Promise<AutomationRow> {
  const row = await lockedAutomation(tx, id)
  // pressed once more after an answer that never came: it is theirs already
  if (row.pendingRunAsUserId === null && row.runAsUserId === callerId) return row
  if (row.pendingRunAsUserId !== callerId) {
    throw new ApiError('forbidden', 'Only the member this automation asks to run as may take it over.', { details: { reason: 'not_requested' } })
  }
  if (seen !== undefined && new Date(seen).getTime() !== row.updatedAt.getTime()) {
    throw new ApiError('version_conflict', 'Someone changed this automation since you read it; you have not taken it over.', { details: { updatedAt: iso(row.updatedAt) } })
  }
  await refuseReadOnly(tx, row.projectId)
  const now = new Date(env.now())
  const unpause = row.pausedReason !== null && RUN_AS_PAUSES.includes(row.pausedReason)
  const saved = await saveAutomation(tx, row, {
    runAsUserId: callerId,
    runAsAcceptedAt: now,
    pendingRunAsUserId: null,
    acceptedRestrictions: row.restrictions,
    ...(unpause ? { pausedReason: null, nextRunAt: row.enabled ? nextRunTimeOf(row.triggers, now) : null } : {}),
    updatedBy: callerId,
    updatedAt: now,
  })
  await audit(tx, env, 'automations.run_as_accepted', personActor(callerId), { type: 'automation', id: row.id }, { project_id: row.projectId, previous_user_id: row.runAsUserId })
  await enqueueSchedule(tx, saved)
  await lineChanged(tx, [row.id])
  return saved
}

// ── runs ─────────────────────────────────────────────────────────────────────

export interface RunTrigger {
  /** Ids and short codes of what fired the run (never content). */
  summary: Record<string, string | number | boolean | null>
  /** The chain depth of the work that fired it (0 for a person, a schedule or a push). */
  chainDepth: number
  /** The activity's `source_ref` (`automation:<id>` for work an automation did). */
  sourceRef?: string | null
  /** The person who pressed Run now. */
  requestedBy?: string | null
  /**
   * SYNC-1.1: the trigger found nothing for the action to do before the run began (a push to a `linkedFilesOnly` code
   * push trigger that changed no file a document links): the run is skipped with this reason, after the checks of
   * the switches, the pause and the run-as person, and before the limits (a skipped run counts towards none).
   */
  skip?: 'no_linked_documents' | null
  /** AUTO-3: a person's Test on a real record: not counted towards (nor stopped by) the automation's `maxRunsPerDay`. */
  test?: boolean
}

/** Refusals that count towards `failing` with failed runs (five in a row pause the automation). */
const REFUSALS: ReadonlyArray<AutomationSkipReason> = ['quota_exceeded', 'not_permitted', 'no_workspace']

/**
 * Begin a run of `row` (locked by the caller): `skipped` with the first reason that applies, else `queued` with the
 * effective permissions and its `automations.run` job. A run-as person without access pauses the automation
 * (`run_as_no_access`); a refusal counts towards `failing`.
 */
export async function startRun(tx: OrgTx, env: AutomationsEnv, row: AutomationRow, trigger: RunTrigger): Promise<{ run: RunRow; automation: AutomationRow }> {
  const now = new Date(env.now())
  const manual = Boolean(trigger.requestedBy)
  let automation = row
  let permissions: AutomationEffectivePermissions | Record<string, never> = {}
  let reason: AutomationSkipReason | null = null

  // SYNC-1.2: an automation added from a Recommended entry whose own switch is off (Detect code drift's) is skipped too
  const entryFlag = row.recommendedId ? entryOf(RECOMMENDED_AUTOMATIONS, row.recommendedId)?.flag : undefined
  if (env.limits.disabled || !env.featureEnabled(tx.orgId) || (entryFlag && env.flagEnabled?.(entryFlag, tx.orgId) === false)) reason = 'feature_disabled'
  else if (await readOrgPause(tx)) reason = 'org_paused'
  else if (!manual && !row.enabled) reason = 'automation_disabled'
  else if (row.pausedReason) reason = 'automation_paused'
  else if (loopGuardTrips(row.id, trigger)) reason = 'loop_guard'
  else if (!row.runAsUserId) reason = 'run_as_left'

  if (!reason && row.runAsUserId) {
    const role = await projectRoleOf(tx, row.runAsUserId, row.projectId)
    permissions = effectivePermissions(row.runAsUserId, role, row.acceptedRestrictions, row.action)
    if (!role) reason = 'run_as_no_access'
    else if (!permitsAction(permissions, row.action)) reason = 'not_permitted'
    else if (trigger.skip) reason = trigger.skip
    else if (!trigger.test && (await countAutomationRunsSince(tx, row.id, startOfUtcDay(now))) >= row.acceptedRestrictions.maxRunsPerDay) reason = 'daily_limit'
    else if ((await countOrgRunsSince(tx, new Date(now.getTime() - 3_600_000))) >= env.limits.orgRunsPerHour) reason = 'org_hourly_limit'
    else if (row.action.type !== 'webhook') {
      // LRN-1: what is left of the month, as the runs that go on may cost all they are allowed to; a Test costs money as well.
      // CWK-6: and of the day
      const { maxCostUsdPerMonth, maxCostUsdPerDay, maxCostUsdPerRun } = row.acceptedRestrictions
      const ofMonth = maxCostUsdPerMonth === undefined ? maxCostUsdPerRun : monthRoom(maxCostUsdPerMonth, await automationMonthSpend(tx, row.id, startOfUtcMonth(now)), maxCostUsdPerRun)
      const ofDay = maxCostUsdPerDay === undefined ? maxCostUsdPerRun : monthRoom(maxCostUsdPerDay, await automationMonthSpend(tx, row.id, startOfUtcDay(now)), maxCostUsdPerRun)
      if (ofMonth === null) reason = 'month_limit'
      else if (ofDay === null) reason = 'daily_limit'
      else if (maxCostUsdPerMonth !== undefined || maxCostUsdPerDay !== undefined) permissions = { ...permissions, maxCostUsd: Math.min(ofMonth, ofDay) }
    }
  }

  const run = await insertRun(tx, {
    id: Bun.randomUUIDv7(),
    automationId: row.id,
    triggerSummary: trigger.summary,
    chainDepth: trigger.chainDepth,
    effectivePermissions: permissions,
    status: reason ? 'skipped' : 'queued',
    skippedReason: reason,
    requestedBy: trigger.requestedBy ?? null,
    test: trigger.test ?? false,
    createdAt: now,
  })

  if (reason === 'run_as_no_access' || reason === 'run_as_left') {
    automation = await pauseAutomation(tx, env, automation, reason)
  } else if (reason && REFUSALS.includes(reason)) {
    automation = await noteRefusal(tx, env, automation, run)
  } else if ((reason === 'month_limit' || reason === 'daily_limit') && !manual && !trigger.test && !(await skippedForLimitSince(tx, run, reason, startOfUtcMonth(now)))) {
    await tellOfRun(tx, env, automation, run, reason === 'month_limit' ? 'month_limit' : 'day_limit')
  }

  if (reason) {
    await finishedAudit(tx, env, run)
    observeRunEnd(env, automation, run)
  } else {
    await enqueueRun(tx, run.id)
    env.log.info('Automation run queued', { event: 'automations.run_queued', automation_id: row.id, run_id: run.id, status: run.status })
  }
  return { run, automation }
}

/**
 * End a queued or running run (locked by the caller) as `end` says; null when it had ended already. A run-as person
 * without access pauses the automation; a failure or a refusal counts towards `failing`, a success resets the count.
 */
export async function endRun(tx: OrgTx, env: AutomationsEnv, run: Pick<RunRow, 'id' | 'automationId'>, end: RunEnd): Promise<{ run: RunRow; automation: AutomationRow | null } | null> {
  let automation = await readAutomation(tx, run.automationId, { forUpdate: true })
  const ended = await endRunRow(tx, run.id, end, new Date(env.now()))
  if (!ended) return null
  if (automation) {
    const reason = ended.skippedReason
    if (reason === 'run_as_no_access' || reason === 'run_as_left') {
      if (!automation.pausedReason) automation = await pauseAutomation(tx, env, automation, reason)
    } else if (ended.status === 'failed' || (reason && REFUSALS.includes(reason))) {
      automation = await noteRefusal(tx, env, automation, ended)
    } else if (ended.status === 'succeeded' && automation.failureStreak > 0) {
      automation = await saveAutomation(tx, automation, { failureStreak: 0 })
    }
    // LRN-3: what the run wants the next one to know, now that it ended well; under the automation's lock, so two runs lose nothing
    const notes = await settleRunNotes(tx, ended, new Date(env.now()))
    if (notes) await auditNotes(tx, env, { type: 'system', id: null }, automation, { ...notes, runId: ended.id })
  }
  await finishedAudit(tx, env, ended)
  if (automation) observeRunEnd(env, automation, ended)
  if (automation) await labelRunEnded(tx, env, automation, ended)
  return { run: ended, automation }
}

/** LRN-3: the `automations.notes_changed` row of a change of an automation's notes: how many came and went, never their words. */
export async function auditNotes(
  tx: OrgTx,
  env: Pick<AutomationsEnv, 'audit' | 'meta'>,
  actor: Parameters<typeof audit>[3],
  automation: Pick<AutomationRow, 'id' | 'projectId'>,
  change: NotesChanged & { runId?: string; restoredVersion?: number },
): Promise<void> {
  await audit(tx, env, 'automations.notes_changed', actor, { type: 'automation', id: automation.id }, {
    project_id: automation.projectId,
    version: change.version,
    added: change.added,
    removed: change.removed,
    ...(change.noRoom ? { no_room: change.noRoom } : {}),
    ...(change.keeps === undefined ? {} : { keeps: change.keeps }),
    ...(change.runId ? { run_id: change.runId } : {}),
    ...(change.restoredVersion === undefined ? {} : { restored_version: change.restoredVersion }),
  })
}

/** The `automations.run_finished` log line and the metrics of a run that ended (ids and codes only). */
export function observeRunEnd(env: AutomationsEnv, automation: Pick<AutomationRow, 'trigger' | 'action'>, run: RunRow): void {
  env.metrics?.runs.inc({ trigger: automation.trigger.type, action: automation.action.type, status: run.status })
  if (run.status === 'skipped' && run.skippedReason) env.metrics?.skips.inc({ reason: run.skippedReason })
  const from = (run.startedAt ?? run.createdAt).getTime()
  env.log.info(run.status === 'skipped' ? 'Automation run skipped' : 'Automation run finished', {
    event: 'automations.run_finished',
    automation_id: run.automationId,
    run_id: run.id,
    status: run.status,
    ...(run.skippedReason ? { skipped_reason: run.skippedReason } : {}),
    ...(run.errorCode ? { error_code: run.errorCode } : {}),
    duration_ms: Math.max(0, (run.finishedAt?.getTime() ?? from) - from),
  })
}

/** One more failure or refusal in a row: the first that nobody watched is told (QAL-1), the fifth pauses the automation `failing`. */
export async function noteRefusal(tx: OrgTx, env: AutomationsEnv, row: AutomationRow, run: RunRow): Promise<AutomationRow> {
  const streak = row.failureStreak + 1
  const saved = await saveAutomation(tx, row, { failureStreak: streak })
  if (streak >= AUTOMATION_LIMITS.failuresToPause) return pauseAutomation(tx, env, saved, 'failing')
  if (run.requestedBy || run.test || !(await firstUnwatchedFailure(tx, run, streak, REFUSALS))) return saved
  // CWK-6: as many runs of the organisation wait as may: a start with a label stays in its line, and `labelRunEnded` takes the failure back
  if (run.skippedReason === 'quota_exceeded' && (await startOfRun(tx, run.id))) return saved
  await tellOfRun(tx, env, saved, run, 'failed')
  return saved
}

/** The `automations.run_finished` row of a run that ended (actor `system`). */
export async function finishedAudit(tx: OrgTx, env: AutomationsEnv, run: RunRow): Promise<void> {
  if (run.status === 'queued' || run.status === 'running' || run.status === 'waiting') return
  await audit(tx, env, 'automations.run_finished', { type: 'system', id: null }, { type: 'automation_run', id: run.id }, {
    automationId: run.automationId,
    runId: run.id,
    status: run.status,
    skippedReason: run.skippedReason,
    errorCode: run.errorCode,
    costUsd: run.costUsd,
  })
}

/** Run now: a person starts a run at once (also of an automation that is turned off, but not of a paused one). */
export async function runNow(tx: OrgTx, env: AutomationsEnv, callerId: string, id: string): Promise<RunRow> {
  refuseWhileDisabled(env)
  const row = await lockedAutomation(tx, id)
  const { run } = await startRun(tx, env, row, { summary: { type: 'manual' }, chainDepth: 0, requestedBy: callerId })
  await audit(tx, env, 'automations.run_requested', personActor(callerId), { type: 'automation_run', id: run.id }, {
    project_id: row.projectId,
    automation_id: row.id,
    status: run.status,
    skipped_reason: run.skippedReason,
  })
  return run
}

// ── the organisation's pause ─────────────────────────────────────────────────

/**
 * Pause all automations of the organisation: new runs are skipped `org_paused` and the runs still going are canceled
 * (`org_paused`); their agent jobs are canceled through SAG-01 and their cloud runs stopped through HND-02 by the
 * `automations.stop` jobs, within seconds. Pausing again changes nothing (the first time and person stay).
 */
export async function pauseAll(tx: OrgTx, env: AutomationsEnv, callerId: string): Promise<{ pause: OrgPauseRow; canceled: RunRow[] }> {
  const current = await readOrgPause(tx, { forUpdate: true })
  if (current) return { pause: current, canceled: [] }
  const now = new Date(env.now())
  const pause = { pausedAt: now, pausedBy: callerId }
  await writeOrgPause(tx, pause)
  await lockAutomationsWithRuns(tx)
  const canceled = await cancelActiveRuns(tx, now, { errorCode: 'org_paused' })
  const types = await automationTypes(tx, [...new Set(canceled.map((r) => r.automationId))])
  for (const run of canceled) {
    await finishedAudit(tx, env, run)
    const of = types.get(run.automationId)
    if (of) observeRunEnd(env, of, run)
    // the agent jobs and cloud runs of the runs that had begun are stopped by the `automations.stop` jobs
    if (run.startedAt) await enqueueStop(tx, run)
    const row = of?.action.type === 'cloud_task' ? await readAutomation(tx, run.automationId, { forUpdate: true }) : null
    if (row) await labelRunEnded(tx, env, row, run)
  }
  await lineChanged(tx)
  await audit(tx, env, 'automations.paused', personActor(callerId), { type: 'organization', id: tx.orgId }, { canceled_runs: canceled.length })
  return { pause, canceled }
}

export async function resumeAll(tx: OrgTx, env: AutomationsEnv, callerId: string): Promise<void> {
  const current = await readOrgPause(tx, { forUpdate: true })
  if (!current) return
  await writeOrgPause(tx, null)
  await lineChanged(tx)
  await audit(tx, env, 'automations.resumed', personActor(callerId), { type: 'organization', id: tx.orgId }, {})
}
