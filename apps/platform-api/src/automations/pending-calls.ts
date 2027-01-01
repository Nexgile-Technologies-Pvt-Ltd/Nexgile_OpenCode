/**
 * AUTO-1.2: the tool calls of an `agent_prompt` run that wait for a person (`automation_pending_calls`).
 *
 * - **Hold** (`holdAutomationCall`, from the Specs MCP server): during the run's turn, a call of a tool set to Confirm
 *   is checked against the tool's input schema, then kept as a pending call of the run (the tool, its arguments and the
 *   agent's `note` as its reason) instead of being made; the agent is answered `needs_person` with the call's id and
 *   told to end its answer. The same call twice in one answer is kept once; a run keeps at most
 *   `AUTOMATION_LIMITS.pendingCallsPerRun` (20).
 * - **Wait**: when the answer ends with calls of its own, the run is `waiting` (actions/run.ts); its cost so far stays
 *   on the run.
 * - **Decide** (`approveCall`, `rejectCall`): the run-as person, or an Admin or Owner of the project, approves a call,
 *   which then runs as the run-as person through the same MCP tool with the automation's attribution (their role is
 *   checked again; a refusal leaves the call `failed` with the tool's code), or rejects it with an optional note.
 * - **Continue** (`continuationMessage`): once no call of the answer waits, the watchdog starts the next turn of the
 *   run's chat with what happened to each call; the run is `running` again and ends with its last answer.
 * - **Expire**: a call that waited `AUTOMATION_LIMITS.pendingCallDays` (7) days expires with the other open ones, and
 *   the run ends `canceled` / `approval_expired`. A run that ends otherwise (Pause all, the kill switch, a deleted
 *   automation) leaves its open calls `canceled`.
 *
 * Arguments and reasons are customer content: they go into the database, the run's page for those who may decide and
 * the run's chat, never into a log line, an audit row or a metric label.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { AUTOMATION_LIMITS, type AutomationPendingCall, type AutomationPendingCallStatus, type AutomationEffectivePermissions } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import type { AgentTurnRef, AutomationTurnRef } from '../mcp/agent-turn.ts'
import { refuseReadOnly } from '../specs/authz.ts'
import { projectRoleOf, roleMayUseRiskySettings } from './authz.ts'
import type { AutomationsEnv } from './service.ts'
import { lockRun, peopleNames, readAutomation, type AutomationRow, type RunRow } from './store.ts'

/** How long a call waits for a person. */
export const PENDING_CALL_TTL_MS = AUTOMATION_LIMITS.pendingCallDays * 24 * 60 * 60_000

/** The statuses of a call that still waits (or runs now). */
export const OPEN_CALL_STATUSES: readonly AutomationPendingCallStatus[] = ['pending', 'approving']

/** The longest text of a tool's answer kept with an approved call (and passed on to the agent). */
export const RESULT_TEXT_CHARS = 2000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface PendingCallResult {
  /** `ok`, or the tool error's code. */
  code: string
  /** The tool's short Markdown answer (cut to `RESULT_TEXT_CHARS`). */
  text: string
}

export interface PendingCallRow {
  id: string
  orgId: string
  runId: string
  chatId: string
  messageId: string
  tool: string
  arguments: Record<string, unknown>
  reason: string | null
  status: AutomationPendingCallStatus
  result: PendingCallResult | null
  note: string | null
  decidedBy: string | null
  createdAt: Date
  expiresAt: Date
  decidedAt: Date | null
}

const CALL_COLUMNS = (tx: OrgTx) =>
  tx.fragment`id, org_id as "orgId", run_id as "runId", chat_id as "chatId", message_id as "messageId", tool, arguments, reason, status, result,
    note, decided_by as "decidedBy", created_at as "createdAt", expires_at as "expiresAt", decided_at as "decidedAt"`

/**
 * The agent's reason for a call: its `note` (suggest_spec_change, update_work_item_status), for FB-3's feedback writes
 * its `reason`, or for RPO-8's new document its `summary`, cut to 4,000 characters.
 */
export function reasonOf(args: Record<string, unknown>): string | null {
  const said = [args.note, args.reason, args.summary].find((v): v is string => typeof v === 'string' && v.trim() !== '')
  return said ? [...said].slice(0, 4000).join('') : null
}

