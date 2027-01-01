/**
 * SAG-04's actions and the end of runs (steps 5 and 6). A queued run's `automations.run` job does its action:
 *
 * - `agent_job`: SAG-01's `createAgentJob` with `requestedBy` the run-as person, `source: 'automation'`, the automation's
 *   id and `maxCostUsd` the run's cost limit, in the transaction that marks the run `running`, so the job and the run
 *   commit together. Without a spec or document in the action, a document trigger's document (and its spec and kind)
 *   or a work item trigger's spec is used. SAG-01's limits apply (its day's cost, PLT-11's quota). `check_against_code`
 *   status proposals still wait for a person.
 * - `cloud_task`: HND-02's `startCloudTask` (its own transaction) with the work item of a work item trigger when the
 *   action says `useTriggerWorkItem` (else the prompt), `permissionMode` (`safe`: the thread's `chat` mode),
 *   `openPullRequest: mayOpenPullRequests`, `budgetUsd` the cost limit, `runAs`, `automationRunId` (so the cloud run is
 *   found again after a crash) and exactly `allowedSourceSlugs` as the session's sources.
 * - `webhook`: actions/webhook.ts, with the immediate retries, then `automations.webhook_retry` jobs.
 * - `agent_prompt` (AUTO-1): SAG-09's chat of the run-as person, marked as the automation's, in the transaction that marks
 *   the run `running` (`storeAgentTurn`), with the first message of agent-prompt.ts (the instructions, what fired the
 *   run as ids, the tools it may not call) and the run's cost limit; the turn goes to the runner once that committed.
 *   The run keeps the chat and its answer in `thread_ref` (`agentChatId`, `agentChatMessageId`) and ends with the answer:
 *   done succeeds with its cost, a stop cancels it, anything else fails it with the answer's code. The Specs MCP server
 *   applies the run's tools (`effective_permissions.agentTools`) to that turn's calls (mcp/agent-turn.ts).
 *   AUTO-1.2: an answer that ends done with calls kept for a person (Confirm tools, pending-calls.ts) leaves the run
 *   `waiting`, with its cost so far. The watchdog looks at it hourly and when its first call expires (7 days: the open
 *   calls expire and the run ends `canceled` / `approval_expired`), and at once when the last call was decided: then
 *   the run's chat gets its next turn with what happened to each call (`storeAgentContinuation`), as the run-as person,
 *   within what is left of the cost limit, and the run is `running` again until that answer ends (its cost is the sum
 *   of its answers'). While the person's own answer streams in the chat, the next turn waits for it.
 *
 * A refusal of SAG-01 or HND-02 ends the run (`refusalEnd`): `quota_exceeded` (and `rate_limited`) skips it with the
 * limit key as its code and counts towards `failing` (but where only the agent's other work holds the rest of the day's cost, the run
 * stays queued and tries again every minute for half an hour), `feature_disabled` and `run_as_no_access` skip it (the latter
 * pauses the automation), `forbidden` skips it `not_permitted`, an input the action cannot have fails it
 * `invalid_action`, anything else fails it with that code. Before acting, a queued run is skipped when the switches are
 * off, the organisation paused, the automation paused, or its run-as person no longer has access to the project.
 *
 * A run that waits (an agent job, a cloud run, a webhook retry) is looked at every 30 seconds by
 * `automations.run_watchdog`: it ends with its work (status and cost), is canceled when the organisation paused or a
 * switch is off (its work stopped by `automations.stop`), and ends `failed` / `lost` when its work cannot be found 5
 * minutes after it began (a webhook's: past its last retry). SAG-01's `specs.agent_job.finished` activity ends an
 * agent job's run at once (`onAgentJobFinished`).
 */
import type { OrgTx } from '@nexgile/db'
import { entryOf, RECOMMENDED_AUTOMATIONS } from '@nexgile/spec-model/automations/recommended'
import { readSkillFrontMatter, type SkillModelWord } from '@nexgile/spec-model/skills'
import { bodyOfMarkdown } from '@nexgile/spec-editor/front-matter'
import { AGENT_JOB_TARGETS, AUTOMATION_PERMISSION_MODES, AUTOMATION_SPEC_DOCUMENT_KINDS as SPEC_TARGETS, type AgentChatContext, type AgentJobTarget, type AgentPromptToolPolicy, type AutomationEffectivePermissions, type AutomationPermissionMode, type AutomationSkipReason } from '@nexgile/platform-client'
import type { StartCloudTaskInput } from '../../handoff/start-cloud-task.ts'
import { isFinal, readRun as readCloudRun, type RunRow as CloudRunRow } from '../../handoff/store.ts'
import { isApiError, type ApiError } from '../../http/errors.ts'
import type { SpecsActivityEntry } from '../../specs/activity.ts'
import { DAILY_COST_HELD } from '../../specs/agent-jobs/limits.ts'
import type { CreateAgentJobInput } from '../../specs/agent-jobs/service.ts'
import { readJob, type AgentJobRow } from '../../specs/agent-jobs/store.ts'
import { copyNames, shippedSkills } from '../../specs/builtin-skills.ts'
import { isArchived } from '../../specs/authz.ts'
import { projectRoleOf } from '../authz.ts'
import { endRun, knowledgeFileReadable, tellOfWaitingCalls, type AutomationsEnv } from '../service.ts'
import type { AgentChatTurnStart, AutomationTurnInput } from '../../specs/agent-chat/service.ts'
import { readMessage } from '../../specs/agent-chat/store.ts'
import { AGENT_FEEDBACK_WRITE_TOOLS, agentPromptMessage } from '../agent-prompt.ts'
import { beginLearning, learnsSkills, READING_SHARE, secondAnswer } from '../../specs/skill-learning/runs.ts'
import { recordUses } from '../../specs/skill-uses/record.ts'
import { keepsNotes, notesForRun } from '../notes.ts'
import { APPROVING_STALE_MS, closeOpenCalls, continuationMessage, failStaleApprovals, OPEN_CALL_STATUSES, runCalls, stillWaiting } from '../pending-calls.ts'
import {
  addStoppedCost,
  cloudRunOfRun,
  firedTrigger,
  lockRun,
  markRunStarted,
  markRunWaiting,
  noteWebhookStatus,
  otherRunGoes,
  peopleNames,
  projectKeyOf,
  readAutomation,
  readOrgPause,
  runOfAgentJob,
  type AutomationRow,
  type RunEnd,
  type RunRow,
} from '../store.ts'
import { FULL_DEPTH_FLAG } from '../../specs/full-depth.ts'
import { documentFacts, specDocumentKinds, steeringDocumentOf, workItemFacts } from '../triggers/store.ts'
import type { AutomationRunEnv } from './env.ts'
import { enqueueRunLater, enqueueStop, enqueueWatchdog, enqueueWebhookRetry, HELD_MAX_MS, IN_TURN_LOOK_EVERY_MS, WAITING_LOOK_EVERY_MS } from './queue.ts'
import {
  secretNames,
  sendWebhook,
  sendWebhookOnce,
  webhookAddress,
  WEBHOOK_DEFERRED_DELAYS_MS,
  WEBHOOK_RUN_MAX_MS,
  webhookRequest,
  type WebhookAction,
  type WebhookRequest,
  type WebhookSend,
} from './webhook.ts'
import { eventWords } from './event-words.ts'

