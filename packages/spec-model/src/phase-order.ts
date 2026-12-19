/**
 * WI-2: the phase order of planning. A project's phases have an order (position, then id), and an item is never in an
 * earlier phase than an item it waits for: the work it waits for would be planned after it.
 *
 * `phaseOrderProblems` is the one check of that rule. `propose_work_item_changes` refuses a plan that breaks it
 * (apps/platform-api/src/mcp/tools/propose.ts), applying such a proposal checks it again against the phases and
 * dependencies of that moment (apps/platform-api/src/specs/agent-chat/proposals.ts), the skill test harness answers
 * with it as the tool does, and the rubrics of Phase planning and Review current phase score a run with it
 * (skills/rubric-checks.ts).
 *
 * An item or a waited-for item without a phase is not ordered, and a canceled one takes no part. Only the dependencies
 * of the items named in `only` are checked when it is given, so a project's older problems do not refuse a plan of
 * other items (Review current phase reports those).
 */

export interface PhaseOrderPhase {
  id: string;
  name: string;
  position: number;
}

export interface PhaseOrderItem {
  id: string;
  key: string;
  /** Its phase's id, or null. */
  phaseId: string | null;
  /** The ids of the items it waits for. */
  waitsFor: readonly string[];
  /** A canceled item is not ordered, and nothing waits for it any more. */
  canceled?: boolean;
}

/** A change a plan makes: another phase for the item (null: none), or the item canceled. */
export interface PhaseOrderChange {
  itemId: string;
  phaseId?: string | null;
  cancel?: boolean;
}

/** One dependency that breaks the rule: `item` (in `phase`) waits for `waitsFor`, which is in the later `waitsForPhase`. */
export interface PhaseOrderProblem {
  item: string;
  phase: string;
  waitsFor: string;
  waitsForPhase: string;
}

/** The phases' ranks in the project's order: position, then id (0 is the first). */
export function phaseRanks(phases: readonly PhaseOrderPhase[]): Map<string, number> {
  const sorted = [...phases].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return new Map(sorted.map((p, i) => [p.id, i]));
}

/**
 * The dependencies that break the rule once `changes` are made: an item in an earlier phase than an item it waits for,
 * both with a phase of `phases`, neither canceled. With `only`, the dependencies of those items (as the item that
 * waits, or the item waited for) alone. In the items' order, then each item's `waitsFor` order.
 */
export function phaseOrderProblems(
  items: readonly PhaseOrderItem[],
  phases: readonly PhaseOrderPhase[],
  changes: readonly PhaseOrderChange[] = [],
  only?: ReadonlySet<string>,
): PhaseOrderProblem[] {
  const rank = phaseRanks(phases);
  const names = new Map(phases.map((p) => [p.id, p.name]));
  const byId = new Map(items.map((i) => [i.id, { ...i }]));
  for (const c of changes) {
    const item = byId.get(c.itemId);
    if (!item) continue;
    if (c.cancel === true) item.canceled = true;
    if (c.phaseId !== undefined) item.phaseId = c.phaseId;
  }
  const out: PhaseOrderProblem[] = [];
  for (const item of byId.values()) {
    if (item.canceled || item.phaseId === null || !rank.has(item.phaseId)) continue;
    for (const id of item.waitsFor) {
      if (only && !only.has(item.id) && !only.has(id)) continue;
      const before = byId.get(id);
      if (!before || before.canceled || before.phaseId === null || !rank.has(before.phaseId)) continue;
      if (rank.get(item.phaseId)! < rank.get(before.phaseId)!) {
        out.push({ item: item.key, phase: names.get(item.phaseId)!, waitsFor: before.key, waitsForPhase: names.get(before.phaseId)! });
      }
    }
  }
  return out;
}

/** A problem in words, as a refusal names it: "BOOK-3 (Foundations) waits for BOOK-9 (Launch)". */
export const phaseOrderProblemText = (p: PhaseOrderProblem): string => `${p.item} (${p.phase}) waits for ${p.waitsFor} (${p.waitsForPhase})`;
