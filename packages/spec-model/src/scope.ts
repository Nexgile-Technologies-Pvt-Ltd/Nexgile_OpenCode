/**
 * SCP-11: what fits before a date. Beside each requirement stand its importance, its value, a rough effort and the other
 * requirements it needs (docs/specs/scope.md); `scopeCut` says which of them fit into the days a team has. Pure and
 * browser-safe.
 *
 * **The order.** Must before should before could, then the most value for each day of effort (one without a value comes
 * after those with one), then the higher value, the smaller effort and the order of the text. A requirement that others
 * need stands just before the first one that needs it, however unimportant it is by itself.
 *
 * **The line** stands before the first requirement that does not fit any more together with what it needs, so nothing
 * less important is kept while something more important is left out. Those further down that would still fit in what is
 * left are named (`also`): a person may take them too.
 *
 * A requirement without effort is never counted as nothing: it is listed apart, and named where something that is kept
 * needs it.
 */

import { parseStableCriterionId, parseStableRequirementId } from './requirement-ids.ts';
import { writtenAnchorId } from './source-anchors.ts';

export const REQUIREMENT_IMPORTANCE = ['must', 'should', 'could', 'not_now'] as const;
export type RequirementImportance = (typeof REQUIREMENT_IMPORTANCE)[number];

/** Rough sizes, for who does not want to name days. */
export const EFFORT_SIZES = ['S', 'M', 'L'] as const;
export type EffortSize = (typeof EFFORT_SIZES)[number];

export interface ScopeSettings {
  /** The days a size stands for. */
  days: Record<EffortSize, number>;
  /** The board warns when more than this share of the effort (in percent) is "must". */
  mustShare: number;
}

export const DEFAULT_SCOPE_SETTINGS: ScopeSettings = Object.freeze({ days: Object.freeze({ S: 1, M: 3, L: 8 }), mustShare: 60 });

/** An effort as it is written down: a size, or days; at most one of them. */
export interface RequirementEffort {
  size: EffortSize | null;
  days: number | null;
}

/** The effort in days; null when nobody said it. */
export const effortDays = (effort: RequirementEffort, settings: Pick<ScopeSettings, 'days'>): number | null => effort.days ?? (effort.size ? settings.days[effort.size] : null);

export interface ScopeItem {
  /** Names it among the items. */
  key: string;
  /** Null: nobody sorted it yet. */
  importance: RequirementImportance | null;
  /** 1 (little) to 5. */
  value: number | null;
  /** Null: nobody estimated it. */
  days: number | null;
  /** The keys of those it needs. One that is not among the items is left out of account. */
  needs: readonly string[];
}

export interface ScopeCutRow {
  key: string;
  days: number;
  /** The days of all up to here. */
  total: number;
  /** `in`: above the line; `also`: below it, and would still fit in what is left; `out`: does not fit. */
  state: 'in' | 'also' | 'out';
  /** It stands here because this one needs it, before its own turn. */
  neededBy: string | null;
  /** It is "not now", or not sorted yet, and comes back because of `neededBy`. */
  returns: boolean;
}

/** One without effort that something kept needs: the days are more than they say. */
export interface ScopeUncounted {
  key: string;
  neededBy: string;
  state: 'in' | 'also';
  returns: boolean;
}

export interface ScopeCut {
  /** The requirements with an importance and an effort: `in`, then `also`, then `out`, each in the order they are taken. */
  rows: ScopeCutRow[];
  /** The days above the line. */
  used: number;
  /** The days left above the line; null without a capacity (then everything is `in`). */
  left: number | null;
  /** Those with an importance and no effort: not counted. */
  withoutEffort: string[];
  /** Those nobody sorted, apart from the ones that something kept needs. */
  unsorted: string[];
  uncounted: ScopeUncounted[];
  /** One without effort, so nobody knows whether it fits, needs one below the line. */
  atRisk: Array<{ key: string; needs: string; state: 'also' | 'out' }>;
}

const RANK: Record<RequirementImportance, number> = { must: 0, should: 1, could: 2, not_now: 3 };
/** Days have two decimals: sums of them are made of whole hundredths. */
const hundredths = (days: number | null) => Math.round((days ?? 0) * 100);
const sum = (days: readonly number[]) => days.reduce((n, d) => n + hundredths(d), 0) / 100;

