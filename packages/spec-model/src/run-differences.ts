/**
 * RPL-6: what an old and a new system answered differently on the same input, run by run (docs/specs/parallel-runs.md). A
 * difference is one field of one case with its two values. Those of a known reason are under an expected difference (a
 * rule); the rest are grouped by field and pattern, so that a person decides each kind once.
 *
 * - **Amounts are decimals** (`parseDecimal`), never floating point: whole numbers of the smallest place, as BigInt.
 * - **A rule** (`ruleFinder`) names a field and what has to be true of the two values, for all groups of cases or for some.
 *   `rounded`: equal after rounding (half away from zero). `below`: the difference is smaller than an amount. `to_zero`: the new
 *   value is 0 and the old one smaller than an amount; `from_zero`: the other way round. `values`: the values are in a list; a side without a list takes every value. `date`: both are the same date, written in another way
 *   (`parseDate`). `any`: every difference of the field, which needs groups.
 *   It holds until its last day, that day included.
 * - **A pattern** (`groupDifferences`) says what rows have in common: the same two values, the same amount more or less, or, for
 *   what is left, a kind such as `to_zero` or `larger`. The key of a pattern comes from the values alone, so the same
 *   difference finds its group again the next night. The patterns of known groups go first. The same date in another format is
 *   one kind whatever the day is: its values are others every night.
 *
 * Pure and browser-safe.
 */

/** `n` whole units of 10^-s. */
export interface Decimal {
  n: bigint;
  s: number;
}
/** Digits before and after the point that an amount may have. */
export const DECIMAL_DIGITS = { whole: 30, places: 20 } as const;
const DECIMAL = new RegExp(`^([+-]?)(\\d{1,${DECIMAL_DIGITS.whole}})(?:\\.(\\d{1,${DECIMAL_DIGITS.places}}))?$`);

/** The amount a text is, or null: digits with a point, no separators of thousands, no exponent, no currency. */
export function parseDecimal(text: string): Decimal | null {
  const m = DECIMAL.exec(text.trim());
  if (!m) return null;
  const places = m[3] ?? '';
  const n = BigInt(m[2]! + places);
  return { n: m[1] === '-' ? -n : n, s: places.length };
}

const units = (d: Decimal, s: number): bigint => d.n * 10n ** BigInt(s - d.s);
const absolute = (n: bigint): bigint => (n < 0n ? -n : n);
export function compareDecimals(a: Decimal, b: Decimal): -1 | 0 | 1 {
  const s = Math.max(a.s, b.s);
  const [x, y] = [units(a, s), units(b, s)];
  return x < y ? -1 : x > y ? 1 : 0;
}
export function subtract(a: Decimal, b: Decimal): Decimal {
  const s = Math.max(a.s, b.s);
  return { n: units(a, s) - units(b, s), s };
}
export const magnitude = (d: Decimal): Decimal => ({ n: absolute(d.n), s: d.s });
/** To so many places, a half away from zero. */
export function roundDecimal(d: Decimal, places: number): Decimal {
  if (d.s <= places) return d;
  const unit = 10n ** BigInt(d.s - places);
  const rounded = (absolute(d.n) + unit / 2n) / unit;
  return { n: d.n < 0n ? -rounded : rounded, s: places };
}
/** Without the zeros at the end: the same text for the same amount. */
export function decimalText(d: Decimal): string {
  const digits = absolute(d.n).toString().padStart(d.s + 1, '0');
  const places = d.s === 0 ? '' : digits.slice(-d.s).replace(/(?<!0)0+$/, '');
  return `${d.n < 0n ? '-' : ''}${digits.slice(0, digits.length - d.s)}${places && `.${places}`}`;
}

