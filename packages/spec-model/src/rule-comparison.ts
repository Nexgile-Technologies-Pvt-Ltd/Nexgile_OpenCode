/**
 * RUL-6: the rules of two runs over the same code compared with each other: which rule of one is which of the other, and
 * whether the two say the same. `compareRules` serves a feature's **Second look** (docs/specs/second-look.md),
 * `compareRuns` counts over several runs (`scripts/rule-runs.ts`).
 *
 * Two rules are the same one
 * - by the **lines of code** they were read from, first: lines that both name, or the same words of code in the same file
 *   (a line has another number after a push). Several rules can come from one line, so the wording has the last word
 *   among them;
 * - then by what they **say**: the words they share, a rare word counting more than one that every rule has, and
 *   numbers most, in whatever order and form (`approved`, `approval`; `five`, `5`; `€`, `euros`; `三天`, `3 天`).
 *
 * A pair **says something else** when both name a number that the other does not have, when one says "not" and the rest
 * is the same, when one word of nearly the same sentence is another one or its opposite ("at least" and "at most", "before"
 * and "after"), or when they come from the same lines and share hardly a word. That is a reading of words, not of meaning: a person reads both wordings. Pure and browser-safe.
 */
import { EARS_LANGUAGES, SPEC_LANGUAGES } from './ears-languages.ts';
import { ruleKey } from './feature-rules.ts';
import { isScaleWord, isUnitWord, numbersThatDiffer, ruleNumbers } from './rule-numbers.ts';
import { numbersInDigits } from './written-numbers.ts';

/** Lines of code that a rule was read from; `text`: the lines, when they are known. */
export interface ComparedCode {
  repository: string | null;
  path: string;
  from: number;
  to: number;
  text?: string | null;
}

export interface ComparedRule {
  text: string;
  code: readonly ComparedCode[];
}

/**
 * Why the two rules of a pair do not say the same: another `number`; a "not" on one side; nearly the same sentence with
 * another `term` in it (owners, admins); the same lines of code in quite other `words`.
 */
export const RULE_DIFFERENCES = ['number', 'negation', 'term', 'words'] as const;
export type RuleDifference = (typeof RULE_DIFFERENCES)[number];

export interface RulePair {
  /** Places in the two lists; null: the other run has no such rule. */
  first: number | null;
  second: number | null;
  /** What says that they are one rule; null for a rule without a partner. */
  by: 'code' | 'words' | null;
  /** Null: they say the same, or there is only one. */
  difference: RuleDifference | null;
}

/** Rules of each list that are compared; those after them have no partner. */
export const COMPARED_RULES_MAX = 500;

/** Two wordings that share this much are one rule. */
const SAME_WORDS = 0.38;
/** From the same lines of code, this much is enough. */
const SAME_LINES = 0.16;
/** Half of the lines of the shorter piece, at least, are in the other one too. */
const LINES_SHARED = 0.5;
/** What the same lines of code add to the likeness of the words. */
const LINES_COUNT = 0.5;
/** A rule whose words are this much in a longer one, which has a partner already, is a part of that one. */
const PART_OF = 0.8;
/** With a "not" on one side only, this much of the rest is the same: they contradict each other. */
const SAME_BUT_NOT = 0.75;
/** Of two rules that could be the partner, "is valid" and "is not valid", the one that says "not" as well is chosen. */
const NOT_ON_ONE_SIDE = 0.1;
/** So many of all their words, small ones too, are the same: another word in one of them is no accident of style. */
const SAME_SENTENCE = 0.65;
/** A rule with a number and one without are less likely to be the same. */
const NUMBER_ON_ONE_SIDE = 0.75;

// ── words ───────────────────────────────────────────────────────────────────

const NUMBER_WORDS: ReadonlyMap<string, string> = new Map(
  [
    ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'],
    ['eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'],
    ['un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze'],
  ].flatMap((words) => words.map((w, i): [string, string] => [w, String(i + 1)])),
);