/** Must first, then the most value for a day; stable, so equal ones stay in the order of the text. */
export function compareScopeItems(a: ScopeItem, b: ScopeItem): number {
  const rank = (a.importance ? RANK[a.importance] : 4) - (b.importance ? RANK[b.importance] : 4);
  if (rank !== 0) return rank;
  // two fractions compared without dividing: 5 for 3 days is more than 3 for 2
  const [ratioA, ratioB] = [(a.value ?? 0) * hundredths(b.days), (b.value ?? 0) * hundredths(a.days)];
  return Number(a.days === null) - Number(b.days === null) || ratioB - ratioA || (b.value ?? 0) - (a.value ?? 0) || hundredths(a.days) - hundredths(b.days);
}

/** What fits into `capacity` days (null: no limit); see the file's comment. */
export function scopeCut(items: readonly ScopeItem[], capacity: number | null): ScopeCut {
  const byKey = new Map(items.map((i) => [i.key, i]));
  /** `item` with everything it needs and needs of those, what is needed first. A loop, which nobody can write down, ends. */
  const withNeeds = (item: ScopeItem): ScopeItem[] => {
    const out: ScopeItem[] = [];
    const seen = new Set<string>();
    const visit = (i: ScopeItem) => {
      if (seen.has(i.key)) return;
      seen.add(i.key);
      for (const need of i.needs) {
        const needed = byKey.get(need);
        if (needed) visit(needed);
      }
      out.push(i);
    };
    visit(item);
    return out;
  };

  const wanted = (i: ScopeItem) => i.importance !== null && i.importance !== 'not_now';
  const turns = items.filter((i) => wanted(i) && i.days !== null).sort(compareScopeItems);
  const room = capacity === null ? null : hundredths(capacity);
  let used = 0;
  let isCut = false;
  const states = new Map<string, 'in' | 'also'>();
  let also = 0;
  for (const item of turns) {
    if (states.has(item.key)) continue;
    const group = withNeeds(item).filter((i) => i.days !== null && !states.has(i.key));
    const days = group.reduce((n, i) => n + hundredths(i.days), 0);
    const fits = room === null || used + also + days <= room;
    if (!fits) isCut = true;
    else {
      for (const i of group) states.set(i.key, isCut ? 'also' : 'in');
      if (isCut) also += days;
      else used += days;
    }
  }

  // the rows: each group in its turn, those that are kept first
  const rows: ScopeCutRow[] = [];
  const uncounted = new Map<string, ScopeUncounted>();
  const placed = new Set<string>();
  let total = 0;
  for (const state of ['in', 'also', 'out'] as const) {
    for (const item of turns) {
      if ((states.get(item.key) ?? 'out') !== state) continue;
      for (const i of withNeeds(item)) {
        if (i.days === null) {
          if (state !== 'out' && !uncounted.has(i.key)) uncounted.set(i.key, { key: i.key, neededBy: item.key, state, returns: !wanted(i) });
          continue;
        }
        if (placed.has(i.key)) continue;
        placed.add(i.key);
        total += hundredths(i.days);
        rows.push({ key: i.key, days: i.days, total: total / 100, state: states.get(i.key) ?? 'out', neededBy: i === item ? null : item.key, returns: !wanted(i) });
      }
    }
  }

  const below = new Map(rows.flatMap((r) => (r.state === 'in' ? [] : [[r.key, r.state] as const])));
  const kept = new Set([...uncounted.keys(), ...rows.filter((r) => r.state !== 'out').map((r) => r.key)]);
  const withoutEffort = items.filter((i) => wanted(i) && i.days === null);
  return {
    rows,
    used: used / 100,
    left: room === null ? null : (room - used) / 100,
    withoutEffort: withoutEffort.map((i) => i.key),
    unsorted: items.filter((i) => i.importance === null && !kept.has(i.key)).map((i) => i.key),
    uncounted: [...uncounted.values()],
    atRisk: withoutEffort.flatMap((i) => withNeeds(i).flatMap((n) => (below.has(n.key) ? [{ key: i.key, needs: n.key, state: below.get(n.key)! }] : []))),
  };
}

export interface ScopeMove {
  key: string;
  from: RequirementImportance | null;
  to: RequirementImportance;
}

/**
 * What changes when a person takes the proposal: what does not fit becomes "not now", and what comes back because
 * something kept needs it gets that one's importance. `takeAlso`: those below the line that would still fit are kept too.
 */
export function scopeMoves(items: readonly ScopeItem[], cut: Pick<ScopeCut, 'rows' | 'uncounted'>, takeAlso: boolean): ScopeMove[] {
  const byKey = new Map(items.map((i) => [i.key, i]));
  return [...cut.rows, ...cut.uncounted].flatMap((row): ScopeMove[] => {
    const from = byKey.get(row.key)!.importance;
    if (row.state === 'in' || (takeAlso && row.state === 'also')) return row.returns ? [{ key: row.key, from, to: byKey.get(row.neededBy!)!.importance! }] : [];
    // one without effort stays where it is: nobody knows whether it fits
    return row.returns || !('days' in row) ? [] : [{ key: row.key, from, to: 'not_now' }];
  });
}

