/**
 * OLD-4: what kind of difference there is between a rule of today and what an old handbook says (docs/specs/old-specs.md).
 *
 * The agent that reads both names the kind. Two things are not left to it: a statement in another unit ("24 months", "2 years";
 * "10 thousand EUR", "10,000 EUR") is no difference, and the largest amount of money that either side names puts a difference
 * first in its list. Pure and browser-safe.
 */
import { numbersThatDiffer, ruleNumbers } from './rule-numbers.ts';

/**
 * - `value`: another number, amount, percentage or length of time ("after 60 days", "after 90 days"), or another value of the
 *   same thing (another state, another code).
 * - `condition`: it depends on another field, or another condition, exception or edge ("more than 10,000", "from 10,000").
 * - `period`: another day, or it holds from or until another day, or in another rhythm (each month, each quarter).
 */
export const SAID_DIFFERENCES = ['value', 'condition', 'period'] as const;
export type SaidDifference = (typeof SAID_DIFFERENCES)[number];

/** What an answer says a difference is; null when it does not. */
export const saidDifference = (v: unknown): SaidDifference | null => {
  const said = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return SAID_DIFFERENCES.find((k) => k === said) ?? null;
};

// ── units ───────────────────────────────────────────────────────────────────

const AMOUNT = String.raw`\d+(?:[.,\u00a0\u202f ]\d{3}(?!\d))*(?:[.,]\d+)?`;
/** "10 thousand EUR", "10k", "EUR 10k", "10 TEUR", "2.5 Mio. EUR". A bare "m" is metres or minutes, so it needs the currency. */
const SCALED = new RegExp(String.raw`(?<![\p{L}\p{N}.,])(${AMOUNT})\s?(k|thousand|tausend|tsd\.?|t(?=€|eur\b)|mio\.?|mn|millions?|millionen|m(?=\s?(?:€|eur|usd|gbp|chf|\$|£)))(?=€|eur|\P{L}|$)`, 'giu');

/** The number that these signs write; NaN for none. */
function valueOf(digits: string): number {
  const s = digits.replace(/[\u00a0\u202f ]/g, '');
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (last < 0) return Number(s);
  const isThousands = s.length - last - 1 === 3 && !(s.includes('.') && s.includes(','));
  return isThousands ? Number(s.replace(/[.,]/g, '')) : Number(`${s.slice(0, last).replace(/[.,]/g, '')}.${s.slice(last + 1)}`);
}

/** "ten thousand". */
const IN_WORDS = /(?<!\p{L})(\p{L}{3,6}) (thousand|tausend|million|millionen|millions)(?!\p{L})/giu;

const timesOf = (word: string): number => (/^(?:k|t)/iu.test(word) ? 1_000 : 1_000_000);

/** "10 thousand", "ten thousand" and "10k" as full numbers. */
function fullAmounts(text: string): string {
  return text
    .normalize('NFC')
    .replace(IN_WORDS, (whole: string, number: string, word: string) => {
      const said = ruleNumbers(number)[0]?.key;
      return said && /^\d+$/.test(said) ? `${Number(said) * timesOf(word)}` : whole;
    })
    .replace(SCALED, (_, digits: string, word: string) => ` ${valueOf(digits) * timesOf(word)} `)
    .replace(/[ \u00a0\u202f]+/g, ' ');
}

const DAYS = /^(\d+) s$/;
const MONTHS = /^(\d+) months$/;
const DAY = 86_400;

/** The keys that a length of time stands for: a month counts as 30 days here, a year as 360 or 365. */
function alike(key: string): string[] {
  const [, seconds] = DAYS.exec(key) ?? [];
  if (seconds !== undefined) {
    const days = Number(seconds) / DAY;
    if (days >= 30 && days % 30 === 0) return [key, `${days / 30} months`];
    if (days >= 365 && days % 365 === 0) return [key, `${(days / 365) * 12} months`];
    return [key];
  }
  const [, months] = MONTHS.exec(key) ?? [];
  if (months === undefined) return [key];
  const n = Number(months);
  return [key, `${n * 30 * DAY} s`, ...(n % 12 === 0 ? [`${(n / 12) * 365 * DAY} s`] : [])];
}

/**
 * Whether the two sentences have the same quantities, at least one of them written in another way: "24 months" and "2 years",
 * "10 thousand EUR" and "EUR 10,000". Two that write them alike differ in something else, if they differ.
 */
export function sameInOtherUnits(one: string, other: string): boolean {
  const written = numbersThatDiffer(one, [other]);
  const [a, b] = [ruleNumbers(fullAmounts(one)), ruleNumbers(fullAmounts(other))];
  const covers = (list: typeof a, by: typeof b) => list.every((n) => n.article || by.some((m) => alike(n.key).includes(m.key) || alike(m.key).includes(n.key)));
  if (!covers(a, b) || !covers(b, a) || (a.every((n) => n.article) && b.every((n) => n.article))) return false;
  // the same key, and another unit or another way to write it ("2 years", "24 months")
  const unitOf = (n: string) => n.replace(/[\d.,\s\u00a0\u202f]+/g, '').toLowerCase();
  const units = (list: typeof a) => list.filter((n) => !n.article).map((n) => unitOf(n.written)).toSorted().join(' ');
  return written !== null || units(ruleNumbers(one)) !== units(ruleNumbers(other));
}

/** The kind of a difference when nobody said it: by the days and numbers that one side has and the other has not. */
export function kindBetween(old: string, now: string): SaidDifference {
  const isDate = (key: string) => key.endsWith(' date');
  const only = (a: string, b: string) => {
    const there = new Set(ruleNumbers(b).map((n) => n.key));
    return ruleNumbers(a).filter((n) => !n.article && !there.has(n.key));
  };
  const differ = [...only(old, now), ...only(now, old)];
  if (differ.some((n) => isDate(n.key))) return 'period';
  return differ.length > 0 ? 'value' : 'condition';
}

// ── money ───────────────────────────────────────────────────────────────────

const MONEY = /^(-?\d+(?:\.\d+)?) (?:EUR|USD|GBP|CHF)$/;
/** What a stored amount holds at most. */
const MONEY_MAX = 1e15;

/** The largest amount of money that the texts name, whatever its currency: what orders a list. Null when they name none. */
export function largestMoney(texts: ReadonlyArray<string | null>): number | null {
  const amounts = texts.flatMap((t) => (t === null ? [] : ruleNumbers(fullAmounts(t)))).flatMap(({ key }) => {
    const value = Number(MONEY.exec(key)?.[1] ?? Number.NaN);
    return Number.isFinite(value) ? [Math.min(MONEY_MAX, Math.abs(value))] : [];
  });
  return amounts.length === 0 ? null : Math.max(...amounts);
}