/** Signs and short forms of units, as the word that stands for them. */
const UNITS: ReadonlyArray<[RegExp, string]> = [
  [/€|(?<!\p{L})(?:eur|euros?)(?!\p{L})/gu, ' €uro '],
  [/\$|(?<!\p{L})(?:usd|dollars?)(?!\p{L})/gu, ' $ollar '],
  [/£|(?<!\p{L})(?:gbp|pounds?)(?!\p{L})/gu, ' £ound '],
  [/%|(?<!\p{L})(?:percent|per cent|prozent|pour cent)(?!\p{L})/gu, ' %ercent '],
  [/[¥￥]|(?<=\d\s{0,2})[元圆円]|(?<!\p{L})(?:cny|rmb|yuan|renminbi|jpy|yen)(?!\p{L})/gu, ' ¥uan '],
];

const NOT_UNSPACED = '不(?:得|能|可以?|会|會|允许|允許|再|应|應|需)|禁止|无法|無法|没有|沒有|ません|しない|できない';
const NOT = new RegExp(`(?<!\\p{L})(?:not|no|never|none|cannot|\\p{L}+n['’]t|nicht|nie|niemals|kein\\p{L}{0,2}|ne|pas|jamais|aucune?)(?!\\p{L})|${NOT_UNSPACED}`, 'u');
/** Words that turn a sentence round or limit it: "until it is shipped" and "no longer once it is shipped" are the same. */
const LIMITS = /(?<!\p{L})(?:until|unless|except|only|before|without|once|longer|other than|bis|außer|nur|bevor|ohne|sobald|mehr|jusqu'?\p{L}*|sauf|seul\p{L}*|avant|sans)(?!\p{L})|直到|除非|除了|只有|只能|仅|僅|之前|以前|之后|之後|以后|一旦|まで|以外|だけ/u;

const COMPARED = {
  more: 'more|later|longer|older|greater|higher|larger|bigger',
  less: 'less|fewer|earlier|shorter|younger|lower|smaller',
  mehr: 'mehr|später|länger|älter|größer|höher|öfter',
  weniger: 'weniger|früher|kürzer|jünger|kleiner|niedriger|seltener',
};
const anyOf = (source: string) => new RegExp(String.raw`(?<!\p{L})(?:${source})(?!\p{L})`, 'u');
/**
 * Small words that turn the same sentence into its opposite: two sides of a limit, before and after something, with and
 * without it. A "not" in front of a comparison turns it: "no more than 5" is "at most 5".
 */
const OPPOSITES: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [
    anyOf(String.raw`at most|up to|(?:no|not|never) (?:${COMPARED.more}) than|(?<!(?:no|not|never) )(?:${COMPARED.less}) than|max(?:imum|imal)?|under|below|höchstens|maximal|bis zu|nicht (?:${COMPARED.mehr}) als|(?<!nicht )(?:${COMPARED.weniger}) als|unter|au plus|au maximum|pas plus d[e'’]|(?<!pas )moins d[e'’]|jusqu['’]à|[<≤]=?`),
    anyOf(String.raw`at least|(?:no|not|never) (?:${COMPARED.less}) than|(?<!(?:no|not|never) )(?:${COMPARED.more}) than|min(?:imum|imal)?|over|above|mindestens|wenigstens|minimal|nicht (?:${COMPARED.weniger}) als|(?<!nicht )(?:${COMPARED.mehr}) als|über|au moins|au minimum|pas moins d[e'’]|(?<!pas )plus d[e'’]|[>≥]=?`),
  ],
  [anyOf(String.raw`before|until|within|vor|bevor|innerhalb|binnen|avant`), anyOf(String.raw`after|once|nach|nachdem|sobald|après`)],
  [anyOf('with|mit|avec'), anyOf('without|ohne|sans')],
];
/** "No more than 5" is a limit and denies nothing. */
const LIMIT_WITH_NOT = new RegExp(String.raw`(?<!\p{L})(?:(?:no|not|never) (?:${COMPARED.more}|${COMPARED.less}) than|nicht (?:${COMPARED.mehr}|${COMPARED.weniger}) als|pas (?:plus|moins) d[e'’])(?!\p{L})`, 'gu');
/** The words of `OPPOSITES`: "over", "above" and "mehr als" are no other terms; which side they name is compared by itself. */
const LIMIT_WORDS = anyOf(String.raw`${Object.values(COMPARED).join('|')}|over|above|under|below|max|maximum|maximal|min|minimum|minimal|before|until|within|after|once|with|without|über|unter|höchstens|mindestens|wenigstens|bevor|innerhalb|binnen|nachdem|sobald|ohne|moins|plus|avant|après|sans|avec`);
/** Words that turn the rest of a sentence: with one of them on one side only, two opposites can say the same. */
const TURNS = anyOf(String.raw`only|unless|except|other than|nur|außer|sauf|seul\p{L}*|hors`);