/** A run whose agent job or cloud run cannot be found this long after it began ends `lost`. */
export const LOST_AFTER_MS = 5 * 60_000

/** Why no run of the organisation may go on now: the operator switch or OPS-16's `specs.automations`, or the organisation's pause. */
export async function stopReason(tx: OrgTx, env: AutomationsEnv): Promise<'feature_disabled' | 'org_paused' | null> {
  if (env.limits.disabled || !env.featureEnabled(tx.orgId)) return 'feature_disabled'
  if (await readOrgPause(tx)) return 'org_paused'
  return null
}

/** Why a run that began may not go on now: what stops all of them, or its project was archived, whose automations do nothing until a restore. */
async function endReason(tx: OrgTx, env: AutomationsEnv, automation: Pick<AutomationRow, 'projectId'>): Promise<'feature_disabled' | 'org_paused' | 'project_archived' | null> {
  return (await stopReason(tx, env)) ?? ((await isArchived(tx, automation.projectId)) ? 'project_archived' : null)
}

/** The effective permissions a run was queued with (null for a run skipped before they were worked out). */
const permissionsOf = (run: RunRow): AutomationEffectivePermissions | null =>
  'runAsUserId' in run.effectivePermissions && run.effectivePermissions.runAsUserId ? (run.effectivePermissions as AutomationEffectivePermissions) : null

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)

/** How a refusal of SAG-01's `createAgentJob` or HND-02's `startCloudTask` ends a run. Pure. */
export function refusalEnd(err: Pick<ApiError, 'code' | 'details'>): RunEnd {
  const details = err.details as { limitKey?: unknown; held?: unknown } | undefined
  // "held": the day has room again when other work of the agent has ended, which is not what "today's limit is reached" says
  const limitKey = details?.held === true ? DAILY_COST_HELD : str(details?.limitKey)
  const skipped = (skippedReason: AutomationSkipReason, errorCode: string | null = null): RunEnd => ({ status: 'skipped', skippedReason, errorCode })
  switch (err.code) {
    case 'quota_exceeded':
    case 'rate_limited':
      return skipped('quota_exceeded', limitKey ? limitKey.slice(0, 64) : null)
    case 'feature_disabled':
      return skipped('feature_disabled')
    // the person may work on the project (that was checked before the action): it is a workspace they lack, which is no
    // reason to pause the automation at once and to tell its people that somebody lost access
    case 'run_as_no_access':
      return skipped('no_workspace')
    case 'forbidden':
      return skipped('not_permitted')
    case 'validation_failed':
    case 'invalid_action':
    case 'not_found':
      return { status: 'failed', errorCode: 'invalid_action' }
    case 'conflict':
      return { status: 'failed', errorCode: (err.details as { reason?: unknown } | undefined)?.reason === 'repository_archived' ? 'repository_archived' : err.code }
    default:
      return { status: 'failed', errorCode: err.code }
  }
}

/** How a run ends with its agent job (status and cost). Pure. */
export function agentJobEnd(job: Pick<AgentJobRow, 'status' | 'errorCode' | 'costUsd'>): RunEnd {
  if (job.status === 'succeeded') return { status: 'succeeded', costUsd: job.costUsd }
  if (job.status === 'canceled') return { status: 'canceled', errorCode: job.errorCode, costUsd: job.costUsd }
  return { status: 'failed', errorCode: job.errorCode ?? job.status, costUsd: job.costUsd }
}

/** How a run ends with its cloud run: finished succeeds, a stop cancels it (at the budget it failed). Pure. */
export function cloudRunEnd(cr: Pick<CloudRunRow, 'status' | 'errorCode' | 'spentUsd'>): RunEnd {
  if (cr.status === 'finished') return { status: 'succeeded', costUsd: cr.spentUsd }
  if (cr.status === 'stopped' && cr.errorCode !== 'budget_reached') return { status: 'canceled', errorCode: cr.errorCode, costUsd: cr.spentUsd }
  return { status: 'failed', errorCode: cr.errorCode ?? cr.status, costUsd: cr.spentUsd }
}

function logStarted(env: AutomationsEnv, run: RunRow, automation: AutomationRow): void {
  env.log.info('Automation run started', { event: 'automations.run_started', automation_id: automation.id, run_id: run.id, action: automation.action.type })
}

/** Cancel a run that was going (the organisation paused, a switch is off, its project was archived); its work is stopped by `automations.stop`. */
async function cancelRun(tx: OrgTx, env: AutomationsEnv, run: RunRow, reason: 'feature_disabled' | 'org_paused' | 'project_archived'): Promise<void> {
  const ended = await endRun(tx, env, run, { status: 'canceled', errorCode: reason })
  if (ended && run.startedAt) await enqueueStop(tx, ended.run)
}

// ── the agent job and the cloud task ──────────────────────────────────────────

/** What a job works on: a spec's document with its kind, a spec, or a steering document of the project. */
interface JobWork {
  specId?: string
  documentId?: string
  target?: AgentJobTarget
}

/** A document as a job's work: a spec's Markdown document, or one of the steering documents a job can refine. */
async function documentWork(tx: OrgTx, documentId: string): Promise<JobWork> {
  const facts = await documentFacts(tx, documentId)
  if (facts?.specId && (SPEC_TARGETS as readonly string[]).includes(facts.kind)) return { specId: facts.specId, documentId, target: facts.kind as AgentJobTarget }
  const steering = facts?.kind === 'steering' ? AGENT_JOB_TARGETS.find((t) => t === `steering-${facts.name}`) : undefined
  return steering ? { documentId, target: steering } : {}
}

