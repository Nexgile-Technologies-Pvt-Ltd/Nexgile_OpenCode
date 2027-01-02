/**
 * Days and amounts that two people read as two (#2547, docs/specs/checks.md): `03/04/2027` is 3 April in London and 4 March in Chicago, and
 * `1.500 EUR` in an English text is one and a half thousand to whoever wrote it in Berlin and one euro fifty to whoever builds from it in Dublin.
 *
 * - **A day** with slashes, its year at the end, and both numbers 12 or less. With points, with hyphens or with the year first nobody writes the
 *   month first. Without a year only behind a word such as "from", with a zero in it: `from 01/04 on`.
 * - **An amount** of one to three digits, one sign and three digits, with a unit. Where the sign is the one that stands before the parts in the
 *   language of the text, only when it ends with a zero, since that is how nobody writes parts; where it is the one between the thousands, only when
 *   most of the text writes its parts with that sign. What is counted (orders, people) has no parts, and 99.999 % is no thousand.
 * - **The text says it itself**: another day in it that can be one only (`28/03/2027`), the form in which it says that days are written
 *   (`DD/MM/YYYY`), the day of the week beside it, the same day in words on its line, or a language in which the day comes first. Then nothing
 *   is found. A page has several writers, so an amount of money with three digits behind the sign of the parts is found also where the other
 *   amounts of the page are clear.
 *
 * A text in a language that is not read here has none.
 *
 * Each of the two is written out the way the language of the text writes it, so that whoever takes one leaves nothing to be found. Pure and browser-safe.
 */
import { daysIn, placedDaysIn } from './days.ts';
import { proseLines, type TextLine } from './terms.ts';
import { DETECT_MAX_CHARS, detectLanguage, type TextLanguage } from './text-language.ts';
import { specLanguageOf, writtenLanguage } from './ears-languages.ts';
import { TWO_WAYS_NAMED, twoWaysRules, type TwoWaysAsk } from './two-ways-rules.ts';
import { isMoney, valueKey, valuesIn, type WrittenValue } from './written-values.ts';

export const SPEC_TWO_WAYS = 'SPEC_TWO_WAYS';
/** The most that one document lists. */
export const MAX_TWO_WAYS = 200;

export interface TwoWays {
  kind: 'day' | 'amount';
  /** 1-based, in UTF-16 code units. */
  line: number;
  column: number;
  /** As it stands there: `03/04/2027`, `1.500`. */
  written: string;
  /** Both, written so that they can be one only, in the language of the text. Of a day the one with the day first stands first, of an amount the larger one. */
  readings: readonly [string, string];
  /** The same two for a program: `2027-04-03` (`04-03` without a year), or the amount in the base of its unit (`1500 EUR`). */
  values: readonly [string, string];
}

type DayOrder = 'day_first' | 'month_first';
type PartSign = '.' | ',';

/** In English both orders are usual, and the others write the year first, so that a year at the end says nothing. In every other language that is read here the day comes first. */
const SAYS_NO_ORDER: ReadonlySet<TextLanguage> = new Set(['en', 'ja', 'zh', 'ko', 'th']);
const PARTS_BEHIND_POINT = SAYS_NO_ORDER;

/**
 * Japanese, Chinese and Thai have no space before a day; a letter of another script makes it a part number, and so does a hyphen, unless another day
 * stands at its other end: "03/04/2027-05/06/2027".
 */
const WITH_YEAR = /(?<![\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}./]|(?<!\d\/\d{1,2}\/\d{2,4})-)(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?![\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}/]|\.\d|-\d(?!\d?\/\d{1,2}\/\d))/gu;
/** "from 01/04 on" and "between 01/04 and 03/04", and neither "from 3/4 of the orders" nor "1/2". */
const WITHOUT_YEAR = /(?<=(?<!\p{L})(?:on|by|before|after|until|till|from|since|starting|between)\s(?:\d{1,2}\/\d{1,2}(?:\s?[-–]\s?|\s(?:to|and|or|until|till)\s))?)(?=\d?\d\/0|0)(\d{1,2})\/(\d{1,2})(?![\p{L}\p{N}/%]|[.,]\d|-\d(?!\d?\/\d))/giu;
const AMOUNT = /(?<![\d.,])[1-9]\d{0,2}[.,]\d{3}(?![.,]?\d)/;
/** How a product or a document writes its days: "Dates are shown as DD/MM/YYYY". */
const FORMAT = /(?<![\p{L}\p{N}/])(?:(dd?\/mm?)|(mm?\/dd?))\/yy(?:yy)?(?![\p{L}\p{N}/])/giu;
/** The days of the week in the languages that do not say by themselves which number the day is: "Saturday", "Sat", "土". */
const WEEKDAYS: ReadonlyMap<string, number> = new Map(
  [...SAYS_NO_ORDER].flatMap((language) =>
    (['long', 'short'] as const).flatMap((weekday) => {
      const name = new Intl.DateTimeFormat(language, { weekday, timeZone: 'UTC' });
      // 1 August 2027 is a Sunday
      return Array.from({ length: 7 }, (_, day) => [name.format(new Date(Date.UTC(2027, 7, 1 + day))).toLowerCase(), day] as const);
    }),
  ),
);