const COMMON: ReadonlySet<string> = new Set([
  ...SPEC_LANGUAGES.flatMap((l) => EARS_LANGUAGES[l].stopWords),
  ...'has have had can may must will would should been being not no than them they their there which who whose each every all any some does do done get gets got goes go also other another after once only same at least most more less than'.split(' '),
  ...'hat haben kann darf muss werden worden als auch jede jeder jedes alle nur nach vor zum zur sich nicht kein keine'.split(' '),
  ...'peut doit sont été être plus que qui chaque tous toute son sa ses ne pas'.split(' '),
]);

/** A word of a text that says what it is about, or a number. */
export interface Word {
  /** Digits and the like are compared as they are, words by their stem. */
  number: boolean;
  text: string;
  stem: string;
  /** Of a number that belongs to a name (`HTTP/2`, `SHA-256`, `OAuth2`): the name. */
  name?: string;
  /** Of two characters of a writing without spaces between its words: the run they stand in, and their place in it. */
  run?: { text: string; at: number };
}

/** Endings of forms of one word, in the three languages that specs are written in. */
const ENDING = /(?:ings?|ed|e?s|ation|ions?|al|ments?|e[nrm]?|es|t|ées?|er|ez)$/u;
const stemOf = (word: string): string => {
  const cut = word.replace(ENDING, '');
  return cut.length >= 4 ? cut : word;
};

