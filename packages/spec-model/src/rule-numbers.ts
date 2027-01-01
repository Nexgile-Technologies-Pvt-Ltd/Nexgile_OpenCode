/**
 * RPL-1: whether two rules have the same numbers. The parity plan compares a rule of an old system with those that stand
 * for it in the new one by meaning, and a limit that differs is never "the same": "at most 5 pieces" and "at most 7
 * pieces" read alike, and are two rules (docs/specs/parity.md).
 *
 * - Numbers as digits, with their thousands ("1,000", "1.000", "1 000") and decimals ("1.5", "1,5"), and in words: two to
 *   twelve in English and German, those after them in French too (`spelledNumbers`: "thirty", "zweihundert"). The words for
 *   one are articles too ("a day"), so they are never missing on the other side; they only stand for a 1 there. Ordinals
 *   from second to tenth are numbers too, and so are "2nd" and "10th".
 * - A word that multiplies belongs to its number: "2 million" and "2 thousand" are not alike, "1 million" is "1,000,000".
 * - Times, sizes, percentages and amounts of money are compared with their unit: 30 minutes is 1,800 seconds and is not
 *   30 days. A number with any other word after it is compared alone. A date is one number, however it is written.
 * - A full hour of the clock is that hour: "08:00" is 8, and "6 pm" is 18.
 * - Below zero is another number: "from -40 to 85" and "from 40 to 85" are not alike. A dash between two numbers is a range,
 *   and so is "1-to-3 digits".
 * - A rule's own id ("REQ-CART-003") and the number of a standard ("ISO 8601") are no numbers of the rule.
 *
 * Pure and browser-safe.
 */
import { spelledNumbers } from './spelled-numbers.ts';

const WORDS: Readonly<Record<string, number>> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twice: 2,
  second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  zwei: 2, drei: 3, vier: 4, 'fünf': 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, 'zwölf': 12, zweimal: 2, dreimal: 3,
  ...Object.fromEntries(['zweite', 'dritte', 'vierte', 'fünfte', 'sechste', 'siebte', 'achte', 'neunte', 'zehnte'].flatMap((w, n) => ['', 'n', 'r', 's', 'm'].map((end) => [w + end, n + 2]))),
};
const ONE = 'one|a|an|single|once|first|ein|eine|einen|einem|einer|eines|einmal|einmalig|erste|ersten|erster';
const MONTHS = ['january|januar|jan', 'february|februar|feb', 'march|märz|mar', 'april|apr', 'may|mai', 'june|juni|jun', 'july|juli|jul', 'august|aug', 'september|sept|sep', 'october|oktober|oct|okt', 'november|nov', 'december|dezember|dec|dez'];

type Unit = { kind: string; times: number };
const units = (kind: string, times: number, names: string): Array<[string, Unit]> => names.split(' ').map((n) => [n, { kind, times }]);
const UNITS: ReadonlyMap<string, Unit> = new Map([
  ...units('s', 0.001, 'ms millisecond milliseconds millisekunde millisekunden'),
  ...units('s', 1, 's sec secs second seconds sek sekunde sekunden'),
  ...units('s', 60, 'min mins minute minutes minuten'),
  ...units('s', 1, 'seconde secondes'),
  ...units('s', 3600, 'heure heures'),
  ...units('s', 86_400, 'jour jours'),
  ...units('s', 604_800, 'semaine semaines'),
  ...units('months', 1, 'mois'),
  ...units('months', 12, 'ans année années'),
  // "eine 30-tägige Frist"
  ...['', 'e', 'en', 'er', 'es', 'em'].flatMap((end) => [...units('s', 3600, `stündig${end}`), ...units('s', 86_400, `tägig${end}`), ...units('s', 604_800, `wöchig${end}`), ...units('months', 1, `monatig${end}`), ...units('months', 12, `jährig${end}`)]),
  ...units('s', 3600, 'h hr hrs hour hours std stunde stunden'),
  ...units('s', 86_400, 'day days tag tage tagen'),
  ...units('s', 604_800, 'week weeks woche wochen'),
  ...units('months', 1, 'month months monat monate monaten'),
  ...units('months', 12, 'year years jahr jahre jahren'),
  ...units('KB', 1, 'kb kib'),
  ...units('KB', 1024, 'mb mib'),
  ...units('KB', 1024 * 1024, 'gb gib'),
  ...units('%', 1, '% percent prozent'),
  ['per cent', { kind: '%', times: 1 }],
  ['pour cent', { kind: '%', times: 1 }],
  ...units('EUR', 1, '€ eur euro euros'),
  ...units('USD', 1, '$ usd dollar dollars'),
  ...units('GBP', 1, '£ gbp pound pounds'),
  ...units('CHF', 1, 'chf franken'),
]);

/** Whether a word is a unit that numbers are compared with: 24 hours are one day. */
export const isUnitWord = (word: string): boolean => UNITS.has(word.toLowerCase());

