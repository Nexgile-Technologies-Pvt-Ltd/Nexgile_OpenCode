/**
 * SOU-3: where a document says a value, a name or a rule. A limit rises from 5,000 to 10,000 euros in one sentence; this module says
 * which other sentences, cells of a table, lines of code and names of pages still have the old one, however they write it
 * (`written-values.ts`), and what each of them has to say now (`written-as.ts`).
 *
 * It says what stands there, and never whether it means the same: "5,000 euros a month for the hosting" is found, too. How sure it is
 * that the value is meant at all is its `fit`:
 *
 * - `same`: the same value with its unit ("EUR 5k"), or a plain number whose row, column or neighbour names the unit;
 * - `bare`: the same number, and nothing says of what ("5000" in the data of a test, "5,000 rows");
 * - `near`: just below or above it, as a test asks for the edge of a limit (4,999.99 euros);
 * - `like`: about the same time in other words ("30 days" and "a month", "3 days" and "3 working days").
 *
 * A place is found again in the live text by its words (`PlaceMark`), not by its offset. Pure and browser-safe.
 */
import { tableCells } from './demands.ts';
import { plainRuleText } from './feature-rules.ts';
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { normalizeCriterionId } from './requirement-ids.ts';
import { sourceAnchorsOf, type SourceAnchor } from './source-anchors.ts';
import { detectLanguage } from './text-language.ts';
import { betweenPattern, valuePattern } from './value-search.ts';
import { writtenAs } from './written-as.ts';
import { DAY, isMoney, stemOf, unitsNamed, valueKey, valuesIn, type ValueLanguage, type WrittenValue } from './written-values.ts';

// ── the pieces of a document ────────────────────────────────────────────────

/** A heading, a paragraph or an item of a list, a cell of a table, or a line of code or of a drawing. */
export interface TextPiece {
  kind: 'heading' | 'text' | 'cell' | 'code' | 'drawing';
  /** Its words as they read, without the marks of Markdown. */
  text: string;
  /** 1-based lines of the Markdown, both included. */
  line: number;
  endLine: number;
  /** The headings above it, from the title down. */
  headings: string[];
  /** Of a cell: the first cell of its row, and the heading of its column. */
  row?: string;
  column?: string;
  /** Its other cells, each with the heading of its column: "Approvals: 2". */
  others?: string;
}

