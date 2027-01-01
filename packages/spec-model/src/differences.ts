/**
 * DFT-1: when two findings are the same difference between code and documents, and when its sides agree again
 * (docs/specs/drift-checks.md, "Differences").
 *
 * **The fingerprint** of a difference is made of its places: the criterion or the heading of a document, and the file and the
 * name of a piece of code (`KEEP_DAYS`), never line numbers, a commit or the words of the question, which every check writes
 * anew. Its parts are compared one by one (`likeness`), because parts move: a document renumbers its criteria, a file gets
 * another name. What only looks alike stays apart: two values under one criterion, one name in two files.
 *
 * **The value** of a side is the few words it comes to: `90 days`, `60 days`. It follows the text it was read from
 * (`followValue`), and the sides agree when all of them come to one value (`sidesAgree`). Whatever cannot be told from
 * numbers and names is left to the next check of the agent: nothing here guesses.
 *
 * Pure and browser-safe.
 */
import { codeSigns } from './code-evidence.ts';
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { resolveSourceAnchor, wordOverlap, wordsOf, type SourceAnchor } from './source-anchors.ts';
import { replaceBetween } from './text-ends.ts';
import { numbersInDigits } from './written-numbers.ts';
import { valueKey, valuesIn, type WrittenValue } from './written-values.ts';

export const DIFFERENCE_SIDES = ['requirement', 'design', 'code'] as const;
export type DifferenceSide = (typeof DIFFERENCE_SIDES)[number];

// ---- numbers ----

const SMALL = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ENGLISH = new Map<string, number>([['one', 1], ...SMALL.map((w, i): [string, number] => [w, i + 2]), ...TENS.map((w, i): [string, number] => [w, (i + 2) * 10])]);
/** `ninety`, `forty-five`; "one" alone is as often a word as a number. */
const ENGLISH_NUMBER = new RegExp(`\\b(${TENS.join('|')})(?:[-\\s](one|${SMALL.slice(0, 8).join('|')}))?\\b|\\b(${SMALL.join('|')})\\b`, 'gi');

