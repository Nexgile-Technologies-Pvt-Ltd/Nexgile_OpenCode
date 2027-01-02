/**
 * The tables of SAG-04 (migration 0074): `automations`, `automation_runs` and the organisation's pause columns. Every
 * query runs in a transaction of the organisation (`OrgTx`, row-level security) and names `org_id` as well.
 *
 * Triggers, actions and restrictions are stored as checked by the service (the shapes of
 * `packages/platform-client/src/automations.ts`); a run's `trigger_summary` holds ids and short codes only.
 *
 * AUTO-3 (migration 0133): `triggers` holds every trigger and `trigger` the first, written together. A row an older
 * release wrote or changed reads as `[trigger]` (`AUTOMATION_TRIGGERS_SQL`).
 */
import type { OrgTx } from '@nexgile/db'
import type {
  AutomationAction,
  AutomationEffectivePermissions,
  AutomationPausedReason,
  AutomationRestrictions,
  AutomationRunStatus,
  AutomationSkipReason,
  AutomationTrigger,
} from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { readOnlyRow, runsProjectRow } from '../specs/authz.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A PostgreSQL uuid[] literal of checked ids (Bun binds a JS array as comma text). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('automations: not an id')
  return `{${ids.join(',')}}`
}

export interface AutomationRow {
  id: string
  orgId: string
  projectId: string
  name: string
  enabled: boolean
  runAsUserId: string | null
  runAsAcceptedAt: Date
  pendingRunAsUserId: string | null
  /** The first of `triggers` (what releases before AUTO-3 read). */
  trigger: AutomationTrigger
  /** AUTO-3: every trigger, in the person's order (one to five). */
  triggers: AutomationTrigger[]
  action: AutomationAction
  restrictions: AutomationRestrictions
  acceptedRestrictions: AutomationRestrictions
  pausedReason: AutomationPausedReason | null
  failureStreak: number
  nextRunAt: Date | null
  createdBy: string | null
  updatedBy: string | null
  createdAt: Date
  updatedAt: Date
  /** AUTO-2: the Recommended entry it was added from, and that entry's version its action came from (null: none). */
  recommendedId: string | null
  recommendedVersion: number | null
  /** LRN-1: who switched it on or off last, and when (null at: nobody did since this is kept). */
  switchedBy: string | null
  switchedAt: Date | null
}

/**
 * AUTO-3: an automation's triggers as SQL: `triggers`, unless it is null or its first is not `trigger` (a release from
 * before AUTO-3 wrote or changed the row): then `[trigger]`.
 */
export const AUTOMATION_TRIGGERS_SQL = (tx: OrgTx) =>
  tx.fragment`(case when triggers is null or triggers -> 0 is distinct from trigger then jsonb_build_array(trigger) else triggers end)`

export const AUTOMATION_COLUMNS = (tx: OrgTx) =>
  tx.fragment`id, org_id as "orgId", project_id as "projectId", name, enabled, run_as_user_id as "runAsUserId",
    run_as_accepted_at as "runAsAcceptedAt", pending_run_as_user_id as "pendingRunAsUserId", trigger, ${AUTOMATION_TRIGGERS_SQL(tx)} as triggers, action, restrictions,
    accepted_restrictions as "acceptedRestrictions", paused_reason as "pausedReason", failure_streak as "failureStreak",
    next_run_at as "nextRunAt", created_by as "createdBy", updated_by as "updatedBy", created_at as "createdAt",
    updated_at as "updatedAt", recommended_id as "recommendedId", recommended_version as "recommendedVersion",
    switched_by as "switchedBy", switched_at as "switchedAt"`

/**
 * AUTO-3: the trigger that fired a run (its summary's `triggerIndex`), or the first when the summary names none (a run
 * from before AUTO-3, Run now) or the automation's triggers changed since.
 */
export function firedTrigger(automation: Pick<AutomationRow, 'trigger' | 'triggers'>, run: Pick<RunRow, 'triggerSummary'>): AutomationTrigger {
  const index = run.triggerSummary.triggerIndex
  const at = typeof index === 'number' ? automation.triggers[index] : undefined
  return at && at.type === run.triggerSummary.type ? at : automation.trigger
}