const SCALES: ReadonlyMap<string, number> = new Map([
  ...['hundred', 'hundert'].map((w) => [w, 100] as const),
  ...['thousand', 'tausend', 'k'].map((w) => [w, 1000] as const),
  ...['million', 'millionen', 'mio'].map((w) => [w, 1e6] as const),
  ...['billion', 'milliarde', 'milliarden', 'mrd'].map((w) => [w, 1e9] as const),
]);
/** Whether a word multiplies the number before it. */
export const isScaleWord = (word: string): boolean => SCALES.has(word.toLowerCase());
const SCALE = [...SCALES.keys()].sort((a, b) => b.length - a.length).map((w) => (/^m(?:io|rd)$/.test(w) ? String.raw`${w}\.?` : w)).join('|');

const NUMBER = String.raw`\d+(?:[.,\u00a0\u202f\u2009 ]\d{3}(?!\d))*(?:[.,]\d+)?`;
const WORD = Object.keys(WORDS).join('|');
/** A number, a currency before it or a unit right after it. A letter or an id before or after it makes it part of a name. */
const UNIT = [...UNITS.keys()].sort((a, b) => b.length - a.length).map((u) => (u === '$' ? '\\$' : u)).join('|');
const FOUND = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?<![\p{L}_]-)([€$£]|(?:EUR|USD|GBP|CHF)\s)?\s?(?:(${NUMBER})|(${WORD}|${ONE})(?![\p{L}\p{N}]))(?:[\s\u00a0\u202f-]?(${SCALE})(?![\p{L}\p{N}]))?(?:[\s\u00a0\u202f-]?(${UNIT})(?![\p{L}\p{N}]))?`, 'giu');
/** A minus sign or the word right before a number: not the dash of a range ("5-10", "5 -10") or of a name. */
const MINUS = /(?:^|(?<!\p{N})\s|[^\p{L}\p{N}\s_)\]%€$£°-])([-−–]|minus\s)$/iu;
/** A time of the clock whose minutes are nothing, or one after noon on a clock of twelve hours: "08:00", "6 pm", "6:30 p.m.". */
const CLOCK = /(?<![\p{L}\p{N}_:.,])(?<![\p{L}_]-)(\d{1,2})(?::([0-5]\d)(?::00)?)?(\s?p\.?m(?![\p{L}\p{N}]))?(?![\d:])/giu;
/** The joined words of a range before its second number: "1-to-3 digits", "up-to-5 retries", "2-or-3-day". A dash after a word makes a name otherwise ("SHA-256"). */
const JOINED_RANGE = /(?<=\d|(?<!\p{L})up)-(to|through|or|and|bis|oder|und)-(?=\d)/giu;
const ORDINAL = /^(?:st|nd|rd|th)(?![\p{L}\p{N}])/iu;
const RULE_ID = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){0,9}-\d+(?:\.\d+)*\b|\b(?:ISO|IEC|DIN|EN|RFC)[ -]\d+(?:[-:]\d+)*\b/g;
const MONTH = MONTHS.map((m) => `(?:${m})`).join('|');
const DATES = new RegExp(String.raw`(?<!\d)(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})|(\d{1,2})\.?\s(${MONTH})\.?\s(\d{4})|(${MONTH})\s(\d{1,2}),?\s(\d{4}))(?!\d)`, 'giu');
const monthOf = (name: string) => MONTHS.findIndex((m) => m.split('|').includes(name.toLowerCase())) + 1;

function valueOf(digits: string): number {
  const s = digits.replace(/[\u00a0\u202f\u2009 ]/g, '');
  // the last separator is the decimal one when both occur; one alone before exactly three digits separates thousands
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (last < 0) return Number(s);
  const both = s.includes('.') && s.includes(',');
  const many = s.split(s[last]!).length > 2;
  const thousands = !both && (many || /^\d{1,3}$/.test(s.slice(0, last)) && s.length - last - 1 === 3 && !/^0/.test(s));
  if (thousands) return Number(s.replace(/[.,]/g, ''));
  return Number(`${s.slice(0, last).replace(/[.,]/g, '')}.${s.slice(last + 1)}`);
}

/** A number of a rule: how it is written there, and what it is compared by. */
export interface RuleNumber {
  written: string;
  key: string;
  /** An article or "once": it says one, and may say nothing. */
  article?: true;
  /** Written as a word, which may be more of a phrase than a limit ("pressed twice", "no two accounts"). */
  word?: true;
}

/** The text with its numbers from 13 on in digits, and which words each of them stands for, by its place. */
function inDigits(text: string): { digits: string; words: ReadonlyMap<number, string> } {
  const words = new Map<number, string>();
  let digits = '';
  let from = 0;
  for (const n of spelledNumbers(text)) {
    digits += text.slice(from, n.from);
    words.set(digits.length, text.slice(n.from, n.to));
    digits += String(n.value);
    from = n.to;
  }
  return { digits: digits + text.slice(from), words };
}

/** The numbers of a rule in the order of its text, each once. */
export const ruleNumbers = (text: string): RuleNumber[] => numbersIn(text).map(({ amount: _, ...n }) => n);

/** The first number of a text without its unit ("50 EUR": 50), or null for one that holds none. */
export const amountOf = (written: string): string | null => numbersIn(written)[0]?.amount ?? null;

interface FoundNumber extends RuleNumber {
  /** The number as it is compared, without its unit. */
  amount: string;
}

function numbersIn(text: string): FoundNumber[] {
  const out = new Map<string, FoundNumber>();
  const add = (n: RuleNumber & { amount?: string }) => {
    const known = out.get(n.key);
    if (!known || (known.article && !n.article) || (known.word && !n.article && !n.word)) out.set(n.key, { ...n, amount: n.amount ?? n.key });
  };
  const inWords = text
    .normalize('NFC')
    .replace(RULE_ID, ' ')
    .replace(JOINED_RANGE, ' $1 ')
    .replace(DATES, (written: string, ...g: Array<string | undefined>) => {
      const [y, m, d] = g[0] ? [g[0], Number(g[1]), g[2]] : g[3] ? [g[5], Number(g[4]), g[3]] : g[6] ? [g[8], monthOf(g[7]!), g[6]] : [g[11], monthOf(g[9]!), g[10]];
      add({ written, key: `${y}-${m}-${Number(d)} date` });
      return ' ';
    })
    .replace(CLOCK, (written: string, h: string, minutes?: string, afterNoon?: string) => {
      const said = Number(h);
      const hour = !afterNoon ? said : said >= 1 && said <= 12 ? (said % 12) + 12 : 25;
      // "18:30" stays two numbers, and "99:00" is no time
      if (hour > 24 || (!afterNoon && minutes !== '00')) return written;
      add({ written, key: String(hour) });
      if (Number(minutes ?? 0) > 0) add({ written, key: String(Number(minutes)) });
      return ' ';
    });
  const { digits: plain, words } = inDigits(inWords);
  for (const m of plain.matchAll(FOUND)) {
    const [whole, before, digits, word, scaleWord, after] = m;
    const spelled = word ? WORDS[word.toLowerCase()] : undefined;
    const start = m.index + whole.length - whole.trimStart().length;
    const end = m.index + whole.length;
    const minus = word && spelled === undefined ? '' : (MINUS.exec(plain.slice(Math.max(0, start - 8), start))?.[1] ?? '');
    // "10k" is an amount, "4K" and "300 K" are none
    const scale = scaleWord === undefined || scaleWord === 'K' ? undefined : SCALES.get(scaleWord.toLowerCase().replace('.', ''));
    const value = (digits ? valueOf(digits) : (spelled ?? 1)) * (scale ?? 1) * (minus ? -1 : 1);
    if (!Number.isFinite(value)) continue;
    const unit = (before && UNITS.get(before.trim().toLowerCase())) || (after && UNITS.get(after.toLowerCase())) || null;
    const rest = plain.slice(end);
    const ordinal = digits && !unit ? ORDINAL.exec(rest)?.[0] : undefined;
    if (ordinal) {
      add({ written: digits + ordinal, key: String(value), ...(value === 1 ? { article: true as const } : { word: true as const }) });
      continue;
    }
    // "thirty": the words that the digits stand for here
    const inText = digits ? words.get(start + whole.trimStart().indexOf(digits)) : undefined;
    // a letter stuck to the digits that is no unit ("3D") makes it a name, not an amount; "zwanzigmal" is one
    if (!unit && digits && !inText && (/^\p{L}/u.test(rest) || /\dK$/.test(whole))) continue;
    const isArticle = word !== undefined && spelled === undefined && scale === undefined;
    const amount = String(Number(value.toPrecision(15)));
    add({
      written: minus + (inText ? whole.replace(digits!, () => inText) : whole).trim(),
      key: unit ? `${Number((value * unit.times).toPrecision(12))} ${unit.kind}` : amount,
      amount,
      ...(isArticle ? { article: true as const } : word || inText ? { word: true as const } : {}),
    });
  }
  return [...out.values()];
}

/**
 * The numbers of an old rule and of the rules that stand for it now, each side with those the other has not; null when
 * they have the same ones. A number written as a word counts when the other side has another number in its place.
 */
export function numbersThatDiffer(old: string, now: readonly string[]): { old: string[]; new: string[] } | null {
  const before = ruleNumbers(old);
  const after = now.flatMap(ruleNumbers);
  const without = (list: readonly RuleNumber[], other: readonly RuleNumber[]) => {
    const keys = new Set(other.map((n) => n.key));
    return list.filter((n) => !n.article && !keys.has(n.key));
  };
  const missing = without(before, after);
  const extra = without(after, before);
  const said = (list: readonly RuleNumber[], other: readonly RuleNumber[]) => [...new Set(list.filter((n) => !n.word || other.length > 0).map((n) => n.written))];
  const [one, two] = [said(missing, extra), said(extra, missing)];
  return one.length === 0 && two.length === 0 ? null : { old: one, new: two };
}