/** What fired the run, as a job's work: its document, the new spec (its first document of the trigger's kinds) or the work item's spec. */
async function firedWork(tx: OrgTx, automation: AutomationRow, run: RunRow): Promise<JobWork> {
  const s = run.triggerSummary
  const doc = str(s.documentId) ?? (s.objectType === 'spec_document' ? str(s.objectId) : null)
  if (doc) return documentWork(tx, doc)
  const id = str(s.objectId)
  if (id && s.objectType === 'spec') {
    const fired = firedTrigger(automation, run)
    const wanted = fired.type === 'document_created' && fired.kinds?.length ? (fired.kinds as readonly string[]) : SPEC_TARGETS
    const has = await specDocumentKinds(tx, id)
    const target = SPEC_TARGETS.find((k) => has.includes(k) && wanted.includes(k))
    return { specId: id, ...(target ? { target } : {}) }
  }
  const specId = id && s.objectType === 'work_item' ? (await workItemFacts(tx, id))?.specId : null
  return specId ? { specId } : {}
}

/**
 * SAG-01's input of a run: what the action names, else the trigger's document (its spec and kind), new spec or work
 * item's spec. Refine takes the kind of document, the document and the instruction; the other kinds an automation may
 * run (SAG-08) work on a whole spec and refuse anything but it. A Refine of another document of the spec than the one
 * that fired it (its requirements were edited, its design is refined) names the kind alone; a steering document is the
 * project's, found by its name.
 */
export async function agentJobInput(tx: OrgTx, automation: AutomationRow, run: RunRow, p: AutomationEffectivePermissions): Promise<CreateAgentJobInput> {
  const a = automation.action
  if (a.type !== 'agent_job' || !p.runAsUserId) throw new Error('automations: not an agent job run')
  const base = { projectId: automation.projectId, kind: a.kind, requestedBy: p.runAsUserId, source: 'automation' as const, automationId: automation.id, maxCostUsd: p.maxCostUsd, model: a.model ?? ('recommended' as const) }
  const work: JobWork = a.documentId ? await documentWork(tx, a.documentId) : a.specId ? { specId: a.specId } : await firedWork(tx, automation, run)
  const specId = a.specId ?? work.specId
  if (a.kind !== 'refine') return { ...base, ...(specId ? { specId } : {}) }
  // with nothing to work on (Run now of a document trigger) the job is refused as having no document
  const target = a.target ?? work.target ?? 'requirements'
  const instruction = a.instruction ? { instruction: a.instruction } : {}
  if (target?.startsWith('steering-')) {
    const documentId = work.target === target ? work.documentId : await steeringDocumentOf(tx, automation.projectId, target.slice('steering-'.length))
    return { ...base, target, ...(documentId ? { documentId } : {}), ...instruction }
  }
  const documentId = work.target === target ? work.documentId : a.documentId
  return { ...base, ...(target ? { target } : {}), ...(specId ? { specId } : {}), ...(documentId ? { documentId } : {}), ...instruction }
}

/** HND-02's input of a run. Pure. */
export function cloudTaskInput(orgId: string, automation: AutomationRow, run: RunRow, p: AutomationEffectivePermissions): StartCloudTaskInput {
  const a = automation.action
  if (a.type !== 'cloud_task' || !p.runAsUserId) throw new Error('automations: not a cloud task run')
  const item = a.useTriggerWorkItem && run.triggerSummary.objectType === 'work_item' ? str(run.triggerSummary.objectId) : null
  return {
    orgId,
    projectId: automation.projectId,
    ...(item ? { workItemId: item } : { prompt: a.prompt }),
    permissionMode: (AUTOMATION_PERMISSION_MODES as readonly string[]).includes(p.cloudTaskPermissionMode) ? (p.cloudTaskPermissionMode as AutomationPermissionMode) : 'safe',
    openPullRequest: p.mayOpenPullRequests,
    budgetUsd: p.maxCostUsd,
    runAs: p.runAsUserId,
    automationRunId: run.id,
    enabledSourceSlugs: [...p.allowedSourceSlugs],
    ...(a.model ? { model: a.model } : {}),
    ...(item && str(run.triggerSummary.labelStartId) ? { byLabel: true } : {}),
  }
}

/** The document a run's trigger names (a document trigger's, or an activity on a document), or null. Pure. */
export function triggerDocumentOf(summary: RunRow['triggerSummary']): string | null {
  return str(summary.documentId) ?? (summary.objectType === 'spec_document' ? str(summary.objectId) : null)
}

/**
 * What an `agent_prompt` run's chat is about (AGT-1's context): the trigger's document, work item, feedback item,
 * knowledge file or bug; null for a schedule, a push or Run now. Pure.
 */
export function triggerContextOf(summary: RunRow['triggerSummary']): AgentChatContext | null {
  const documentId = triggerDocumentOf(summary)
  if (documentId) return { kind: 'document', documentId }
  const id = str(summary.objectId)
  if (!id) return null
  if (summary.objectType === 'work_item') return { kind: 'workItem', itemId: id }
  if (summary.objectType === 'feedback_item') return { kind: 'feedbackItem', itemId: id }
  if (summary.objectType === 'knowledge_file') return { kind: 'knowledgeFile', fileId: id }
  // no tool of the agent reads a bug: this is how it learns what the bug says (a test case it reads with get_test_case)
  if (summary.objectType === 'test_bug') return { kind: 'testBug', bugId: id }
  return null
}

/**
 * AUTO-2: the project's live skill of a name, for a run's first message: its text without front matter (null: the
 * project has no live skill of that name: it was deleted since the automation was saved). A skill that has another name now
 * is found by the one it had (`former-names.ts`), so its automations go on with it. A built-in skill a team
 * deleted and added back is found too: the deleted copy keeps its name for 30 days, so the new copy is `decision-log-2`
 * while the automation still names `decision-log`. The project's own skill of exactly that name comes first.
 */