/** `1,000`, `1.000` and `1 000` are the same number, and `2.50` is `2.5`; `6:00` and `06:00` are the same time. */
function plainNumber(written: string): string {
  const time = /^0?(\d{1,2}):(\d{2})$/.exec(written);
  if (time) return `${time[1]}:${time[2]}`;
  const thousands = /^\d{1,3}(?:([.,'’\u00a0\u202f ])\d{3})(?:\1\d{3})*(?:[.,]\d+)?$/u.exec(written);
  const digits = thousands ? written.replaceAll(thousands[1]!, '') : written;
  const value = Number(digits.replace(',', '.'));
  return Number.isFinite(value) ? String(value) : written;
}

/** Chinese and Japanese are written without spaces: their words are read as pairs of characters, `退款需要` as 退款, 款需, 需要. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu;
const EACH_UNSPACED = new RegExp(`(${UNSPACED.source.slice(0, -1)})`, 'gu');
/** "one", which `wordsOf` leaves out as it is an article in two languages: whoever said it said 1. */
const ONE = /(?<!\p{L})(?:one|once|eine?[mnrs]?|eins|einmal|une?)(?!\p{L})|(?<![统統万萬])一(?![般起样樣定直些切])/iu;
/** Characters and words of Chinese that join others, as `the`, `is`, `must` and `not` do. */
const JOINING = new RegExp(`[的了着]|必须|必須|应该|應該|应当|應當|需要|${NOT_UNSPACED}|可以|如果|或者|以及|并且|並且|那么`, 'gu');
const TOKENS = /\d{1,2}:\d{2}(?!\d)|\d{1,3}(?:[ \u00a0\u202f'’]\d{3})+(?!\d)|\p{N}+(?:[.,]\p{N}+)*|[€$£%¥]?\p{L}[\p{L}\p{M}]*/gu;

const numberWord = (text: string, name?: string): Word => ({ number: true, text, stem: text, ...(name ? { name } : {}) });

/** The word that a number at `at` is joined to: `http` of `http/2`. Scripts without spaces join every number, so only Latin. */
function nameBefore(text: string, at: number): string | undefined {
  const name = /(?<!\p{Script=Latin})(\p{Script=Latin}{2,})[/-]?$/u.exec(text.slice(Math.max(0, at - 30), at))?.[1];
  return name && !COMMON.has(name) ? name : undefined;
}

/** The pairs of characters of one run; a character that stands alone is one by itself. */
const pairsOf = (run: string): Word[] => {
  const pair = (text: string, at: number): Word => ({ number: false, text, stem: text, run: { text: run, at } });
  return run.length === 1 ? [pair(run, 0)] : Array.from({ length: run.length - 1 }, (_, at) => pair(run.slice(at, at + 2), at));
};

/** The words of a rule that say what it is about, and its numbers. */
export function wordsOf(text: string): Word[] {
  let plain = ruleKey(numbersInDigits(text));
  for (const [sign, word] of UNITS) plain = plain.replace(sign, word);
  const runs = plain.match(UNSPACED) ?? [];
  if (runs.length > 0) plain = plain.replace(UNSPACED, ' ');
  return [...runs.flatMap((run) => run.replace(JOINING, ' ').split(' ').filter(Boolean).flatMap(pairsOf)), ...[...plain.matchAll(TOKENS)].flatMap((m): Word[] => {
    const token = m[0];
    if (/^\p{N}/u.test(token)) return [numberWord(plainNumber(token), nameBefore(plain, m.index))];
    const number = NUMBER_WORDS.get(token);
    if (number !== undefined) return number === '1' ? [] : [numberWord(number)];
    return COMMON.has(token) || token.length < 2 ? [] : [{ number: false, text: token, stem: stemOf(token) }];
  })];
}

/** Whether two words are forms of one: `approved` and `approval`, `mail` and `email`, `ship` and `shipping`. */
export function sameWord(a: Word, b: Word): boolean {
  if (a.number || b.number) return a.number === b.number && a.text === b.text;
  if (a.text === b.text || (a.stem.length >= 3 && a.stem === b.stem)) return true;
  const [short, long] = a.text.length <= b.text.length ? [a.text, b.text] : [b.text, a.text];
  if (short.length < 3) return false;
  if (long.startsWith(short)) return long.length - short.length <= Math.max(3, short.length / 2);
  if (short.length >= 4 && long.endsWith(short)) return true;
  let same = 0;
  while (same < short.length && short[same] === long[same]) same++;
  return same >= 4 && same >= long.length * 0.55;
}

/**
 * The words that `missing` are, a run of characters without spaces as the parts of it that nobody said: of 退款需要签字
 * beside 退款 and 签字 it is 需要. One character left between two words that were said joins them and is none.
 */
function namesOf(missing: readonly Word[], own: readonly Word[]): string[] {
  const names = missing.flatMap((w) => (w.run ? [] : [w.text]));
  for (const run of new Set(own.flatMap((w) => (w.run ? [w.run.text] : [])))) {
    const said = new Set(own.flatMap((w) => (w.run?.text === run && !missing.includes(w) ? [w.run.at, w.run.at + 1] : [])));
    const left = [...run].map((c, at) => (said.has(at) ? ' ' : c)).join('');
    names.push(...left.split(' ').filter((part) => part.length > 1));
  }
  return names;
}

const HOUR = /^(\d{1,2}):00$/;
/** Whether `number` is the hour that was said as "at 2" or "2 点", or the other way round. */
const sameHour = (number: string, said: ReadonlySet<string>): boolean => {
  const hour = HOUR.exec(number)?.[1];
  return hour !== undefined ? said.has(hour) : said.has(`${number}:00`) || said.has(`${Number(number) + 12}:00`);
};

/** The numbers and the words with a meaning of a text that stand in none of the others in any form, and how many words with a meaning it has. */
export function wordsNotIn(text: string, others: readonly string[]): { numbers: string[]; words: string[]; of: number } {
  const own = wordsOf(text);
  const there = others.flatMap(wordsOf);
  const numbers = new Set(there.flatMap((w) => (w.number ? [w.text] : [])));
  if (others.some((o) => ONE.test(o))) numbers.add('1');
  const missing = own.filter((w) => (w.number ? !numbers.has(w.text) && !sameHour(w.text, numbers) : !there.some((o) => sameWord(w, o))));
  return {
    numbers: [...new Set(missing.flatMap((w) => (w.number ? [w.text] : [])))],
    words: [...new Set(namesOf(missing.filter((w) => !w.number), own))],
    of: own.filter((w) => !w.number && !w.run).length + Math.ceil(own.filter((w) => w.run).length / 2),
  };
}

const UNSPACED_WORD = new RegExp(`^${UNSPACED.source}$`, 'u');
/** How many words `words` of `wordsNotIn` are: two characters without spaces around them are about one. */
export const wordCount = (words: readonly string[]): number => words.reduce((n, w) => n + (UNSPACED_WORD.test(w) ? Math.ceil(w.length / 2) : 1), 0);

/** Whether two texts are written with the same kind of characters. A sentence in English shares no word with an answer in Chinese. */
export function sameWriting(a: string, b: string): boolean {
  const [x, y] = [writingOf(a), writingOf(b)];
  return x === null || y === null || x === y;
}

const WRITINGS: ReadonlyArray<[string, RegExp, number]> = [
  // one character says about as much as half a word
  ['han', UNSPACED, 3],
  ['latin', /\p{Script=Latin}/gu, 1],
  ['hangul', /\p{Script=Hangul}/gu, 2],
  ...['Cyrillic', 'Greek', 'Arabic', 'Hebrew', 'Thai', 'Devanagari'].map((s): [string, RegExp, number] => [s, new RegExp(`\\p{Script=${s}}`, 'gu'), 1]),
];
const writingOf = (text: string): string | null =>
  WRITINGS.reduce<{ name: string | null; most: number }>((best, [name, sign, weight]) => {
    const found = (text.match(sign) ?? []).join('').length * weight;
    return found > best.most ? { name, most: found } : best;
  }, { name: null, most: 0 }).name;

interface Read {
  text: string;
  words: Word[];
  /** What each word counts, by its place. */
  weights: number[];
  total: number;
  /** Each number, with the name it belongs to if it belongs to one wherever it stands. */
  numbers: ReadonlyMap<string, string | undefined>;
  /** Every word, small ones too. */
  sentence: readonly string[];
  not: boolean;
  limited: boolean;
  turned: boolean;
  /** Of each of `OPPOSITES` the side that the text is on; null for one that says both or neither. */
  sides: ReadonlyArray<0 | 1 | null>;
}

/** Every word of a text, small ones too; a writing without spaces by its characters. */
const sentenceOf = (text: string): string[] => (text.match(/[\p{L}\p{N}]+/gu) ?? []).flatMap((word) => word.split(EACH_UNSPACED).filter(Boolean));

const sideOf = (key: string, [one, other]: readonly [RegExp, RegExp]): 0 | 1 | null => {
  const [isOne, isOther] = [one.test(key), other.test(key)];
  return isOne === isOther ? null : isOne ? 0 : 1;
};

/** The rules of both lists read once. A word that many rules have says little about one of them. */
function readAll(texts: readonly string[]): Read[] {
  const all = texts.map(wordsOf);
  const having = new Map<string, number>();
  for (const words of all) for (const key of new Set(words.map((w) => w.text.slice(0, 5)))) having.set(key, (having.get(key) ?? 0) + 1);
  const weight = (w: Word) => (w.number ? 1.5 : 1) * Math.log(1 + (all.length + 4) / (1 + having.get(w.text.slice(0, 5))!));
  return all.map((words, i) => {
    const key = ruleKey(texts[i]!);
    const weights = words.map(weight);
    const numbers = new Map<string, string | undefined>();
    for (const w of words) if (w.number) numbers.set(w.text, numbers.has(w.text) && numbers.get(w.text) !== w.name ? undefined : w.name);
    return { text: texts[i]!, words, weights, total: weights.reduce((n, w) => n + w, 0), numbers, sentence: sentenceOf(numbersInDigits(key)), not: NOT.test(key.replace(LIMIT_WITH_NOT, ' ')), limited: LIMITS.test(key), turned: TURNS.test(key), sides: OPPOSITES.map((pair) => sideOf(key, pair)) };
  });
}

/** The weight of the words of each that the other has too, a word standing for one only. */
function shared(a: Read, b: Read): { ofA: number; ofB: number } {
  const taken = new Set<number>();
  let ofA = 0;
  let ofB = 0;
  a.words.forEach((word, i) => {
    const at = b.words.findIndex((other, j) => !taken.has(j) && sameWord(word, other));
    if (at < 0) return;
    taken.add(at);
    ofA += a.weights[i]!;
    ofB += b.weights[at]!;
  });
  return { ofA, ofB };
}

function likeness(a: Read, b: Read): number {
  if (a.total === 0 || b.total === 0) return 0;
  const { ofA, ofB } = shared(a, b);
  const alike = (ofA + ofB) / (a.total + b.total);
  return (a.numbers.size === 0) === (b.numbers.size === 0) ? alike : alike * NUMBER_ON_ONE_SIDE;
}

/** Whether two rules are the same sentence but for a word or two. */
function sameSentence(a: Read, b: Read): boolean {
  const left = [...b.sentence];
  let same = 0;
  for (const w of a.sentence) {
    const at = left.indexOf(w);
    if (at < 0) continue;
    left.splice(at, 1);
    same++;
  }
  return (2 * same) / (a.sentence.length + b.sentence.length) >= SAME_SENTENCE;
}

/** The same sentence but for a word or two that each has instead of the other's. */
function otherTerm(a: Read, b: Read, sameAmounts: boolean): boolean {
  const isTerm = (w: Word) => !LIMIT_WORDS.test(w.text) && !(sameAmounts && (w.number || isUnitWord(w.text) || isScaleWord(w.text)));
  const missing = (x: Read, y: Read) => namesOf(x.words.filter((w) => isTerm(w) && !y.words.some((o) => sameWord(w, o))), x.words).length > 0;
  return sameSentence(a, b) && missing(a, b) && missing(b, a);
}

/** The same sentence with a limit on its other side, or "before" for "after". A "not" can turn it back: then nobody can tell. */
const isOpposite = (a: Read, b: Read): boolean =>
  a.sides.some((side, i) => side !== null && b.sides[i] === 1 - side) && a.turned === b.turned && a.not === b.not && sameSentence(a, b);

// ── lines of code ───────────────────────────────────────────────────────────

const signs = (line: string) => line.replace(/\s+/g, '');
/** A line that says something: not a brace alone, or `else {`. */
const linesOf = (text: string | null | undefined): string[] => (text ?? '').split(/\r?\n/).map(signs).filter((l) => l.length >= 8 && /\p{L}/u.test(l));

/** The share of the shorter piece's lines that the other has too, 0 to 1. */
function linesShared(a: ComparedCode, b: ComparedCode): number {
  if (a.path !== b.path || (a.repository !== null && b.repository !== null && a.repository.toLowerCase() !== b.repository.toLowerCase())) return 0;
  const both = Math.min(a.to, b.to) - Math.max(a.from, b.from) + 1;
  const byNumber = Math.max(0, both) / Math.min(a.to - a.from + 1, b.to - b.from + 1);
  const [x, y] = [linesOf(a.text), linesOf(b.text)];
  if (x.length === 0 || y.length === 0) return byNumber;
  const [few, many] = x.length <= y.length ? [x, new Set(y)] : [y, new Set(x)];
  // what the lines say counts more than their numbers, which another commit moves
  return few.filter((l) => many.has(l)).length / few.length;
}

const codeShared = (a: ComparedRule, b: ComparedRule): number => Math.max(0, ...a.code.flatMap((x) => b.code.map((y) => linesShared(x, y))));

// ── the comparison ──────────────────────────────────────────────────────────

function differenceOf(a: Read, b: Read, alike: number): RuleDifference | null {
  // the 2 of HTTP/2 says something else than HTTP/1.1, and nothing about three requests
  const lacks = (x: Read, y: Read) => {
    const names = new Set(y.numbers.values());
    return [...x.numbers].some(([n, name]) => !y.numbers.has(n) && (name === undefined || names.has(name)));
  };
  // 24 hours are one day, and 1 million is 1,000,000
  const sameAmounts = [a, b].every((x) => ruleNumbers(x.text).length > 0) && numbersThatDiffer(a.text, [b.text]) === null;
  if (!sameAmounts && lacks(a, b) && lacks(b, a)) return 'number';
  if (a.not !== b.not && !a.limited && !b.limited && alike >= SAME_BUT_NOT) return 'negation';
  if (otherTerm(a, b, sameAmounts) || isOpposite(a, b)) return 'term';
  return alike < SAME_LINES ? 'words' : null;
}

/** Which rule of `first` is which of `second`, in the order of the first list and then of what only the second has. */
export function compareRules(first: readonly ComparedRule[], second: readonly ComparedRule[]): RulePair[] {
  const x = first.slice(0, COMPARED_RULES_MAX);
  const y = second.slice(0, COMPARED_RULES_MAX);
  const read = readAll([...x, ...y].map((r) => r.text));
  const [a, b] = [read.slice(0, x.length), read.slice(x.length)];
  const candidates: Array<{ i: number; j: number; words: number; code: number; same: boolean; score: number }> = [];
  x.forEach((rule, i) => {
    y.forEach((other, j) => {
      const same = ruleKey(rule.text) === ruleKey(other.text);
      const words = same ? 1 : likeness(a[i]!, b[j]!);
      const lines = codeShared(rule, other);
      const code = lines >= LINES_SHARED ? lines : 0;
      if (words >= SAME_WORDS || code > 0) {
        const turned = a[i]!.not !== b[j]!.not ? NOT_ON_ONE_SIDE : 0;
        candidates.push({ i, j, words, code, same, score: words + code * LINES_COUNT - turned });
      }
    });
  });
  candidates.sort((p, q) => q.score - p.score || Number(q.same) - Number(p.same) || p.i - q.i || p.j - q.j);
  const pairs: RulePair[] = [];
  const partner = new Map<number, number>();
  const taken = new Set<number>();
  const pair = ({ i, j, words, code }: (typeof candidates)[number]) => {
    partner.set(i, j);
    taken.add(j);
    pairs.push({ first: i, second: j, by: code > 0 ? 'code' : 'words', difference: differenceOf(a[i]!, b[j]!, words) });
  };
  for (const c of candidates) if (!partner.has(c.i) && !taken.has(c.j) && c.words >= SAME_LINES) pair(c);
  // one run wrote in two rules what the other wrote in one
  for (const { i, j } of candidates) {
    if (partner.has(i) === taken.has(j)) continue;
    const [part, whole] = partner.has(i) ? [b[j]!, a[i]!] : [a[i]!, b[j]!];
    if (part.total === 0 || shared(part, whole).ofA / part.total < PART_OF || [...part.numbers.keys()].some((n) => !whole.numbers.has(n))) continue;
    partner.set(i, partner.get(i) ?? j);
    taken.add(j);
    pairs.push({ first: i, second: j, by: 'words', difference: null });
  }
  // what is left of the same lines says something else
  for (const c of candidates) if (!partner.has(c.i) && !taken.has(c.j) && c.code > 0) pair(c);
  first.forEach((_, i) => {
    if (!partner.has(i)) pairs.push({ first: i, second: null, by: null, difference: null });
  });
  pairs.sort((p, q) => p.first! - q.first! || p.second! - q.second!);
  second.forEach((_, j) => {
    if (!taken.has(j)) pairs.push({ first: null, second: j, by: null, difference: null });
  });
  return pairs;
}

// ── several runs ────────────────────────────────────────────────────────────

/** `all`: every run has it and none contradicts another; `different`: two of them say something else; else `some`. */
export type RunsVerdict = 'all' | 'some' | 'different';

export interface RuleOfRuns {
  /** By run: the places of the rule in its list. More than one where a run wrote it in several, none where it does not have it. */
  rules: number[][];
  verdict: RunsVerdict;
  difference: RuleDifference | null;
}

/** The rules of several runs over the same code as one list, each with the runs that have it. */
export function compareRuns(runs: ReadonlyArray<readonly ComparedRule[]>): RuleOfRuns[] {
  const out: Array<{ rule: ComparedRule; rules: number[][]; difference: RuleDifference | null }> = [];
  runs.forEach((rules, run) => {
    const known = out.map((o) => o.rule);
    for (const { first, second, difference } of compareRules(known, rules)) {
      if (second === null) continue;
      const at = first === null ? out.push({ rule: rules[second]!, rules: runs.map(() => []), difference: null }) - 1 : first;
      const one = out[at]!;
      one.rules[run]!.push(second);
      one.difference ??= difference;
      one.rule = { text: one.rule.text, code: [...one.rule.code, ...rules[second]!.code] };
    }
  });
  return out.map(({ rules, difference }) => ({ rules, difference, verdict: difference !== null ? 'different' : rules.every((r) => r.length > 0) ? 'all' : 'some' }));
}

export interface RunNumbers {
  /** Different rules over all runs. */
  rules: number;
  all: number;
  some: number;
  different: number;
}

export function runNumbers(found: readonly RuleOfRuns[]): RunNumbers {
  const count = (v: RunsVerdict) => found.filter((f) => f.verdict === v).length;
  return { rules: found.length, all: count('all'), some: count('some'), different: count('different') };
}