const dayOf = (year: number, month: number, day: number): Date | null => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return month >= 1 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
};

interface FoundDay {
  line: number;
  at: number;
  written: string;
  /** With the day first and with the month first; null where that is no day. */
  both: readonly [Date | null, Date | null];
  hasYear: boolean;
}

function daysWithSlashes(number: number, text: string): FoundDay[] {
  if (!text.includes('/')) return [];
  const found: FoundDay[] = [];
  for (const m of text.matchAll(WITH_YEAR)) {
    const [a, b, year] = [m[1]!, m[2]!, m[3]!];
    // "10/12/16" are as easily three sizes
    if (year.length === 2 && !(a.length === 2 && b.length === 2 && (a.startsWith('0') || b.startsWith('0')))) continue;
    const y = Number(year) + (year.length === 2 ? 2000 : 0);
    found.push({ line: number, at: m.index, written: m[0], both: [dayOf(y, Number(b), Number(a)), dayOf(y, Number(a), Number(b))], hasYear: true });
  }
  // a leap year, so that 29/02 is a day
  for (const m of text.matchAll(WITHOUT_YEAR)) found.push({ line: number, at: m.index, written: m[0], both: [dayOf(2028, Number(m[2]), Number(m[1])), dayOf(2028, Number(m[1]), Number(m[2]))], hasYear: false });
  return found;
}

/** "Saturday, 03/04/2027" and "03/04/2027 (Saturday)" are one of both only. */
function byWeekday(text: string, { at, written, both, hasYear }: FoundDay): DayOrder | null {
  if (!hasYear) return null;
  const beside = `${text.slice(Math.max(0, at - 14), at)} ${text.slice(at + written.length, at + written.length + 14)}`.toLowerCase();
  const named = new Set((beside.match(/\p{L}+/gu) ?? []).flatMap((word) => WEEKDAYS.get(word) ?? []));
  if (named.size !== 1) return null;
  const [first, second] = both.map((day) => day !== null && named.has(day.getUTCDay()));
  return first === second ? null : first ? 'day_first' : 'month_first';
}

/** What a day alone says about how this text writes its days. */
function orderOf(text: string, day: FoundDay): DayOrder | null {
  const [first, second] = day.both;
  if (first && second) return first.getTime() === second.getTime() ? null : byWeekday(text, day);
  return first ? 'day_first' : second ? 'month_first' : null;
}

/** The days that a line names so that they can be one only. One that can be two is not among them, so that it says nothing about itself. */
const sureDaysOf = (text: string): ReadonlySet<string> => new Set(daysIn(text).flatMap(({ day, isSure }) => (isSure ? day : [])));

/** "3 April 2027 (03/04/2027)": its line says which one it is. */
const isNamedBeside = (sure: ReadonlySet<string>, { both, hasYear }: FoundDay): boolean => hasYear && both.filter((day) => sure.has(day!.toISOString().slice(0, 10))).length === 1;

/** Each line is read once, however much stands in it: the service asks here itself, for a document of any size. */
function once<T>(read: (text: string) => T): (text: string) => T {
  const known = new Map<string, T>();
  return (text) => {
    if (!known.has(text)) known.set(text, read(text));
    return known.get(text)!;
  };
}

const valueOfDay = ({ both, hasYear }: FoundDay, which: 0 | 1): string => both[which]!.toISOString().slice(hasYear ? 0 : 5, 10);

/** Writes `2027-04-03`, or `04-03`, in words: in the calendar of whoever wrote the year, not another one. */
function dayWriter(language: TextLanguage): (value: string) => string {
  const locale = language === 'en' ? 'en-GB' : `${language}-u-ca-gregory`;
  const without = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const withYear = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (value) => (value.length > 5 ? withYear.format(new Date(value)) : without.format(new Date(`2000-${value}`)));
}

