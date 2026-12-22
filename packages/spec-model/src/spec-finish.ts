/**
 * When a spec is finished (DOC-1): its phases approved and its work items done. Pure and browser-safe; `features.ts`
 * exports it too.
 */
import { flowPhases, isGatedFlow, type SpecFlow } from './flows.ts';
import type { SpecDocKind } from './types.ts';

/** A work item's status as stored (`work_items.status`: the category of a project's own status, WI-4). */
export type FinishItemStatus = 'backlog' | 'ready' | 'blocked' | 'in_progress' | 'in_review' | 'done' | 'canceled';

/** What {@link specFinished} reads of a spec's workflow (`workflow.json`). */
export interface FinishWorkflow {
  flow: SpecFlow;
  approvals: Partial<Record<SpecDocKind, unknown>>;
}

/**
 * Whether a spec is finished: every phase of its flow approved (a Quick spec has no gates) and every one of its work
 * items Done or Canceled, with at least one Done. A spec without work items, or whose items were all canceled, built
 * nothing yet, so it is not finished; a new Quick spec would otherwise count as finished the moment it is made.
 * `items` may hold each status once (the statuses a spec's items have) or once an item: only which occur matters.
 */
export function specFinished(workflow: FinishWorkflow, items: readonly { status: FinishItemStatus }[]): boolean {
  if (isGatedFlow(workflow.flow) && flowPhases(workflow.flow).some((phase) => !workflow.approvals[phase])) return false;
  return items.some((i) => i.status === 'done') && items.every((i) => i.status === 'done' || i.status === 'canceled');
}
