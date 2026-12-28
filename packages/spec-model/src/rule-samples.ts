/**
 * OLD-5: how sure one can be of the rules that were read in an old system (docs/specs/rule-checks.md#how-sure-can-we-be).
 * Experts grade rules that chance picked, and from their grades follows a share of right ones, with the range in which the
 * share of all rules lies.
 *
 * - **The draw** (`drawSample`) is one order of rules: each prefix of it is a sample, so that more rules are the next ones of the
 *   same draw. Rules lie in layers (an area, apart where money moves). Each place goes to the layer that is furthest behind its
 *   share (the method of Webster), and in it to the rule whose rank is the lowest. The rank comes from the seed and the
 *   rule alone, so the same seed gives the same sample, whatever the order of the rules, and nobody chooses.
 * - **The figure** (`figureOf`) weighs each layer by how many rules it has, because layers with money have more places than their size
 *   gives them. The range is Wilson's for 95 %, with the number of grades that a plain sample as sure as this one would have.
 *   When every rule is graded there is no doubt left, and the range is the share.
 * - **How many** (`rulesNeeded`): the first length of the order whose range is as narrow as the goal asks. It is looked at after each
 *   twenty grades. A sample ends when its range is narrow enough and never because the share looks low or high until then: in 1,000
 *   simulated samples the range then holds the true share as often as it says, and with an early end it does not (rule-samples.test.ts).
 *
 * Pure and browser-safe.
 */
import { ruleNumbers } from './rule-numbers.ts';

/** 95 %. */
export const Z95 = 1.959963984540054;
/** Places that a rule has where money moves, for each one that another rule has. */
export const MONEY_WEIGHT = 2;
/** The figure is worked out again after so many grades. */
export const GRADES_BETWEEN = 20;
/** One of so many rules is given to two experts. */
export const DOUBLE_EVERY = 10;

// ── where money moves ───────────────────────────────────────────────────────