const YEAR_FIRST = /^(\d{4})(?:-(\d{1,2})-(\d{1,2})|\/(\d{1,2})\/(\d{1,2})|\.(\d{1,2})\.(\d{1,2})|(\d{2})(\d{2})|年(\d{1,2})月(\d{1,2})日)/;
const YEAR_LAST = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})/;
const TIME = /^(?:(?:T|\s+)(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * The date and time a text says, in one form, or null when it says none or could mean two days. The year comes first
 * (2026-12-14, 2026/12/14, 2026.12.14, 20261214, 2026年12月14日) or last: then points mean the day first (14.12.2026), and slashes
 * and dashes count only when the numbers leave one reading, because a system that swaps day and month must not go unseen.
 * No time is midnight. A zone is part of the answer: two texts in two zones are not called the same.
 */
export function parseDate(text: string): string | null {
  const given = text.trim();
  let [year, month, day] = ['', 0, 0] as [string, number, number];
  let rest: string;
  const first = YEAR_FIRST.exec(given);
  if (first) {
    const [m, d] = first.slice(2).filter((x) => x !== undefined);
    [year, month, day] = [first[1]!, Number(m), Number(d)];
    rest = given.slice(first[0].length);
  } else {
    const last = YEAR_LAST.exec(given);
    if (!last) return null;
    const [a, b] = [Number(last[1]), Number(last[3])];
    if (last[2] !== '.' && a <= 12 && b <= 12 && a !== b) return null;
    [year, month, day] = last[2] !== '.' && b > 12 ? [last[4]!, a, b] : [last[4]!, b, a];
    rest = given.slice(last[0].length);
  }
  const time = TIME.exec(rest);
  if (!time) return null;
  const [hours, minutes, seconds] = [Number(time[1] ?? 0), Number(time[2] ?? 0), Number(time[3] ?? 0)];
  const at = new Date(Date.UTC(Number(year), month - 1, day));
  if (year < '1000' || month < 1 || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day || hours > 23 || minutes > 59 || seconds > 59) return null;
  const two = (n: number) => String(n).padStart(2, '0');
  const zone = /^[+-]00:?00$/.test(time[5] ?? '') ? 'Z' : (time[5] ?? '').replace(':', '');
  return `${year}-${two(month)}-${two(day)}T${two(hours)}:${two(minutes)}:${two(seconds)}.${(time[4] ?? '').replace(/(?<!0)0+$/, '')}${zone}`;
}
/** Whether two texts are the same date, written in another way or not. */
export function sameDate(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const date = parseDate(a);
  return date !== null && date === parseDate(b);
}

export interface Difference {
  field: string;
  /** Null: the case has no value there. */
  old: string | null;
  new: string | null;
  /** The group of cases: a country, a kind of customer. */
  group: string | null;
}

/** The same amount or the same words: 4.90 and 4.9 are. */
export function sameValue(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const [x, y] = [parseDecimal(a), parseDecimal(b)];
  return x !== null && y !== null ? compareDecimals(x, y) === 0 : a.trim() === b.trim();
}
/** What a value is compared by: an amount without zeros at the end, or the words. */
export function valueKey(value: string | null): string | null {
  if (value === null) return null;
  const d = parseDecimal(value);
  return d ? decimalText(d) : value.trim();
}

export type DifferenceWhen =
  | { kind: 'rounded'; places: number }
  | { kind: 'below' | 'to_zero' | 'from_zero'; amount: string }
  | { kind: 'values'; old: readonly string[] | null; new: readonly string[] | null }
  | { kind: 'date' }
  | { kind: 'any' };
export interface DifferenceRule {
  field: string;
  when: DifferenceWhen;
  /** Only for cases of these groups; null: for all. */
  groups: readonly string[] | null;
  /** `YYYY-MM-DD`: the last day it holds. */
  until: string | null;
}

interface Read {
  amount: Decimal | null;
  key: string;
}
const read = (value: string | null): Read => {
  const amount = value === null ? null : parseDecimal(value);
  return { amount, key: amount ? decimalText(amount) : (value ?? '').trim() };
};
type Test = (old: Read, now: Read) => boolean;
/** What a rule asks of the two values, with its own amounts and lists read once. */
function testOf(when: DifferenceWhen): Test {
  if (when.kind === 'any') return () => true;
  if (when.kind === 'date') return (a, b) => sameDate(a.key, b.key);
  if (when.kind === 'values') {
    const keys = (list: readonly string[] | null) => (list === null ? null : new Set(list.map((v) => read(v).key)));
    const [old, now] = [keys(when.old), keys(when.new)];
    return (a, b) => (old === null || old.has(a.key)) && (now === null || now.has(b.key));
  }
  if (when.kind === 'rounded') return (a, b) => a.amount !== null && b.amount !== null && compareDecimals(roundDecimal(a.amount, when.places), roundDecimal(b.amount, when.places)) === 0;
  const amount = parseDecimal(when.amount);
  if (when.kind !== 'below') {
    const small = (zero: Read, other: Read) => amount !== null && zero.amount?.n === 0n && other.amount !== null && compareDecimals(magnitude(other.amount), amount) < 0;
    return when.kind === 'to_zero' ? (a, b) => small(b, a) : (a, b) => small(a, b);
  }
  return (a, b) => amount !== null && a.amount !== null && b.amount !== null && compareDecimals(magnitude(subtract(b.amount, a.amount)), amount) < 0;
}
/** Whether the values are what a rule waits for; the field, the group and the day are not looked at. */
export const whenHolds = (when: DifferenceWhen, row: Pick<Difference, 'old' | 'new'>): boolean => testOf(when)(read(row.old), read(row.new));

export const ruleApplies = (rule: Pick<DifferenceRule, 'until'>, day: string): boolean => rule.until === null || day <= rule.until;
/** Finds the first of these rules by which a difference of a run of this day is an expected one; null when there is none. */
export function ruleFinder<R extends DifferenceRule>(rules: readonly R[], day: string): (row: Difference) => R | null {
  const byField = Map.groupBy(
    rules.filter((rule) => ruleApplies(rule, day)).map((rule) => ({ rule, groups: rule.groups === null ? null : new Set(rule.groups), test: testOf(rule.when) })),
    ({ rule }) => rule.field,
  );
  return (row) => {
    const mine = byField.get(row.field);
    if (!mine) return null;
    const [old, now] = [read(row.old), read(row.new)];
    return mine.find((r) => (r.groups === null || (row.group !== null && r.groups.has(row.group))) && r.test(old, now))?.rule ?? null;
  };
}

export const DIFFERENCE_KINDS = ['emptied', 'filled', 'to_zero', 'from_zero', 'larger', 'smaller', 'date', 'text'] as const;
/** `emptied`: the new system has no value there, `filled`: the old one had none. `date`: the same date in another format. `text`: other words. */
export type DifferenceKind = (typeof DIFFERENCE_KINDS)[number];
export type DifferencePattern =
  /** The same two values in every case. */
  | { kind: 'pair'; old: string | null; new: string | null }
  /** The same amount more, or less (`by` below zero), in every case. */
  | { kind: 'by'; by: string }
  | { kind: DifferenceKind };

export const patternKey = (p: DifferencePattern): string => (p.kind === 'pair' ? JSON.stringify(['pair', valueKey(p.old), valueKey(p.new)]) : p.kind === 'by' ? JSON.stringify(['by', p.by]) : p.kind);

/** How much more the new amount is, with the places it was written with; null when one of the two is none. */
const moreBy = (row: Pick<Difference, 'old' | 'new'>): Decimal | null => {
  const [a, b] = [row.old === null ? null : parseDecimal(row.old), row.new === null ? null : parseDecimal(row.new)];
  return a && b ? subtract(b, a) : null;
};
const differenceBy = (row: Difference): string | null => {
  const by = moreBy(row);
  return by && decimalText(by);
};
export function kindOfDifference(row: Pick<Difference, 'old' | 'new'>): DifferenceKind {
  if (row.new === null) return 'emptied';
  if (row.old === null) return 'filled';
  if (sameDate(row.old, row.new)) return 'date';
  const [a, b] = [parseDecimal(row.old), parseDecimal(row.new)];
  if (!a || !b) return 'text';
  if (b.n === 0n) return 'to_zero';
  if (a.n === 0n) return 'from_zero';
  return compareDecimals(b, a) > 0 ? 'larger' : 'smaller';
}

/** Rows a pattern of values needs, unless it covers every row of its field that is left and their kind is not known yet. */
const PATTERN_ROWS = 5;
/** `by` is chosen over the values themselves only when it covers this many times as many rows. */
const BY_OVER_PAIR = 1.25;

export interface DifferenceGroup {
  field: string;
  pattern: DifferencePattern;
  key: string;
  /** The rows of the input, by number. */
  rows: number[];
}

/**
 * The groups of these rows, by field and pattern, the largest of a field first. `known`: the patterns of the groups the plan
 * has already, by field. At most `most` new patterns of values are found; what is left goes by its kind.
 */
export function groupDifferences(rows: readonly Difference[], known: ReadonlyMap<string, readonly DifferencePattern[]> = new Map(), most = 200): DifferenceGroup[] {
  const out: DifferenceGroup[] = [];
  let left = most;
  const byField = Map.groupBy(
    rows.map((_, n) => n),
    (n) => rows[n]!.field,
  );
  for (const [field, all] of byField) {
    const keys = all.map((n) => {
      const by = differenceBy(rows[n]!);
      return { n, pair: patternKey({ kind: 'pair', old: rows[n]!.old, new: rows[n]!.new }), by: by === null ? null : patternKey({ kind: 'by', by }), amount: by };
    });
    type Keyed = (typeof keys)[number];
    const found = new Map<string, DifferenceGroup>();
    const put = (key: string, pattern: DifferencePattern, row: Keyed) => {
      const group = found.get(key);
      if (group) group.rows.push(row.n);
      else found.set(key, { field, pattern, key, rows: [row.n] });
    };
    const mine = new Map((known.get(field) ?? []).map((p) => [patternKey(p), p]));
    let open = keys.filter((row) => {
      const key = mine.has(row.pair) ? row.pair : row.by !== null && mine.has(row.by) ? row.by : null;
      if (key !== null) put(key, mine.get(key)!, row);
      // the two values say nothing here: they are others on every day
      else if (sameDate(rows[row.n]!.old, rows[row.n]!.new)) put('date', { kind: 'date' }, row);
      else return true;
      return false;
    });
    while (open.length > 0 && left > 0) {
      const pairs = Map.groupBy(open, (row) => row.pair);
      const bys = Map.groupBy(
        open.filter((row) => row.by !== null),
        (row) => row.by!,
      );
      // a few rows are a pattern only when they are all there is, and when nobody knows their kind yet: one difference that was
      // among others yesterday and is alone today is the same kind
      const enough = (list: readonly Keyed[]) => list.length >= PATTERN_ROWS || (list.length === open.length && !list.every((row) => mine.has(kindOfDifference(rows[row.n]!))));
      // the largest classes in one pass; a class is looked at again when another one took rows of it
      const classes = [
        ...[...pairs].map(([key, list]) => ({ key, list, by: false })),
        // values that make up nearly all of an amount say more than the amount
        ...[...bys].filter(([, list]) => list.length > BY_OVER_PAIR * largestPair(list, pairs)).map(([key, list]) => ({ key, list, by: true })),
      ]
        .filter((c) => enough(c.list))
        .sort((a, b) => b.list.length - a.list.length || Number(a.by) - Number(b.by) || (a.key < b.key ? -1 : 1));
      if (classes.length === 0) break;
      const taken = new Set<number>();
      let again = false;
      for (const c of classes) {
        if (left === 0) break;
        if (c.list.some((row) => taken.has(row.n))) {
          again = true;
          continue;
        }
        const first = rows[c.list[0]!.n]!;
        for (const row of c.list) {
          put(c.key, c.by ? { kind: 'by', by: c.list[0]!.amount! } : { kind: 'pair', old: first.old, new: first.new }, row);
          taken.add(row.n);
        }
        left -= 1;
      }
      open = open.filter((row) => !taken.has(row.n));
      if (!again) break;
    }
    for (const row of open) {
      const kind = kindOfDifference(rows[row.n]!);
      put(kind, { kind }, row);
    }
    out.push(...[...found.values()].sort((a, b) => b.rows.length - a.rows.length || (a.key < b.key ? -1 : 1)));
  }
  return out;
}

const largestPair = (list: ReadonlyArray<{ pair: string }>, pairs: ReadonlyMap<string, readonly unknown[]>): number => {
  let most = 0;
  for (const row of list) most = Math.max(most, pairs.get(row.pair)!.length);
  return most;
};

/** Values and groups a rule that is offered names one by one; more of them are no list. */
const LISTED = { values: 20, groups: 5 } as const;

/** The narrowest rule that holds for all of these rows of one field: what the form for an expected difference starts with. */
export function ruleFor(rows: readonly Difference[]): Pick<DifferenceRule, 'when' | 'groups'> {
  const distinct = (values: ReadonlyArray<string | null>) => new Map(values.map((v) => [valueKey(v) ?? '', v ?? '']));
  const groups = new Set(rows.map((r) => r.group));
  const named = groups.has(null) || groups.size > LISTED.groups ? null : ([...groups] as string[]).sort();
  if (rows.length > 0 && rows.every((r) => sameDate(r.old, r.new))) return { when: { kind: 'date' }, groups: named };
  const [old, now] = [distinct(rows.map((r) => r.old)), distinct(rows.map((r) => r.new))];
  const amounts = rows.flatMap((r) => {
    const by = moreBy(r);
    return by === null ? [] : [magnitude(by)];
  });
  if (amounts.length === rows.length && (old.size > 1 || now.size > 1)) {
    // the places of the side that has fewer of them: that system rounds
    const most = (values: ReadonlyArray<string | null>) => values.reduce((n, v) => Math.max(n, parseDecimal(v!)!.s), 0);
    const places = Math.min(most(rows.map((r) => r.old)), most(rows.map((r) => r.new)));
    if (rows.every((r) => whenHolds({ kind: 'rounded', places }, r))) return { when: { kind: 'rounded', places }, groups: named };
  }
  if (old.size <= LISTED.values && now.size <= LISTED.values) return { when: { kind: 'values', old: [...old.values()], new: [...now.values()] }, groups: named };
  if (amounts.length === rows.length) {
    const largest = amounts.reduce((a, b) => (compareDecimals(a, b) < 0 ? b : a));
    // of small amounts that become 0, any other small difference is none
    const zero = (value: string | null) => parseDecimal(value!)!.n === 0n;
    const kind = rows.every((r) => zero(r.new)) ? 'to_zero' : rows.every((r) => zero(r.old)) ? 'from_zero' : 'below';
    // one more of the last place: the largest difference is below it
    return { when: { kind, amount: decimalText({ n: largest.n + 1n, s: largest.s }) }, groups: named };
  }
  if (now.size <= LISTED.values) return { when: { kind: 'values', old: null, new: [...now.values()] }, groups: named };
  if (old.size <= LISTED.values) return { when: { kind: 'values', old: [...old.values()], new: null }, groups: named };
  return { when: { kind: 'any' }, groups: named };
}