export async function projectSkillNamed(tx: OrgTx, projectId: string, name: string): Promise<{ id: string; body: string; model?: SkillModelWord } | null> {
  const source = shippedSkills().find((s) => s.name === name)?.source ?? null
  const [doc] = await tx.named('automations.skill_text')<{ id: string; markdown: string }>`
    select id, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and deleted_at is null
      and (name = ${name} or ${name} = any(former_names) or (skill_source = ${source}::text and (array[name] || former_names) && ${`{${copyNames(name).join(',')}}`}::text[]))
    order by (name = ${name}) desc, (${name} = any(former_names)) desc
    limit 1`
  if (!doc) return null
  const { model } = readSkillFrontMatter(doc.markdown)
  return { id: doc.id, body: bodyOfMarkdown(doc.markdown), ...(model ? { model } : {}) }
}

/** The text alone. */
export const projectSkillBody = async (tx: OrgTx, projectId: string, name: string): Promise<string | null> => (await projectSkillNamed(tx, projectId, name))?.body ?? null

/**
 * The tools a run's first message names, from its effective permissions: FB-3's feedback writes are left out while the
 * kill switch `specs.feedback_agent` is off for the organisation (its MCP tools are not listed then either). Pure.
 */
export function runAgentTools(tools: Readonly<Record<string, AgentPromptToolPolicy>>, feedbackAgent: boolean): Record<string, AgentPromptToolPolicy> {
  return Object.fromEntries(Object.entries(tools).filter(([tool]) => feedbackAgent || !AGENT_FEEDBACK_WRITE_TOOLS.includes(tool)))
}

/** LRN-3: whether a run may leave notes: not a Test, and not while the agent's writes are off for the organisation. */
const mayNote = (env: Pick<AutomationsEnv, 'flagEnabled'>, run: Pick<RunRow, 'orgId' | 'test'>): boolean => !run.test && env.flagEnabled?.('specs.agent_writes', run.orgId) !== false

/** The chat turn of an `agent_prompt` run: its first message, the run-as person, the document and the cost limit. */
async function agentTurnInput(tx: OrgTx, env: AutomationsEnv, automation: AutomationRow, run: RunRow, p: AutomationEffectivePermissions): Promise<{ input: AutomationTurnInput; skillId: string | null }> {
  const a = automation.action
  if (a.type !== 'agent_prompt' || !p.runAsUserId) throw new Error('automations: not an agent prompt run')
  const runAs = p.runAsUserId
  const names = await peopleNames(tx, [runAs])
  const skill = a.skill ? await projectSkillNamed(tx, automation.projectId, a.skill) : null
  const text = agentPromptMessage({
    automationName: automation.name,
    runAsName: names.get(runAs)?.name ?? null,
    projectKey: (await projectKeyOf(tx, automation.projectId)) ?? '',
    instructions: a.instructions,
    triggerSummary: run.triggerSummary,
    tools: runAgentTools(p.agentTools ?? {}, env.flagEnabled?.('specs.feedback_agent', tx.orgId) !== false),
    skill: a.skill ? { name: a.skill, body: skill?.body ?? null } : null,
    notes: await notesForRun(tx, automation.id, mayNote(env, run)),
    waiting: run.test ? [] : await stillWaiting(tx, run),
    knowledgeFile: a.knowledgeFileId ? { id: a.knowledgeFileId, readable: await knowledgeFileReadable(tx, env, runAs, automation.projectId, a.knowledgeFileId) } : null,
  })
  const input = {
    projectId: automation.projectId,
    userId: runAs,
    automationId: automation.id,
    automationName: automation.name,
    runId: run.id,
    text,
    context: triggerContextOf(run.triggerSummary),
    // LRN-4: its second answer needs something too
    maxCostUsd: learnsSkills(automation) ? Math.round(p.maxCostUsd * READING_SHARE * 10_000) / 10_000 : p.maxCostUsd,
    model: {
      word: a.model ?? skill?.model ?? ('recommended' as const),
      work: automation.recommendedId !== null && entryOf(RECOMMENDED_AUTOMATIONS, automation.recommendedId)?.model === 'quick' ? ('sort' as const) : ('other' as const),
    },
  }
  return { input, skillId: skill?.id ?? null }
}

/** How a run ends with its chat's answer (null while it streams). Pure. */
export function agentTurnEnd(answer: { status: string; errorCode: string | null; costUsd: number | null } | null): RunEnd | null {
  if (!answer) return { status: 'failed', errorCode: 'lost' }
  if (answer.status === 'streaming') return null
  if (answer.status === 'done') return { status: 'succeeded', costUsd: answer.costUsd }
  if (answer.status === 'canceled') return { status: 'canceled', errorCode: answer.errorCode, costUsd: answer.costUsd }
  return { status: 'failed', errorCode: answer.errorCode ?? 'turn_failed', costUsd: answer.costUsd }
}

/** The answer an `agent_prompt` run waits for (its `thread_ref`), or null. */
export const agentChatMessageOf = (run: Pick<RunRow, 'threadRef'>): string | null => str(run.threadRef?.agentChatMessageId)

/** AUTO-1.2: a run's cost so far plus its last answer's (null when neither has one). Pure. */
export function addCost(sofar: number | null, more: number | null | undefined): number | null {
  if (sofar === null && (more === null || more === undefined)) return null
  return Math.round(((sofar ?? 0) + (more ?? 0)) * 10_000) / 10_000
}

/** AUTO-1.2: how a refusal of the run's next turn ends a run that began (a skip becomes a failure with its code). Pure. */
export function continuationRefusalEnd(err: Pick<ApiError, 'code' | 'details'>): RunEnd {
  const end = refusalEnd(err)
  if (end.status !== 'skipped') return end
  return { status: 'failed', errorCode: end.errorCode ?? end.skippedReason ?? err.code }
}

// ── the run job ───────────────────────────────────────────────────────────────

type Claim =
  | { kind: 'done' }
  | { kind: 'cloud'; run: RunRow; automation: AutomationRow }
  | { kind: 'webhook'; run: RunRow; automation: AutomationRow; url: string; req: WebhookRequest }
  | { kind: 'chat'; turn: AgentChatTurnStart }

const DONE: Claim = { kind: 'done' }

