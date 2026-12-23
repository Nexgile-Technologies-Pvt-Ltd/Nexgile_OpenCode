/**
 * RPL-5: the rows of switch-over plans, their steps, runs and the runs' logs (`cutover_plans`, `cutover_steps`,
 * `cutover_runs`, `cutover_entries`). Whoever writes holds the plan's row, or the run's.
 */
import type { OrgTx } from '@nexgile/db'
import type { CutoverEntryKind, CutoverKind, CutoverOutcome, CutoverPlan, CutoverProposedStep, CutoverRunKind } from '@nexgile/platform-client'
import type { CutoverPlanLike } from '@nexgile/spec-model/cutover'
import { uuidArray } from '../work-items/rules.ts'

/** Somebody with an account, or a name the team typed; null once the account is deleted. */
export type Who = { userId: string } | { name: string } | null

export interface StepRow {
  id: string
  version: number
  kind: CutoverKind
  name: string
  owner: Who
  deputy: Who
  startsAt: string | null
  minutes: number
  waitsFor: string[]
  check: string | null
  undo: string | null
  conditions: string[]
}

export interface PlanRow {
  id: string
  projectId: string
  version: number
  name: string
  timeZone: string
  startsAt: string
  endsAt: string
  contacts: string | null
  parityPlanId: string | null
  proposal: { id: string; at: string; steps: CutoverProposedStep[] } | null
}

/** What a run follows: the plan as it was, with the ids of its people. */
export interface RunPlan extends Pick<PlanRow, 'name' | 'timeZone' | 'startsAt' | 'endsAt' | 'contacts'> {
  steps: StepRow[]
}

export interface RunRow {
  id: string
  planId: string
  projectId: string
  kind: CutoverRunKind
  plan: RunPlan
  startedBy: string | null
  startedAt: Date
  endedAt: Date | null
  outcome: CutoverOutcome | null
  lateMinutes: number | null
  documentId: string | null
}
export type RunHead = Omit<RunRow, 'plan'>

export interface EntryRow {
  n: number
  at: Date
  by: string | null
  kind: CutoverEntryKind
  step: string | null
  condition: number | null
  text: string | null
  open: string[]
}

/** The plan as `@nexgile/spec-model/cutover` reads it. */
export const asPlan = (plan: Pick<RunPlan, 'timeZone' | 'startsAt' | 'endsAt'>, steps: readonly StepRow[]): CutoverPlanLike => ({
  timeZone: plan.timeZone,
  startsAt: plan.startsAt,
  endsAt: plan.endsAt,
  steps: steps.map((s) => ({ id: s.id, kind: s.kind, startsAt: s.startsAt, minutes: s.minutes, waitsFor: s.waitsFor, owned: s.owner !== null, undo: s.undo !== null, conditions: s.conditions.length })),
})

const PLAN = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", version, name, time_zone as "timeZone", starts_at as "startsAt", ends_at as "endsAt", contacts, parity_plan_id as "parityPlanId", proposal`

/** The project's plans, the newest first. */
export async function readPlans(tx: OrgTx, projectId: string): Promise<PlanRow[]> {
  return tx.named('specs.cutover.plans')<PlanRow>`
    select ${PLAN(tx)} from cutover_plans where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc`
}