/** A call's arguments without the agent's own `requestId` (the call runs with the pending call's, once). */
function storedArguments(args: Record<string, unknown>): Record<string, unknown> {
  const { requestId: _ignored, ...rest } = args
  return rest
}

/** The calls of a run, in the order the agent made them. */
export async function runCalls(tx: OrgTx, runId: string): Promise<PendingCallRow[]> {
  return tx.named('automations.pending_calls')<PendingCallRow>`
    select ${CALL_COLUMNS(tx)} from automation_pending_calls where org_id = ${tx.orgId} and run_id = ${runId} order by created_at, id`
}

/** One call of a run, locked (null when it is not that run's). */
export async function lockCall(tx: OrgTx, runId: string, callId: string): Promise<PendingCallRow | null> {
  if (!UUID.test(callId)) return null
  const rows = await tx.named('automations.pending_call_lock')<PendingCallRow>`
    select ${CALL_COLUMNS(tx)} from automation_pending_calls where org_id = ${tx.orgId} and run_id = ${runId} and id = ${callId} for update`
  return rows[0] ?? null
}

/** Closes a run's calls that still wait (`expired`, or `canceled` when the run ended first); how many. */
export async function closeOpenCalls(tx: OrgTx, runId: string, status: 'expired' | 'canceled', at: Date): Promise<number> {
  const rows = await tx.named('automations.pending_calls_close')<{ id: string }>`
    update automation_pending_calls set status = ${status}, decided_at = ${at}
    where org_id = ${tx.orgId} and run_id = ${runId} and status in ('pending', 'approving')
    returning id`
  return rows.length
}

/**
 * How long an approved call may run before a run's watchdog takes it as lost: the server stopped between the approval
 * and its outcome. The call's token lives 2 minutes, so a call that still runs after 10 is not coming back.
 */
export const APPROVING_STALE_MS = 10 * 60_000

/** What the agent and the run page are told of such a call. */
export const STALE_APPROVAL_TEXT =
  'The server stopped while this call ran, so it is not known whether it was made. Check before making it again.'

/** Marks a run's calls that were approved but never finished `failed` (`internal`); how many. */
export async function failStaleApprovals(tx: OrgTx, runId: string, now: Date): Promise<number> {
  const result = JSON.stringify({ code: 'internal', text: STALE_APPROVAL_TEXT } satisfies PendingCallResult)
  const rows = await tx.named('automations.pending_calls_stale')<{ id: string }>`
    update automation_pending_calls set status = 'failed', decided_at = ${now}, result = ${result}::text::jsonb
    where org_id = ${tx.orgId} and run_id = ${runId} and status = 'approving'
      and decided_at <= ${new Date(now.getTime() - APPROVING_STALE_MS)}
    returning id`
  return rows.length
}

async function decided(
  tx: OrgTx,
  id: string,
  patch: { status: AutomationPendingCallStatus; decidedBy?: string; at: Date; result?: PendingCallResult; note?: string | null },
): Promise<PendingCallRow> {
  const rows = await tx.named('automations.pending_call_decide')<PendingCallRow>`
    update automation_pending_calls set status = ${patch.status}, decided_at = ${patch.at},
      decided_by = coalesce(${patch.decidedBy ?? null}::uuid, decided_by),
      result = coalesce(${patch.result ? JSON.stringify(patch.result) : null}::text::jsonb, result),
      note = coalesce(${patch.note ?? null}::text, note)
    where org_id = ${tx.orgId} and id = ${id}
    returning ${CALL_COLUMNS(tx)}`
  const out = rows[0]
  if (!out) throw new Error('automations: the pending call is gone')
  return out
}

// ── hold (the Specs MCP server, during the run's turn) ─────────────────────────

export type HeldCall = { kind: 'held'; id: string; expiresAt: Date } | { kind: 'refused'; message: string }

/** Most calls of earlier runs that a run's first message names. */
export const STILL_WAITING_MAX = 10

/**
 * QAL-1: what earlier runs of an automation asked for and nobody has decided yet, oldest first. Only of runs as the same person: what a call
 * holds is for those who may decide it. A Test is a try, and nothing of it counts here.
 */