/** A webhook run's request, with its secrets read now; a missing secret fails the run. */
async function webhookClaim(tx: OrgTx, env: AutomationRunEnv, run: RunRow, automation: AutomationRow): Promise<Claim> {
  const action = automation.action as WebhookAction
  const secrets = await env.actions.resolveSecrets(tx, secretNames(action))
  const words = await eventWords(tx, env.actions.publicUrl, { id: run.id, projectId: automation.projectId, summary: run.triggerSummary })
  const req = webhookRequest(action, { automationId: automation.id, runId: run.id, projectId: automation.projectId }, run.triggerSummary, secrets, words)
  const url = webhookAddress(action, secrets)
  if ('missingSecret' in req || url === null) {
    await endRun(tx, env, run, { status: 'failed', errorCode: 'webhook_secret_missing' })
    return DONE
  }
  return { kind: 'webhook', run, automation, url, req }
}

/**
 * SWI-2: **Sort new feedback** takes one message after the other, so that each run sees the theme that the run before it proposed. Three
 * messages of one minute about one problem became three themes otherwise. A run that has waited for `HELD_MAX_MS` begins beside the others.
 */
async function sortsBefore(tx: OrgTx, env: AutomationsEnv, run: RunRow, automation: AutomationRow, nowMs: number): Promise<boolean> {
  if (automation.recommendedId !== 'triage-feedback' || run.triggerSummary.objectType !== 'feedback_item') return false
  if (env.flagEnabled?.(FULL_DEPTH_FLAG, tx.orgId) !== true || nowMs - run.createdAt.getTime() >= HELD_MAX_MS) return false
  return otherRunGoes(tx, automation.id, run.id)
}

async function claimRun(tx: OrgTx, env: AutomationRunEnv, runId: string, attempt: number): Promise<Claim> {
  const run = await lockRun(tx, runId)
  const automation = run ? await readAutomation(tx, run.automationId, { forUpdate: true }) : null
  if (!run || !automation) return DONE
  if (run.status === 'running' && attempt > 1) {
    // an earlier attempt failed after the run began: carry on where it stopped
    if (automation.action.type === 'cloud_task' && !run.threadRef) return { kind: 'cloud', run, automation }
    if (automation.action.type === 'webhook' && run.webhookStatus === null) return webhookClaim(tx, env, run, automation)
    return DONE
  }
  if (run.status !== 'queued') return DONE
  const p = permissionsOf(run)
  let reason: AutomationSkipReason | null = await stopReason(tx, env)
  // not "its person lost access", which pauses the automation: after a restore it goes on
  if (!reason && (await isArchived(tx, automation.projectId))) {
    await cancelRun(tx, env, run, 'project_archived')
    return DONE
  }
  if (!reason && automation.pausedReason) reason = 'automation_paused'
  if (!reason && (!p || !(await projectRoleOf(tx, p.runAsUserId as string, automation.projectId)))) reason = 'run_as_no_access'
  if (reason || !p) {
    await endRun(tx, env, run, { status: 'skipped', skippedReason: reason ?? 'run_as_no_access' })
    return DONE
  }
  const now = env.now()
  if (await sortsBefore(tx, env, run, automation, now)) {
    await enqueueRunLater(tx, run.id, now, IN_TURN_LOOK_EVERY_MS)
    return DONE
  }
  if (automation.action.type === 'agent_job') {
    // a refusal throws: the transaction rolls back and the run job records it (`refused`)
    const job = await env.actions.createAgentJob(tx, await agentJobInput(tx, automation, run, p))
    const started = await markRunStarted(tx, run.id, new Date(now), { agentJobId: job.id })
    await enqueueWatchdog(tx, run.id, now)
    logStarted(env, started, automation)
    return DONE
  }
  if (automation.action.type === 'agent_prompt') {
    // LRN-4: what it may read is chosen here, and a night with nothing to learn asks no model
    const nothing = learnsSkills(automation) ? await beginLearning(tx, run, automation, new Date(now)) : null
    if (nothing) {
      await endRun(tx, env, run, { status: 'skipped', skippedReason: nothing })
      return DONE
    }
    // a refusal throws: the transaction rolls back and the run job records it (`refused`)
    const { input, skillId } = await agentTurnInput(tx, env, automation, run, p)
    const turn = await env.actions.storeAgentTurn(tx, input)
    if (skillId) await recordUses(tx, { projectId: automation.projectId, way: 'automation', useId: turn.messageId, automationId: automation.id, at: new Date(now) }, [skillId])
    const started = await markRunStarted(tx, run.id, new Date(now), { threadRef: { agentChatId: turn.chatId, agentChatMessageId: turn.messageId } })
    await enqueueWatchdog(tx, run.id, now)
    logStarted(env, started, automation)
    return { kind: 'chat', turn }
  }
  const started = await markRunStarted(tx, run.id, new Date(now))
  logStarted(env, started, automation)
  if (automation.action.type === 'cloud_task') {
    await enqueueWatchdog(tx, run.id, now)
    return { kind: 'cloud', run: started, automation }
  }
  return webhookClaim(tx, env, started, automation)
}

/** Ends a run as a refusal says (the run is still queued, or running for a cloud task that was refused), or lets it wait for others. */
async function recordRefusal(env: AutomationRunEnv, orgId: string, runId: string, err: ApiError): Promise<void> {
  const end = refusalEnd(err)
  const waits = await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await lockRun(tx, runId)
      if (run?.status === 'queued' && end.errorCode === DAILY_COST_HELD && env.now() - run.createdAt.getTime() < HELD_MAX_MS) {
        await enqueueRunLater(tx, run.id, env.now())
        return true
      }
      if (run && (run.status === 'queued' || run.status === 'running')) await endRun(tx, env, run, end)
      return false
    },
    { name: 'automations.run_refused' },
  )
  if (waits) return env.log.info('Automation run waits for the rest of the day\'s agent cost', { event: 'automations.run_held', run_id: runId })
  env.log.info('Automation action refused', { event: 'automations.action_refused', run_id: runId, code: err.code, status: end.status })
}

async function startCloud(env: AutomationRunEnv, orgId: string, c: Extract<Claim, { kind: 'cloud' }>): Promise<string> {
  let cloudRunId = await env.db.withOrg(orgId, (tx) => cloudRunOfRun(tx, c.run.id), { name: 'automations.cloud_run_of_run' })
  if (!cloudRunId) {
    const p = permissionsOf(c.run)
    if (!p) return 'done'
    try {
      cloudRunId = (await env.actions.startCloudTask(cloudTaskInput(orgId, c.automation, c.run, p))).runId
    } catch (err) {
      if (!isApiError(err)) throw err
      await recordRefusal(env, orgId, c.run.id, err)
      return 'refused'
    }
  }
  const id = cloudRunId
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await lockRun(tx, c.run.id)
      if (run?.status === 'running') {
        await markRunStarted(tx, run.id, new Date(env.now()), { threadRef: { cloudRunId: id } })
        return 'started'
      }
      // canceled while the cloud run started: its stop may have found nothing yet, so stop it now
      if (run) await enqueueStop(tx, run, 'started')
      return 'canceled'
    },
    { name: 'automations.cloud_task_started' },
  )
}