/** The first trigger, which `trigger` holds (the service never stores an automation without one). */
function firstTrigger(triggers: readonly AutomationTrigger[]): AutomationTrigger {
  const first = triggers[0]
  if (!first) throw new Error('automations: an automation needs a trigger')
  return first
}

export async function insertAutomation(tx: OrgTx, row: Omit<AutomationRow, 'orgId' | 'failureStreak' | 'trigger'>): Promise<AutomationRow> {
  const rows = await tx.named('automations.insert')<AutomationRow>`
    insert into automations (id, org_id, project_id, name, enabled, run_as_user_id, run_as_accepted_at, pending_run_as_user_id,
      trigger, triggers, action, restrictions, accepted_restrictions, paused_reason, next_run_at, created_by, updated_by, created_at, updated_at,
      recommended_id, recommended_version, switched_by, switched_at)
    values (${row.id}, ${tx.orgId}, ${row.projectId}, ${row.name}, ${row.enabled}, ${row.runAsUserId}, ${row.runAsAcceptedAt},
      ${row.pendingRunAsUserId}, ${firstTrigger(row.triggers) as never}::jsonb, ${row.triggers as never}::jsonb, ${row.action as never}::jsonb, ${row.restrictions as never}::jsonb,
      ${row.acceptedRestrictions as never}::jsonb, ${row.pausedReason}, ${row.nextRunAt}, ${row.createdBy}, ${row.updatedBy},
      ${row.createdAt}, ${row.updatedAt}, ${row.recommendedId}, ${row.recommendedVersion}, ${row.switchedBy}, ${row.switchedAt})
    returning ${AUTOMATION_COLUMNS(tx)}`
  const out = rows[0]
  if (!out) throw new Error('automations: the insert returned no row')
  return out
}

/**
 * An automation, locked with `forUpdate` for a change that the caller makes. **An automation is always held before its runs** (`lockRun`,
 * `endRun`, a deletion, Pause all): two changes that take both in the opposite order would wait for each other until PostgreSQL ends one.
 * The lock lets others write what only names the automation, such as a note or a run; `goes`, for a deletion, waits for them too.
 */
export async function readAutomation(tx: OrgTx, id: string, opts: { forUpdate?: boolean; goes?: boolean } = {}): Promise<AutomationRow | null> {
  if (!UUID.test(id)) return null
  const rows = opts.forUpdate
    ? await tx.named('automations.get_lock')<AutomationRow>`
        select ${AUTOMATION_COLUMNS(tx)} from automations where org_id = ${tx.orgId} and id = ${id}
        ${opts.goes ? tx.fragment`for update` : tx.fragment`for no key update`}`
    : await tx.named('automations.get')<AutomationRow>`
        select ${AUTOMATION_COLUMNS(tx)} from automations where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ?? null
}

/**
 * Why the automations of a project rest, null when they may work: it is archived, or read only since its system was switched off (RPL-9), and
 * nobody could turn them off there. They start nothing then, and what happens meanwhile starts nothing later either. They stay as they are
 * (on, off, paused), and go on when the project is restored or opened again.
 */
export async function restReason(tx: OrgTx, projectId: string): Promise<'project_archived' | 'project_read_only' | null> {
  const [p] = await tx.named('automations.rests')<{ archived: boolean; readOnly: boolean }>`
    select p.archived_at is not null as archived, ${readOnlyRow(tx)} as "readOnly" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  return !p || p.archived ? 'project_archived' : p.readOnly ? 'project_read_only' : null
}

/** An automation that may start something, locked; null when it is gone or its project rests (`restReason`). */
export async function lockLiveAutomation(tx: OrgTx, id: string): Promise<AutomationRow | null> {
  const row = await readAutomation(tx, id, { forUpdate: true })
  return row && (await restReason(tx, row.projectId)) === null ? row : null
}

/** A project's automations, oldest first (at most `limit`). */
export async function listAutomations(tx: OrgTx, projectId: string, limit: number): Promise<AutomationRow[]> {
  return tx.named('automations.list')<AutomationRow>`
    select ${AUTOMATION_COLUMNS(tx)} from automations where org_id = ${tx.orgId} and project_id = ${projectId}
    order by created_at, id limit ${limit}`
}