export async function stillWaiting(tx: OrgTx, run: Pick<RunRow, 'id' | 'automationId' | 'effectivePermissions'>, limit = STILL_WAITING_MAX): Promise<Array<{ tool: string; reason: string | null; asked: Date }>> {
  return tx.named('automations.pending_calls_earlier')<{ tool: string; reason: string | null; asked: Date }>`
    select c.tool, c.reason, c.created_at as asked from automation_pending_calls c join automation_runs r on r.org_id = c.org_id and r.id = c.run_id
    where c.org_id = ${tx.orgId} and c.status = 'pending' and r.automation_id = ${run.automationId} and r.status = 'waiting' and not r.test
      and r.id <> ${run.id} and r.effective_permissions ->> 'runAsUserId' = ${runPermissionsOf(run)?.runAsUserId ?? null}::text
    order by c.created_at, c.id limit ${limit}`
}

/** SWI-2: a new theme that `triage_feedback` calls of the project propose and no person has decided on, with the messages it is proposed for. */
export interface ProposedTheme {
  title: string
  description: string | null
  items: string[]
}

/** The most proposed themes named to an agent, the oldest first. */
export const PROPOSED_THEMES_MAX = 50

/**
 * SWI-2: the new themes that wait for a person's yes. A run that sorts one message sees no theme for a proposal of the run
 * before it, so without them two messages about one problem became two themes. Only of runs as the same person, as `stillWaiting`.
 */
export async function proposedThemes(tx: OrgTx, projectId: string, runAsUserId: string): Promise<ProposedTheme[]> {
  const rows = await tx.named('automations.pending_calls.proposed_themes')<{ item: string | null; title: string | null; description: string | null; also: unknown }>`
    select c.arguments ->> 'item' as item, c.arguments #>> '{newTheme,title}' as title, c.arguments #>> '{newTheme,description}' as description, c.arguments -> 'also' as also
    from automation_pending_calls c
    join automation_runs r on r.org_id = c.org_id and r.id = c.run_id
    join automations a on a.org_id = r.org_id and a.id = r.automation_id
    where c.org_id = ${tx.orgId} and a.project_id = ${projectId} and c.tool = 'triage_feedback' and c.status in ('pending', 'approving') and c.expires_at > now()
      and r.effective_permissions ->> 'runAsUserId' = ${runAsUserId}::text
    order by c.created_at, c.id
    limit 500`
  const out = new Map<string, ProposedTheme>()
  const add = (title: unknown, description: string | null, item: string | null) => {
    if (typeof title !== 'string' || !title.trim()) return
    const key = title.trim().toLowerCase()
    const there = out.get(key) ?? { title: title.trim(), description: null, items: [] }
    if (item && !there.items.includes(item)) there.items.push(item)
    out.set(key, { ...there, description: there.description ?? (description?.trim() ? description.trim() : null) })
  }
  for (const r of rows) {
    add(r.title, r.description, r.item)
    for (const w of Array.isArray(r.also) ? r.also : []) add((w as { newTitle?: unknown } | null)?.newTitle, null, r.item)
  }
  return [...out.values()].slice(0, PROPOSED_THEMES_MAX)
}

/**
 * Keeps an automation turn's call of a Confirm tool (its input checked already) as a pending call of the run. Refused
 * when the run no longer runs this turn, or holds 20 calls already; the same call twice in the answer is kept once. QAL-1: one that
 * waits for a person since an earlier run is not kept a second time (nobody decides the same thing seven times after a week away).
 */