/** `1.500` as one and a half thousand and as one and a half, each in the way that can be one only in this language. */
function bothAmounts(written: string, isPrice: boolean, language: TextLanguage): [string, string] {
  const [whole, part] = written.split(/[.,]/) as [string, string];
  const tail = part.replace(/0+$/, '');
  const sign: PartSign = PARTS_BEHIND_POINT.has(language) ? '.' : ',';
  return [new Intl.NumberFormat(language, { useGrouping: 'always' }).format(Number(whole + part)), tail === '' && !isPrice ? whole : `${whole}${sign}${isPrice ? tail.padEnd(2, '0') : tail}`];
}

/** Both readings of a value as a page in this language writes them. */
export function readingsIn({ kind, written, values }: Pick<TwoWays, 'kind' | 'written' | 'values'>, language: TextLanguage): [string, string] {
  if (kind === 'amount') return bothAmounts(written, isMoney(values[0].split(' ')[1] ?? ''), language);
  const days = dayWriter(language);
  return [days(values[0]), days(values[1])];
}

/** The language a page is written in, as far as it says or shows one. */
export function shownLanguage(markdown: string): TextLanguage | null {
  return specLanguageOf(writtenLanguage(markdown)?.value ?? '') ?? detectLanguage(markdown);
}

/** What a text says of a value that can be two: which of the two, and where it stands in it. */
export interface Said {
  reading: 0 | 1;
  at: number;
  written: string;
}

/** The first place of each value that a text says so that it can be that one only: a day by itself and without its year. */
const PLACES: Record<TwoWays['kind'], (text: string) => ReadonlyMap<string, Omit<Said, 'reading'>>> = {
  day: (text) => firstOf(placedDaysIn(text).flatMap(({ day, isSure, at, length }) => (isSure ? [day, day.slice(5)].map((key) => ({ key, at, written: text.slice(at, at + length) })) : []))),
  amount: (text) => firstOf(amountsIn(text).map((value) => ({ key: valueKey(value), at: value.number.from, written: text.slice(value.number.from, value.number.to) }))),
};
const firstOf = (places: ReadonlyArray<Omit<Said, 'reading'> & { key: string }>) => new Map(places.toReversed().map(({ key, ...place }) => [key, place]));

/**
 * Where a text says one of the two in a way that can be that one only; null where it says neither, or both. A text is read once, however many
 * values it is asked about.
 */
export function saidReader(): (value: Pick<TwoWays, 'kind' | 'values'>, text: string) => Said | null {
  const places = { day: once(PLACES.day), amount: once(PLACES.amount) };
  return ({ kind, values }, text) => {
    const [first, second] = values.map((value) => places[kind](text).get(value));
    const said = first ?? second;
    return said === undefined || (first && second) ? null : { reading: first ? 0 : 1, ...said };
  };
}

/** What makes words and numbers stand out, at either end of them. Neither a sign of a sum nor a part of a name. */
const MARKS = /(?<![\p{L}\d*_])[*_]{1,3}(?=[\p{L}\p{Sc}\d])|(?<=[\p{L}\p{Sc}\d])[*_]{1,3}(?![\p{L}\d*_])/gu;
/** As `valuesIn`, also where a unit stands outside what makes its number stand out: "above **1.500** EUR". The places are those of the text. */
function amountsIn(text: string): WrittenValue[] {
  const marks = [...text.matchAll(MARKS)];
  if (marks.length === 0) return valuesIn(text);
  let plain = '';
  /** Where each piece of the plain text begins, there and in the text. */
  const pieces: Array<readonly [number, number]> = [];
  let rest = 0;
  for (const { index, 0: mark } of [...marks, { index: text.length, 0: '' }]) {
    pieces.push([plain.length, rest]);
    plain += text.slice(rest, index);
    rest = index + mark.length;
  }
  let piece = 0;
  return valuesIn(plain).toSorted((a, b) => a.number.from - b.number.from).map((value) => {
    while (piece + 1 < pieces.length && pieces[piece + 1]![0] <= value.number.from) piece++;
    const moved = pieces[piece]![1] - pieces[piece]![0];
    return { ...value, number: { from: value.number.from + moved, to: value.number.to + moved } };
  });
}

const GROUPS_AND_PARTS = /(?<![\p{L}\d.,])\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*(?!\1)([.,])\d{1,2}(?![.,]?\d)/gu;
const SEVERAL_GROUPS = /(?<![\p{L}\d.,])\d{1,3}(?:([.,])\d{3})(?:\1\d{3})+(?![.,]?\d)/gu;
const SHORT_PARTS = /\d[.,]\d{1,2}(?!\d)/;