export interface ScopeSums {
  /** The days of each column, of those that have an effort. */
  days: Record<RequirementImportance, number>;
  /** Must, should and could together: what is planned. */
  planned: number;
  /** The share of "must" in what is planned, in percent (0 to 100); null when nothing planned has an effort. */
  mustShare: number | null;
}

export function scopeSums(items: readonly Pick<ScopeItem, 'importance' | 'days'>[]): ScopeSums {
  const of = (importance: RequirementImportance) => sum(items.flatMap((i) => (i.importance === importance && i.days !== null ? [i.days] : [])));
  const days = { must: of('must'), should: of('should'), could: of('could'), not_now: of('not_now') };
  const planned = sum([days.must, days.should, days.could]);
  return { days, planned, mustShare: planned > 0 ? (days.must / planned) * 100 : null };
}

/** The way back from `to` to `from` over what each needs, both ends included: then `from` cannot need `to`. Null when there is none. */
export function needsLoop(needs: ReadonlyMap<string, readonly string[]>, from: string, to: string): string[] | null {
  const cameFrom = new Map<string, string | null>([[to, null]]);
  const queue = [to];
  for (let at = 0; at < queue.length; at++) {
    const key = queue[at]!;
    if (key === from) {
      const way: string[] = [];
      for (let k: string | null = key; k !== null; k = cameFrom.get(k) ?? null) way.push(k);
      return way.reverse();
    }
    for (const next of needs.get(key) ?? []) {
      if (cameFrom.has(next)) continue;
      cameFrom.set(next, key);
      queue.push(next);
    }
  }
  return null;
}

/** The requirement that a task's `_Requirements:_` entry names: `3.2` and `3` are of `3`, `AC-CHK-003.1` of `REQ-CHK-003`. */
export function requirementIdOf(id: string): string {
  const stable = parseStableCriterionId(id);
  if (stable) return stable.requirementId;
  if (parseStableRequirementId(id)) return id.trim().toUpperCase();
  return /^(\d+)\.\d+$/.exec(id.trim())?.[1] ?? id.trim();
}

/**
 * The IDs, as the document writes them, of the requirements that are "not now". One that the document writes twice counts
 * only when both are: a task names it by its number, which does not say which of them it means.
 */
export function notNowIds(rows: ReadonlyArray<{ anchor: string; importance: RequirementImportance | null }>): Set<string> {
  const others = new Set(rows.filter((r) => r.importance !== 'not_now').map((r) => writtenAnchorId(r.anchor).id));
  return new Set(rows.filter((r) => r.importance === 'not_now').map((r) => writtenAnchorId(r.anchor).id).filter((id) => !others.has(id)));
}

/** Whether everything that `ids` name is among the requirements that are "not now"; `specName:` before an ID means the spec's own. */
export function isNotNow(notNow: ReadonlySet<string>, ids: readonly string[], specName: string): boolean {
  if (notNow.size === 0 || ids.length === 0) return false;
  const prefix = `${specName}:`;
  return ids.every((id) => notNow.has(requirementIdOf(id.startsWith(prefix) ? id.slice(prefix.length) : id)));
}

export interface ScopedTask {
  id: string;
  parentId: string | null;
  /** What its `_Requirements:_` lines name. */
  requirements: readonly string[];
  /** It has a work item already. */
  hasItem: boolean;
}

/**
 * The task lines that nobody makes a work item of: those that are only for requirements that are "not now", and a task
 * that names no requirement and has only such tasks under it. One with a task under it that is made stays, as its parent.
 */
export function tasksLeftOut(tasks: readonly ScopedTask[], notNow: ReadonlySet<string>, specName: string): Set<string> {
  const out = new Set<string>();
  if (notNow.size === 0) return out;
  const children = new Map<string, ScopedTask[]>();
  for (const t of tasks) if (t.parentId !== null) children.set(t.parentId, [...(children.get(t.parentId) ?? []), t]);
  // a task stands after the one it is under, so from the end each one's children are known
  for (const task of [...tasks].reverse()) {
    const under = children.get(task.id) ?? [];
    const own = isNotNow(notNow, task.requirements, specName);
    if (task.hasItem || !under.every((c) => out.has(c.id))) continue;
    if (own || (task.requirements.length === 0 && under.length > 0)) out.add(task.id);
  }
  return out;
}