/** In this order: an ID (`AC-002.2`), a name (`sha256`), a day, a time, a hexadecimal number, a number, also one that begins with its point (`VALUE .35.`). Only the last four count. */
const TOKEN = /[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){0,9}-\d+(?:\.\d+)*|[A-Za-z\u00c0-\u024f_$][\w$\u00c0-\u024f]*|(\d{4}-\d{2}-\d{2}(?![\d-]))|(\d{1,2}:\d{2}(?::\d{2})?)(?!\d)|(0[xX][0-9a-fA-F]+)|(\d{1,3}(?:[,'\u2019\u00a0\u202f]\d{3})+(?!\d)(?:\.\d+)?|\d+(?:_\d+)*(?:\.\d+)*|(?<![\w$.)\]])\.\d+(?!\.?\d))/g;

interface NumberAt {
  /** The number as it is compared: `1,000` and `1_000` are `1000`. */
  is: string;
  at: number;
  length: number;
}

function numbersAt(text: string): NumberAt[] {
  const out: NumberAt[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const [all, day, time, hex, number] = m;
    const at = m.index;
    if (day || time) out.push({ is: all, at, length: all.length });
    else if (hex) out.push({ is: String(Number(hex)), at, length: all.length });
    else if (number) {
      const plain = number.replace(/[,'\u2019\u00a0\u202f_]/g, '');
      const value = Number(plain);
      const minus = text[at - 1] === '-' && (at === 1 || /[\s=(:,[<>]/.test(text[at - 2]!));
      out.push({ is: Number.isFinite(value) ? String(minus ? -value : value) : plain, at: minus ? at - 1 : at, length: all.length + (minus ? 1 : 0) });
    }
  }
  return out;
}

/**
 * A sentence with its numbers in digits, `ninety days` included. How a number is written in a document, `written-values.ts` says, as for the
 * search of a changed value (SOU-3): `5.000 €`, `EUR 5k` and `fünftausend Euro` are 5000. What it reads as TOKEN does stays as it is written.
 */
const inDigits = (text: string): string =>
  numbersInDigits(writtenPlainly(text)).replace(ENGLISH_NUMBER, (_all, tens: string | undefined, one: string | undefined, small: string | undefined) =>
    String(small ? ENGLISH.get(small.toLowerCase())! : ENGLISH.get(tens!.toLowerCase())! + (one ? ENGLISH.get(one.toLowerCase())! : 0)),
  );

function writtenPlainly(text: string): string {
  let out = text;
  for (const { form, number, amount, times } of valuesIn(text).reverse()) {
    const isDollar = text[number.from - 1] === '$';
    if (form.as === 'digits' ? form.thousands !== '.' && form.thousands !== ' ' && form.decimal !== ',' && form.scale === '' && !isDollar : form.as !== 'words') continue;
    const value = Math.abs(Number((amount / times).toPrecision(12)));
    // "one" alone is as often a word as a number
    if (form.as === 'words' && value === 1) continue;
    // `$5` is a name in code, and five dollars here
    out = `${out.slice(0, number.from)}${isDollar ? ' ' : ''}${value}${out.slice(number.to)}`;
  }
  return out;
}

/** The numbers a side says, in its order: days, times and numbers, no part of an ID or a name. A share in code counts in percent as well, as a document writes it. */
export function numbersOf(text: string, side: DifferenceSide): string[] {
  if (side !== 'code') return numbersAt(inDigits(text)).map((n) => n.is);
  return numbersAt(withoutComments(text)).flatMap(({ is }) => [is, ...(Math.abs(Number(is)) < 1 ? [inPercent(is) ?? []].flat() : [])]);
}

// ---- values ----

const MINUTES = 60;
const HOURS = 60 * MINUTES;
const DAYS = 24 * HOURS;
/** Seconds of one of these units. A month is no number of days. */
const DURATIONS = new Map<string, number>(
  ([['ms msec millisecond milliseconds', 0.001], ['s sec secs second seconds', 1], ['m min mins minute minutes', MINUTES], ['h hr hrs hour hours', HOURS], ['d day days', DAYS], ['w week weeks', 7 * DAYS]] as const).flatMap(([names, seconds]) =>
    names.split(' ').map((n): [string, number] => [n, seconds]),
  ),
);
export const isTimeUnit = (word: string): boolean => DURATIONS.has(word.toLowerCase());
/** Which numbers a value means: `>` more than 60 days, `>=` at least 60 days, `after` 60 days (nobody can tell whether the 60th day counts); null: the number alone. */
type Bound = '>' | '>=' | '<' | '<=' | 'after' | null;

const NTH = /^(?:st|nd|rd|th)(?![\p{L}\p{N}])/iu;
/** Words before a number, the longer ones first: "not more than" is no "more than". */
const BEFORE: ReadonlyArray<readonly [RegExp, Bound]> = [
  [/(?:\b(?:no|not) (?:less|fewer|earlier|sooner) than|\bat least|\bnot before|\bminimum(?: of)?|>=|\u2265)\s*$/i, '>='],
  [/(?:\b(?:no|not) (?:more|longer|later|older|greater) than|\bat most|\bup to|\bwithin|\buntil|\bby(?: the)?|\bmaximum(?: of)?|<=|\u2264)\s*$/i, '<='],
  [/(?:\b(?:more|longer|later|older|greater|higher) than|\bover|\babove|\bbeyond|\bexceed(?:s|ed|ing)?|(?<![-=])>)\s*$/i, '>'],
  [/(?:\b(?:less|fewer|earlier|shorter|younger|lower) than|\bunder|\bbelow|\bbefore(?: the)?|<)\s*$/i, '<'],
  [/\bafter\s*$/i, 'after'],
];
const BEHIND: ReadonlyArray<readonly [RegExp, Bound]> = [
  [/^[\s-]*(?:\p{L}+\s+)?(?:or|and) (?:more|longer|later|older|above|over)\b/iu, '>='],
  [/^[\s-]*(?:\p{L}+\s+)?(?:or|and) (?:less|fewer|earlier|younger|below|under)\b/iu, '<='],
];

interface Amount extends NumberAt {
  /** In small letters; "" when it has none. */
  unit: string;
  bound: Bound;
  /** `61st day`: the day itself, and those after it. */
  isNth: boolean;
}

/** One sign for each currency and for a share, whatever way it is written: `5 euros` and `€5`, `10 percent` and `10 %`. */
const SIGNS = new Map<string, string>(
  ([['€', 'euro euros eur'], ['$', 'dollar dollars usd'], ['£', 'pound pounds gbp'], ['¥', 'yen jpy'], ['%', 'percent pct']] as const).flatMap(([sign, names]) => names.split(' ').map((n): [string, string] => [n, sign])),
);
/** What stands behind a number without being what it counts: "5.00 after 28 days". */
const NO_UNIT: ReadonlySet<string> = new Set('after before for in on at of per from within by than is are was were with when if'.split(' '));
const TIMES = /^(?:k|m|mn|bn|thousand|million|billion|trillion)s?$/i;
/** A unit as it is compared, in small letters. */
const unitOf = (word: string): string => SIGNS.get(word.toLowerCase()) ?? word.toLowerCase();

/** A share in percent, 35 for `0.35`; null for a number that is none. */
const inPercent = (is: string): string | null => (Number.isInteger(Number(is)) || !Number.isFinite(Number(is)) ? null : String(Number((Number(is) * 100).toFixed(6))));
const ofPercent = (is: string): string => String(Number((Number(is) / 100).toFixed(8)));

/** What a number means where it stands. `text`: in digits. */
function amountAt(text: string, n: NumberAt): Amount {
  // no word that says more about a number stands further away
  const [before, behind] = [text.slice(Math.max(0, n.at - 100), n.at), text.slice(n.at + n.length, n.at + n.length + 300)];
  const nth = NTH.exec(behind)?.[0] ?? '';
  const word = /^[\s-]*(?:(?:full|whole|entire|complete|calendar|consecutive)\s+)?(%|[\p{L}]+)/u.exec(behind.slice(nth.length))?.[1] ?? '';
  // "€ 5 after 90 days" is about 5 euros, "€ 5 million" about more than that
  const sign = /([€$£¥]|\b(?:EUR|USD|GBP|JPY))\s*$/u.exec(before)?.[1];
  const unit = sign && !TIMES.test(word) ? sign : NO_UNIT.has(word.toLowerCase()) ? '' : word;
  return { ...n, unit: unitOf(unit), isNth: nth !== '', bound: BEFORE.find(([words]) => words.test(before))?.[1] ?? BEHIND.find(([words]) => words.test(behind.slice(nth.length)))?.[1] ?? null };
}

/** Words between two numbers of one unit. */
const JOINS: ReadonlySet<string> = new Set(['and', 'or', 'to', 'until', 'till', 'through']);

/** The numbers of a value, each with its unit. What stands in brackets explains it: "more than 45 days (from the 46th day)" has one. */
function amountsOfValue(value: string): { text: string; amounts: Amount[] } {
  const whole = inDigits(value);
  const short = whole.replace(/\([^()]*\)/g, (remark) => ' '.repeat(remark.length));
  const text = numbersAt(short).length > 0 ? short : whole;
  const amounts = numbersAt(text).map((n) => amountAt(text, n));
  // "14 and 28 days", "28-35 days": the unit stands once, behind the last one
  for (let i = amounts.length - 2; i >= 0; i--) {
    const [n, next] = [amounts[i]!, amounts[i + 1]!];
    if (JOINS.has(n.unit) || (n.unit === '' && /^\s*[-\u2013\u2014,/]\s*$/.test(text.slice(n.at + n.length, next.at)))) n.unit = next.unit;
  }
  return { text, amounts };
}

/** The one number of a value; null for a value of words, or of several numbers. */
function numberOfValue(value: string): (Amount & { text: string }) | null {
  const { text, amounts } = amountsOfValue(value);
  return amounts.length === 1 ? { ...amounts[0]!, text } : null;
}

const plainWords = (value: string): string => value.normalize('NFKC').toLowerCase().replace(/["'`“”‘’]/g, '').replace(/\s+/g, ' ').trim();
const singular = (unit: string): string => unit.toLowerCase().replace(/(?<=.{2})s$/, '');

/** What is counted one by one: the 61st day comes after 60 days. */
const COUNTED = new Set(['day', 'week', 'month', 'year']);
/** The last number that a value does not mean yet, for one that begins somewhere: 60 for "more than 60 days", "the 61st day" and "at least 61 days". */
function beginsAfter({ is, unit, bound, isNth }: Amount): number | null {
  const n = Number(is);
  if (isNth) return COUNTED.has(singular(unit)) && bound !== '<' && bound !== '<=' ? n - 1 : null;
  if (bound === '>' || bound === 'after') return n;
  // parts of a day count as well when the unit is a smaller one, or nobody can tell
  return bound === '>=' && Number.isInteger(n) && singular(unit) === 'day' ? n - 1 : null;
}

const isOneUnit = (a: string, b: string): boolean => singular(a) === singular(b);
/** The same end with and without its last number: "more than 60" and "at least 60", "less than 60" and "at most 60". */
const isOneApart = (a: Bound, b: Bound): boolean => a !== null && b !== null && a !== b && a !== 'after' && b !== 'after' && a[0] === b[0];

/** A share as code has it and as a document writes it: `.35` is 35 %. A whole number without a unit is none. */
const isShare = (n: Amount, m: Amount): boolean => n.unit === '' && m.unit === '%' && inPercent(n.is) === m.is;

/** Whether two numbers come to the same. Where both say which numbers they mean, that counts; of "28 days" beside "the 29th day" nobody can tell. */
function compareAmounts(x: Amount, y: Amount): 'same' | 'other' | 'unknown' {
  const [dx, dy] = [DURATIONS.get(x.unit), DURATIONS.get(y.unit)];
  const isOne = (p: number | string, q: number | string): boolean =>
    dx !== undefined && dy !== undefined ? Math.abs(Number(p) * dx - Number(q) * dy) < 1e-6 : String(p) === String(q) && (x.unit === '' || y.unit === '' || isOneUnit(x.unit, y.unit));
  const [from, to] = [beginsAfter(x), beginsAfter(y)];
  if (from !== null && to !== null && isOne(from, to)) return 'same';
  // the 61st day comes one day before "more than 61 days"
  const isBeside = from !== null && to !== null && x.isNth !== y.isNth;
  if ((isOne(x.is, y.is) || isShare(x, y) || isShare(y, x)) && !isBeside && !isOneApart(x.bound, y.bound)) return 'same';
  const isPlain = (n: Amount) => n.bound === null && !n.isNth;
  return (isPlain(x) && to !== null && isOne(x.is, to)) || (isPlain(y) && from !== null && isOne(from, y.is)) ? 'unknown' : 'other';
}

/** What a number counts: hours, days and weeks are one thing; "" when it has no unit. */
const kindOf = ({ unit }: Amount): string => (DURATIONS.has(unit) ? 'time' : singular(unit));
const kindsOf = (amounts: readonly Amount[]): Map<string, Amount[]> => Map.groupBy(amounts, kindOf);
/** "one letter": as a word on its own it is no number elsewhere. */
const ofOne = (text: string, kind: string): boolean => new RegExp(`\\b(?:one|a single)\\s+${kind}\\b`, 'iu').test(text);

interface Compared {
  /**
   * `part`: what both say is the same, and one of them says more ("28 days", and "two letters from more than 28 days late"). `unknown`: nobody can
   * tell from the numbers.
   */
  is: 'same' | 'part' | 'other' | 'unknown';
  /** What both of them count, the same number of it, or another one. */
  same: ReadonlySet<string>;
  other: ReadonlySet<string>;
}

function compareValues(a: string, b: string): Compared {
  const [x, y] = [amountsOfValue(a), amountsOfValue(b)];
  const [same, other] = [new Set<string>(), new Set<string>()];
  const result = (is: Compared['is']): Compared => ({ is, same, other });
  if (plainWords(a) !== '' && plainWords(a) === plainWords(b)) {
    for (const kind of kindsOf(x.amounts).keys()) same.add(kind);
    return result('same');
  }
  if (x.amounts.length === 0 || y.amounts.length === 0) return result('other');
  if (x.amounts.length === 1 && y.amounts.length === 1) {
    const [n, m] = [x.amounts[0]!, y.amounts[0]!];
    const [k, l] = [kindOf(n), kindOf(m)];
    const is = compareAmounts(n, m);
    if (is !== 'unknown' && (k === l || k === '' || l === '')) (is === 'same' ? same : other).add(k || l);
    return result(is);
  }
  const [byKind, others] = [kindsOf(x.amounts), kindsOf(y.amounts)];
  // `KEEP_DAYS = 28` has no unit: it is the number of the other side that is the same
  const [one, more] = x.amounts.length === 1 ? [x, others] : [y, byKind];
  if (one.amounts.length === 1 && one.amounts[0]!.unit === '' && !more.has('')) {
    const kinds = [...more].filter(([, all]) => all.length === 1 && compareAmounts(all[0]!, one.amounts[0]!) === 'same').map(([kind]) => kind);
    if (kinds.length === 1) same.add(kinds[0]!);
    return result(kinds.length === 1 ? 'part' : 'other');
  }
  let isUnknown = false;
  let hasMore = false;
  for (const kind of new Set([...byKind.keys(), ...others.keys()])) {
    const [mine, theirs] = [byKind.get(kind) ?? [], others.get(kind) ?? []];
    if (mine.length === 0 || theirs.length === 0) {
      const [amounts, text] = mine.length > 0 ? [mine, y.text] : [theirs, x.text];
      hasMore = true;
      if (kind === '' || !wordsOf(text).some((w) => singular(w) === kind)) continue;
      // "two letters" beside "one letter", or beside "a letter", of which nobody can tell
      if (amounts.length === 1 && amounts[0]!.is !== '1' && ofOne(text, kind)) other.add(kind);
      else isUnknown = true;
    } else {
      const each = mine.length === theirs.length ? mine.map((n, i) => compareAmounts(n, theirs[i]!)) : ['other' as const];
      if (each.includes('other')) other.add(kind);
      // "28 to 35 days" and "28 or 35 days"
      else if (each.length > 1 || each.includes('unknown')) isUnknown = true;
      else same.add(kind);
    }
  }
  if (other.size > 0 || (same.size === 0 && !isUnknown)) return result('other');
  return result(isUnknown ? 'unknown' : hasMore ? 'part' : 'same');
}

/** The value that a text is, where it is one with its unit and nothing else: "5.000 €", "14 Tage", "1 GB". */
function onlyValue(text: string): WrittenValue | null {
  const [value, ...more] = valuesIn(text.trim());
  return value && more.length === 0 && value.unit !== '' && value.written === text.trim() ? value : null;
}

const isTime = (kind: string): boolean => kind === 'time' || COUNTED.has(kind);

/**
 * Whether two sides come to the same: `90 days`, `90` and `2160 hours` do, and so do `0.35` and `35 %`; `90 days` and `90 hours` do not. Where both say which
 * numbers they mean, that counts: "more than 60 days" is "from the 61st day", and neither "at least 60 days" nor "the 60th day".
 * Of several numbers each has to be the same: "two letters from the 61st day" is "2 letters after more than 60 days". Beside one that says a time
 * only, the time counts: "two letters from more than 28 days late" is "more than 28 days late". Whoever knows what the question is
 * about asks `sidesAgree`.
 */
export function sameValue(a: string, b: string): boolean {
  const [one, two] = [onlyValue(a), onlyValue(b)];
  if (one && two) return valueKey(one) === valueKey(two);
  const { is, same } = compareValues(a, b);
  return is === 'same' || (is === 'part' && [...same].every(isTime) && [a, b].some((v) => amountsOfValue(v).amounts.length === 1));
}

/** The numbers up to 99 as English says them: `ninety`, `forty-five`. */
function inEnglish(n: number): string | null {
  for (const [word, value] of ENGLISH) if (value === n && n > 1) return word;
  const [tens, one] = [Math.floor(n / 10), n % 10];
  return n > 20 && n < 100 ? `${TENS[tens - 2]!}-${one === 1 ? 'one' : SMALL[one - 2]!}` : null;
}

/** The numbers of a value that has several, each as a value of its own: "2 letters" and "28 days" of "two letters from more than 28 days late". `about`: only what counts one of these (`differIn`). */
export function partsOfValue(value: string, about?: ReadonlySet<string>): string[] {
  const { amounts } = amountsOfValue(value);
  if (amounts.length < 2) return [];
  const asked = amounts.filter((n) => about?.has(kindOf(n)));
  return (asked.length > 0 ? asked : amounts).map((n) => `${n.is} ${n.unit}`.trim());
}

/**
 * What a text that says this value holds, whatever way it is written: any of these, in small letters. More texts hold one of them than say the
 * value (`holdsValue`). Of several numbers it is the largest, which the fewest texts have.
 */
export function writtenAs(value: string): string[] {
  const n = amountsOfValue(value).amounts.sort((a, b) => Math.abs(Number(b.is)) - Math.abs(Number(a.is)) || 0)[0];
  if (!n) {
    const longest = wordsOf(value).sort((a, b) => b.length - a.length)[0];
    return longest ? [longest] : [];
  }
  const number = Number(n.is);
  const digits = n.is.replace(/^-/, '');
  const grouped = digits.length <= 30 && /^\d{4,}$/.test(digits) ? [',', '_', "'", '\u2019', '\u00a0', '\u202f'].map((by) => digits.replace(/\B(?=(\d{3})+$)/g, by)) : [];
  const word = Number.isInteger(number) ? inEnglish(number) : null;
  return [digits, ...grouped, ...(word ? [word, ...(word.includes('-') ? [word.replace('-', ' ')] : [])] : [])];
}

/** The unit of a number is the word after it, also with one or two others between: `90 full days`. */
const WORDS_TO_UNIT = 3;

/** Whether a text says this value somewhere: each number with its unit (`after ninety days` and `KEEP_DAYS = 90` say `90 days`), or the words themselves. */
export function holdsValue(text: string, value: string): boolean {
  const one = onlyValue(value);
  if (one && valuesIn(text).some((v) => valueKey(v) === valueKey(one))) return true;
  const { amounts } = amountsOfValue(value);
  if (amounts.length === 0) return wordsOf(value).length > 0 && ` ${wordsOf(text).join(' ')} `.includes(` ${wordsOf(value).join(' ')} `);
  const digits = inDigits(text);
  const there = numbersAt(digits);
  return amounts.every((n) => there.some((at) => {
    const after = digits.slice(at.at + at.length, at.at + at.length + 60).match(/^[\s-]*%|^[^\n.;:|]*/)?.[0] ?? '';
    if (at.is !== n.is) return n.unit === '%' ? inPercent(at.is) === n.is && !after.includes('%') : n.unit === '' && inPercent(n.is) === at.is && after.endsWith('%');
    if (n.unit === '' || !/[\p{L}%]/u.test(after)) return true;
    const units = after.match(/%|\p{L}+/gu)!.slice(0, WORDS_TO_UNIT).map((w) => singular(unitOf(w)));
    const own = units.find((u) => DURATIONS.has(u) || DURATIONS.has(`${u}s`) || u === '%');
    return own !== undefined ? own === singular(n.unit) : units.includes(singular(n.unit)) || amountAt(digits, at).unit === n.unit || /[€$£¥]\s*$/u.test(digits.slice(0, at.at));
  }));
}

/** What stands behind each kind of quote, up to the next one like it, or to what no string holds. */
const IN_QUOTES = new Map([['"', /(?:[^"\\\n]+|\\.)*/y], ["'", /(?:[^'\\\n]+|\\.)*/y], ['`', /(?:[^`\\]+|\\.)*/y]]);
function* stringsIn(code: string): Generator<{ start: number; end: number; says: string }> {
  /** Up to here a quote of this kind closes nothing: one before it looked already, and `\"` in what it read has the same end. */
  const open = new Map<string, number>();
  for (let at = 0; at < code.length; at++) {
    const inside = IN_QUOTES.get(code[at]!);
    if (!inside || at < (open.get(code[at]!) ?? 0)) continue;
    inside.lastIndex = at + 1;
    const says = inside.exec(code)![0];
    const end = at + 1 + says.length;
    if (code[end] === code[at]) {
      yield { start: at, end: end + 1, says };
      at = end;
    } else open.set(code[at]!, end);
  }
}
/** Code with one quote in place of each string. */
function withoutStrings(code: string): string {
  let out = '';
  let from = 0;
  for (const { start, end } of stringsIn(code)) {
    out += `${code.slice(from, start)}"`;
    from = end;
  }
  return out + code.slice(from);
}
const stringsOf = (code: string): string[] => [...stringsIn(withoutComments(code))].map((s) => s.says);

/** What is in one list and not in the other, each as often as it is there. */
function less(all: readonly string[], without: readonly string[]): string[] {
  const left = [...without];
  return all.filter((x) => {
    const at = left.indexOf(x);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}

const textOf = (text: string, side: DifferenceSide): string => (side === 'code' ? withoutComments(text) : inDigits(text));
const numbersIn = (text: string, side: DifferenceSide): Amount[] => {
  const digits = textOf(text, side);
  return numbersAt(digits).map((n) => amountAt(digits, n));
};
/** A sentence without its numbers: "exactly 60 days late" and "exactly 45 days late" are one. */
function betweenNumbers(text: string, side: DifferenceSide): string {
  const digits = textOf(text, side);
  let out = '';
  let from = 0;
  for (const n of numbersAt(digits)) {
    out += `${digits.slice(from, n.at)}#`;
    from = n.at + n.length + (NTH.exec(digits.slice(n.at + n.length))?.[0].length ?? 0);
  }
  return (out + digits.slice(from)).replace(/\s+/g, ' ').trim();
}

/** Where a comparison with a whole number ends, the same for `> 60` and `>= 61`, and for `< 61` and `<= 60`; null for a number alone. */
const edgeOf = ({ is, bound }: Amount): string | null => {
  const n = Number(is);
  if (!Number.isInteger(n) || bound === null || bound === 'after') return null;
  return bound[0] === '>' ? `>${bound === '>=' ? n - 1 : n}` : `<${bound === '<=' ? n + 1 : n}`;
};

/**
 * The number that a text says and its lines of code had, and the one that they have now: 60 and 45 when `> 60` became `> 45`. Null while the
 * lines still have every number of the text that they had, when they say the same in another way (`>= 61`), and when nobody can tell which number took its place.
 */
export function changedAgainst(text: string, before: string, now: string): { text: string; code: string } | null {
  const said = new Set(numbersOf(text, 'requirement'));
  /** As the text writes it: 35 for the share `.35`. */
  const written = (n: Amount, as: Amount = n) => (said.has(as.is) ? n.is : inPercent(n.is));
  const isSaid = (n: Amount) => said.has(n.is) || said.has(inPercent(n.is) ?? n.is);
  const [was, is] = [numbersIn(before, 'code'), numbersIn(now, 'code')];
  const has = (all: readonly Amount[], n: Amount) => all.some((x) => x.is === n.is);
  const lost = was.filter((n) => isSaid(n) && !has(is, n));
  const came = is.filter((n) => !has(was, n));
  if (new Set(lost.map((n) => n.is)).size !== 1 || new Set(came.map((n) => n.is)).size !== 1) return null;
  const [old, next] = [lost[0]!, came[0]!];
  return edgeOf(old) !== null && edgeOf(old) === edgeOf(next) ? null : { text: written(old)!, code: written(next, old) ?? next.is };
}

const nthEnd = (n: number): string => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));
const BOUND_WORDS: Readonly<Record<NonNullable<Bound>, string>> = { '>': 'more than', '>=': 'at least', '<': 'less than', '<=': 'at most', after: 'after' };

/** The value with the number that took the place of its own. Its words stay as long as they are true of the new one: "the 61st day" becomes "more than 45 days" when the text says that now. */
function valueWith(value: Amount & { text: string }, now: Amount): string | null {
  const [head, rest] = [value.text.slice(0, value.at), value.text.slice(value.at + value.length)];
  const nth = NTH.exec(rest)?.[0].length ?? 0;
  if (value.isNth === now.isNth) return `${head}${now.is}${value.isNth ? `${nthEnd(Number(now.is))}${rest.slice(nth)}` : rest}`.replace(/\s+/g, ' ').trim();
  const unit = now.unit || value.unit;
  if (now.isNth) return `${now.is}${nthEnd(Number(now.is))} ${singular(unit)}`.trim();
  return now.bound === null ? null : `${BOUND_WORDS[now.bound]} ${now.is} ${unit}`.trim();
}

/** The number that a text has where it had `n`: `n` itself while it still has that one, null when that cannot be told. */
function numberNow(n: Amount, before: string, after: string, side: DifferenceSide): Amount | null {
  const [was, is] = [numbersIn(before, side), numbersIn(after, side)];
  const numbers = (all: readonly Amount[]) => all.map((x) => x.is);
  // the value is in percent and the text has its share, or the other way round; the `05` that begins a line of COBOL is no 5 %
  const share = was.some((x) => x.is === n.is && (x.unit === '%' || n.unit !== '%')) ? undefined : was.find((x) => isShare(x, n) || isShare(n, x));
  if (share) {
    const as = { ...n, is: share.is, unit: share.unit };
    const now = numberNow(as, before, after, side);
    return now === as ? n : now && { ...now, is: n.unit === '%' ? (inPercent(now.is) ?? String(Number(now.is) * 100)) : ofPercent(now.is), unit: n.unit };
  }
  if (!numbers(was).includes(n.is)) return null;
  if (!less(numbers(was), numbers(is)).includes(n.is)) return n;
  const came = less(numbers(is), numbers(was));
  // the same sentence with other numbers in it: each took the place of the one that stood there
  const own = was.filter((x) => x.is === n.is);
  if (own.length === 1 && was.length === is.length && betweenNumbers(before, side) === betweenNumbers(after, side)) return is[was.indexOf(own[0]!)]!;
  const there = is.filter((x) => x.is === came[0]);
  return new Set(came).size === 1 ? (there.find((x) => x.isNth === n.isNth) ?? there.find((x) => x.isNth || x.bound !== null) ?? null) : null;
}

/** A value of several numbers with those that the text has now. Null when the text says one of them in another way. */
function valueWithEach(value: string, before: string, after: string, side: DifferenceSide): string | null {
  const { text, amounts } = amountsOfValue(value);
  const now = amounts.map((n) => numberNow(n, before, after, side));
  const changed = amounts.filter((n, i) => now[i] !== n);
  if (changed.length === 0) return value;
  // two numbers that both seem to have become one and the same
  if (now.some((n) => n === null) || new Set(changed.map((n) => now[amounts.indexOf(n)]!.at)).size !== changed.length) return null;
  if (amounts.some((n, i) => now[i] !== n && (now[i]!.isNth !== n.isNth || (n.bound !== null && now[i]!.bound !== n.bound)))) return null;
  let out = text;
  for (const [i, n] of [...amounts.entries()].reverse()) {
    const [next, rest] = [now[i]!, out.slice(n.at + n.length)];
    if (next !== n) out = `${out.slice(0, n.at)}${next.is}${n.isNth ? nthEnd(Number(next.is)) : ''}${rest.slice(n.isNth ? NTH.exec(rest)![0].length : 0)}`;
  }
  return out.replace(/\s+/g, ' ').trim();
}

const NAMES = /[\p{L}\p{M}\p{N}_$]+/gu;
/** The words of a side with each name as one: `card_points` is no "points". What stands in marks of code in a text keeps its first mark: the table `points` is not the word. */
const namesIn = (text: string, side: DifferenceSide): string[] =>
  side === 'code' ? (withoutComments(text).match(NAMES) ?? []) : text.normalize('NFKC').split(/(`[^`\n]+`)/).flatMap((part, i) => (part.match(NAMES) ?? []).map((name) => (i % 2 === 1 ? `\`${name}` : name)));
const bareName = (name: string): string => name.replace('`', '');
const hasName = (all: readonly string[], name: string): boolean => all.some((x) => x.toLowerCase() === name.toLowerCase());
const isWrittenAsName = (name: string): boolean => /[`_$]|\p{Ll}\p{Lu}/u.test(name);
const standTogether = (all: readonly string[], want: readonly string[]): boolean =>
  want.length > 0 && all.some((_, i) => want.every((name, n) => all[i + n] !== undefined && bareName(all[i + n]!).toLowerCase() === name.toLowerCase()));

/** The one name that a side has where it had `name`: the only one that came for the only one that went, else the one between the same neighbours. */
function nameNow(name: string, was: readonly string[], is: readonly string[]): string | null {
  const came = is.filter((x) => !hasName(was, x));
  const lost = was.filter((x) => !hasName(is, x));
  const isSame = (x: string | undefined, y: string | undefined) => x === undefined || (y !== undefined && x.toLowerCase() === y.toLowerCase());
  const found =
    new Set(lost.map((x) => x.toLowerCase())).size === 1 && new Set(came).size === 1
      ? came
      : was.flatMap((x, i) => {
          const [left, right] = [was[i - 1], was[i + 1]];
          return !hasName([x], name) || (left === undefined && right === undefined) ? [] : is.filter((y, k) => came.includes(y) && isSame(left, is[k - 1]) && isSame(right, is[k + 1]));
        });
  return new Set(found).size === 1 ? found[0]! : null;
}

/**
 * A value of names after its side changed: those that took the place of its own. Null when one is gone and nobody can tell what took its place;
 * undefined when this says nothing, because the side never had these names or still has them.
 */
function valueWithNames(value: string, before: string, after: string, side: DifferenceSide): string | null | undefined {
  const [was, is, own] = [namesIn(before, side), namesIn(after, side), value.normalize('NFKC').match(NAMES) ?? []];
  if (!standTogether(was, own)) return undefined;
  const lost = [...new Set(own)].map((name) => (hasName(was, `\`${name}`) ? `\`${name}` : name)).filter((name) => !hasName(is, name));
  if (lost.length === 0) return side === 'code' && own.every(isWrittenAsName) ? value : undefined;
  let out = value;
  for (const name of lost) {
    const now = nameNow(name, was, is);
    // only the marks are gone, and no other name came
    if (now === null) return hasName(is.map(bareName), bareName(name)) && !is.some((x) => isWrittenAsName(x) && !hasName(was, x)) ? undefined : null;
    if (side !== 'code' && !isWrittenAsName(name) && !isWrittenAsName(now)) return null;
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_$])${bareName(name).replaceAll('$', '\\$')}(?![\\p{L}\\p{M}\\p{N}_$])`, 'gu'), () => bareName(now));
  }
  return out;
}

/**
 * What a side comes to after its text changed from `before` to `after`: the same value, the one that took its place, or
 * null when that cannot be told (it was taken out, several came, or the text never said it in these words).
 */
export function followValue(before: string, after: string, value: string, side: DifferenceSide): string | null {
  if (side === 'code' ? codeSigns(before) === codeSigns(after) : wordsOf(before).join(' ') === wordsOf(after).join(' ')) return value;
  const n = numberOfValue(value);
  if (n) {
    const now = numberNow(n, before, after, side);
    return now === n ? value : now && valueWith(n, now);
  }
  if (amountsOfValue(value).amounts.length > 1) return valueWithEach(value, before, after, side);
  const want = plainWords(value);
  const named = valueWithNames(value, before, after, side);
  if (named || (named === null && side !== 'code')) return named;
  if (side !== 'code') return ` ${wordsOf(after).join(' ')} `.includes(` ${wordsOf(value).join(' ')} `) ? value : null;
  const [strings, now] = [stringsOf(before), stringsOf(after)];
  const own = strings.find((s) => plainWords(s) === want);
  if (own === undefined) return null;
  if (!less(strings, now).includes(own)) return value;
  const came = less(now, strings);
  return came.length === 1 ? came[0]! : null;
}

export interface SideValue {
  /** What the side says; null: it says nothing about it. */
  says: string | null;
  value: string | null;
}

interface Pair extends Compared {
  a: number;
  b: number;
}
const pairsOf = (sides: readonly SideValue[]): Pair[] =>
  sides.flatMap((x, a) => (x.says === null || x.value === null ? [] : sides.slice(a + 1).flatMap((y, i) => (y.says === null || y.value === null ? [] : [{ a, b: a + 1 + i, ...compareValues(x.value!, y.value) }]))));

/** What sides of one question count in different ways: the time, for "28 days" and "35 days". Empty when no number tells them apart. */
export const differIn = (sides: readonly SideValue[]): ReadonlySet<string> => new Set(pairsOf(sides).flatMap((p) => [...p.other]));

/**
 * Whether every side that says something comes to one value. Null when nobody can tell: a side has none, or one says more than another. `about` is what
 * the question is about (`differIn` all of its sides): with "28 days" and "35 days" it is the time, and of that "28 days" and "two letters from more
 * than 28 days late" say the same, whatever else the second one says.
 */
export function sidesAgree(sides: readonly SideValue[], about?: ReadonlySet<string>): boolean | null {
  const said = sides.filter((s) => s.says !== null);
  if (said.length < 2 || said.some((s) => s.value === null)) return null;
  const pairs = pairsOf(said);
  if (pairs.some((p) => p.is === 'other')) return false;
  const isSettled = (p: Compared): boolean => p.is === 'same' || (p.is === 'part' && about !== undefined && about.size > 0 && [...about].every((kind) => p.same.has(kind)));
  // "28 days" and "the 29th day" are one value beside "more than 28 days", which is both
  const together = new Set([0]);
  for (let before = 0; before < together.size; ) {
    before = together.size;
    for (const p of pairs) if (isSettled(p) && together.has(p.a) !== together.has(p.b)) together.add(p.a).add(p.b);
  }
  return together.size === said.length ? true : null;
}

// ---- the name of a piece of code ----

/** What of a line is code: without the comment behind it. An address in a string (`https://`) is none. */
export function withoutComments(code: string): string {
  return replaceBetween(code, [['/*', '*/'], ['<!--', '-->']], (c) => c.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((line) => {
      if (/^\s*(?:\*|\/\/|--\s|;|%\s)/.test(line) || (/^\s*#/.test(line) && !/^\s*#\s*(?:define|if|elif|undef|\[)/.test(line))) return '';
      let quote = '';
      for (let i = 0; i < line.length; i++) {
        const c = line[i]!;
        if (quote) {
          if (c === '\\') i++;
          else if (c === quote) quote = '';
        } else if (c === '"' || c === "'" || c === '`') quote = c;
        else if ((c === '/' && line[i + 1] === '/') || (c === '#' && /\s/.test(line[i - 1] ?? 'x') && !/^\s*#/.test(line)) || (c === '-' && line[i + 1] === '-' && /\s/.test(line[i - 1] ?? 'x') && /\s/.test(line[i + 2] ?? ' '))) return line.slice(0, i);
      }
      return line;
    })
    .join('\n');
}

/** What is read of a name, of a type and of what stands in brackets: a line of a packed file is one word of 100,000 signs. */
const NAME = '[\\p{L}_$@][\\p{L}\\p{N}_$.-]{0,200}';
/** `KEEP_DAYS = 60`, `keepDays: number = 60`, `"keep-days": 60`, `keep_days := 60`; never a comparison or an arrow. */
const GIVEN = new RegExp(`(${NAME})(?:["'\`\\]]|\\[\\])*\\s*(?:\\?\\s*)?(?::\\s*[\\p{L}_][^=:,;(){}"'\\n]{0,60}?)?\\s*(?::=|=(?![=>~])|:(?![:=]))`, 'gu');
/**
 * `#define KEEP_DAYS 60`, `<KeepDays>60<`, `key="KeepDays" value="60"`, `KEEP-DAYS PIC 9(3) VALUE 60`, `lc_keep TYPE i VALUE 60`, `KeepDays { get; } = 60`,
 * `define('KEEP_DAYS', 60)`, `env("KEEP_DAYS", 60)`.
 */
const GIVEN_OTHERWISE = [new RegExp(`\\bdefine\\s*\\(\\s*["'](${NAME})["']\\s*,`, 'giu'), new RegExp(`\\(\\s*["'](${NAME})["']\\s*,\\s*(?=[-+]?\\d)`, 'gu'), new RegExp(`(${NAME})\\s*\\{\\s*(?:\\w+\\s+)?get\\b[^{}]*\\}\\s*=`, 'gu'), new RegExp(`#\\s*define\\s+(${NAME})\\s`, 'gu'), new RegExp(`<(${NAME})(?:\\s[^<>]*)?>(?=[^<])`, 'gu'), new RegExp(`(?:key|name)\\s*=\\s*"(${NAME})"\\s+value`, 'giu'), new RegExp(`(${NAME})\\s+(?:PIC|TYPE)\\s[^\\n]{0,300}?\\sVALUE\\b`, 'giu')];
/** `function keepDays(`, `def keep_days(`, `keepDays() {`. */
const ROUTINE = new RegExp(`(?:\\b(?:function|def|fn|func|fun|sub|procedure|method|form)\\s+(?:\\([^)]{0,300}\\)\\s*)?(${NAME})|(${NAME})\\s*(?:=\\s*(?:async\\s*)?(?:function\\b|\\([^()]*\\)\\s*(?::[^=]{0,300})?=>|[\\p{L}_$][\\w$]*\\s*=>))|(${NAME})\\s*\\([^()]*\\)\\s*(?::[^{]{0,300})?\\{)`, 'giu');
const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'else', 'case', 'default', 'when', 'where', 'with', 'using', 'constructor', 'key', 'name', 'value', 'add']);

const lastPart = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

/** The names a line gives something to; with `at` only the one that the text at this place belongs to. */
function namesGiven(line: string, at?: number): string[] {
  const found: Array<{ name: string; end: number }> = [];
  for (const m of line.matchAll(GIVEN)) found.push({ name: lastPart(m[1]!), end: m.index + m[0].length });
  for (const other of GIVEN_OTHERWISE) for (const m of line.matchAll(other)) found.push({ name: lastPart(m[1]!), end: m.index + m[0].length });
  const names = found.filter((f) => f.name.length > 0 && !NOT_NAMES.has(f.name)).sort((a, b) => a.end - b.end);
  if (at === undefined) return names.map((f) => f.name);
  const own = names.filter((f) => f.end <= at).pop();
  return own ? [own.name] : [];
}

const routineOf = (line: string): string | null => {
  for (const m of line.matchAll(ROUTINE)) {
    const name = lastPart(m[1] ?? m[2] ?? m[3] ?? '');
    if (name && !NOT_NAMES.has(name)) return `${name}()`;
  }
  return null;
};
const indentOf = (line: string): number => /^\s*/.exec(line)![0].replace(/\t/g, '    ').length;
/** Lines above a line that are looked at for the routine it stands in. */
const ROUTINE_LINES = 300;

/** The routine that `line` (from 0) stands in, by the lines above it that are indented less. */
function routineAround(lines: readonly string[], line: number): string | null {
  let indent = indentOf(lines[line] ?? '');
  const own = routineOf(lines[line] ?? '');
  if (own) return own;
  for (let i = line - 1; i >= Math.max(0, line - ROUTINE_LINES) && indent > 0; i--) {
    const text = lines[i]!;
    if (text.trim() === '' || indentOf(text) >= indent) continue;
    indent = indentOf(text);
    const name = routineOf(text);
    if (name) return name;
  }
  return null;
}

/** A line with its numbers and strings taken out: `if(days>#)`. */
function shapeOf(line: string): string {
  let out = '';
  let from = 0;
  for (const n of numbersAt(line)) {
    out += `${line.slice(from, n.at)}${line[n.at] === '.' ? '.' : ''}#`;
    from = n.at + n.length;
  }
  return codeSigns(withoutStrings(out + line.slice(from))).slice(0, SHAPE_MAX_CHARS);
}

/** What a piece of code is known by, whatever lines it stands on. */
export interface CodeIdentity {
  /** The names it gives something to (`keep_days`), else the routines it stands in (`keepdays()`), in lower case. */
  names: string[];
  /** Its lines without their numbers and strings. */
  shapes: string[];
}

export const CODE_NAMES_MAX = 10;
export const SHAPE_MAX_CHARS = 200;
/** A bracket or `return null` says nothing about which code it is. */
const SHAPE_MIN_SIGNS = 8;
const firsts = (list: readonly string[]): string[] => [...new Set(list)].slice(0, CODE_NAMES_MAX);

export interface CodeOf {
  /** What the code comes to: only the lines with its number count then. */
  value?: string | null;
  /** What the documents say: without a value, lines with a number that they do not have count more than others. */
  texts?: ReadonlyArray<string | null>;
  /** The whole file and the first line of the piece in it (from 1), for the routine it stands in. */
  file?: { lines: readonly string[]; from: number };
}

/** The lines of a piece that say what differs, each with the place of its number. */
function tellingLines(lines: readonly string[], of: CodeOf): Array<{ line: number; at?: number }> {
  const all = lines.flatMap((text, line) => (codeSigns(text).length >= 3 ? [{ line, numbers: numbersAt(text) }] : []));
  const n = of.value ? numberOfValue(of.value) : null;
  const known = new Set((of.texts ?? []).flatMap((t) => (t ? numbersOf(t, 'requirement') : [])));
  const having = (is: (x: NumberAt) => boolean) => all.flatMap((l) => l.numbers.filter(is).map((x) => ({ line: l.line, at: x.at })));
  const share = n?.unit === '%' ? having((x) => inPercent(x.is) === n.is) : [];
  const own = share.length > 0 || n === null ? share : having((x) => x.is === n.is);
  if (own.length > 0) return own;
  const others = known.size === 0 ? [] : having((x) => !known.has(x.is) && !known.has(inPercent(x.is) ?? x.is));
  return others.length > 0 ? others : all;
}

/** What the lines of `code` are known by. */
export function codeIdentity(code: string, of: CodeOf = {}): CodeIdentity {
  const lines = withoutComments(code).split('\n');
  const telling = tellingLines(lines, of);
  const names = firsts(telling.flatMap((t) => namesGiven(lines[t.line]!, t.at)));
  const file = of.file ? { lines: of.file.lines, first: of.file.from - 1 } : { lines, first: 0 };
  const routines = names.length > 0 ? [] : firsts(telling.flatMap((t) => routineAround(file.lines, file.first + t.line) ?? []));
  return { names: names.length > 0 ? names : routines, shapes: firsts(telling.map((t) => shapeOf(lines[t.line]!)).filter((s) => s.length >= SHAPE_MIN_SIGNS)) };
}

const isRoutine = (name: string): boolean => name.endsWith('()');
const meet = (a: readonly string[], b: readonly string[]): number => a.filter((x) => b.includes(x)).length;

/** Whether two pieces of code are the same one: by a name both give something to, else by most of their lines. */
export function sameCode(a: CodeIdentity, b: CodeIdentity): boolean {
  const [x, y] = [a.names.filter((n) => !isRoutine(n)), b.names.filter((n) => !isRoutine(n))];
  if (x.length > 0 && y.length > 0) return meet(x, y) > 0;
  if (x.length > 0 || y.length > 0) return false;
  if (a.names.length > 0 && b.names.length > 0 && meet(a.names, b.names) === 0) return false;
  const least = Math.min(a.shapes.length, b.shapes.length);
  return least > 0 && meet(a.shapes, b.shapes) * 2 >= least;
}

/** The line of a file (from 1) where this code stands, nearest to `near`; null when it is not there. */
export function locateCode(lines: readonly string[], code: CodeIdentity, near: number): number | null {
  const named = code.names.filter((n) => !isRoutine(n));
  const plain = withoutComments(lines.join('\n')).split('\n');
  let best: number | null = null;
  plain.forEach((text, i) => {
    const here =
      named.length > 0
        ? meet(namesGiven(text), named) > 0
        : code.shapes.includes(shapeOf(text)) && (code.names.length === 0 || code.names.includes(routineAround(lines, i) ?? ''));
    if (here && (best === null || Math.abs(i + 1 - near) < Math.abs(best - near))) best = i + 1;
  });
  return best;
}

// ---- the same difference ----

/** A place of a difference as its fingerprint has it. */
export interface DifferencePlaceKey {
  kind: DifferenceSide;
  /** A passage: its document, that one's spec, and the anchor (source-anchors.ts). */
  documentId?: string | null;
  specId?: string | null;
  anchor?: string | null;
  /** Code: its repository, file and names. */
  repositoryId?: string | null;
  path?: string | null;
  code?: CodeIdentity;
  value?: string | null;
}

const passageKey = (p: DifferencePlaceKey): string => `${p.documentId}${p.anchor}`;

/** The fingerprint in words, for a log or a test: the same for the same places in any order, on any lines, at any commit. */
export function differenceFingerprint(places: readonly DifferencePlaceKey[]): string {
  const part = (p: DifferencePlaceKey) => (p.kind === 'code' ? ['code', p.repositoryId, p.path, ...[...(p.code!.names.length > 0 ? p.code!.names : p.code!.shapes)].sort()] : ['text', p.documentId, p.anchor]).join('|');
  return places.map(part).sort().join('\n');
}

export type Likeness =
  /** The same difference. */
  | { is: 'same'; shared: number }
  /**
   * The same one when `was` (code of the known one) no longer stands in its file: a file or a name was changed. Two files with one
   * name, or two values in one file, when it still does.
   */
  | { is: 'moved'; was: DifferencePlaceKey; shared: number }
  /** One mistake of the code that another passage shows too: the same lines with the same value, and texts that all ask for one other value. */
  | { is: 'beside'; shared: number }
  /** Two documents that differ are known, and here the code says something about it as well: the same question with one side more. */
  | { is: 'more'; shared: number }
  /** The other way round: the code is known beside the two documents, and this check read only these. */
  | { is: 'fewer'; shared: number }
  | { is: 'other' };

const OTHER: Likeness = { is: 'other' };
const bothSay = (a: string | null | undefined, b: string | null | undefined): boolean => Boolean(a && b);

/** Whether what a check found is a difference that is known already. */
export function likeness(known: readonly DifferencePlaceKey[], found: readonly DifferencePlaceKey[]): Likeness {
  const split = (places: readonly DifferencePlaceKey[]) => ({ code: places.filter((p) => p.kind === 'code'), text: places.filter((p) => p.kind !== 'code') });
  const [k, f] = [split(known), split(found)];
  const pairs = k.text.flatMap((a) => f.text.filter((b) => passageKey(a) === passageKey(b)).map((b) => [a, b] as const));
  const shared = pairs.length;
  const said = (p: DifferencePlaceKey): SideValue => ({ says: '', value: p.value || null });
  // of what the sides of both differ in: "two letters from more than 28 days late" is "28 days" beside code that has 35
  const about = differIn([...known, ...found].map(said));
  const isOne = (a: DifferencePlaceKey, b: DifferencePlaceKey): boolean => sidesAgree([said(a), said(b)], about) === true;

  if (k.code.length > 0 !== f.code.length > 0) {
    // the two passages that differ are among those beside the code, and say the same there: nobody answers the same question twice
    const texts = k.code.length === 0 ? k.text : f.text;
    const told = pairs.filter(([a, b]) => bothSay(a.value, b.value));
    const differ = texts.some((a) => texts.some((b) => bothSay(a.value, b.value) && !isOne(a, b)));
    if (!differ || shared < texts.length || !told.every(([a, b]) => isOne(a, b))) return OTHER;
    return { is: k.code.length === 0 ? 'more' : 'fewer', shared };
  }

  if (k.code.length === 0) {
    // two passages that differ are known by both; and when one place holds several numbers, by one of these
    if (shared < 2 && !(shared === 1 && k.text.length === 1 && f.text.length === 1)) return OTHER;
    const told = pairs.filter(([a, b]) => bothSay(a.value, b.value));
    return told.length > 0 && !told.some(([a, b]) => isOne(a, b)) ? OTHER : { is: 'same', shared };
  }

  // the requirement named by one check and the design of the same spec by the other: one difference of three sides
  const completes = () =>
    k.text.length > 0 && f.text.length > 0 && k.text.every((a) => f.text.every((b) => a.kind !== b.kind && Boolean(a.specId) && a.specId === b.specId && isOne(a, b)));
  const isOneValue = (places: readonly DifferencePlaceKey[]) => Boolean(places[0]!.value) && places.every((p) => p === places[0] || isOne(p, places[0]!));
  // whoever puts the code right for the one passage has put it right for the other
  const isBeside = shared === 0 && k.text.length > 0 && f.text.length > 0 && !completes() && isOneValue([...k.text, ...f.text]) && isOneValue([...k.code, ...f.code]);
  if (shared === 0 && (k.text.length > 0 || f.text.length > 0) && !isBeside && !completes()) return OTHER;

  let moved: DifferencePlaceKey | null = null;
  let same = 0;
  for (const a of k.code) {
    for (const b of f.code) {
      if (a.repositoryId !== b.repositoryId) continue;
      const alike = sameCode(a.code!, b.code!);
      if (alike && a.path === b.path) same++;
      // another file with this name, or another name in this file that comes to the same
      else if (alike || (a.path === b.path && bothSay(a.value, b.value) && sameValue(a.value!, b.value!))) moved ??= a;
    }
  }
  if (same > 0) return { is: isBeside ? 'beside' : 'same', shared: shared + same };
  return moved && !isBeside ? { is: 'moved', was: moved, shared } : OTHER;
}

// ---- the words of a passage ----

/** The first line behind a place of a document, or null when it goes to the end: a criterion's own lines, or a heading's whole part. */
function endOf(markdown: string, anchor: Pick<SourceAnchor, 'kind' | 'line' | 'endLine'>): number | null {
  const own = specLines(markdown).flatMap((line) => {
    const heading = headingOf(line);
    return heading ? [{ line: line.number, level: heading.level }] : [];
  });
  const at = own.find((h) => h.line === anchor.line);
  if (anchor.kind === 'criterion' || !at) return anchor.endLine + 1;
  return own.find((h) => h.line > at.line && h.level <= at.level)?.line ?? null;
}

/** Everything under a place of a document: a criterion's sentence, or a heading's whole part. */
export function wordsUnder(markdown: string, anchor: Pick<SourceAnchor, 'kind' | 'line' | 'endLine' | 'text' | 'whole'>): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  if (anchor.kind === 'criterion' || !specLines(markdown).some((line) => line.number === anchor.line && headingOf(line))) return anchor.whole ?? anchor.text;
  const end = endOf(markdown, anchor);
  return `${anchor.text}\n${lines.slice(anchor.line, end === null ? undefined : end - 1).join('\n')}`.trim();
}

const sentencesOf = (text: string): string[] => text.split('\n').flatMap((line) => line.split(/(?<=[.!?])\s+|(?<=[。！？])/)).filter((s) => wordsOf(s).length > 0);
/** Two sentences with this much of their words in common are one, edited. */
const SAME_SENTENCE = 0.5;

/** One word as `wordsOf` takes it from a text, where it stands. */
const WORD = /\p{N}+(?:[.,:/-]\p{N}+)*|[\p{L}\p{M}]+/gu;
const OPENS = /(?<![^\s\p{L}\p{N}\p{M}.,;:!?…。！？)\]}>»”’])[^\s\p{L}\p{N}\p{M}.,;:!?…。！？)\]}>»”’]+$/u;
const CLOSES = /^(?:[^\s\p{L}\p{N}\p{M}([{<«“‘]*[.!?…。！？)\]}»”’"'`*_~])?/u;
interface WordAt {
  word: string;
  from: number;
  to: number;
}
const wordsAt = (text: string): WordAt[] => [...text.matchAll(WORD)].flatMap((m) => wordsOf(m[0]).map((word) => ({ word, from: m.index, to: m.index + m[0].length })));
/** Where these words stand one after another. */
const placesOfWords = (words: readonly WordAt[], want: readonly string[]): number[] => words.flatMap((_, i) => (want.every((w, n) => words[i + n]?.word === w) ? [i] : []));
/** The words from `first` to `last` with their capitals, marks and line breaks. */
function asWritten(text: string, words: readonly WordAt[], first: number, last: number): string {
  const [from, to] = [words[first]!.from, words[last]!.to];
  return `${OPENS.exec(text.slice(Math.max(0, from - 20), from))?.[0] ?? ''}${text.slice(from, to)}${CLOSES.exec(text.slice(to, to + 20))?.[0] ?? ''}`;
}

/** Whether the words `says` stand in `under`, and not only as a part of a name: "points" does not stand in `card_points`. */
function stand(under: string, says: string): boolean {
  if (!` ${wordsOf(under).join(' ')} `.includes(` ${wordsOf(says).join(' ')} `)) return false;
  const [words, own] = [wordsAt(under), wordsAt(says)];
  const places = placesOfWords(words, own.map((w) => w.word));
  const cuts = (text: string, from: number, to: number) => `${text[from - 1] === '_'} ${text[to] === '_'}`;
  return places.length === 0 || own.length === 0 || places.some((i) => cuts(under, words[i]!.from, words[i + own.length - 1]!.to) === cuts(says, own[0]!.from, own.at(-1)!.to));
}

/** A part of a sentence that has this much of its words in common with a passage is that passage, edited. */
const SAME_PART = 0.7;
/** The part of a longer sentence that a short passage became, with whole names; null when none is like it. */
function partNow(sentences: readonly string[], want: readonly string[]): string | null {
  if (want.length < 4) return null;
  let best: { score: number; text: string } | null = null;
  for (const text of sentences) {
    const words = wordsAt(text);
    const isName = (i: number) => text.slice(words[i - 1]?.to, words[i]?.from) === '_';
    for (let i = 0; i + want.length <= words.length; i++) {
      let [first, last] = [i, i + want.length - 1];
      const part = words.slice(first, last + 1).map((w) => w.word);
      const score = wordOverlap(want, part);
      if (score < SAME_PART || (best && score <= best.score)) continue;
      // a word at its edge that only stands beside it, not one that took the place of its first or last
      while (!want.includes(words[first]!.word) && part.includes(want[0]!)) first++;
      while (!want.includes(words[last]!.word) && part.includes(want.at(-1)!)) last--;
      while (first > 0 && isName(first)) first--;
      while (last < words.length - 1 && isName(last + 1)) last++;
      best = { score, text: asWritten(text, words, first, last) };
    }
  }
  return best?.text ?? null;
}

/** What stands in `under` (`wordsUnder`) for `says` now: these words, the sentence or the part of one that they became, or null when neither does. */
export function passageNow(under: string, says: string): string | null {
  const want = wordsOf(says);
  if (want.length === 0) return null;
  if (stand(under, says)) return says;
  const all = sentencesOf(under);
  const size = Math.max(1, sentencesOf(says).length);
  let best: { text: string; score: number } | null = null;
  for (let i = 0; i + size <= Math.max(all.length, size); i++) {
    const text = all.slice(i, i + size).join(' ').replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim();
    const score = wordOverlap(want, wordsOf(text));
    if (score >= SAME_SENTENCE && (!best || score > best.score)) best = { text, score };
  }
  return best?.text ?? partNow(all, want);
}

/** The words `says` as they are written in `under`, with their capitals, marks and line breaks; null when they do not stand there. */
export function passageAsWritten(under: string, says: string): string | null {
  const want = wordsOf(says);
  if (want.length === 0) return null;
  const words = wordsAt(under);
  const at = placesOfWords(words, want)[0];
  return at === undefined ? null : asWritten(under, words, at, at + want.length - 1);
}

// ---- where a quoted sentence stands ----

/** A list's or a quote's mark, and the number a criterion is written with, before the words of a line. */
const LINE_MARKS = /^\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+)?/;

/**
 * The places of a document that hold these words, each the innermost one: the criterion whose sentence they are of, else the
 * requirement or the heading they stand under. In the order of the text, each place once. Capitals, spaces, line breaks and
 * Markdown's marks do not count.
 */
export function placesOfQuote(markdown: string, anchors: readonly SourceAnchor[], quote: string): SourceAnchor[] {
  const words: string[] = [];
  const lineOf: number[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((text, i) => {
    for (const w of wordsOf(text)) {
      words.push(w);
      lineOf.push(i + 1);
    }
  });
  const find = (want: readonly string[]): SourceAnchor[] => {
    const found = new Set<SourceAnchor>();
    if (want.length === 0) return [];
    for (let at = words.indexOf(want[0]!); at >= 0; at = words.indexOf(want[0]!, at + 1)) {
      if (!want.every((w, i) => words[at + i] === w)) continue;
      const [from, to] = [lineOf[at]!, lineOf[at + want.length - 1]!];
      const holds = (a: SourceAnchor) => a.line <= from && (a.kind === 'heading' || to <= a.endLine);
      const place = anchors.filter((a) => a.kind === 'criterion' && holds(a)).at(-1) ?? anchors.filter((a) => a.kind !== 'criterion' && holds(a)).at(-1);
      if (place) found.add(place);
    }
    return [...found];
  };
  const asWritten = find(wordsOf(quote));
  return asWritten.length > 0 ? asWritten : find(wordsOf(quote.split('\n').map((line) => line.replace(LINE_MARKS, '')).join('\n')));
}

export type QuotedPlace = { is: 'one'; anchor: SourceAnchor } | { is: 'none' } | { is: 'several'; anchors: SourceAnchor[] };

/**
 * The one place of a document where a quoted sentence stands. `place`, as a person or an agent names it, decides between
 * several; when it names another one than the only place that has the words, the words are right.
 */
export function placeOfQuote(markdown: string, anchors: readonly SourceAnchor[], quote: string, place?: string | null): QuotedPlace {
  const found = placesOfQuote(markdown, anchors, quote);
  if (found.length === 0) return { is: 'none' };
  if (found.length === 1) return { is: 'one', anchor: found[0]! };
  const named = place ? resolveSourceAnchor(place, anchors) : null;
  if (named && found.includes(named)) return { is: 'one', anchor: named };
  const end = named && endOf(markdown, named);
  const under = named ? found.filter((a) => a.line >= named.line && (end === null || a.line < end!)) : [];
  return under.length === 1 ? { is: 'one', anchor: under[0]! } : { is: 'several', anchors: under.length > 0 ? under : found };
}