/** AUTO-2: a project's automations added from the Recommended catalogue, oldest first. */
export async function listRecommendedAutomations(tx: OrgTx, projectId: string, entryId?: string): Promise<AutomationRow[]> {
  return tx.named('automations.list_recommended')<AutomationRow>`
    select ${AUTOMATION_COLUMNS(tx)} from automations
    where org_id = ${tx.orgId} and project_id = ${projectId} and recommended_id is not null
      and (${entryId ?? null}::text is null or recommended_id = ${entryId ?? null})
    order by created_at, id limit 1000`
}

/**
 * How many automations a project has, with the project's row locked so two creates at once cannot both pass the
 * limit (null: no live project).
 */
export async function countForCreate(tx: OrgTx, projectId: string): Promise<number | null> {
  const project = await tx.named('automations.project_lock')<{ id: string }>`
    select id from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null for no key update`
  if (!project[0]) return null
  const rows = await tx.named('automations.count')<{ n: number }>`
    select count(*)::int as n from automations where org_id = ${tx.orgId} and project_id = ${projectId}`
  return rows[0]?.n ?? 0
}

export type AutomationChange = Partial<
  Pick<
    AutomationRow,
    | 'name'
    | 'enabled'
    | 'runAsUserId'
    | 'runAsAcceptedAt'
    | 'pendingRunAsUserId'
    | 'triggers'
    | 'action'
    | 'restrictions'
    | 'acceptedRestrictions'
    | 'pausedReason'
    | 'failureStreak'
    | 'nextRunAt'
    | 'updatedBy'
    | 'updatedAt'
    | 'recommendedVersion'
    | 'switchedBy'
    | 'switchedAt'
  >
>

/** Write the given columns of a row (a read-modify-write under the row's lock). */
export async function saveAutomation(tx: OrgTx, before: AutomationRow, change: AutomationChange): Promise<AutomationRow> {
  const r = { ...before, ...change }
  const rows = await tx.named('automations.update')<AutomationRow>`
    update automations set
      name = ${r.name}, enabled = ${r.enabled}, run_as_user_id = ${r.runAsUserId}, run_as_accepted_at = ${r.runAsAcceptedAt},
      pending_run_as_user_id = ${r.pendingRunAsUserId}, trigger = ${firstTrigger(r.triggers) as never}::jsonb,
      triggers = ${r.triggers as never}::jsonb, action = ${r.action as never}::jsonb,
      restrictions = ${r.restrictions as never}::jsonb, accepted_restrictions = ${r.acceptedRestrictions as never}::jsonb,
      paused_reason = ${r.pausedReason}, failure_streak = ${r.failureStreak}, next_run_at = ${r.nextRunAt},
      updated_by = ${r.updatedBy}, updated_at = ${r.updatedAt}, recommended_version = ${r.recommendedVersion},
      switched_by = ${r.switchedBy}, switched_at = ${r.switchedAt}
    where org_id = ${tx.orgId} and id = ${before.id}
    returning ${AUTOMATION_COLUMNS(tx)}`
  const out = rows[0]
  if (!out) throw new ApiError('not_found')
  return out
}

export async function deleteAutomation(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('automations.delete')<{ id: string }>`
    delete from automations where org_id = ${tx.orgId} and id = ${id} returning id`
  return rows.length > 0
}

// ── runs ─────────────────────────────────────────────────────────────────────

export interface RunRow {
  id: string
  orgId: string
  automationId: string
  triggerSummary: Record<string, string | number | boolean | null>
  chainDepth: number
  /** `{}` when the run was skipped before its permissions were worked out. */
  effectivePermissions: AutomationEffectivePermissions | Record<string, never>
  status: AutomationRunStatus
  skippedReason: AutomationSkipReason | null
  agentJobId: string | null
  threadRef: Record<string, string | number | null> | null
  webhookStatus: number | null
  costUsd: number | null
  errorCode: string | null
  requestedBy: string | null
  /** AUTO-3: a person's Test on a real record. */
  test: boolean
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
}

const RUN_COLUMNS = (tx: OrgTx) =>
  tx.fragment`id, org_id as "orgId", automation_id as "automationId", trigger_summary as "triggerSummary", chain_depth as "chainDepth",
    effective_permissions as "effectivePermissions", status, skipped_reason as "skippedReason", agent_job_id as "agentJobId",
    thread_ref as "threadRef", webhook_status as "webhookStatus", cost_usd::float8 as "costUsd", error_code as "errorCode",
    requested_by as "requestedBy", test, created_at as "createdAt", started_at as "startedAt", finished_at as "finishedAt"`