export async function readPlan(tx: OrgTx, projectId: string, planId: string, opts: { lock?: boolean } = {}): Promise<PlanRow | null> {
  const [plan] = await tx.named('specs.cutover.plan')<PlanRow>`
    select ${PLAN(tx)} from cutover_plans where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${planId.toLowerCase()} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return plan ?? null
}

export async function insertPlan(tx: OrgTx, plan: PlanRow, by: string, at: Date): Promise<void> {
  await tx.named('specs.cutover.plan_insert')`
    insert into cutover_plans (id, org_id, project_id, parity_plan_id, name, time_zone, starts_at, ends_at, contacts, created_by, created_at, updated_at)
    values (${plan.id}, ${tx.orgId}, ${plan.projectId}, ${plan.parityPlanId}, ${plan.name}, ${plan.timeZone}, ${plan.startsAt}, ${plan.endsAt}, ${plan.contacts}, ${by}, ${at}, ${at})`
}

/** Writes the plan's own fields as they are now, as another version. */
export async function writePlan(tx: OrgTx, plan: PlanRow, at: Date): Promise<void> {
  await tx.named('specs.cutover.plan_update')`
    update cutover_plans set name = ${plan.name}, time_zone = ${plan.timeZone}, starts_at = ${plan.startsAt}, ends_at = ${plan.endsAt}, contacts = ${plan.contacts}, parity_plan_id = ${plan.parityPlanId},
      version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${plan.id}`
}

export async function writeProposal(tx: OrgTx, planId: string, proposal: PlanRow['proposal'], at: Date): Promise<void> {
  await tx.named('specs.cutover.proposal')`
    update cutover_plans set proposal = nullif((${{ v: proposal }}::jsonb) -> 'v', 'null'::jsonb), updated_at = ${at} where org_id = ${tx.orgId} and id = ${planId}`
}

export async function deletePlanRow(tx: OrgTx, planId: string): Promise<void> {
  await tx.named('specs.cutover.plan_delete')`delete from cutover_plans where org_id = ${tx.orgId} and id = ${planId}`
}

/** The parity plans of the project, which a switch-over plan can belong to. */
export async function readParityPlans(tx: OrgTx, projectId: string): Promise<{ id: string; name: string }[]> {
  return tx.named('specs.cutover.parity_plans')<{ id: string; name: string }>`
    select id, name from parity_plans where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc`
}

type StepColumns = Omit<StepRow, 'owner' | 'deputy'> & { ownerId: string | null; ownerName: string | null; deputyId: string | null; deputyName: string | null }
const who = (id: string | null, name: string | null): Who => (id ? { userId: id } : name ? { name } : null)

/** The steps of a plan in the order of its list. */
export async function readSteps(tx: OrgTx, planId: string): Promise<StepRow[]> {
  const rows = await tx.named('specs.cutover.steps')<StepColumns>`
    select id, version, kind, name, owner_id as "ownerId", owner_name as "ownerName", deputy_id as "deputyId", deputy_name as "deputyName", starts_at as "startsAt", minutes,
      waits_for::text[] as "waitsFor", check_text as "check", undo_text as undo, conditions
    from cutover_steps where org_id = ${tx.orgId} and plan_id = ${planId} order by position, id`
  return rows.map(({ ownerId, ownerName, deputyId, deputyName, ...s }) => ({ ...s, owner: who(ownerId, ownerName), deputy: who(deputyId, deputyName) }))
}

export async function countSteps(tx: OrgTx, projectId: string): Promise<Map<string, number>> {
  const rows = await tx.named('specs.cutover.step_counts')<{ id: string; n: number }>`
    select plan_id as id, count(*)::int as n from cutover_steps where org_id = ${tx.orgId} and project_id = ${projectId} group by plan_id`
  return new Map(rows.map((r) => [r.id, r.n]))
}

const idOf = (w: Who) => (w && 'userId' in w ? w.userId : null)
const nameOf = (w: Who) => (w && 'name' in w ? w.name : null)

/**
 * Writes the list as it is in `next`: the steps that are not in it any more go, new ones come, and the place of each is its
 * place in the list. Only what differs from `before` is written, so that a step nobody touched keeps its version.
 */
export async function writeSteps(tx: OrgTx, plan: Pick<PlanRow, 'id' | 'projectId'>, before: readonly StepRow[], next: readonly StepRow[], by: string, at: Date): Promise<void> {
  const was = new Map(before.map((s, n) => [s.id, { step: s, n }]))
  const now = new Set(next.map((s) => s.id))
  const gone = before.filter((s) => !now.has(s.id)).map((s) => s.id)
  if (gone.length > 0) await tx.named('specs.cutover.step_delete')`delete from cutover_steps where org_id = ${tx.orgId} and plan_id = ${plan.id} and id = any(${uuidArray(gone)}::uuid[])`
  const rows = next.flatMap((s, position) => {
    const old = was.get(s.id)
    const same = old !== undefined && Bun.deepEquals(old.step, s)
    if (same && old.n === position) return []
    const { owner, deputy, ...rest } = s
    // a step that only moved in the list is the same step to whoever has it open
    return [{ ...rest, position, version: old && !same ? s.version + 1 : s.version, ownerId: idOf(owner), ownerName: nameOf(owner), deputyId: idOf(deputy), deputyName: nameOf(deputy) }]
  })
  if (rows.length === 0) return
  await tx.named('specs.cutover.step_write')`
    insert into cutover_steps (id, org_id, project_id, plan_id, position, kind, name, owner_id, owner_name, deputy_id, deputy_name, starts_at, minutes, waits_for, check_text, undo_text, conditions, version, created_by, created_at, updated_at)
    select w.id, ${tx.orgId}, ${plan.projectId}, ${plan.id}, w.position, w.kind, w.name, w."ownerId", w."ownerName", w."deputyId", w."deputyName", w."startsAt", w.minutes,
      array(select v::uuid from jsonb_array_elements_text(w."waitsFor") with ordinality as e(v, o) order by o), w."check", w.undo, w.conditions, w.version, ${by}, ${at}, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as w(id uuid, position int, kind text, name text, "ownerId" uuid, "ownerName" text, "deputyId" uuid, "deputyName" text, "startsAt" text, minutes int, "waitsFor" jsonb, "check" text, undo text, conditions jsonb, version int)
    on conflict (id) do update set position = excluded.position, kind = excluded.kind, name = excluded.name, owner_id = excluded.owner_id, owner_name = excluded.owner_name, deputy_id = excluded.deputy_id,
      deputy_name = excluded.deputy_name, starts_at = excluded.starts_at, minutes = excluded.minutes, waits_for = excluded.waits_for, check_text = excluded.check_text, undo_text = excluded.undo_text,
      conditions = excluded.conditions, version = excluded.version, updated_at = excluded.updated_at`
}

const RUN = (tx: OrgTx) => tx.fragment`
  id, plan_id as "planId", project_id as "projectId", kind, started_by as "startedBy", started_at as "startedAt", ended_at as "endedAt", outcome, late_minutes as "lateMinutes", document_id as "documentId"`

/** The runs of these plans without what they follow, the newest first. */
export async function readRuns(tx: OrgTx, planIds: readonly string[], opts: { going?: boolean } = {}): Promise<RunHead[]> {
  if (planIds.length === 0) return []
  return tx.named('specs.cutover.runs')<RunHead>`
    select ${RUN(tx)} from cutover_runs where org_id = ${tx.orgId} and plan_id = any(${uuidArray(planIds)}::uuid[]) ${opts.going ? tx.fragment`and ended_at is null` : tx.fragment``}
    order by started_at desc, id desc`
}

export async function readRun(tx: OrgTx, projectId: string, planId: string, runId: string, opts: { lock?: boolean } = {}): Promise<RunRow | null> {
  const [run] = await tx.named('specs.cutover.run')<RunRow>`
    select ${RUN(tx)}, plan from cutover_runs where org_id = ${tx.orgId} and project_id = ${projectId} and plan_id = ${planId.toLowerCase()} and id = ${runId.toLowerCase()}
    ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return run ?? null
}