/** Records a send: the run succeeds (2xx), fails (4xx, refused, no retry left) or waits for its next retry. */
async function recordSend(env: AutomationRunEnv, orgId: string, runId: string, to: { automation: AutomationRow; url: string }, sent: WebhookSend, deferredDone: number): Promise<string> {
  if (sent.result === 'refused') {
    env.log.warn('Automation webhook refused', {
      event: 'automations.webhook_refused',
      automation_id: to.automation.id,
      run_id: runId,
      reason: sent.reason,
      // a secret may hold anything: what is no address has no host
      host: URL.canParse(to.url) ? new URL(to.url).hostname : null,
    })
  }
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await lockRun(tx, runId)
      // canceled (Pause all, the kill switch) while it was sending
      if (!run || run.status !== 'running') return 'ended'
      const webhookStatus = sent.status
      const delay = WEBHOOK_DEFERRED_DELAYS_MS[deferredDone]
      const end: RunEnd | null =
        sent.result === '2xx'
          ? { status: 'succeeded', webhookStatus }
          : sent.result === '4xx'
            ? { status: 'failed', errorCode: 'webhook_rejected', webhookStatus }
            : sent.result === 'refused'
              ? { status: 'failed', errorCode: 'webhook_refused' }
              : delay === undefined
                ? { status: 'failed', errorCode: 'webhook_unreachable', webhookStatus }
                : null
      if (end || delay === undefined) {
        await endRun(tx, env, run, end ?? { status: 'failed', errorCode: 'webhook_unreachable', webhookStatus })
        return end?.status ?? 'failed'
      }
      // 5xx, a timeout or no connection, with a deferred retry left
      const now = env.now()
      await noteWebhookStatus(tx, run.id, webhookStatus)
      await enqueueWebhookRetry(tx, run.id, deferredDone + 1, new Date(now + delay))
      // the watchdog looks at the waiting run (the switches) until it ends; one chain per run
      if (deferredDone === 0) await enqueueWatchdog(tx, run.id, now)
      return 'retry'
    },
    { name: 'automations.webhook_sent' },
  )
}

const countSend = (env: AutomationsEnv) => (s: WebhookSend) => env.metrics?.webhookRequests.inc({ result: s.result })

/**
 * `automations.run`: a queued run does its action. Returns what happened (`done`, `refused`, `started`, `succeeded`,
 * `failed`, `retry`, `canceled`, `ended`). Safe to run twice: only a queued run acts, and a later attempt of a run that
 * began carries on (a cloud run is found by its `automationRunId`; a webhook is sent again, at least once).
 */
export async function runRunJob(env: AutomationRunEnv, orgId: string, runId: string, attempt: number): Promise<string> {
  let claim: Claim
  try {
    claim = await env.db.withOrg(orgId, (tx) => claimRun(tx, env, runId, attempt), { name: 'automations.run' })
  } catch (err) {
    if (!isApiError(err)) throw err
    // SAG-01 refused the agent job: nothing of the transaction stayed, the run is still queued
    await recordRefusal(env, orgId, runId, err)
    return 'refused'
  }
  if (claim.kind === 'cloud') return startCloud(env, orgId, claim)
  if (claim.kind === 'chat') {
    await env.actions.startAgentTurn(claim.turn)
    return 'started'
  }
  if (claim.kind === 'webhook') {
    const p = permissionsOf(claim.run)
    const sent = await sendWebhook(claim.url, claim.req, p?.webhookAllowedHosts ?? [], env.actions.webhook, countSend(env))
    return recordSend(env, orgId, runId, claim, sent, 0)
  }
  return 'done'
}

/** The run job's last attempt failed: the run ends `failed` with `run_error`, and work it began is stopped. */
export async function failRun(env: AutomationRunEnv, orgId: string, runId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await lockRun(tx, runId)
      if (!run || (run.status !== 'queued' && run.status !== 'running')) return
      const ended = await endRun(tx, env, run, { status: 'failed', errorCode: 'run_error' })
      if (ended && run.startedAt) await enqueueStop(tx, ended.run, 'error')
    },
    { name: 'automations.run_error' },
  )
}

/** `automations.webhook_retry`: one deferred send of a run that still waits (the switches are looked at first). */
export async function runWebhookRetryJob(env: AutomationRunEnv, orgId: string, runId: string, attempt: number): Promise<string> {
  const claim = await env.db.withOrg(
    orgId,
    async (tx): Promise<Claim> => {
      const run = await lockRun(tx, runId)
      const automation = run ? await readAutomation(tx, run.automationId, { forUpdate: true }) : null
      if (!run || run.status !== 'running' || automation?.action.type !== 'webhook') return DONE
      const reason = await endReason(tx, env, automation)
      if (reason) {
        await cancelRun(tx, env, run, reason)
        return DONE
      }
      return webhookClaim(tx, env, run, automation)
    },
    { name: 'automations.webhook_retry' },
  )
  if (claim.kind !== 'webhook') return 'done'
  const p = permissionsOf(claim.run)
  const sent = await sendWebhookOnce(claim.url, claim.req, p?.webhookAllowedHosts ?? [], env.actions.webhook)
  countSend(env)(sent)
  return recordSend(env, orgId, runId, claim, sent, attempt)
}

// ── the watchdog, the stop, the agent job's end ─────────────────────────────────