/** The runs of these ids with the name of their automation, in no order. */
export async function runsWithNames(tx: OrgTx, ids: readonly string[]): Promise<Map<string, RunRow & { automationName: string }>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('automations.runs_with_names')<RunRow & { automationName: string }>`
    select ${RUN_COLUMNS(tx)}, (select a.name from automations a where a.org_id = automation_runs.org_id and a.id = automation_runs.automation_id) as "automationName"
    from automation_runs where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

export interface NewRun {
  id: string
  automationId: string
  triggerSummary: RunRow['triggerSummary']
  chainDepth: number
  effectivePermissions: RunRow['effectivePermissions']
  status: 'queued' | 'skipped'
  skippedReason: AutomationSkipReason | null
  requestedBy: string | null
  /** AUTO-3: a Test run (false when left out). */
  test?: boolean
  createdAt: Date
}

export async function insertRun(tx: OrgTx, run: NewRun): Promise<RunRow> {
  const finishedAt = run.status === 'skipped' ? run.createdAt : null
  const rows = await tx.named('automations.run_insert')<RunRow>`
    insert into automation_runs (id, org_id, automation_id, trigger_summary, chain_depth, effective_permissions, status, skipped_reason,
      requested_by, test, created_at, finished_at)
    values (${run.id}, ${tx.orgId}, ${run.automationId}, ${run.triggerSummary as never}::jsonb, ${run.chainDepth},
      ${run.effectivePermissions as never}::jsonb, ${run.status}, ${run.skippedReason}, ${run.requestedBy}, ${run.test ?? false}, ${run.createdAt}, ${finishedAt})
    returning ${RUN_COLUMNS(tx)}`
  const out = rows[0]
  if (!out) throw new Error('automations: the run insert returned no row')
  return out
}

export async function readRun(tx: OrgTx, id: string): Promise<RunRow | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('automations.run_get')<RunRow>`
    select ${RUN_COLUMNS(tx)} from automation_runs where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ?? null
}

/** The position of a run in the newest-first history: its creation time in microseconds and its id. */
interface RunCursor {
  us: string
  id: string
}

export function encodeRunCursor(us: string, id: string): string {
  return Buffer.from(`${us}.${id}`, 'utf8').toString('base64url')
}

export function decodeRunCursor(cursor: string | undefined): RunCursor | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^(\d{1,18})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(text)
  if (!m || !UUID.test(m[2] as string)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return { us: m[1] as string, id: (m[2] as string).toLowerCase() }
}

/** One page of an automation's runs, newest first, optionally of one status. */
export async function listRuns(
  tx: OrgTx,
  automationId: string,
  q: { limit: number; cursor?: string; status?: AutomationRunStatus },
): Promise<{ items: RunRow[]; nextCursor: string | null }> {
  const after = decodeRunCursor(q.cursor)
  const rows = await tx.named('automations.runs_list')<RunRow & { us: string }>`
    select ${RUN_COLUMNS(tx)}, (extract(epoch from created_at) * 1000000)::bigint::text as us
    from automation_runs
    where org_id = ${tx.orgId} and automation_id = ${automationId}
      and (${q.status ?? null}::text is null or status = ${q.status ?? null})
      and (${after?.us ?? null}::bigint is null
           or (created_at, id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by created_at desc, id desc
    limit ${q.limit + 1}`
  const more = rows.length > q.limit
  const page = rows.slice(0, q.limit)
  const last = page[page.length - 1]
  return { items: page.map(({ us: _us, ...r }) => r), nextCursor: more && last ? encodeRunCursor(last.us, last.id) : null }
}

/** The newest run of each automation. */
export async function lastRuns(tx: OrgTx, automationIds: readonly string[]): Promise<Map<string, RunRow>> {
  if (automationIds.length === 0) return new Map()
  const rows = await tx.named('automations.last_runs')<RunRow>`
    select distinct on (automation_id) ${RUN_COLUMNS(tx)} from automation_runs
    where org_id = ${tx.orgId} and automation_id = any(${uuidArray(automationIds)}::uuid[])
    order by automation_id, created_at desc, id desc`
  return new Map(rows.map((r) => [r.automationId, r]))
}