/** How often the amounts of these lines show which sign stands before the parts: "1.234,50", "1,234,567", "EUR 12.50". */
function signsIn(lines: readonly TextLine[], valuesOf: typeof amountsIn = amountsIn): Record<PartSign, number> {
  const signs = { '.': 0, ',': 0 };
  for (const { text } of lines) {
    for (const m of text.matchAll(GROUPS_AND_PARTS)) signs[m[2] as PartSign]++;
    // four groups of three digits and a point between them are an address as well
    for (const [digits] of text.matchAll(SEVERAL_GROUPS)) if (digits.split('.').length !== 4) signs[digits.includes(',') ? '.' : ',']++;
    for (const { unit, number } of SHORT_PARTS.test(text) ? valuesOf(text) : []) {
      const sign = unit === '' ? null : /^\d+([.,])\d{1,2}$/.exec(text.slice(number.from, number.to));
      if (sign) signs[sign[1] as PartSign]++;
    }
  }
  return signs;
}

/** More than a hundred percent is written without a sign, and a day is none. */
const NO_AMOUNT: ReadonlySet<string> = new Set(['', '%', 'date', 'day', 'clock']);

/** The lines that can hold a day, an amount, or how days are written. */
const linesWithValues = (markdown: string): TextLine[] => (markdown ? proseLines(markdown, false).filter(({ text }) => /\d|\/mm?\/|\/dd?\//i.test(text)) : []);

/** Whether a text whose language is not told is in none of those that are: too many of its letters are none of English. */
function isInAnother(text: string): boolean {
  const letters = text.slice(0, DETECT_MAX_CHARS).match(/\p{L}/gu) ?? [];
  return letters.filter((letter) => !/[a-z]/i.test(letter)).length > letters.length * 0.02;
}

export interface TwoWaysOptions {
  /** The language of a document that is too short to show its own. */
  project?: TextLanguage;
  /** What `markdown` is a part of: it has the language of this, and what settles a day or an amount here settles it there too. Nothing is found in it. */
  within?: string;
}

/** What a text says of how days and amounts are written in it: none of its words. */
export interface SettledText {
  isEmpty: boolean;
  orders: ReadonlySet<DayOrder>;
  signs: Readonly<Record<PartSign, number>>;
  /** The language its front matter names. */
  stated: string;
  language: TextLanguage | null;
  isInAnother: boolean;
}

export function settledBy(text: string): SettledText {
  const lines = linesWithValues(text);
  const stated = writtenLanguage(text)?.value ?? '';
  const language = specLanguageOf(stated) ?? detectLanguage(text);
  return { isEmpty: text === '', orders: ordersIn(lines), signs: signsIn(lines), stated, language, isInAnother: language === null && isInAnother(text) };
}

/** Whether a text has anything that `twoWaysIn` looks at: false for nearly every one, and soon said. */
export const mayBeTwoWays = (text: string): boolean => /\d\/\d|\d[.,]\d{3}(?!\d)/.test(text);

function ordersIn(lines: readonly TextLine[]): Set<DayOrder> {
  const orders = new Set<DayOrder>();
  for (const { number, text } of lines) {
    for (const day of daysWithSlashes(number, text)) {
      const order = orderOf(text, day);
      if (order) orders.add(order);
    }
    for (const m of text.matchAll(FORMAT)) orders.add(m[1] ? 'day_first' : 'month_first');
  }
  return orders;
}

/** Every day and amount of `markdown` that can be two and that nothing in it settles, in the order of the text. */
export const twoWaysIn = (markdown: string, options: TwoWaysOptions = {}): TwoWays[] => twoWaysReader(options)(markdown);

/** The same for several parts of one text, which is read once: a file, and the passages that are quoted from it. */
export function twoWaysReader({ project = 'en', within = '' }: Omit<TwoWaysOptions, 'within'> & { within?: string | SettledText } = {}): (markdown: string) => TwoWays[] {
  let settled = typeof within === 'string' ? undefined : within;
  return (markdown) => {
    if (!mayBeTwoWays(markdown)) return [];
    const lines = linesWithValues(markdown);
    const possible = lines.flatMap(({ number, text }) => daysWithSlashes(number, text).map((day) => ({ ...day, text })))
      .filter(({ both: [first, second] }) => first !== null && second !== null && first.getTime() !== second.getTime());
    const withAmounts = lines.filter(({ text }) => AMOUNT.test(text));
    if (possible.length === 0 && withAmounts.length === 0) return [];
    settled ??= settledBy(within as string);
    const stated = !settled.isEmpty ? settled.stated : (writtenLanguage(markdown)?.value ?? '');
    const shown = settled.language ?? specLanguageOf(stated) ?? detectLanguage(markdown);
    // Russian, Arabic, Polish: the day comes first there too, and how they write their amounts is not known here
    if (shown === null && (settled.isEmpty ? isInAnother(markdown) : settled.isInAnother)) return [];
    const language = shown ?? project;
    const found: TwoWays[] = [];

    if (possible.length > 0) {
      const orders = new Set([...ordersIn(lines), ...settled.orders]);
      const region = /^en[-_]([a-z]{2})$/i.exec(stated)?.[1]?.toUpperCase();
      if (!SAYS_NO_ORDER.has(language) || (region && !['US', 'CA', 'PH'].includes(region))) orders.add('day_first');
      if (region === 'US') orders.add('month_first');
      if (orders.size !== 1) {
        const days = dayWriter(language);
        const sureDays = once(sureDaysOf);
        for (const day of possible) {
          if (found.length >= MAX_TWO_WAYS) break;
          if (byWeekday(day.text, day) !== null || isNamedBeside(sureDays(day.text), day)) continue;
          const values = [valueOfDay(day, 0), valueOfDay(day, 1)] as const;
          found.push({ kind: 'day', line: day.line, column: day.at + 1, written: day.written, readings: [days(values[0]), days(values[1])], values });
        }
      }
    }

    if (withAmounts.length > 0) {
      const parts: PartSign = PARTS_BEHIND_POINT.has(language) ? '.' : ',';
      const valuesOf = once(amountsIn);
      const own = signsIn(lines, valuesOf);
      const signs = { '.': own['.'] + settled.signs['.'], ',': own[','] + settled.signs[','] };
      const thousandsSign = parts === '.' ? ',' : '.';
      // one amount that somebody from elsewhere has written makes no riddle of the others; where all are written so, "1.500" is clear as well
      const isOtherwise = signs[thousandsSign] > signs[parts];
      const isSettled = signs[parts] > 0 && signs[thousandsSign] === 0;
      // in "1.234 EUR" of an English text nobody means parts of a cent, and its parts cannot be written any clearer
      const canBe = isOtherwise ? new RegExp(`(?<![\\d.,])[1-9]\\d{0,2}(?:${signs[parts] > 0 ? `\\${parts}\\d{2}0|` : ''}\\${thousandsSign}\\d{3})(?![.,]?\\d)`) : new RegExp(`(?<![\\d.,])[1-9]\\d{0,2}\\${parts}\\d{2}0(?![.,]?\\d)`);
      const isOne = new RegExp(`^${canBe.source}$`);
      let amounts = 0;
      for (const { number: line, text } of withAmounts) {
        if (amounts >= MAX_TWO_WAYS) break;
        if (!canBe.test(text)) continue;
        for (const { unit, number, amount } of valuesOf(text)) {
          const written = text.slice(number.from, number.to);
          // "12.340 kg" beside "0.5 kg" are twelve kilograms and a bit
          if (NO_AMOUNT.has(unit) || !isOne.test(written) || (isSettled && !isMoney(unit))) continue;
          const [large, small] = bothAmounts(written, isMoney(unit), language);
          // where most of the page is written otherwise, a number without a sign is the only clear one
          const readings = [isOtherwise ? written.replace(/[.,]/, '') : large, small] as const;
          found.push({ kind: 'amount', line, column: number.from + 1, written, readings, values: [valueKey({ amount, unit }), valueKey({ amount: amount / 1000, unit })] });
          amounts++;
        }
      }
    }
    return found.toSorted((a, b) => a.line - b.line || a.column - b.column).slice(0, MAX_TWO_WAYS);
  };
}

/** Those that stand in what the agent is given, one in a line. A passage is a part of its source, whose rest may settle them. */
export function twoWaysNamed(given: ReadonlyArray<{ name: string; text: string }>, project: TextLanguage = 'en'): string[] {
  const read = twoWaysReader({ project });
  const found = given.flatMap(({ name, text }) => read(text).map(({ written, readings }) => `${written} in ${name}: ${readings.join(' or ')}`));
  return [...new Set(found)].slice(0, TWO_WAYS_NAMED).map((line) => `- ${line}`);
}

/** What the prompt of a draft or a refinement says of them: the rule, by what its answer has to ask with, and those that it is given. */
export const twoWaysOfJob = (project: TextLanguage = 'en') => (ask: TwoWaysAsk, given: ReadonlyArray<{ name: string; text: string }>): string[] => {
  const named = twoWaysNamed(given, project);
  return ['## A day or an amount that can be two', '', twoWaysRules(ask), ...(named.length > 0 ? ['In what you were given these can be two, as far as the passages tell:', ...named] : [])];
};