export async function holdAutomationCall(db: Db, nowMs: number, turn: AgentTurnRef & { automation: AutomationTurnRef }, tool: string, input: Record<string, unknown>): Promise<HeldCall> {
  const args = storedArguments(input)
  return db.withOrg(
    turn.orgId,
    async (tx): Promise<HeldCall> => {
      const run = await lockRun(tx, turn.automation.runId)
      if (!run || run.status !== 'running' || run.threadRef?.agentChatMessageId !== turn.messageId) {
        return { kind: 'refused', message: 'This automation run has ended; nothing more can be done from it.' }
      }
      const same = await tx.named('automations.pending_call_same')<{ id: string; expiresAt: Date }>`
        select id, expires_at as "expiresAt" from automation_pending_calls
        where org_id = ${tx.orgId} and run_id = ${run.id} and message_id = ${turn.messageId} and tool = ${tool} and arguments = ${JSON.stringify(args)}::text::jsonb
        limit 1`
      if (same[0]) return { kind: 'held', id: same[0].id, expiresAt: same[0].expiresAt }
      const [earlier] = run.test
        ? []
        : await tx.named('automations.pending_call_earlier')<{ id: string; asked: Date }>`
            select c.id, c.created_at as asked from automation_pending_calls c join automation_runs r on r.org_id = c.org_id and r.id = c.run_id
            where c.org_id = ${tx.orgId} and c.status = 'pending' and c.tool = ${tool} and c.arguments = ${JSON.stringify(args)}::text::jsonb
              and r.automation_id = ${run.automationId} and r.status = 'waiting' and not r.test and r.id <> ${run.id}
              and r.effective_permissions ->> 'runAsUserId' = ${runPermissionsOf(run)?.runAsUserId ?? null}::text
            order by c.created_at limit 1`
      if (earlier) {
        return {
          kind: 'refused',
          message: `An earlier run of this automation asked for exactly this on ${earlier.asked.toISOString().slice(0, 10)}, and nobody has decided it yet: it waits as pending call ${earlier.id}, so it was not kept a second time. Do not call it again. Say in your answer that it still waits.`,
        }
      }
      const [count] = await tx.named('automations.pending_calls_count')<{ n: number }>`
        select count(*)::int as n from automation_pending_calls where org_id = ${tx.orgId} and run_id = ${run.id}`
      if ((count?.n ?? 0) >= AUTOMATION_LIMITS.pendingCallsPerRun) {
        return { kind: 'refused', message: `This run already keeps ${AUTOMATION_LIMITS.pendingCallsPerRun} calls for a person to approve, the most it may. Put the rest of what you would do in your answer.` }
      }
      const id = Bun.randomUUIDv7()
      const at = new Date(nowMs)
      const expiresAt = new Date(nowMs + PENDING_CALL_TTL_MS)
      await tx.named('automations.pending_call_insert')`
        insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, reason, status, created_at, expires_at)
        values (${id}, ${tx.orgId}, ${run.id}, ${turn.chatId}, ${turn.messageId}, ${tool}, ${JSON.stringify(args)}::text::jsonb, ${reasonOf(args)},
          'pending', ${at}, ${expiresAt})`
      return { kind: 'held', id, expiresAt }
    },
    { name: 'automations.pending_call_hold' },
  )
}

/** What the agent is told when its call waits for a person (`needs_person`). */
export function heldCallMessage(automationName: string, tool: string, callId: string): string {
  return (
    `Waiting for a person: the automation "${automationName}" needs approval for ${tool}, so the call was not made yet. ` +
    `It is kept as pending call ${callId}; the person the automation runs as, or a project admin, approves or rejects it, and this ` +
    'conversation then continues with what happened. Do not call it again with the same arguments. Finish your answer now: say what you asked for and why.'
  )
}

// ── who may decide, and the JSON ───────────────────────────────────────────────

/** The run's permissions (null for a run skipped before they were worked out). */
export const runPermissionsOf = (run: Pick<RunRow, 'effectivePermissions'>): AutomationEffectivePermissions | null =>
  'runAsUserId' in run.effectivePermissions && run.effectivePermissions.runAsUserId ? (run.effectivePermissions as AutomationEffectivePermissions) : null

/** Whether a person may decide a run's calls: its run-as person while on the project, or the project's Admins and Owners. */
export async function mayDecide(tx: OrgTx, userId: string, run: Pick<RunRow, 'effectivePermissions'>, projectId: string): Promise<boolean> {
  const role = await projectRoleOf(tx, userId, projectId)
  if (!role) return false
  return roleMayUseRiskySettings(role) || runPermissionsOf(run)?.runAsUserId === userId
}

const iso = (d: Date) => d.toISOString()

/** The document a call's arguments name by its id. */
const documentIdOf = (row: Pick<PendingCallRow, 'arguments'>): string | null => {
  const id = row.arguments.document
  return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null
}

/** The documents that a call names in a list, by their ids (`report_difference`). */
const documentIdsIn = (row: Pick<PendingCallRow, 'arguments'>): string[] => {
  const { documents } = row.arguments
  const ids = (Array.isArray(documents) ? documents : []).flatMap((d: unknown) => {
    const id = typeof d === 'object' && d !== null ? (d as { document?: unknown }).document : null
    return typeof id === 'string' && UUID.test(id) ? [id.toLowerCase()] : []
  })
  return [...new Set(ids)].slice(0, 20)
}