/** Runs of an automation since `since` that were not skipped and are not Tests (its `maxRunsPerDay`). */
export async function countAutomationRunsSince(tx: OrgTx, automationId: string, since: Date): Promise<number> {
  const rows = await tx.named('automations.count_runs')<{ n: number }>`
    select count(*)::int as n from automation_runs
    where org_id = ${tx.orgId} and automation_id = ${automationId} and created_at >= ${since} and status <> 'skipped' and not test`
  return rows[0]?.n ?? 0
}

/**
 * LRN-1: what the runs of an automation made since `since` cost in US dollars: a run that goes on or waits for a person with all
 * that it may cost, so that several runs at once cannot pass the month's limit together.
 */
export async function automationMonthSpend(tx: OrgTx, automationId: string, since: Date): Promise<number> {
  const rows = await tx.named('automations.month_spend')<{ usd: number }>`
    select coalesce(sum(case when status in ('queued', 'running', 'waiting')
      then greatest(coalesce((effective_permissions ->> 'maxCostUsd')::numeric, 0), coalesce(cost_usd, 0)) else cost_usd end), 0)::float8 as usd
    from automation_runs where org_id = ${tx.orgId} and automation_id = ${automationId} and created_at >= ${since}`
  return rows[0]?.usd ?? 0
}

/** Runs of the organisation since `since` that were not skipped (`AUTOMATION_ORG_RUNS_PER_HOUR`). */
export async function countOrgRunsSince(tx: OrgTx, since: Date): Promise<number> {
  const rows = await tx.named('automations.count_org_runs')<{ n: number }>`
    select count(*)::int as n from automation_runs where org_id = ${tx.orgId} and created_at >= ${since} and status <> 'skipped'`
  return rows[0]?.n ?? 0
}

/**
 * The runs still going (queued, running or waiting for a person), canceled at `now` with the reason as their error
 * code, the calls they kept for a person `canceled`, and what they wanted to note forgotten (LRN-3): what was canceled, for
 * stopping their work (a run with `startedAt` had work going).
 */
export async function cancelActiveRuns(tx: OrgTx, now: Date, opts: { automationId?: string; runId?: string; errorCode?: string } = {}): Promise<RunRow[]> {
  return tx.named('automations.runs_cancel')<RunRow>`
    with ended as (
      update automation_runs set status = 'canceled', finished_at = ${now}, error_code = ${opts.errorCode ?? null}
      where org_id = ${tx.orgId} and status in ('queued', 'running', 'waiting')
        and (${opts.automationId ?? null}::uuid is null or automation_id = ${opts.automationId ?? null}::uuid)
        and (${opts.runId ?? null}::uuid is null or id = ${opts.runId ?? null}::uuid)
      returning *
    ), calls as (
      update automation_pending_calls c set status = 'canceled', decided_at = ${now}
      where c.org_id = ${tx.orgId} and c.status in ('pending', 'approving') and c.run_id in (select id from ended)
    ), notes as (
      delete from automation_note_changes n where n.org_id = ${tx.orgId} and n.state = 'held' and n.run_id in (select id from ended)
    )
    select ${RUN_COLUMNS(tx)} from ended`
}

