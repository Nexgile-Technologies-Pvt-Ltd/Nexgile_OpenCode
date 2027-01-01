/**
 * WI-2: what the planning skills read of a project's work items, and the rule their changes keep. The skills (Phase
 * planning, Review current phase, Duplicate check) read the project through `list_work_items` (its phases and each
 * item's phase and dependencies), and Phase planning and Duplicate check change it through a Propose work item changes
 * (`propose_work_item_changes`, apps/platform-api/src/mcp/tools/propose.ts) that the person applies in the chat
 * (`applyItemChanges` in apps/platform-api/src/specs/agent-chat/proposals.ts).
 *
 * Both check the plan with `phaseOrderProblems` (@nexgile/spec-model/phase-order) on the graph read here: proposing
 * refuses a phase earlier than an item it waits for, and applying checks again against the phases and dependencies of
 * that moment (a phase reordered or a dependency added since the proposal answers 409).
 */
import type { OrgTx } from '@nexgile/db'
import { workItemKey, type WorkItemStatus } from '@nexgile/platform-client'
import type { PhaseOrderItem, PhaseOrderPhase } from '@nexgile/spec-model/phase-order'

/** A phase of the project, with its dates (`YYYY-MM-DD` or null). */
export interface ProjectPhase extends PhaseOrderPhase {
  startDate: string | null
  targetDate: string | null
  /** PAS-2: it holds work from before the project was planned here; nothing new is planned in it. */
  fromPast: boolean
}

/** The project's phases in its order (position, then id). */
export async function projectPhases(tx: OrgTx, projectId: string): Promise<ProjectPhase[]> {
  return tx.named('specs.work_items.plan_phases')<ProjectPhase>`
    select id, name, position, start_date::text as "startDate", target_date::text as "targetDate", from_past as "fromPast"
    from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId}
    order by position, id`
}

/** An item of the project as planning reads it: the graph's fields, and what a change records of it. */
export interface PlanItem extends PhaseOrderItem {
  title: string
  status: WorkItemStatus
  version: number
}

/**
 * Every item of the project (but those of a deleted spec, which nobody sees), with its phase and the items it waits
 * for, by number. A project holds a few thousand items at most, and the graph needs them all.
 */
export async function planItems(tx: OrgTx, projectId: string): Promise<PlanItem[]> {
  const rows = await tx.named('specs.work_items.plan_items')<{ id: string; projectKey: string; number: number; title: string; status: WorkItemStatus; version: number; phaseId: string | null; waitsFor: string[] }>`
    select w.id, p.key as "projectKey", w.number, w.title, w.status, w.version, w.phase_id as "phaseId",
           coalesce((select array_agg(d.waits_for_id::text order by d.waits_for_id) from work_item_dependencies d
                     where d.org_id = w.org_id and d.item_id = w.id), '{}') as "waitsFor"
    from work_items w
    join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    left join specs s on s.id = w.spec_id and s.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and s.deleted_at is null
    order by w.number`
  return rows.map((r) => ({
    id: r.id,
    key: workItemKey(r.projectKey, r.number),
    title: r.title,
    status: r.status,
    version: r.version,
    phaseId: r.phaseId,
    waitsFor: r.waitsFor,
    canceled: r.status === 'canceled',
  }))
}

/** #2231: the project's phases with those that a plan makes, behind them in their order. */
export const withNewPhases = (phases: readonly ProjectPhase[], made: ReadonlyArray<{ id: string; name: string }>): ProjectPhase[] => {
  const last = phases.reduce((n, p) => Math.max(n, p.position), -1)
  return [...phases, ...made.map(({ id, name }, i) => ({ id, name, position: last + 1 + i, startDate: null, targetDate: null, fromPast: false }))]
}

/** A phase of `phases` by its id or its name (any case), or null. */
export function phaseByRef<P extends PhaseOrderPhase>(phases: readonly P[], ref: string): P | null {
  const want = ref.trim().normalize('NFKC').toLowerCase()
  return phases.find((p) => p.id === want) ?? phases.find((p) => p.name.normalize('NFKC').toLowerCase() === want) ?? null
}

/** An item of `items` by its key (any case) or its id, or null. */
export function itemByRef<I extends Pick<PhaseOrderItem, 'id' | 'key'>>(items: readonly I[], ref: string): I | null {
  const want = ref.trim()
  return items.find((i) => i.id === want.toLowerCase()) ?? items.find((i) => i.key === want.toUpperCase()) ?? null
}