type CalledDocument = NonNullable<z.input<typeof AutomationPendingCall>['document']>

/** What the calls' documents are, by id: a person who decides reads a name, not an id. Only those of the run's own project. */
async function calledDocuments(tx: OrgTx, rows: readonly PendingCallRow[]): Promise<Map<string, CalledDocument>> {
  const ids = [...new Set(rows.flatMap((r) => [documentIdOf(r) ?? [], documentIdsIn(r)].flat()))]
  if (ids.length === 0) return new Map()
  const found = await tx.named('automations.pending_call_documents')<CalledDocument & { id: string }>`
    select d.id::text as id, d.kind, case when d.spec_id is null or d.kind = 'contract' then d.name end as name,
      left(coalesce(nullif(d.title, ''), d.name, d.kind), 400) as title, s.slug as "specSlug", left(s.title, 400) as "specTitle"
    from spec_documents d
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(${`{${ids.join(',')}}`}::uuid[]) and d.deleted_at is null and s.deleted_at is null
      and d.project_id in (select a.project_id from automation_runs r join automations a on a.org_id = r.org_id and a.id = r.automation_id
        where r.org_id = ${tx.orgId} and r.id = any(${`{${[...new Set(rows.map((r) => r.runId))].join(',')}}`}::uuid[]))`
  return new Map(found.map(({ id, ...document }) => [id, document]))
}

const namesOf = (row: PendingCallRow, documents: ReadonlyMap<string, CalledDocument>): { names?: Array<{ id: string; name: string }> } => {
  const names = documentIdsIn(row).flatMap((id) => {
    const d = documents.get(id)
    return d ? [{ id, name: d.specTitle ? `${d.specTitle} · ${d.title}` : d.title }] : []
  })
  return names.length > 0 ? { names } : {}
}

/** A call as the API shows it; its arguments and reason only to those who may decide. */
export async function pendingCallsJson(tx: OrgTx, rows: readonly PendingCallRow[], showArguments: boolean): Promise<z.input<typeof AutomationPendingCall>[]> {
  const names = await peopleNames(
    tx,
    rows.map((r) => r.decidedBy),
  )
  const documents = showArguments ? await calledDocuments(tx, rows) : new Map<string, CalledDocument>()
  return rows.map((r) => ({
    id: r.id,
    runId: r.runId,
    tool: r.tool,
    arguments: showArguments ? r.arguments : null,
    document: documents.get(documentIdOf(r) ?? '') ?? null,
    ...namesOf(r, documents),
    reason: showArguments ? r.reason : null,
    status: r.status,
    result: r.result,
    note: showArguments ? r.note : null,
    decidedBy: r.decidedBy ? { userId: r.decidedBy, name: names.get(r.decidedBy)?.name ?? null } : null,
    createdAt: iso(r.createdAt),
    expiresAt: iso(r.expiresAt),
    decidedAt: r.decidedAt ? iso(r.decidedAt) : null,
  }))
}

// ── decide ───────────────────────────────────────────────────────────────────

/** What a decision needs besides the service's environment. */
export interface DecideEnv extends AutomationsEnv {
  db: Db
  /** Runs an approved call as the run-as person through the Specs MCP tool (mcp/approved-call.ts). */
  runApprovedCall(input: ApprovedCallInput): Promise<PendingCallResult>
  /** Enqueues the watchdog's look at the run now, in the transaction (actions/queue.ts). */
  lookNow(tx: OrgTx, runId: string, key: string): Promise<void>
  /** Why no run may go on now (actions/run.ts `stopReason`). */
  stopReason(tx: OrgTx): Promise<'feature_disabled' | 'org_paused' | null>
}

/** An approved call, for the MCP server: who it runs as, the turn it belongs to, the run's tools. */
export interface ApprovedCallInput {
  orgId: string
  projectId: string
  runAsUserId: string
  chatId: string
  messageId: string
  callId: string
  tool: string
  arguments: Record<string, unknown>
  automation: AutomationTurnRef
}

function conflict(reason: 'decided' | 'expired' | 'run_ended', message: string): ApiError {
  return new ApiError('conflict', message, { details: { reason } })
}