const MONEY_WORDS = [
  'pay', 'pays', 'paid', 'unpaid', 'paying', 'payable', 'payments?', 'repay\\w*', 'premiums?', 'fees?', 'prices?', 'pric(?:e|es|ing)', 'costs?', 'charges?', 'charged', 'surcharges?', 'refund\\w*', 'reimburs\\w*',
  'invoic\\w*', 'bill(?:s|ed|ing)?', 'commissions?', 'interest', 'instal?lments?', 'loans?', 'debts?', 'credit(?:s|ed)?', 'debit(?:s|ed)?', 'tax(?:es|ed)?', 'vat', 'discounts?', 'rebates?', 'bonus(?:es)?', 'salar(?:y|ies)', 'wages?',
  'pensions?', 'annuit(?:y|ies)', 'deductibles?', 'balances?', 'amounts?', 'payouts?', 'surrender values?', 'sums? insured', 'sums? assured', 'money', 'cash',
  'zahl(?:t|en|ung|ungen|bar)', 'bezahl\\w*', 'auszahlung\\w*', 'einzahlung\\w*', 'beitr(?:ag|äge|ags|ages|ägen)', 'prämien?', 'gebühr(?:en)?', 'preise?s?', 'kosten', 'zuschl(?:ag|äge)', 'erstatt\\w*', 'rechnung(?:en)?', 'provision(?:en)?', 'zins(?:en|satz)?',
  'raten?', 'darlehen', 'schulden?', 'gutschrift(?:en)?', 'lastschrift(?:en)?', 'steuern?', 'rabatt\\w*', 'selbstbehalt\\w*', 'betr(?:ag|äge|ags|ages|ägen)', 'rückkaufswerte?s?', 'versicherungssummen?', 'geld', 'renten?',
];
const MONEY_WORD = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${MONEY_WORDS.join('|')})(?![\p{L}\p{N}])`, 'iu');
const CURRENCY = / (?:EUR|USD|GBP|CHF)$/;

/** Whether the rule decides about money: it names an amount of it, or one of the words for it. */
export const movesMoney = (text: string): boolean => MONEY_WORD.test(text) || ruleNumbers(text).some((n) => CURRENCY.test(n.key));

// ── layers ──────────────────────────────────────────────────────────────────

export interface RuleToDraw {
  id: string;
  /** The feature document it stands in. */
  area: string;
  money: boolean;
}

export interface Layer {
  /** Null: small areas together, each of which has too few rules for a place of its own. */
  area: string | null;
  money: boolean;
  ruleIds: string[];
}

const weightOf = (l: Pick<Layer, 'money'> & { size: number }): number => l.size * (l.money ? MONEY_WEIGHT : 1);

/** The layers of these rules for a sample of `size`: areas whose share is below one place lie together, apart where money moves. */
export function layersOf(rules: readonly RuleToDraw[], size: number): Layer[] {
  const own = [...Map.groupBy(rules, (r) => `${r.money ? 1 : 0} ${r.area}`).values()].map((list) => ({ area: list[0]!.area, money: list[0]!.money, size: list.length, ruleIds: list.map((r) => r.id) }));
  const all = own.reduce((n, l) => n + weightOf(l), 0);
  const isSmall = (l: (typeof own)[number]) => (weightOf(l) / all) * size < 1;
  const layers: Layer[] = own.filter((l) => !isSmall(l)).map(({ area, money, ruleIds }) => ({ area, money, ruleIds }));
  for (const money of [true, false]) {
    const small = own.filter((l) => l.money === money && isSmall(l));
    if (small.length > 0) layers.push({ area: small.length === 1 ? small[0]!.area : null, money, ruleIds: small.flatMap((l) => l.ruleIds) });
  }
  // the order of the rules says nothing: the layers stand in one of their own
  return layers.toSorted((a, b) => Number(b.money) - Number(a.money) || Number(a.area === null) - Number(b.area === null) || ((a.area ?? '') < (b.area ?? '') ? -1 : 1));
}

// ── the draw ────────────────────────────────────────────────────────────────

export interface Drawn {
  ruleId: string;
  /** Its layer's place in the list. */
  layer: number;
}

/**
 * The first `max` rules of the draw, in their order. `rank`: a text for each rule that nobody can foresee without the seed (a digest of
 * both); two rules never have the same one.
 */
export function drawSample(layers: readonly Layer[], max: number, rank: (ruleId: string) => string): Drawn[] {
  const queues = layers.map((l) => l.ruleIds.map((id) => ({ id, at: rank(id) })).toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)));
  const weights = layers.map((l) => weightOf({ money: l.money, size: l.ruleIds.length }));
  const taken = layers.map(() => 0);
  const out: Drawn[] = [];
  while (out.length < max) {
    let next = -1;
    let most = 0;
    for (const [i, w] of weights.entries()) {
      if (taken[i]! >= queues[i]!.length) continue;
      const due = w / (2 * taken[i]! + 1);
      if (due > most) [next, most] = [i, due];
    }
    if (next === -1) break;
    out.push({ ruleId: queues[next]![taken[next]!]!.id, layer: next });
    taken[next]!++;
  }
  return out;
}

/**
 * Whether the rule at this place (from 1) is given to two experts: one in each ten places, and `pick` says which (a number that the
 * seed gives for the ten, at least 0).
 */
export const isDouble = (place: number, pick: (ten: number) => number): boolean => {
  const ten = Math.ceil(place / DOUBLE_EVERY);
  return (place - 1) % DOUBLE_EVERY === pick(ten) % DOUBLE_EVERY;
};

// ── the figure ──────────────────────────────────────────────────────────────

/** Shares from 0 to 1. */
export interface Range {
  share: number;
  from: number;
  to: number;
}

/** Wilson's range for a share that `n` grades of a plain sample gave; `n` can be infinite. */
export function wilson(share: number, n: number): Range {
  if (n === Number.POSITIVE_INFINITY) return { share, from: share, to: share };
  const zz = Z95 ** 2;
  const middle = (share + zz / (2 * n)) / (1 + zz / n);
  const half = (Z95 / (1 + zz / n)) * Math.sqrt((share * (1 - share)) / n + zz / (4 * n * n));
  return { share, from: Math.max(0, Math.min(share, middle - half)), to: Math.min(1, Math.max(share, middle + half)) };
}

export interface LayerGrades {
  /** Rules that the layer has altogether. */
  size: number;
  /** Rules of it that somebody graded, and how many of those are right. */
  graded: number;
  right: number;
}

/**
 * Grades of a plain sample that would be as sure as these: fewer than there are, because layers with money have more places than their size
 * gives them, and more where much of a layer is graded. Infinite once all are.
 *
 * The rules of a layer that nobody graded are taken to be like the others, which nobody knows: such grades are never surer than if they had been
 * drawn from all rules. So a small area that is graded to the last rule says little about a large one of which nobody knows a rule.
 */
export function plainGrades(layers: ReadonlyArray<Pick<LayerGrades, 'size' | 'graded'>>): number {
  const known = layers.filter((l) => l.graded > 0);
  const all = known.reduce((n, l) => n + l.size, 0);
  const doubt = known.reduce((n, l) => n + (l.size <= 1 ? 0 : ((l.size / all) ** 2 / l.graded) * ((l.size - l.graded) / (l.size - 1))), 0);
  const ofKnown = doubt <= 0 ? Number.POSITIVE_INFINITY : 1 / doubt;
  if (known.length === layers.length) return ofKnown;
  const size = layers.reduce((n, l) => n + l.size, 0);
  const graded = known.reduce((n, l) => n + l.graded, 0);
  return Math.min(ofKnown, (graded * (size - 1)) / (size - graded));
}

/** The share of right rules among all, with its range; null while none is graded. A layer without a grade counts as the others do. */
export function figureOf(layers: readonly LayerGrades[]): Range | null {
  const known = layers.filter((l) => l.graded > 0);
  if (known.length === 0) return null;
  const all = known.reduce((n, l) => n + l.size, 0);
  return wilson(Math.min(1, Math.max(0, known.reduce((n, l) => n + (l.size / all) * (l.right / l.graded), 0))), plainGrades(layers));
}

// ── the goal ────────────────────────────────────────────────────────────────

export interface Goal {
  /** The share of right rules that is wanted, from 0 to 1. */
  share: number;
  /** Half of the range that is narrow enough, from 0 to 1. */
  within: number;
}

/** Half of a range, as the goal means it. */
export const halfOf = (r: Pick<Range, 'from' | 'to'>): number => (r.to - r.from) / 2;
const isNarrow = (r: Range, goal: Pick<Goal, 'within'>): boolean => halfOf(r) <= goal.within + 1e-9;

/**
 * How many rules from the beginning of the draw make the range as narrow as the goal asks, when this share of them is right:
 * always whole twenties, since the figure is worked out again after each of them, or all of the draw. `sizes`: rules of each layer.
 * `atLeast`: never fewer than so many.
 */
export function rulesNeeded(draw: ReadonlyArray<Pick<Drawn, 'layer'>>, sizes: readonly number[], share: number, goal: Pick<Goal, 'within'>, atLeast = 1): number {
  const taken = sizes.map(() => 0);
  for (const [i, d] of draw.entries()) {
    taken[d.layer]!++;
    if (i + 1 < atLeast || (i + 1) % GRADES_BETWEEN !== 0) continue;
    const layers = sizes.map((size, l) => ({ size, graded: taken[l]! }));
    if (isNarrow(wilson(share, plainGrades(layers)), goal)) return i + 1;
  }
  return draw.length;
}

/**
 * How the goal lies to a figure that is narrow enough: `met`, the share is as high; `possible`, it lies in the range; `missed`, it is
 * above the range. Nothing is said of it before: chance puts the goal outside of an early range far more often than five times in a
 * hundred, because it is looked at again and again.
 */
export type GoalStand = 'met' | 'possible' | 'missed';

export const goalStand = (figure: Range, goal: Pick<Goal, 'share'>): GoalStand => (figure.share >= goal.share - 1e-9 ? 'met' : figure.to >= goal.share - 1e-9 ? 'possible' : 'missed');

/**
 * Whether no more grades are needed. `first`: how many the goal asked for at the beginning: with fewer, a run of luck would end a sample too
 * early. `isAll`: every rule of the draw is graded.
 */
export const isEnough = (figure: Range, goal: Pick<Goal, 'within'>, { graded, first, isAll }: { graded: number; first: number; isAll: boolean }): boolean => isAll || (graded >= first && isNarrow(figure, goal));

/** In whole percent. One that is not all is never said to be all, and one that is something never nothing. */
export const wholePercent = (share: number): number => (share <= 0 ? 0 : share >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(share * 100))));

/** A figure in whole percent. The range is rounded outwards: it never says more than is known. What a computer calls 0.9400000000000001 is 94 %. Without a doubt there is one number. */
export const figurePercents = ({ share, from, to }: Range): Range => {
  const percent = wholePercent(share);
  return to - from < 1e-9 ? { share: percent, from: percent, to: percent } : { share: percent, from: Math.floor(from * 100 + 1e-6), to: Math.ceil(to * 100 - 1e-6) };
};