export async function insertRun(tx: OrgTx, run: Pick<RunRow, 'id' | 'planId' | 'projectId' | 'kind' | 'plan' | 'startedAt'> & { startedBy: string }): Promise<void> {
  await tx.named('specs.cutover.run_insert')`
    insert into cutover_runs (id, org_id, project_id, plan_id, kind, plan, started_by, started_at)
    values (${run.id}, ${tx.orgId}, ${run.projectId}, ${run.planId}, ${run.kind}, (${{ v: run.plan }}::jsonb) -> 'v', ${run.startedBy}, ${run.startedAt})`
}

export async function endRun(tx: OrgTx, runId: string, end: { at: Date; outcome: CutoverOutcome; lateMinutes: number | null }): Promise<void> {
  await tx.named('specs.cutover.run_end')`
    update cutover_runs set ended_at = ${end.at}, outcome = ${end.outcome}, late_minutes = ${end.lateMinutes} where org_id = ${tx.orgId} and id = ${runId}`
}

export async function setRunDocument(tx: OrgTx, runId: string, documentId: string): Promise<void> {
  await tx.named('specs.cutover.run_document')`update cutover_runs set document_id = ${documentId} where org_id = ${tx.orgId} and id = ${runId}`
}

export async function readEntries(tx: OrgTx, runId: string): Promise<EntryRow[]> {
  return tx.named('specs.cutover.entries')<EntryRow>`
    select n, at, by_user as by, kind, step_id as step, condition, body as text, open_steps::text[] as open from cutover_entries where org_id = ${tx.orgId} and run_id = ${runId} order by n`
}

export async function insertEntry(tx: OrgTx, runId: string, e: EntryRow): Promise<void> {
  await tx.named('specs.cutover.entry_insert')`
    insert into cutover_entries (org_id, run_id, n, at, by_user, kind, step_id, condition, body, open_steps)
    values (${tx.orgId}, ${runId}, ${e.n}, ${e.at}, ${e.by}, ${e.kind}, ${e.step}, ${e.condition}, ${e.text}, ${uuidArray(e.open)}::uuid[])`
}

/** The document a run's record became, while it is there. */
export async function readRecord(tx: OrgTx, documentId: string | null): Promise<CutoverRecord | null> {
  if (documentId === null) return null
  const [doc] = await tx.named('specs.cutover.record')<CutoverRecord>`
    select id, name, title from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`
  return doc ?? null
}
export interface CutoverRecord {
  id: string
  name: string
  title: string
}

export type PlanProposal = NonNullable<CutoverPlan['proposal']>