interface Claimed {
  run: RunRow
  automation: AutomationRow
  call: PendingCallRow
  permissions: AutomationEffectivePermissions
}

/** The checks of a decision under the run's and the call's locks. */
async function claim(tx: OrgTx, env: DecideEnv, callerId: string, runId: string, callId: string): Promise<Claimed> {
  const run = await lockRun(tx, runId)
  const automation = run ? await readAutomation(tx, run.automationId) : null
  if (!run || !automation) throw new ApiError('not_found')
  const call = await lockCall(tx, run.id, callId)
  if (!call) throw new ApiError('not_found')
  if (!(await mayDecide(tx, callerId, run, automation.projectId))) {
    throw new ApiError('forbidden', 'Only the person this automation runs as, or an Admin or Owner of the project, may approve or reject its calls.')
  }
  await refuseReadOnly(tx, automation.projectId)
  if (call.status !== 'pending') throw conflict(call.status === 'expired' ? 'expired' : 'decided', 'This call was decided already.')
  if (run.status !== 'running' && run.status !== 'waiting') throw conflict('run_ended', 'This run has ended; its calls can no longer be decided.')
  if (call.expiresAt.getTime() <= env.now()) throw conflict('expired', 'This call waited too long and expired.')
  const reason = await env.stopReason(tx)
  if (reason === 'feature_disabled') throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.automations' } })
  if (reason === 'org_paused') throw conflict('run_ended', 'Automations are paused for this organisation; the run will be canceled.')
  const permissions = runPermissionsOf(run)
  if (!permissions) throw new ApiError('not_found')
  return { run, automation, call, permissions }
}

/** After a decision: the run goes on when no call of its answer waits any more (the watchdog's look, now). */
async function afterDecision(tx: OrgTx, env: DecideEnv, runId: string, callId: string): Promise<RunRow | null> {
  const run = await lockRun(tx, runId)
  if (!run) return null
  if (run.status === 'waiting') {
    const [open] = await tx.named('automations.pending_calls_open')<{ n: number }>`
      select count(*)::int as n from automation_pending_calls where org_id = ${tx.orgId} and run_id = ${run.id} and status in ('pending', 'approving')`
    if ((open?.n ?? 0) === 0) await env.lookNow(tx, run.id, `decided:${callId}`)
  }
  return run
}

async function auditDecision(
  tx: OrgTx,
  env: DecideEnv,
  action: 'automations.call_approved' | 'automations.call_rejected',
  callerId: string,
  run: RunRow,
  call: PendingCallRow,
  code: string | null,
): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: { type: 'user', id: callerId },
      target: { type: 'automation_run', id: run.id },
      outcome: 'success',
      details: { automationId: run.automationId, callId: call.id, tool: call.tool, ...(action === 'automations.call_approved' ? { code } : {}) } as never,
      requestId: env.meta?.requestId ?? null,
      ip: env.meta?.ip ?? null,
      userAgent: env.meta?.userAgent ?? null,
    },
    tx,
  )
}

/**
 * Approve: the call runs now as the run-as person (outside any transaction: the tool opens its own), then its outcome
 * is kept; a tool's refusal leaves it `failed` with the tool's code. Two approvals at once: the second answers 409.
 */
export async function approveCall(env: DecideEnv, orgId: string, callerId: string, runId: string, callId: string): Promise<{ call: PendingCallRow; run: RunRow }> {
  const c = await env.db.withOrg(
    orgId,
    async (tx) => {
      const claimed = await claim(tx, env, callerId, runId, callId)
      await decided(tx, claimed.call.id, { status: 'approving', decidedBy: callerId, at: new Date(env.now()) })
      return claimed
    },
    { userId: callerId, name: 'automations.pending_call_claim' },
  )
  let result: PendingCallResult
  try {
    result = await env.runApprovedCall({
      orgId,
      projectId: c.automation.projectId,
      runAsUserId: c.permissions.runAsUserId as string,
      chatId: c.call.chatId,
      messageId: c.call.messageId,
      callId: c.call.id,
      tool: c.call.tool,
      arguments: c.call.arguments,
      automation: { automationId: c.automation.id, name: c.automation.name, runId: c.run.id, runStatus: c.run.status, chainDepth: c.run.chainDepth, tools: c.permissions.agentTools ?? {}, approved: true, ...(c.run.test ? { test: true } : {}) },
    })
  } catch (err) {
    env.log.error('Approved automation call failed', { event: 'automations.pending_call_failed', run_id: runId, call_id: callId, tool: c.call.tool, err })
    result = { code: 'internal', text: 'The server could not complete the call.' }
  }
  return env.db.withOrg(
    orgId,
    async (tx) => {
      // the run before its call, as everybody who ends a run holds them
      if (!(await lockRun(tx, runId))) throw new ApiError('not_found', 'The automation was deleted while this call ran. The call was made.')
      // kept as it ran, also when the run ended meanwhile (the call was made)
      const call = await decided(tx, callId, { status: result.code === 'ok' ? 'approved' : 'failed', at: new Date(env.now()), result })
      await auditDecision(tx, env, 'automations.call_approved', callerId, c.run, call, result.code)
      const run = (await afterDecision(tx, env, runId, callId)) ?? c.run
      env.log.info('Automation call approved', { event: 'automations.pending_call_decided', run_id: runId, call_id: callId, tool: call.tool, decision: 'approve', code: result.code })
      return { call, run }
    },
    { userId: callerId, name: 'automations.pending_call_approved' },
  )
}