/** How a waiting run ends now (null: it goes on). */
async function waitingEnd(tx: OrgTx, run: RunRow, automation: AutomationRow, nowMs: number): Promise<RunEnd | null> {
  const since = nowMs - (run.startedAt ?? run.createdAt).getTime()
  switch (automation.action.type) {
    case 'agent_job': {
      const job = run.agentJobId ? await readJob(tx, run.agentJobId) : null
      if (!job) return { status: 'failed', errorCode: 'lost' }
      return job.finishedAt ? agentJobEnd(job) : null
    }
    case 'cloud_task': {
      const id = await cloudRunOfRun(tx, run.id)
      const cr = id ? await readCloudRun(tx, id) : null
      if (!cr) return since > LOST_AFTER_MS ? { status: 'failed', errorCode: 'lost' } : null
      if (!run.threadRef) await markRunStarted(tx, run.id, run.startedAt ?? new Date(nowMs), { threadRef: { cloudRunId: cr.id } })
      return isFinal(cr.status) ? cloudRunEnd(cr) : null
    }
    case 'webhook':
      return since > WEBHOOK_RUN_MAX_MS + LOST_AFTER_MS ? { status: 'failed', errorCode: 'lost' } : null
    case 'agent_prompt': {
      const messageId = agentChatMessageOf(run)
      const answer = messageId ? await readMessage(tx, messageId) : null
      const end = agentTurnEnd(answer)
      // AUTO-1.2: the run's cost is the sum of its answers'
      return end && answer ? { ...end, costUsd: addCost(run.costUsd, answer.costUsd) } : end
    }
  }
}

/** What the watchdog did, and a turn to hand to the runner once its transaction committed. */
interface WatchdogOutcome {
  status: string
  turn?: AgentChatTurnStart
}

/**
 * AUTO-1.2: an `agent_prompt` run whose answer ended done with calls of its own kept for a person waits (null: it does
 * not, the answer streams or ended otherwise).
 */
async function heldAnswer(tx: OrgTx, run: RunRow): Promise<RunRow | null> {
  const messageId = agentChatMessageOf(run)
  const answer = messageId ? await readMessage(tx, messageId) : null
  if (!answer || answer.status !== 'done') return null
  const calls = await runCalls(tx, run.id)
  if (!calls.some((c) => c.messageId === messageId)) return null
  return markRunWaiting(tx, run.id, addCost(run.costUsd, answer.costUsd))
}

/** AUTO-1.2: a run waiting for a person: its calls expire, it waits on, or it goes on with its chat's next turn. */
async function waitingRun(tx: OrgTx, env: AutomationRunEnv, run: RunRow, automation: AutomationRow, nowMs: number): Promise<WatchdogOutcome> {
  const lost = await failStaleApprovals(tx, run.id, new Date(nowMs))
  if (lost > 0) env.log.warn('Approved automation calls never finished', { event: 'automations.pending_call_lost', run_id: run.id, calls: lost })
  const calls = await runCalls(tx, run.id)
  const open = calls.filter((c) => OPEN_CALL_STATUSES.includes(c.status))
  if (open.length > 0) {
    // a call that waits for a person expires; one being made (`approving`) ends, or is taken as lost
    const expiries = open.filter((c) => c.status === 'pending').map((c) => c.expiresAt.getTime())
    const first = Math.min(...expiries)
    if (first <= nowMs) {
      await closeOpenCalls(tx, run.id, 'expired', new Date(nowMs))
      await endRun(tx, env, run, { status: 'canceled', errorCode: 'approval_expired' })
      return { status: 'canceled' }
    }
    await tellOfWaitingCalls(tx, env, automation, run, open.filter((c) => c.status === 'pending'))
    const staleAt = Math.min(...open.filter((c) => c.status === 'approving').map((c) => (c.decidedAt?.getTime() ?? nowMs) + APPROVING_STALE_MS))
    await enqueueWatchdog(tx, run.id, nowMs, Math.max(1000, Math.min(WAITING_LOOK_EVERY_MS, first - nowMs, staleAt - nowMs)))
    return { status: 'approval' }
  }
  const p = permissionsOf(run)
  const messageId = agentChatMessageOf(run)
  const chatId = str(run.threadRef?.agentChatId)
  if (!p?.runAsUserId || !messageId || !chatId || automation.action.type !== 'agent_prompt') {
    await endRun(tx, env, run, { status: 'failed', errorCode: 'lost' })
    return { status: 'failed' }
  }
  if (!(await projectRoleOf(tx, p.runAsUserId, automation.projectId))) {
    await endRun(tx, env, run, { status: 'failed', errorCode: 'run_as_no_access' })
    return { status: 'failed' }
  }
  const left = Math.floor((p.maxCostUsd - (run.costUsd ?? 0)) * 10_000) / 10_000
  if (left < 0.01) {
    await endRun(tx, env, run, { status: 'failed', errorCode: 'cost_limit' })
    return { status: 'failed' }
  }
  const decided = calls.filter((c) => c.messageId === messageId)
  const names = await peopleNames(
    tx,
    decided.map((c) => c.decidedBy),
  )
  let turn: AgentChatTurnStart
  try {
    turn = await env.actions.storeAgentContinuation(tx, {
      chatId,
      runId: run.id,
      userId: p.runAsUserId,
      projectId: automation.projectId,
      text: continuationMessage(automation.name, decided, names, mayNote(env, run) && (await keepsNotes(tx, automation.id))),
      maxCostUsd: left,
    })
  } catch (err) {
    if (!isApiError(err)) throw err
    // the person's own answer streams in the chat, or other work holds the rest of the day's cost: the next turn waits for it
    if (err.code === 'turn_in_progress' || refusalEnd(err).errorCode === DAILY_COST_HELD) {
      await enqueueWatchdog(tx, run.id, nowMs)
      return { status: 'approval' }
    }
    const end: RunEnd = err.code === 'not_found' ? { status: 'canceled', errorCode: 'chat_deleted' } : continuationRefusalEnd(err)
    await endRun(tx, env, run, end)
    return { status: end.status }
  }
  await markRunStarted(tx, run.id, new Date(nowMs), { threadRef: { agentChatId: chatId, agentChatMessageId: turn.messageId } })
  await enqueueWatchdog(tx, run.id, nowMs)
  env.log.info('Automation run continued', { event: 'automations.run_continued', automation_id: automation.id, run_id: run.id, calls: decided.length })
  return { status: 'continued', turn }
}

/**
 * LRN-4: a run of **Improve our skills** whose first answer ended goes on with the one that writes the proposals, on the project's own model
 * and within what is left of the run's limit. Null: it ends as it did (no pattern was noted, it was the second answer, or it was stopped). What
 * the first answer noted before it ran into its limit is used.
 */