/** The trigger and action types of automations (the labels of a run's metrics). */
export async function automationTypes(tx: OrgTx, ids: readonly string[]): Promise<Map<string, Pick<AutomationRow, 'trigger' | 'action'>>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('automations.types')<{ id: string; trigger: string; action: string }>`
    select id, trigger->>'type' as trigger, action->>'type' as action from automations
    where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, { trigger: { type: r.trigger }, action: { type: r.action } } as Pick<AutomationRow, 'trigger' | 'action'>]))
}

const lockAutomationOfRun = (tx: OrgTx, runId: string) => tx.named('automations.of_run_lock')`
  select 1 from automations a where a.org_id = ${tx.orgId} and a.id = (select automation_id from automation_runs where org_id = ${tx.orgId} and id = ${runId}) for no key update`

/** The organisation's automations that have runs going, locked before those runs are. */
export async function lockAutomationsWithRuns(tx: OrgTx): Promise<void> {
  await tx.named('automations.with_runs_lock')`
    select 1 from automations a where a.org_id = ${tx.orgId}
      and exists (select 1 from automation_runs r where r.org_id = a.org_id and r.automation_id = a.id and r.status in ('queued', 'running', 'waiting'))
    order by a.created_at, a.id for no key update`
}

/** A run, locked for the change the caller makes, after its automation (null when it is gone). */
export async function lockRun(tx: OrgTx, id: string): Promise<RunRow | null> {
  if (!UUID.test(id)) return null
  await lockAutomationOfRun(tx, id)
  const rows = await tx.named('automations.run_lock')<RunRow>`
    select ${RUN_COLUMNS(tx)} from automation_runs where org_id = ${tx.orgId} and id = ${id} for update`
  return rows[0] ?? null
}

/** Whether another run of the automation does its work now (one that waits for a person does not). */
export async function otherRunGoes(tx: OrgTx, automationId: string, runId: string): Promise<boolean> {
  const rows = await tx.named('automations.other_run_goes')<{ id: string }>`
    select id from automation_runs where org_id = ${tx.orgId} and automation_id = ${automationId} and status = 'running' and id <> ${runId} limit 1`
  return rows.length > 0
}

/** What a run that began its work keeps: the start time, and the agent job or the cloud run it started. */
export async function markRunStarted(tx: OrgTx, id: string, at: Date, work: { agentJobId?: string; threadRef?: RunRow['threadRef'] } = {}): Promise<RunRow> {
  const rows = await tx.named('automations.run_start')<RunRow>`
    update automation_runs set status = 'running', started_at = coalesce(started_at, ${at}),
      agent_job_id = coalesce(${work.agentJobId ?? null}::uuid, agent_job_id),
      thread_ref = coalesce(${(work.threadRef ?? null) as never}::jsonb, thread_ref)
    where org_id = ${tx.orgId} and id = ${id}
    returning ${RUN_COLUMNS(tx)}`
  const out = rows[0]
  if (!out) throw new Error('automations: the started run is gone')
  return out
}

/** The webhook's last status code of a run still waiting for a retry. */
export async function noteWebhookStatus(tx: OrgTx, id: string, status: number | null): Promise<void> {
  await tx.named('automations.run_webhook_status')`
    update automation_runs set webhook_status = coalesce(${status}::int, webhook_status) where org_id = ${tx.orgId} and id = ${id}`
}

/** How a run ended (its status is final afterwards). */
export interface RunEnd {
  status: 'succeeded' | 'failed' | 'skipped' | 'canceled'
  skippedReason?: AutomationSkipReason | null
  errorCode?: string | null
  costUsd?: number | null
  webhookStatus?: number | null
}

/** Ends a queued, running or waiting run at `at` (its calls still waiting for a person `canceled`); null when it had ended already. */
export async function endRunRow(tx: OrgTx, id: string, end: RunEnd, at: Date): Promise<RunRow | null> {
  const rows = await tx.named('automations.run_end')<RunRow>`
    update automation_runs set status = ${end.status}, skipped_reason = ${end.skippedReason ?? null}, error_code = ${end.errorCode ?? null},
      cost_usd = coalesce(${end.costUsd ?? null}::numeric, cost_usd), webhook_status = coalesce(${end.webhookStatus ?? null}::int, webhook_status),
      finished_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and status in ('queued', 'running', 'waiting')
    returning ${RUN_COLUMNS(tx)}`
  if (rows[0]) {
    await tx.named('automations.run_end_calls')`
      update automation_pending_calls set status = 'canceled', decided_at = ${at}
      where org_id = ${tx.orgId} and run_id = ${id} and status in ('pending', 'approving')`
  }
  return rows[0] ?? null
}

/** What the work of a run cost that was stopped with it: the run had ended before its work did, so its cost was not in it. */
export async function addStoppedCost(tx: OrgTx, id: string, costUsd: number): Promise<void> {
  await tx.named('automations.run_stopped_cost')`
    update automation_runs set cost_usd = coalesce(cost_usd, 0) + ${costUsd}::numeric where org_id = ${tx.orgId} and id = ${id}`
}

/** AUTO-1.2: an `agent_prompt` run whose answer ended with calls for a person waits, with its cost so far. */
export async function markRunWaiting(tx: OrgTx, id: string, costUsd: number | null): Promise<RunRow> {
  const rows = await tx.named('automations.run_wait')<RunRow>`
    update automation_runs set status = 'waiting', cost_usd = coalesce(${costUsd}::numeric, cost_usd)
    where org_id = ${tx.orgId} and id = ${id}
    returning ${RUN_COLUMNS(tx)}`
  const out = rows[0]
  if (!out) throw new Error('automations: the waiting run is gone')
  return out
}

/** The running run whose agent job this is (locked), or null. */
export async function runOfAgentJob(tx: OrgTx, agentJobId: string): Promise<RunRow | null> {
  const [of] = await tx.named('automations.run_of_agent_job')<{ id: string }>`
    select id from automation_runs where org_id = ${tx.orgId} and status = 'running' and agent_job_id = ${agentJobId}`
  const run = of ? await lockRun(tx, of.id) : null
  return run?.status === 'running' ? run : null
}

/** The cloud run (HND-02's `work_item_runs`) an automation run started, or null. */
export async function cloudRunOfRun(tx: OrgTx, runId: string): Promise<string | null> {
  const rows = await tx.named('automations.cloud_run_of_run')<{ id: string }>`
    select id from work_item_runs where org_id = ${tx.orgId} and automation_run_id = ${runId} order by created_at desc, id desc limit 1`
  return rows[0]?.id ?? null
}

/** The automation run a cloud run belongs to: its automation and chain depth (null for a person's run). */
export async function runOfCloudRun(tx: OrgTx, cloudRunId: string): Promise<{ automationId: string; chainDepth: number } | null> {
  if (!UUID.test(cloudRunId)) return null
  const rows = await tx.named('automations.run_of_cloud_run')<{ automationId: string; chainDepth: number }>`
    select r.automation_id as "automationId", r.chain_depth as "chainDepth"
    from work_item_runs c join automation_runs r on r.org_id = c.org_id and r.id = c.automation_run_id
    where c.org_id = ${tx.orgId} and c.id = ${cloudRunId}`
  return rows[0] ?? null
}

/**
 * The deepest chain among an automation's runs since `since` that started work: the depth of the work it does now
 * (an agent job's activity names the automation, not the run).
 */
export async function recentChainDepth(tx: OrgTx, automationId: string, since: Date): Promise<number | null> {
  const rows = await tx.named('automations.recent_chain_depth')<{ depth: number | null }>`
    select max(chain_depth)::int as depth from automation_runs
    where org_id = ${tx.orgId} and automation_id = ${automationId} and created_at >= ${since} and started_at is not null`
  return rows[0]?.depth ?? null
}

// ── the organisation's pause ─────────────────────────────────────────────────

export interface OrgPauseRow {
  pausedAt: Date
  pausedBy: string | null
}

export async function readOrgPause(tx: OrgTx, opts: { forUpdate?: boolean } = {}): Promise<OrgPauseRow | null> {
  const rows = opts.forUpdate
    ? await tx.named('automations.org_pause_lock')<{ pausedAt: Date | null; pausedBy: string | null }>`
        select automations_paused_at as "pausedAt", automations_paused_by as "pausedBy" from organizations where id = ${tx.orgId} for no key update`
    : await tx.named('automations.org_pause')<{ pausedAt: Date | null; pausedBy: string | null }>`
        select automations_paused_at as "pausedAt", automations_paused_by as "pausedBy" from organizations where id = ${tx.orgId}`
  const row = rows[0]
  return row?.pausedAt ? { pausedAt: row.pausedAt, pausedBy: row.pausedBy } : null
}

export async function writeOrgPause(tx: OrgTx, pause: OrgPauseRow | null): Promise<void> {
  await tx.named('automations.org_pause_set')`
    update organizations set automations_paused_at = ${pause?.pausedAt ?? null}, automations_paused_by = ${pause?.pausedBy ?? null}
    where id = ${tx.orgId}`
}

// ── people and the project's parts ───────────────────────────────────────────

export interface PersonName {
  /** null for a deleted account, or a person who is no longer a member (PLT-04's `users` policy hides them). */
  name: string | null
}

/** Display names of people (members of the organisation; others are left out). */
export async function peopleNames(tx: OrgTx, ids: ReadonlyArray<string | null>): Promise<Map<string, PersonName>> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null && UUID.test(id)))]
  if (unique.length === 0) return new Map()
  const rows = await tx.named('automations.people')<{ id: string; displayName: string | null; deleted: boolean }>`
    select u.id, u.display_name as "displayName", (u.deleted_at is not null) as deleted
    from users u where u.id = any(${uuidArray(unique)}::uuid[])`
  return new Map(rows.map((r) => [r.id, { name: r.deleted ? null : r.displayName }]))
}

export async function projectKeyOf(tx: OrgTx, projectId: string): Promise<string | null> {
  const rows = await tx.named('automations.project_key')<{ key: string }>`
    select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return rows[0]?.key ?? null
}