/** Reject: the call is not made; the agent is told, with the person's note, once no call of the answer waits. */
export async function rejectCall(env: DecideEnv, orgId: string, callerId: string, runId: string, callId: string, note: string | null): Promise<{ call: PendingCallRow; run: RunRow }> {
  const text = note?.replace(/\r\n?/g, '\n').trim() || null
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const c = await claim(tx, env, callerId, runId, callId)
      const call = await decided(tx, c.call.id, { status: 'rejected', decidedBy: callerId, at: new Date(env.now()), note: text })
      await auditDecision(tx, env, 'automations.call_rejected', callerId, c.run, call, null)
      const run = (await afterDecision(tx, env, runId, callId)) ?? c.run
      env.log.info('Automation call rejected', { event: 'automations.pending_call_decided', run_id: runId, call_id: callId, tool: call.tool, decision: 'reject' })
      return { call, run }
    },
    { userId: callerId, name: 'automations.pending_call_rejected' },
  )
}

// ── continue ─────────────────────────────────────────────────────────────────

/** One line of a person's name or note in the continuation. */
const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * The message that continues a run's chat once no call of its answer waits: what happened to each call (approved with
 * the tool's answer, refused by the tool, rejected with the person's note). `keepsNotes`: the run may leave notes for the
 * next one (LRN-3). Pure.
 */
export function continuationMessage(automationName: string, calls: readonly PendingCallRow[], names: ReadonlyMap<string, { name: string | null }>, keepsNotes = false): string {
  const who = (id: string | null) => (id ? (names.get(id)?.name ? oneLine(names.get(id)?.name as string) : 'a member') : 'a member')
  const lines = [`This message comes from the automation "${oneLine(automationName)}": the calls that waited for a person were decided.`, '']
  calls.forEach((c, i) => {
    const n = `${i + 1}. ${c.tool} (pending call ${c.id})`
    if (c.status === 'approved') lines.push(`${n}: approved by ${who(c.decidedBy)} and made. What the tool answered:`, (c.result?.text ?? '').trim() || '(no text)')
    else if (c.status === 'failed' && c.result?.code === 'internal') lines.push(`${n}: approved by ${who(c.decidedBy)}, but it could not be completed:`, (c.result.text ?? '').trim() || '(no text)')
    else if (c.status === 'failed') lines.push(`${n}: approved by ${who(c.decidedBy)}, but the tool refused it (${c.result?.code ?? 'internal'}):`, (c.result?.text ?? '').trim() || '(no text)')
    else if (c.status === 'rejected') lines.push(c.note ? `${n}: rejected by ${who(c.decidedBy)}, who wrote:` : `${n}: rejected by ${who(c.decidedBy)}.`, ...(c.note ? [c.note] : []))
    else lines.push(`${n}: not decided (${c.status}).`)
    lines.push('')
  })
  lines.push(...(keepsNotes ? ['What a person decided here is worth a note for the next run, so that it does not ask again: keep it with note_for_next_run (part decided) before you end.'] : []))
  lines.push('Carry on with the automation\'s instructions from here. Do not make a rejected call again. Nobody answers questions in this conversation.')
  return lines.join('\n')
}