const FENCE_OPEN = /^\s*(`{3,}|~{3,})\s*([\w-]*)/;
const DRAWN = /^(?:mermaid|plantuml|dot|d2|svg)$/i;
const ITEM = /^\s*(?:[-*+]|\p{N}{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/u;
const ROW = /^\s*\|.*\|\s*$/;
/** The line under the head of a table. */
function isFrame(line: string): boolean {
  const cells = line.split('|').map((cell) => cell.trim());
  if (cells[0] === '') cells.shift();
  if (cells.length > 1 && cells.at(-1) === '') cells.pop();
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}
const QUOTED = /^\s*(?:>\s?)+/;
const COMMENT = /^\s*<!--.*-->\s*$/;

/** The pieces of a Markdown text in its order; with `only`, those whose text may have what it looks for. */
export function textPieces(markdown: string, only?: RegExp): TextPiece[] {
  if (only && !only.test(markdown)) return [];
  const has = (raw: string): boolean => only === undefined || only.test(raw);
  const out: TextPiece[] = [];
  const above: Array<{ level: number; text: string }> = [];
  const headings = () => above.map((h) => h.text);
  let open: { from: number; to: number; parts: string[] } | null = null;
  let fence: { sign: string; kind: 'code' | 'drawing' } | null = null;
  let columns: string[] | null = null;
  const close = () => {
    if (open) {
      const raw = open.parts.join(' ');
      const text = has(raw) ? plainRuleText(raw) : '';
      if (text !== '') out.push({ kind: 'text', text, line: open.from, endLine: open.to, headings: headings() });
    }
    open = null;
  };
  const lines = specLines(markdown);
  // the head of a page says who wrote it and when, and is no text of it
  let start = 0;
  if (/^---\s*$/.test(lines[0]?.text ?? '')) {
    const end = lines.findIndex((l, i) => i > 0 && /^---\s*$/.test(l.text));
    if (end > 0) start = end + 1;
  }
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.fenced) {
      close();
      columns = null;
      if (fence === null) {
        const [, sign, language] = FENCE_OPEN.exec(line.text) ?? [];
        fence = { sign: sign ?? '```', kind: DRAWN.test(language ?? '') ? 'drawing' : 'code' };
      } else if (line.text.trim().startsWith(fence.sign) && /^(?:`+|~+)$/.test(line.text.trim())) fence = null;
      else if (line.text.trim() !== '' && has(line.text)) out.push({ kind: fence.kind, text: line.text, line: line.number, endLine: line.number, headings: headings() });
      continue;
    }
    fence = null;
    const heading = headingOf(line);
    if (heading) {
      close();
      columns = null;
      while (above.length > 0 && above.at(-1)!.level >= heading.level) above.pop();
      const text = plainRuleText(heading.text);
      if (text !== '' && has(text)) out.push({ kind: 'heading', text, line: line.number, endLine: line.number, headings: headings() });
      above.push({ level: heading.level, text });
      continue;
    }
    if (ROW.test(line.text)) {
      close();
      if (isFrame(line.text) || (columns !== null && !has(line.text))) continue;
      const cells = tableCells(line.text).map(plainRuleText);
      const isHead = columns === null && isFrame(lines[i + 1]?.text ?? '') && ROW.test(lines[i + 1]?.text ?? '');
      if (isHead) columns = cells;
      const othersOf = (own: number) => cells.flatMap((text, c) => (c === own || c === 0 || text === '' ? [] : [columns?.[c] ? `${columns[c]}: ${text}` : text])).join('; ');
      cells.forEach((text, c) => {
        if (text !== '' && has(text)) out.push({ kind: 'cell', text, line: line.number, endLine: line.number, headings: headings(), ...(c > 0 && cells[0] ? { row: cells[0] } : {}), ...(!isHead && columns?.[c] ? { column: columns[c] } : {}), ...(!isHead && othersOf(c) !== '' ? { others: othersOf(c) } : {}) });
      });
      continue;
    }
    columns = null;
    if (line.text.trim() === '' || COMMENT.test(line.text)) {
      close();
      continue;
    }
    const text = line.text.replace(QUOTED, '');
    if (ITEM.test(text)) close();
    // a line break inside a sentence is written as a backslash
    const words = text.replace(ITEM, '').replace(/\\$/, '').trim();
    if (open) {
      (open as { parts: string[]; to: number }).parts.push(words);
      (open as { parts: string[]; to: number }).to = line.number;
    } else open = { from: line.number, to: line.number, parts: [words] };
  }
  close();
  return out;
}

const SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'sentence' });
/** The end of "Art." and "z. B." is not the end of a sentence. */
const SHORT = 12;

/** The sentence of a piece that has the signs `from` to `to`, by its place in the piece. */
export function sentenceAt(text: string, from: number, to: number): { from: number; to: number } {
  let start = 0;
  for (const { index, segment } of SEGMENTER.segment(text)) {
    const end = index + segment.length;
    if (end < to || end - start < SHORT) {
      if (end <= from && end - start >= SHORT) start = end;
      continue;
    }
    if (end <= from) {
      start = end;
      continue;
    }
    return { from: start, to: start + text.slice(start, end).trimEnd().length };
  }
  return { from: start, to: text.length };
}

// ── finding a place again ───────────────────────────────────────────────────

/** A place by its words: what stands there, with the letters before and after it, and which of the places with these words it is. */
export interface PlaceMark {
  before: string;
  written: string;
  after: string;
  /** From 0. */
  nth: number;
}
const BESIDE = 40;
const letters = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** The words beside a place, short enough to keep. */
export const besideOf = (text: string, from: number, to: number): Pick<PlaceMark, 'before' | 'after'> => ({ before: letters(text.slice(Math.max(0, from - 4 * BESIDE), from)).slice(-BESIDE), after: letters(text.slice(to, to + 4 * BESIDE)).slice(0, BESIDE) });

/** Whether the words beside two places are the same, also where one of the texts leaves out an id or a sign of a list at its start. */
export const isBeside = (a: Pick<PlaceMark, 'before' | 'after'>, b: Pick<PlaceMark, 'before' | 'after'>): boolean => (a.before.endsWith(b.before) || b.before.endsWith(a.before)) && (a.after.startsWith(b.after) || b.after.startsWith(a.after));

// ── a value ─────────────────────────────────────────────────────────────────

export type ValueFit = 'same' | 'bare' | 'near' | 'like';

export interface Place {
  piece: TextPiece;
  /** Its place in the words of the piece. */
  from: number;
  to: number;
  written: string;
  /** The sentence it stands in; of a cell its row in words, with the place of what was found in it. */
  sentence: string;
  at: number;
  mark: PlaceMark;
  /** The sentence that stands before it in the same paragraph or list item: "Only the next person sees it" says something with it alone (`nearRule`). */
  before?: string;
}
export interface ValuePlace extends Place {
  value: WrittenValue;
  fit: ValueFit;
  /** How far it is from the value, in the smallest unit; 0 but for `near`. */
  by: number;
}

/** What two texts call a thing by: they share a word that says what is counted. */
const shares = (a: readonly string[], b: readonly string[]): boolean => a.some((w) => w.length > 2 && b.includes(w));
const countOf = (v: WrittenValue): number => Number((v.amount / v.times).toPrecision(12));
/** A number with three digits or more says enough on its own; a smaller one stands in too many sentences. */
const isTelling = (n: number): boolean => Math.abs(n) >= 100 || !Number.isInteger(n);

const MONTH_DAYS: ReadonlyArray<readonly [months: number, days: readonly number[]]> = [[1, [28, 30, 31]], [2, [60, 61, 62]], [3, [90, 91, 92]], [6, [180, 182, 183]], [12, [360, 365, 366]], [24, [730, 731]]];
function isLikeTime(a: WrittenValue, b: WrittenValue): boolean {
  const day = (v: WrittenValue) => (v.unit === 's' && v.times >= DAY ? v.amount / DAY : null);
  const [ofA, ofB] = [day(a), day(b)];
  if (a.unit === 'workdays' && ofB !== null) return a.amount === ofB;
  if (b.unit === 'workdays' && ofA !== null) return b.amount === ofA;
  if (a.unit === 'months' && ofB !== null) return MONTH_DAYS.some(([m, days]) => m === a.amount && days.includes(ofB));
  if (b.unit === 'months' && ofA !== null) return MONTH_DAYS.some(([m, days]) => m === b.amount && days.includes(ofA));
  return false;
}

/** The steps by which a test goes to the edge of a value. Outside of a test only those of money and of large numbers tell something. */
function edgeOf(value: WrittenValue, isTest: boolean): number[] {
  if (value.form.as === 'date') return [];
  if (value.unit === 'clock') return isTest ? [1] : [];
  const count = Math.abs(countOf(value));
  if (isMoney(value.unit) || value.unit === '' || value.unit === '%') return [...(count >= 100 || isTest ? [1] : []), ...(isMoney(value.unit) ? [0.01, 0.1] : value.unit === '%' && isTest ? [0.1, 0.01] : [])];
  return isTest || count >= 100 ? [value.times] : [];
}

const DATE_DAY = 10_000;
const isDay = (v: WrittenValue) => v.unit === 'date' || v.unit === 'day';

export interface FindOptions {
  /** The text is a test or its data: 14 beside "13 days" is its edge. */
  isTest?: boolean;
}

function fitOf(value: WrittenValue, was: WrittenValue, piece: Pick<TextPiece, 'kind' | 'text' | 'row' | 'column'>, isTest: boolean): { fit: ValueFit; by: number } | null {
  if (valueKey(value) === valueKey(was)) {
    if (was.unit !== '') return { fit: 'same', by: 0 };
    const [had, has] = [was.counted, value.counted];
    if (shares(had, has)) return { fit: 'same', by: 0 };
    // "retries: 5" beside "5 retries": what is counted stands before it, or in the head of the row
    if (had.length > 0 && has.length === 0 && shares(had, stemsBefore(piece, value))) return { fit: 'same', by: 0 };
    return isTelling(value.amount) || (had.length === 0 && has.length === 0 && value.alone && was.alone) ? { fit: 'bare', by: 0 } : null;
  }
  if (isDay(value) && isDay(was)) return value.unit !== was.unit && value.amount % DATE_DAY === was.amount % DATE_DAY ? { fit: 'same', by: 0 } : null;
  if (isLikeTime(value, was)) return { fit: 'like', by: 0 };
  const edges = edgeOf(was, isTest);
  if (value.unit === was.unit) {
    const by = Number((value.amount - was.amount).toPrecision(9));
    if (!edges.includes(Math.abs(by)) || (was.unit === '' && !shares(was.counted, value.counted) && !isTelling(value.amount))) return null;
    return { fit: 'near', by };
  }
  // a number without a unit
  if (value.unit !== '' || was.unit === '' || isDay(was) || was.unit === 'clock') {
    return value.unit !== '' && was.unit === '' && value.amount === was.amount && was.counted.length === 0 && isTelling(value.amount) ? { fit: 'bare', by: 0 } : null;
  }
  const by = Number((value.amount * was.times - was.amount).toPrecision(9));
  if (by !== 0 && !edges.includes(Math.abs(by))) return null;
  const named = unitsNamed([piece.column ?? '', piece.row ?? '', before(piece.text, value)].join(' '));
  const isNamed = value.counted.length === 0 && named.some((u) => u.kind === was.unit && (u.times === was.times || isMoney(u.kind)));
  if (!isNamed && !isTelling(value.amount)) return null;
  return by !== 0 ? { fit: 'near', by } : { fit: isNamed ? 'same' : 'bare', by: 0 };
}
/** The words just before a value: "payment_days: 14", "Limit in EUR = 5000". */
const before = (text: string, value: { from: number }): string => text.slice(Math.max(0, value.from - 40), value.from).replace(/[_\-.]/g, ' ').replace(/([\p{Ll}])(\p{Lu})/gu, '$1 $2');
const stemsBefore = (piece: Pick<TextPiece, 'text' | 'row' | 'column'>, value: { from: number }): string[] => (`${piece.column ?? ''} ${piece.row ?? ''} ${before(piece.text, value)}`.match(/\p{L}+/gu) ?? []).map(stemOf);

/** The number that a criterion begins with is the name of its place, and no word of its sentence: its length. */
const ID = /^(?:[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+(?:\.\d+)?|\d+(?:\.\d{1,2}(?!\d))+)[:.)]?\s+(?=\p{L})/u;
const idLength = (text: string): number => {
  const id = ID.exec(text)?.[0] ?? '';
  // "5.000 EUR" and "1.5 seconds" begin with a value; "1.5 The system …" does not
  return id === '' || (/^\d/.test(id) && /^(?:\p{Ll}|\p{Lu}{3}\b)/u.test(text.slice(id.length)) && valuesIn(text).some((v) => v.from === 0 && v.unit !== '')) ? 0 : id.length;
};
/** A text in which every value is the same one. */
export const withoutValues = (text: string): string => valuesIn(text).reduceRight((left, v) => `${left.slice(0, v.from)}0${left.slice(v.to)}`, text);
/** The number at the beginning of a piece, "AC-LED-004.2"; null without one. */
export const numberOf = (text: string): string | null => text.slice(0, idLength(text)).replace(/[:.)]?\s+$/, '') || null;
const withoutId = (text: string, s: { from: number; to: number }, before: number): { from: number; to: number } => {
  const id = s.from === 0 ? idLength(text) : 0;
  return id <= before ? { from: Math.max(s.from, id), to: s.to } : s;
};
/** The values of a piece, without its own number. */
const valuesOf = (text: string): WrittenValue[] => {
  const id = idLength(text);
  return valuesIn(text).filter((v) => v.from >= id);
};

export const placeIn = (piece: TextPiece, from: number, to: number): Omit<Place, 'mark'> => {
  const written = piece.text.slice(from, to);
  if (piece.kind === 'cell') {
    // a cell alone says little: "Limit for one approval: 5,000 euros"
    const head = piece.row && piece.row !== piece.text ? `${piece.row}${piece.column ? `, ${piece.column}` : ''}: ` : piece.column ? `${piece.column}: ` : '';
    return { piece, from, to, written, sentence: head + piece.text, at: head.length + from };
  }
  const sentence = piece.kind === 'text' ? withoutId(piece.text, sentenceAt(piece.text, from, to), from) : { from: piece.text.length - piece.text.trimStart().length, to: piece.text.length };
  return { piece, from, to, written, sentence: piece.text.slice(sentence.from, sentence.to), at: from - sentence.from };
};

/** Counts the places with the same words. */
export function marker(): (piece: TextPiece, from: number, to: number) => PlaceMark {
  const seen = new Map<string, number>();
  return (piece, from, to) => {
    const mark = { ...besideOf(piece.text, from, to), written: piece.text.slice(from, to) };
    const key = JSON.stringify([mark.before, letters(mark.written), mark.after]);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    return { ...mark, nth };
  };
}

/** What `textPieces` takes to give only the pieces that may say a value; with `now` also those that say one between the two. */
export const piecesWith = (was: WrittenValue, now?: WrittenValue): RegExp => new RegExp([valuePattern(was), now ? betweenPattern(was, now) : null].filter(Boolean).join('|'), 'iu');

/** Every place of a text that says `was`, or nearly. */
export function placesOfValue(pieces: readonly TextPiece[], was: WrittenValue, options: FindOptions = {}): ValuePlace[] {
  const out: ValuePlace[] = [];
  const markOf = marker();
  for (const piece of pieces) {
    for (const value of valuesOf(piece.text)) {
      const fit = fitOf(value, was, piece, options.isTest === true);
      if (fit) out.push({ ...placeIn(piece, value.from, value.to), mark: markOf(piece, value.from, value.to), value, ...fit });
    }
  }
  return out;
}

/**
 * Whether a value lies between the old and the new one, and not just beside either. It was on one side of the limit and is on the other now: a
 * sentence with 6,000 euros that was right with a limit of 5,000 is wrong with one of 10,000, and nothing in it says 5,000.
 */
export function liesBetween(value: WrittenValue, was: WrittenValue, now: WrittenValue): boolean {
  if (was.unit !== now.unit || value.unit !== was.unit || isDay(was) || was.unit === 'clock' || (was.unit === '' && !shares(was.counted, value.counted)) || isLikeTime(value, was) || isLikeTime(value, now)) return false;
  if (value.amount <= Math.min(was.amount, now.amount) || value.amount >= Math.max(was.amount, now.amount)) return false;
  return [was, now].every((end) => !edgeOf(end, true).includes(Math.abs(Number((value.amount - end.amount).toPrecision(9)))));
}
/** The same of what stands at `at` in a sentence. */
export const isBetweenAt = (sentence: string, at: number, was: WrittenValue, now: WrittenValue): boolean => valuesIn(sentence).some((v) => v.from === at && liesBetween(v, was, now));
/** Every place of a text with a value between the old and the new one: the examples that somebody chose beside the limit. */
export function placesBetween(pieces: readonly TextPiece[], was: WrittenValue, now: WrittenValue): Array<Place & { value: WrittenValue }> {
  const markOf = marker();
  return pieces.flatMap((piece) =>
    valuesOf(piece.text).flatMap((v) => {
      if (!liesBetween(v, was, now)) return [];
      const place = placeIn(piece, v.from, v.to);
      // what an invoice of 9,000 euros needs stands in the next cell
      return [{ ...place, ...(piece.others ? { sentence: `${place.sentence}; ${piece.others}` } : {}), mark: markOf(piece, v.from, v.to), value: v }];
    }),
  );
}
/**
 * What such an example says once the limit is another one: as far from the new limit as it was from the old one, so that what the sentence says about
 * it stays true. With 5,000 that are 10,000 now, 6,000 becomes 12,000. As round as it was; null where no such number is on that side.
 */
export function exampleSays({ value, piece }: Pick<ValuePlace, 'value' | 'piece'>, was: WrittenValue, now: WrittenValue, language: ValueLanguage | null = null): { text: string; grammar: boolean } | null {
  if (was.amount <= 0 || now.amount <= 0) return null;
  const isAbove = value.amount > was.amount;
  const count = countOf(value);
  const moved = Number(((value.amount * now.amount) / was.amount / value.times).toPrecision(9));
  const least = Number.isInteger(count) ? 1 : 0.01;
  const step = Math.max(least, 10 ** (Math.floor(Math.log10(moved)) - Math.max(1, signsOf(count) - 1)));
  const rounded = (to: number) => Number(((isAbove ? Math.ceil : Math.floor)(Number((moved / to).toPrecision(9))) * to).toPrecision(12));
  const round = signsOf(moved) <= signsOf(count) + 1 ? rounded(least) : rounded(step);
  const amount = Number((round * value.times).toPrecision(12));
  if (round <= 0 || (isAbove ? amount <= now.amount : amount >= now.amount) || (value.unit === '%' && amount > 100)) return null;
  return writtenAs(asWritten(value, piece), { ...now, amount }, was, language);
}
/** How many digits of a number say something: 2 of 7,500, and 1 of 6,000. */
const signsOf = (n: number): number => String(Math.abs(n)).replace('.', '').replace(/^0+|0+$/g, '').length;

/** In code, in data and alone in a cell a number has no signs between its digits, unless it has them already. */
const asWritten = (value: WrittenValue, piece: TextPiece): WrittenValue =>
  value.form.as === 'digits' && value.form.thousands === null && value.unit === '' && (value.alone || piece.kind === 'code') ? { ...value, form: { ...value.form, thousands: '' } } : value;
/** What a place says once the value is another one; null when only a person can say it. */
export function placeSays(place: Pick<ValuePlace, 'value' | 'fit' | 'by' | 'piece'>, was: WrittenValue, now: WrittenValue, language: ValueLanguage | null = null): { text: string; grammar: boolean } | null {
  const { fit, by } = place;
  const value = asWritten(place.value, place.piece);
  if (fit === 'near') {
    // one day below 14 days is one day below 21, and so it is below three weeks
    const edge: WrittenValue = { ...now, amount: Number((now.amount + (now.unit === was.unit ? by : 0)).toPrecision(12)) };
    return now.unit === was.unit ? writtenAs(value, edge, was, language) : null;
  }
  if (fit === 'like') {
    const isWorkdays = value.unit === 'workdays' || was.unit === 'workdays';
    // "3 days" that are "5 days" now: "3 working days" are "5 working days"
    if (isWorkdays && now.unit === was.unit) return writtenAs({ ...value, unit: 'n', times: 1, amount: countOf(value) }, { ...now, unit: 'n', times: 1, amount: now.unit === 's' ? now.amount / DAY : now.amount }, { ...was, unit: 'n' }, language);
  }
  return writtenAs(value, now, was, language);
}

/** The language that the values of a text are written in; null when it does not say. */
export function valueLanguageOf(text: string): ValueLanguage | null {
  const language = detectLanguage(text);
  return language === 'de' || language === 'fr' ? language : language === 'ja' || language === 'zh' || language === 'ko' ? 'cjk' : language === 'en' ? 'en' : null;
}

/** The number of the criterion or requirement that each line of a document belongs to; the innermost one. */
export function refsOf(markdown: string, kind: string): (line: number) => string | null {
  const anchors: SourceAnchor[] = sourceAnchorsOf(markdown, kind).filter((a) => a.kind !== 'heading');
  return (line) => {
    const inside = anchors.filter((a) => a.line <= line && line <= a.endLine);
    const own = inside.find((a) => a.kind === 'criterion') ?? inside.at(-1);
    return own ? (own.kind === 'criterion' ? normalizeCriterionId(own.id) : own.id).replace(/~\d+$/, '') : null;
  };
}

// ── what changed ────────────────────────────────────────────────────────────

/** Between two answers ("3 or 4") and between the ends of a range, where both count what stands behind the second one. */
const BETWEEN = /^\s*(?:or|oder|ou|vs\.?|and|to|und|bis|et|à|[-–—/])\s*$/iu;

/**
 * Whether a sentence has the new value beside the old one: "Should a member hold at most 3 or 4 tools?", "between 5,000 and 10,000 euros",
 * "has 3 open loans and gets a fourth, 4 open loans in all". With the new one in place of the old it would say one thing twice, so the rest of
 * the sentence changes too, and a person has to read it.
 */
export function namesBoth(sentence: string, was: Pick<WrittenValue, 'amount' | 'unit'>, now: Pick<WrittenValue, 'amount' | 'unit'>): boolean {
  const values = valuesOf(sentence);
  const of = (one: Pick<WrittenValue, 'amount' | 'unit'>) => values.filter((v) => v.amount === one.amount && (v.unit === one.unit || (v.unit === '' && v.counted.length === 0)));
  return of(was).some((old) =>
    of(now).some((other) => {
      if (was.unit !== '' || shares(old.counted, other.counted)) return true;
      const [first, second] = old.from < other.from ? [old, other] : [other, old];
      return BETWEEN.test(sentence.slice(first.to, second.from));
    }),
  );
}

export interface ValueSwap {
  was: WrittenValue;
  /** Null when no value took its place. */
  now: WrittenValue | null;
}

/** A text with more values than this is data, such as JSON in one line, and no sentence that says another value than before. */
const SWAPPED_MAX = 1_000;

/** The values that the words `now` have in place of those in `was`, in their order. */
export function swappedValues(was: string, now: string): ValueSwap[] {
  // "a day" and "un mois" are often no number at all
  const values = (text: string) => valuesOf(text).filter((v) => !(v.form.as === 'words' && v.amount === v.times && v.unit !== '' && /^(?:ein|un)/i.test(v.written)));
  const [before, after] = [values(was), values(now)];
  if (before.length > SWAPPED_MAX || after.length > SWAPPED_MAX) return [];
  const keys = new Map([...before, ...after].map((v) => [v, valueKey(v)]));
  const left = [...after];
  let gone = before;
  // "4 open loans" and "4 tools" in one sentence: the one that stays is the one that still counts the same
  for (const stays of [(a: WrittenValue, b: WrittenValue) => a.counted.join(' ') === b.counted.join(' '), (a: WrittenValue, b: WrittenValue) => shares(a.counted, b.counted), () => true]) {
    gone = gone.filter((v) => {
      const i = left.findIndex((a) => keys.get(a) === keys.get(v) && stays(v, a));
      if (i !== -1) left.splice(i, 1);
      return i === -1;
    });
  }
  const pairs: ValueSwap[] = [];
  const kindOf = (v: WrittenValue) => (isMoney(v.unit) ? 'money' : v.unit === 'workdays' || v.unit === 'months' ? 's' : v.unit === 'day' ? 'date' : v.unit);
  for (const same of [(a: WrittenValue, b: WrittenValue) => a.unit === b.unit && (a.unit !== '' || a.counted.length === 0 || shares(a.counted, b.counted)), (a: WrittenValue, b: WrittenValue) => kindOf(a) === kindOf(b)]) {
    for (const v of gone) {
      if (pairs.some((p) => p.was === v)) continue;
      const i = left.findIndex((a) => same(v, a));
      if (i !== -1) pairs.push({ was: v, now: left.splice(i, 1)[0]! });
    }
  }
  for (const v of gone) if (!pairs.some((p) => p.was === v)) pairs.push({ was: v, now: null });
  pairs.sort((a, b) => a.was.from - b.was.from);
  // "has 4 open loans … not more than 4 tools": one number under two names, and both are looked for
  const byKey = Map.groupBy(before, (b) => keys.get(b)!);
  const names = new Map([...byKey].map(([key, same]) => [key, [...new Set(same.flatMap((b) => b.counted))]]));
  const countedWith = (v: WrittenValue): string[] => [...new Set([...v.counted, ...names.get(keys.get(v)!)!])];
  // "4,999.99" follows "5,000": it is the edge of the same limit
  const round = pairs.filter((of) => of.now && Math.abs(of.was.amount) >= 100);
  return pairs.filter((p) => !round.some((of) => of !== p && of.now && p.now && p.was.amount !== of.was.amount && (p.was.unit === of.was.unit || p.was.unit === '') && (p.now.unit === of.now.unit || p.now.unit === '') && isEdge(p.was.amount - of.was.amount, of.was) && Number((p.was.amount - of.was.amount).toPrecision(9)) === Number((p.now.amount - of.now.amount).toPrecision(9))))
    .map((p) => (p.was.unit === '' ? { ...p, was: { ...p.was, counted: countedWith(p.was) } } : p));
}
/** Of two values one step apart the round one is the limit. */
const isEdge = (by: number, of: WrittenValue): boolean => by !== 0 && edgeOf(of, true).includes(Math.abs(Number(by.toPrecision(9)))) && roundness(of.amount) > roundness(of.amount + by);
const roundness = (n: number): number => {
  if (!Number.isInteger(n)) return -1;
  let zeros = 0;
  for (let rest = Math.abs(n); rest > 0 && rest % 10 === 0; rest /= 10) zeros++;
  return zeros;
};

/** A sentence, cell or line that is another one than before; null on a side where there is none. */
export interface ChangedPiece {
  before: TextPiece | null;
  after: TextPiece | null;
}

export const stemsIn = (text: string): string[] => (text.toLowerCase().match(/\p{L}[\p{L}\p{M}]+/gu) ?? []).map(stemOf);
/** How much two pieces have in common but for their numbers, from 0 to 1. */
export function likeness(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return a.length === b.length ? 1 : 0;
  const count = new Map<string, number>();
  for (const w of a) count.set(w, (count.get(w) ?? 0) + 1);
  let both = 0;
  for (const w of b) {
    const n = count.get(w) ?? 0;
    if (n > 0) {
      both++;
      count.set(w, n - 1);
    }
  }
  return (2 * both) / (a.length + b.length);
}
const HALF = 0.5;
/** Above this a text was written anew, and no sentence of it is another one than before. */
const CHANGED_MAX = 400;

/** The pieces of a text that are other ones than before, each with what it was. A piece that only moved is none. */
export function changedPieces(before: readonly TextPiece[], after: readonly TextPiece[]): ChangedPiece[] {
  const keyOf = (p: TextPiece) => `${p.kind === 'cell' ? `${p.row ?? ''}|${p.column ?? ''}|` : ''}${p.text.slice(idLength(p.text))}`;
  const count = new Map<string, number>();
  for (const p of after) count.set(keyOf(p), (count.get(keyOf(p)) ?? 0) + 1);
  const gone: TextPiece[] = [];
  for (const p of before) {
    const n = count.get(keyOf(p)) ?? 0;
    if (n > 0) count.set(keyOf(p), n - 1);
    else gone.push(p);
  }
  const come: TextPiece[] = [];
  for (const p of after.toReversed()) {
    const n = count.get(keyOf(p)) ?? 0;
    if (n > 0) {
      come.unshift(p);
      count.set(keyOf(p), n - 1);
    }
  }
  if (gone.length > CHANGED_MAX || come.length > CHANGED_MAX) return [];
  const [had, has] = [gone.map((p) => stemsIn(p.text)), come.map((p) => stemsIn(p.text))];
  const pairs: Array<{ i: number; j: number; share: number }> = [];
  gone.forEach((a, i) =>
    come.forEach((b, j) => {
      if ((a.kind === 'cell') !== (b.kind === 'cell') || (a.kind === 'cell' && a.row !== b.row && a.column !== b.column)) return;
      const share = likeness(had[i]!, has[j]!);
      // a cell with a number only is the same cell when its row and column are
      if (share >= HALF && (a.kind !== 'cell' || had[i]!.length > 0 || (a.row === b.row && a.column === b.column))) pairs.push({ i, j, share });
    }),
  );
  pairs.sort((a, b) => b.share - a.share || Math.abs(a.i - a.j) - Math.abs(b.i - b.j) || a.i - b.i);
  const [ofGone, ofCome] = [new Map<number, number>(), new Set<number>()];
  for (const { i, j } of pairs) {
    if (ofGone.has(i) || ofCome.has(j)) continue;
    ofGone.set(i, j);
    ofCome.add(j);
  }
  return [...gone.map((p, i) => ({ before: p, after: ofGone.has(i) ? come[ofGone.get(i)!]! : null })), ...come.filter((_, j) => !ofCome.has(j)).map((p) => ({ before: null, after: p }))];
}