async function proposingRun(tx: OrgTx, env: AutomationRunEnv, run: RunRow, automation: AutomationRow, end: RunEnd, nowMs: number): Promise<WatchdogOutcome | null> {
  const chatId = str(run.threadRef?.agentChatId)
  const p = permissionsOf(run)
  const usable = end.status === 'succeeded' || (end.status === 'failed' && (end.errorCode === 'cost_limit' || end.errorCode === 'timeout' || end.errorCode === 'context_full'))
  if (!usable || !chatId || !p?.runAsUserId || !(await projectRoleOf(tx, p.runAsUserId, automation.projectId))) return null
  const left = Math.floor((p.maxCostUsd - (end.costUsd ?? 0)) * 10_000) / 10_000
  if (left < 0.01) return null
  const text = await secondAnswer(tx, run.id)
  if (text === null) return null
  let turn: AgentChatTurnStart
  try {
    turn = await env.actions.storeAgentContinuation(tx, { chatId, runId: run.id, userId: p.runAsUserId, projectId: automation.projectId, text, maxCostUsd: left, ownModel: true })
  } catch (err) {
    if (!isApiError(err)) throw err
    const ended: RunEnd = err.code === 'not_found' ? { status: 'canceled', errorCode: 'chat_deleted' } : continuationRefusalEnd(err)
    await endRun(tx, env, run, { ...ended, costUsd: end.costUsd ?? null })
    return { status: ended.status }
  }
  // the run's cost is the sum of its answers'
  await markRunWaiting(tx, run.id, end.costUsd ?? null)
  await markRunStarted(tx, run.id, new Date(nowMs), { threadRef: { agentChatId: chatId, agentChatMessageId: turn.messageId } })
  await enqueueWatchdog(tx, run.id, nowMs)
  env.log.info('Automation run goes on to its proposals', { event: 'automations.run_proposing', automation_id: automation.id, run_id: run.id })
  return { status: 'continued', turn }
}

/**
 * `automations.run_watchdog`: see the module comment. Returns `ended`, `canceled`, the run's new status, `waiting`
 * (its work goes on), `approval` (AUTO-1.2: it waits for a person) or `continued` (its chat's next turn started).
 */
export async function runWatchdogJob(env: AutomationRunEnv, orgId: string, runId: string): Promise<string> {
  const out = await env.db.withOrg(
    orgId,
    async (tx): Promise<WatchdogOutcome> => {
      const run = await lockRun(tx, runId)
      const automation = run ? await readAutomation(tx, run.automationId, { forUpdate: true }) : null
      if (!run || !automation || (run.status !== 'running' && run.status !== 'waiting')) return { status: 'ended' }
      const reason = await endReason(tx, env, automation)
      if (reason) {
        await cancelRun(tx, env, run, reason)
        return { status: 'canceled' }
      }
      const now = env.now()
      if (run.status === 'waiting') return waitingRun(tx, env, run, automation, now)
      if (automation.action.type === 'agent_prompt') {
        const waiting = await heldAnswer(tx, run)
        if (waiting) return waitingRun(tx, env, waiting, automation, now)
      }
      const end = await waitingEnd(tx, run, automation, now)
      const proposing = end && learnsSkills(automation) ? await proposingRun(tx, env, run, automation, end, now) : null
      if (proposing) return proposing
      if (end) {
        await endRun(tx, env, run, end)
        return { status: end.status }
      }
      await enqueueWatchdog(tx, run.id, now)
      return { status: 'waiting' }
    },
    { name: 'automations.run_watchdog' },
  )
  if (out.turn) await env.actions.startAgentTurn(out.turn)
  return out.status
}

/**
 * `automations.stop`: the work of a canceled run is stopped: its agent job canceled through SAG-01 (as the automation
 * that started it), its cloud run stopped through HND-02 (`stopped`, `thread_stopped`) and its chat's answer canceled
 * through SAG-09 (AUTO-1), each with its runner told.
 */
export async function runStopJob(
  env: AutomationRunEnv,
  orgId: string,
  p: { runId: string; automationId: string; agentJobId: string | null; agentChatMessageId?: string | null },
): Promise<{ agentJob: boolean; cloudRun: boolean; agentTurn: boolean }> {
  let agentJob = false
  if (p.agentJobId) {
    try {
      agentJob = await env.actions.cancelAgentJob(orgId, p.agentJobId, p.automationId)
    } catch (err) {
      // the job is gone, or not this automation's: nothing to stop
      if (!isApiError(err)) throw err
    }
  }
  const cloudRunId = await env.db.withOrg(orgId, (tx) => cloudRunOfRun(tx, p.runId), { name: 'automations.stop_cloud_run' })
  const cloudRun = cloudRunId ? await env.actions.stopCloudRun(orgId, cloudRunId) : false
  // AUTO-1: the answer of an agent_prompt run's chat ends `canceled`, and its runner is told
  const agentTurn = p.agentChatMessageId ? await env.actions.cancelAgentTurn(orgId, p.agentChatMessageId) : false
  // The run ended first, so what its work had cost until now is not in it yet (an agent job writes its own: `keepJobUsage`)
  if (cloudRun || agentTurn) {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const spentUsd = cloudRun && cloudRunId ? (await readCloudRun(tx, cloudRunId))?.spentUsd : null
        const answerUsd = agentTurn && p.agentChatMessageId ? (await readMessage(tx, p.agentChatMessageId))?.costUsd : null
        const costUsd = addCost(spentUsd ?? null, answerUsd)
        if (costUsd) await addStoppedCost(tx, p.runId, costUsd)
      },
      { name: 'automations.stopped_cost' },
    )
  }
  return { agentJob, cloudRun, agentTurn }
}

/** SAG-01's `specs.agent_job.finished` of an automation's job: its run ends with it (status and cost). */
export async function onAgentJobFinished(env: AutomationsEnv & { db: AutomationRunEnv['db'] }, entry: Pick<SpecsActivityEntry, 'orgId' | 'objectType' | 'objectId' | 'sourceRef'>): Promise<boolean> {
  if (entry.objectType !== 'spec_agent_job' || !entry.sourceRef?.startsWith('automation:')) return false
  return env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const run = await runOfAgentJob(tx, entry.objectId)
      const job = run ? await readJob(tx, entry.objectId) : null
      if (!run || !job?.finishedAt) return false
      return (await endRun(tx, env, run, agentJobEnd(job))) !== null
    },
    { name: 'automations.agent_job_finished' },
  )
}