/**
 * QAL-1: whether nobody was told of this row of failures yet: of the last `streak` runs that failed or were refused, this one is the first
 * that no person started. Whoever presses Run now or Test looks at the run themselves.
 */
export async function firstUnwatchedFailure(tx: OrgTx, run: Pick<RunRow, 'id' | 'automationId'>, streak: number, refusals: readonly string[]): Promise<boolean> {
  const rows = await tx.named('automations.unwatched_failures')<{ id: string }>`
    select id from (
      select id, requested_by, test from automation_runs
      where org_id = ${tx.orgId} and automation_id = ${run.automationId}
        and (status = 'failed' or (status = 'skipped' and skipped_reason = any(${`{${refusals.join(',')}}`}::text[])))
      order by created_at desc, id desc limit ${Math.max(1, streak)}) of_row
    where requested_by is null and not test and id <> ${run.id} limit 1`
  return rows.length === 0
}

/** QAL-1: whether a run that no person started was skipped for this limit since `since` already, so that whoever is told has heard of it. */
export async function skippedForLimitSince(tx: OrgTx, run: Pick<RunRow, 'id' | 'automationId'>, reason: AutomationSkipReason, since: Date): Promise<boolean> {
  const rows = await tx.named('automations.limit_told')<{ id: string }>`
    select id from automation_runs
    where org_id = ${tx.orgId} and automation_id = ${run.automationId} and created_at >= ${since} and status = 'skipped'
      and skipped_reason = ${reason} and requested_by is null and not test and id <> ${run.id} limit 1`
  return rows.length > 0
}

