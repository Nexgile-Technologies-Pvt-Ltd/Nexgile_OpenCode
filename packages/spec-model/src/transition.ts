/**
 * RPL-3: the transition steps of a parity plan (docs/specs/transition.md). While an old and a new system run side by
 * side, each step says for each feature in which of them people use it, and for each kind of record which of them owns
 * it: the owner is where it is changed, and the other one reads it, gets copies, or copies its changes back.
 *
 * - A step stores only what changes with it. What it does not say is as in the step before it; before the first step
 *   every feature is used in the old system, and the old system owns every record and shares none.
 * - `featureThrough` and `recordThrough` work out how things stand in each step, and `transitionFindings` what does not
 *   fit together. The page, the API and the agent's tool all use these, so they never disagree.
 *
 * Pure and browser-safe.
 */

export const TRANSITION_USES = ['old', 'new', 'both', 'off'] as const;
/** Where people use a feature: `both` for the groups named, `off` in neither (a feature that was dropped). */
export type TransitionUse = (typeof TRANSITION_USES)[number];
export const TRANSITION_OWNERS = ['old', 'new', 'both'] as const;
/** Which system owns a kind of record. `both` is a mistake that people make, so it can be written down and is found. */
export type TransitionOwner = (typeof TRANSITION_OWNERS)[number];
/**
 * What the system that is not the owner has of the records: nothing (`none`), it `reads` them at the owner, it gets
 * `copies`, what is changed in it is copied back to the owner (`copies_back`), or both (`both_ways`).
 */
export const TRANSITION_SHARES = ['none', 'reads', 'copies', 'copies_back', 'both_ways'] as const;
export type TransitionShare = (typeof TRANSITION_SHARES)[number];

export interface TransitionFeatureRule {
  use: TransitionUse;
  /** With `both`: who uses which. */
  groups: string | null;
}
export interface TransitionRecordRule {
  owner: TransitionOwner;
  share: TransitionShare;
  /** How late a copy may be. */
  delay: string | null;
  /** What holds when both sides changed the same record. */
  conflict: string | null;
}

export interface TransitionStepLike {
  id: string;
  /** `YYYY-MM-DD`. */
  plannedOn: string | null;
  doneOn: string | null;
  wayBack: string | null;
  /** What changes with this step, by the feature's id. */
  features: ReadonlyMap<string, TransitionFeatureRule>;
  records: ReadonlyMap<string, TransitionRecordRule>;
}
export interface TransitionRecordLike {
  id: string;
  /** The features that change records of this kind. */
  features: readonly string[];
}

export const BEFORE_FEATURE: TransitionFeatureRule = { use: 'old', groups: null };
export const BEFORE_RECORD: TransitionRecordRule = { owner: 'old', share: 'none', delay: null, conflict: null };

/** How one feature or kind of record stands in a step; `own`: the step says so itself. */
export type Standing<T> = T & { own: boolean };

/** How the thing `id` stands in each of the steps, in their order. */
function through<T>(steps: readonly TransitionStepLike[], of: (step: TransitionStepLike) => ReadonlyMap<string, T>, before: T, id: string): Standing<T>[] {
  let now = before;
  return steps.map((step) => {
    const said = of(step).get(id);
    if (said) now = said;
    return { ...now, own: said !== undefined };
  });
}
export const featureThrough = (steps: readonly TransitionStepLike[], id: string) => through(steps, (s) => s.features, BEFORE_FEATURE, id);
export const recordThrough = (steps: readonly TransitionStepLike[], id: string) => through(steps, (s) => s.records, BEFORE_RECORD, id);

export type TransitionFinding =
  /** Two systems own the same kind of record. */
  | { kind: 'two_owners'; step: string; record: string }
  /** People change the record in `system`, which is not its owner, and nothing brings the change to the owner. */
  | { kind: 'no_copy_back'; step: string; record: string; feature: string; system: 'old' | 'new' }
  /** Copies are made, and nobody wrote how late one may be, or what holds after a conflict. */
  | { kind: 'copy_unclear'; step: string; record: string; missing: ReadonlyArray<'delay' | 'conflict'> }
  | { kind: 'no_way_back'; step: string }
  /** Planned before the step in front of it. */
  | { kind: 'out_of_order'; step: string; before: string };
export type TransitionFindingKind = TransitionFinding['kind'];

const COPIES: ReadonlySet<TransitionShare> = new Set(['copies', 'copies_back', 'both_ways']);
const BACK: ReadonlySet<TransitionShare> = new Set(['copies_back', 'both_ways']);
const blank = (text: string | null) => text === null || text.trim() === '';

/**
 * What does not fit together, step by step. A finding about a record is told once, at the step where it begins, not
 * again in each step after it that says nothing else. A step that is over (`doneOn`) keeps its findings: they say what
 * is wrong today.
 */
export function transitionFindings(steps: readonly TransitionStepLike[], records: readonly TransitionRecordLike[], features: ReadonlySet<string>): TransitionFinding[] {
  const uses = new Map<string, Standing<TransitionFeatureRule>[]>();
  const use = (id: string) => {
    let list = uses.get(id);
    if (!list) uses.set(id, (list = featureThrough(steps, id)));
    return list;
  };
  const byStep: TransitionFinding[][] = steps.map(() => []);
  for (const record of records) {
    const told = new Set<string>();
    recordThrough(steps, record.id).forEach((rule, n) => {
      const step = steps[n]!.id;
      const now: Array<[string, TransitionFinding]> = [];
      if (rule.owner === 'both') now.push(['two_owners', { kind: 'two_owners', step, record: record.id }]);
      else if (!BACK.has(rule.share)) {
        const other = rule.owner === 'old' ? 'new' : 'old';
        for (const id of record.features) {
          if (!features.has(id)) continue;
          const at = use(id)[n]!.use;
          if (at === other || at === 'both') now.push([`no_copy_back ${id}`, { kind: 'no_copy_back', step, record: record.id, feature: id, system: other }]);
        }
      }
      if (COPIES.has(rule.share)) {
        const missing = [...(blank(rule.delay) ? (['delay'] as const) : []), ...(BACK.has(rule.share) && blank(rule.conflict) ? (['conflict'] as const) : [])];
        if (missing.length > 0) now.push([`copy_unclear ${missing.join()}`, { kind: 'copy_unclear', step, record: record.id, missing }]);
      }
      for (const [key, finding] of now) if (!told.has(key)) byStep[n]!.push(finding);
      told.clear();
      for (const [key] of now) told.add(key);
    });
  }
  let last: { id: string; on: string } | null = null;
  steps.forEach((step, n) => {
    if (blank(step.wayBack)) byStep[n]!.unshift({ kind: 'no_way_back', step: step.id });
    if (step.plannedOn === null) return;
    if (last && step.plannedOn < last.on) byStep[n]!.unshift({ kind: 'out_of_order', step: step.id, before: last.id });
    else last = { id: step.id, on: step.plannedOn };
  });
  return byStep.flat();
}

/** The step in which things stand today: the last one that has a real date; null before the first. */
export function currentStep<S extends Pick<TransitionStepLike, 'doneOn'>>(steps: readonly S[]): S | null {
  return steps.findLast((s) => s.doneOn !== null) ?? null;
}

/** `date` moved by whole days; dates are `YYYY-MM-DD`. */
export function moveDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