/** The project's Owners and Admins (members with those roles), for notices. */
export async function projectAdmins(tx: OrgTx, projectId: string): Promise<string[]> {
  const rows = await tx.named('automations.project_admins')<{ userId: string }>`
    select pm.user_id as "userId" from spec_project_members pm
    where pm.org_id = ${tx.orgId} and pm.project_id = ${projectId} and ${runsProjectRow(tx)}
    order by pm.user_id limit 50`
  return rows.map((r) => r.userId)
}

/** Whether a repository (a `git_repositories` id) is connected to the project; an import is none (nobody pushes to it). */
export async function repositoryOfProject(tx: OrgTx, projectId: string, gitRepositoryId: string): Promise<boolean> {
  const rows = await tx.named('automations.project_repository')<{ id: string }>`
    select c.id from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.provider <> 'import'
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.git_repository_id = ${gitRepositoryId}`
  return rows.length > 0
}

/** Whether a live spec belongs to the project. */
export async function specOfProject(tx: OrgTx, projectId: string, specId: string): Promise<boolean> {
  const rows = await tx.named('automations.project_spec')<{ id: string }>`
    select id from specs where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${specId} and deleted_at is null`
  return rows.length > 0
}

/** A live document of the project: its spec (null for a project document). */
export async function documentOfProject(tx: OrgTx, projectId: string, documentId: string): Promise<{ specId: string | null } | null> {
  const rows = await tx.named('automations.project_document')<{ specId: string | null }>`
    select spec_id as "specId" from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${documentId} and deleted_at is null`
  return rows[0] ?? null
}

/** Whether a feedback theme belongs to the project. */
export async function phaseOfProject(tx: OrgTx, projectId: string, phaseId: string): Promise<boolean> {
  const rows = await tx.named('automations.phase_of_project')`select 1 from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${phaseId}`
  return rows.length > 0
}

export async function themeOfProject(tx: OrgTx, projectId: string, themeId: string): Promise<boolean> {
  const rows = await tx.named('automations.project_theme')<{ id: string }>`
    select id from feedback_themes where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${themeId}`
  return rows.length > 0
}
