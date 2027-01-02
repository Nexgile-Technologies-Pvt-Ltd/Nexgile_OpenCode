/**
 * The answer to a question about data (WIS-5, docs/cloud/data-questions.md): one number, or a few, as a card. The number, the change and the comparison of the two
 * ways of counting come from the rows that the database gave, never from what a model writes. The same function makes the card in a chat and on a page that was
 * kept, which asks again. Browser-safe: no Node imports.
 */

import { notesForReaders } from './answer-notes.ts';
import { type AnswerFrom, type AnswerMissing, type AnswerNotCounted, isFrom, isMissing, isNotCounted, MISSING_LIMITS } from './missing.ts';

export const ANSWER_LIMITS = { questionChars: 300, unitChars: 40, periodChars: 120, whyChars: 1_000, howChars: 300, points: 500, series: 8, labelChars: 200, notes: 20, counted: 40 } as const;
export const ANSWER_BLOCK = 'data-answer';
/** A page that somebody kept, in a text: it holds which one, and never a number, because whoever reads the text may not be allowed to see it. */
export const PAGE_BLOCK = 'data-page';
export const pageBlock = (page: string, title: string): string => `\`\`\`${PAGE_BLOCK}\n${JSON.stringify({ page, title })}\n\`\`\`\n`;
/** An answer that a chat on a computer does not keep (USE-2): which question it was, and where. */
export interface AskedQuestion { id: string; organisation: string }
export const askedBlock = ({ id, organisation }: AskedQuestion): string => `\`\`\`${ANSWER_BLOCK}\n${JSON.stringify({ asked: id, organisation })}\n\`\`\``;
/** Null: it is no such block. */
export function askedOfBlock(code: string): AskedQuestion | null {
  try {
    const { asked, organisation } = JSON.parse(code) as { asked?: unknown; organisation?: unknown };
    return isId(asked) && isId(organisation) ? { id: asked, organisation } : null;
  } catch {
    return null;
  }
}
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
/** Null: it is no such block. */
export function pageOfBlock(code: string): { page: string; title: string } | null {
  try {
    const { page, title } = JSON.parse(code) as { page?: unknown; title?: unknown };
    return isId(page) ? { page, title: typeof title === 'string' ? title.slice(0, ANSWER_LIMITS.questionChars) : '' } : null;
  } catch {
    return null;
  }
}

/** What is said about the rows. Null: nothing is said. */
export interface AnswerLook {
  /** What was asked, in the words of the person. */
  question: string;
  /** `customers`, `%`, or the code of a currency such as `EUR`. */
  unit: string | null;
  /** The time that it is about, in words. */
  period: string | null;
  /** Up to when the data goes, in words. */
  dataUntil: string | null;
  why: string | null;
  valueColumn: string | null;
  /** What each row is, such as its week. With it there is a chart. */
  labelColumn: string | null;
  /** A second part of what each row is, such as its country: each gets a colour. */
  seriesColumn: string | null;
  /** Which row has the number. `all`: the rows are the answer, and there is no single number. */
  row: 'first' | 'last' | 'all';
  /** The column of the second question, when it has several with numbers. */
  checkColumn: string | null;
  /** How the second question counts, in words. */
  checkedHow: string | null;
  /** Why the two ways differ, or why there is no second one. */
  because: string | null;
}
/** With these words begins the note beside rows that are only those of whoever asks (ACR-5): the card says it too. */
export const OWN_ROWS = 'Only the rows that you may see';
/** Of several sources, each says it with its name before it, and the map says it of a table whose rows it shows to some people only. */
const IS_OWN_ROWS = new RegExp(`^(?:(?:.{1,200}?: )?${OWN_ROWS}|The person who asks may see only some rows of ")`);
const hasOwnRows = (...sources: ReadonlyArray<AnswerSource | null>): { ownRows?: true } => (sources.some((one) => one?.rows.notes?.some((note) => IS_OWN_ROWS.test(note))) ? { ownRows: true } : {});

/** An entry of the company map on which a number rests (USE-1), by its name there: `number`, `turnover`. */
export interface CountedEntry {
  kind: string;
  id: string;
  title: string;
  /** When the words that counted were approved. */
  approvedAt?: string | undefined;
  /** In so many sources it lies. */
  sources?: number | undefined;
  /** A table of a thing that stands beside it. */
  isPart?: true | undefined;
}
/** Of the card: `isNew`: these words were approved after the last answer of the chat that rested on it. */
export interface CountedOnCard extends Omit<CountedEntry, 'isPart'> {
  isNew?: true | undefined;
}

/** ACR-6: each source with its time and its rows, which rows found no partner in another one, and where nobody could count that. The program counts it, never a model. */
export interface AnswerRests {
  from?: AnswerFrom[] | undefined;
  missing?: AnswerMissing[] | undefined;
  notCounted?: AnswerNotCounted[] | undefined;
  /** What else the answer says beside its rows, in English as the program says it (`answer-notes.ts`). */
  says?: string[] | undefined;
}
export const restsOf = (rests: AnswerRests | undefined): AnswerRests => ({ ...(rests?.says?.length && { says: rests.says }), ...(rests?.from?.length && { from: rests.from }), ...(rests?.missing?.length && { missing: rests.missing }), ...(rests?.notCounted?.length && { notCounted: rests.notCounted }) });

export interface AnswerSource {
  id: string;
  connection: string;
  statement: string;
  at: string;
  tables: readonly string[];
  bytes: number | null;
  usd: number | null;
  /** `unit`: what the company map says that is counted there. `number`: the approved number of the map that stands there as it is, by its id. */
  rows: { columns: ReadonlyArray<{ name: string; kind: string; unit?: string | null; number?: string | null | undefined }>; rows: ReadonlyArray<ReadonlyArray<string | null>>; isCut: boolean; notes?: readonly string[]; /** ONE-5: where systems do not say the same about what stands here, in sentences. */ differs?: readonly string[] | undefined } & AnswerRests;
  /** ACR-3: it was asked with the names of the company map, and each source gave its part. `connection` has the names of all of them, and `statement` the question. */
  across?: { id: string } | undefined;
  /** What of the company map it rests on, and when the version of the map was approved with which it was asked. */
  uses?: readonly CountedEntry[] | undefined;
  mapAt?: string | null | undefined;
  /** There is a company map, and this statement is not out of it. */
  outsideMap?: true | undefined;
  /** This one database is a copy, and so many seconds behind. */
  behind?: number | 'unknown' | undefined;
}
export interface AnswerNote {
  /** Of the note at the connection, for a page that shows its words of today. */
  id?: string;
  about: string;
  note: string;
  by: string | null;
  /** It is no note but what the company map says, by the name of its entry: `word/active-customer`. */
  entry?: string | undefined;
}
/** What comes again in every week or year. A source counts it: 1 is Monday, or January. */
export const LINE_CYCLES = ['weekday', 'month_of_year', 'quarter_of_year'] as const;
export type LineCycle = (typeof LINE_CYCLES)[number];
export interface AnswerPoints {
  labels: string[];
  /** The labels, or the names of the series, are numbers of it. `withNames` writes what people say, in the language of whoever reads. */
  of?: LineCycle;
  seriesOf?: LineCycle;
  series: Array<{ name: string; values: Array<string | null> }>;
  /** There are more rows than these. */
  isCut: boolean;
}
export interface AnswerCard extends AnswerRests {
  version: 1;
  /** `nothing`: the data does not say it, and `why` has the reason. */
  kind: 'number' | 'rows' | 'nothing';
  question: string;
  connection: string;
  /** As the database wrote it, with all its digits. */
  value: string | null;
  unit: string | null;
  period: string | null;
  dataUntil: string | null;
  askedAt: string | null;
  /** Against the row before. `percent` null: that one is zero. */
  change: { percent: number | null; value: string; label: string } | null;
  points: AnswerPoints | null;
  why: string | null;
  statement: string | null;
  tables: string[];
  bytes: number | null;
  usd: number | null;
  /** `none`: it was counted in one way only. */
  check: {
    state: 'same' | 'differs' | 'none'; statement: string | null; value: string | null; how: string | null; because: string | null;
    /** The second way asked these, and the first one did not (ACR-6): another system says so too, and not only another statement. */
    sources?: string[] | undefined;
  };
  notes: AnswerNote[];
  /** The two questions in the record of the connection. */
  asked: string | null;
  checked: string | null;
  /** What was said about the rows, for a page that asks again. */
  look: AnswerLook | null;
  /** There can be rows that whoever asked may not see, and nothing here counts them. */
  ownRows?: true;
  /** ONE-5: systems that do not say the same about it: both values, and which one counts. */
  differs?: string[];
  /** ACR-3: the question over several sources with this id, whose plan can be opened. */
  across?: { id: string };
  /** The agent wrote the statement itself although there is a company map. */
  outsideMap?: true;
  /** What of the company map it rests on, the numbers first (USE-1). The program writes it down, never a model. */
  counted?: CountedOnCard[];
  /** When the version of the company map was approved with which it was asked: whoever presses on an entry reads what counted then. */
  mapAt?: string;
  /** The number is an approved one of the company map as it stands there, and nothing was worked out beside it. Its id. */
  checkedNumber?: string;
  /** Approved numbers that the question names and that were not taken. `why`: what the agent says about it. */
  notTaken?: { numbers: Array<{ id: string; title: string }>; why: string | null };
  /** USE-3: the sources do not have all rows of these times any more, and their numbers are from then (`withOlder`). */
  older?: { labels: string[]; at: string };
  /** The app did not write this card, or it cannot tell: nothing on it was checked. Whoever reads the file through the app gets this, and nobody writes it. */
  notOurs?: true;
}

const NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/;
export const isNumberText = (value: string | null | undefined): value is string => typeof value === 'string' && NUMBER.test(value.trim()) && Number.isFinite(Number(value));
interface Digits {
  /** All digits as one whole number, `places` of them behind the point. */
  all: bigint;
  places: number;
}
const digitsOf = (value: string, places = 0): Digits => {
  const [whole = '0', part = ''] = value.trim().split('.');
  const kept = Math.max(part.length, places);
  return { all: BigInt(`${whole}${part.padEnd(kept, '0')}`), places: kept };
};
const absolute = (value: bigint): bigint => (value < 0n ? -value : value);
/**
 * Whether two counts are the same. All digits count, so that a cent in a billion is seen. What was rounded in one of the two is the same when it would round to it
 * (33.33 and 33.3333), and what a program added up with a point that floats may be off by what that costs.
 */
export function isSameNumber(one: string, other: string): boolean {
  if (!isNumberText(one) || !isNumberText(other)) return one === other;
  const [a, b] = [Number(one), Number(other)];
  if (/[eE]/.test(one + other)) return Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-9;
  const [mine, theirs] = [digitsOf(one), digitsOf(other)];
  const places = Math.max(mine.places, theirs.places);
  const apart = absolute(digitsOf(one, places).all - digitsOf(other, places).all);
  if (apart === 0n) return true;
  if (places === 0) return false;
  const shorter = mine.places < theirs.places ? mine : theirs;
  if (shorter.places > 0 && absolute(shorter.all) >= 100n && apart * 2n <= 10n ** BigInt(places - shorter.places)) return mine.places !== theirs.places;
  const difference = Number(apart) / 10 ** places;
  return difference < 0.005 && difference <= Math.max(Math.abs(a), Math.abs(b)) * 1e-10;
}
/** The sum with all digits, as long as there is no exponent. */
function sumOf(values: readonly string[]): string {
  if (values.some((value) => /[eE]/.test(value))) return String(values.reduce((sum, value) => sum + Number(value), 0));
  const places = Math.max(0, ...values.map((value) => digitsOf(value).places));
  const sum = values.reduce((all, value) => all + digitsOf(value, places).all, 0n);
  const digits = absolute(sum).toString().padStart(places + 1, '0');
  return `${sum < 0n ? '-' : ''}${digits.slice(0, digits.length - places)}${places > 0 ? `.${digits.slice(-places)}` : ''}`;
}

/** `code`: the database was asked and has no number, which is no mistake of whoever asked. */
type Problem = { problem: string; code?: 'no_rows' | 'no_value' };
const quoted = (names: readonly string[]): string => names.slice(0, 20).map((name) => `"${name}"`).join(', ');
const sameName = (one: string, other: string): boolean => one === other || one.toLowerCase() === other.toLowerCase();

/** Why one number is not there, when what stands beside the rows says it of one number alone (`packages/agent-ontology/src/numbers/answer.ts`). */
function whyNone({ notes }: AnswerSource['rows']): string | null {
  const reasons = new Set((notes ?? []).flatMap((note) => /" has no number, because (.+?)\. Say so/.exec(note)?.[1] ?? []));
  return reasons.size === 1 ? [...reasons][0]! : null;
}
/** The place of a column by its name. Without a name the only one with numbers. */
function columnOf({ columns, rows }: AnswerSource['rows'], name: string | null, of: { what: string; but?: readonly number[] }): number | Problem {
  const names = columns.map((column) => column.name);
  if (name !== null) {
    const at = names.findIndex((one) => one === name);
    const found = at >= 0 ? at : names.findIndex((one) => sameName(one, name));
    return found >= 0 ? found : { problem: `There is no column "${name}" for ${of.what}. There are ${quoted(names)}.` };
  }
  const numbers = names.map((_, at) => at).filter((at) => !of.but?.includes(at) && rows.some((row) => row[at] !== null) && rows.every((row) => row[at] === null || isNumberText(row[at])));
  if (numbers.length === 1) return numbers[0]!;
  // the sum of no row is empty: the column is right, and the database has no number for it
  const empty = names.map((_, at) => at).filter((at) => !of.but?.includes(at) && rows.every((row) => row[at] === null));
  if (numbers.length === 0 && empty.length === 1) return empty[0]!;
  return { problem: numbers.length === 0 ? `No column of ${of.what} has numbers.` : `Several columns of ${of.what} have numbers: ${quoted(numbers.map((at) => names[at]!))}. Say which one.` };
}

interface Read {
  value: string | null;
  points: AnswerPoints | null;
  change: AnswerCard['change'];
}
const short = (label: string | null): string => (label ?? '').slice(0, ANSWER_LIMITS.labelChars);

function read(source: AnswerSource, look: Pick<AnswerLook, 'valueColumn' | 'labelColumn' | 'seriesColumn' | 'row'>): Read | Problem {
  const { rows } = source.rows;
  if (rows.length === 0) return { problem: 'The question gave no row, so there is no number. When it means "none", let the database count, so that it says 0. When the data does not have it, say that with does_not_say.', code: 'no_rows' };
  const label = look.labelColumn === null ? null : columnOf(source.rows, look.labelColumn, { what: 'label_column' });
  if (label !== null && typeof label !== 'number') return label;
  const series = look.seriesColumn === null ? null : columnOf(source.rows, look.seriesColumn, { what: 'series_column' });
  if (series !== null && typeof series !== 'number') return series;
  const value = columnOf(source.rows, look.valueColumn, { what: 'the question', but: [label, series].filter((at) => at !== null) });
  if (typeof value !== 'number') return value;
  const bad = rows.find((row) => row[value] !== null && !isNumberText(row[value]));
  if (bad) return { problem: `The column "${source.rows.columns[value]!.name}" has something that is no number: "${short(bad[value]!)}".` };
  if (label === null && rows.length > 1) return { problem: `There are ${rows.length} rows. Say with label_column what each of them is, and with row which one is the answer.` };
  if (series !== null && look.row !== 'all') return { problem: 'With series_column the rows are the answer: set row to "all".' };
  if (look.row === 'last' && source.rows.isCut) return { problem: 'There are more rows than the limit gives, so the last one here is not the last. Ask for fewer rows.' };

  const points = label === null ? null : pointsOf(source.rows, label, value, series);
  if (points && 'problem' in points) return points;
  // one row that no label names is the number, also when a model calls it "all"
  if (look.row === 'all' && label !== null) return { value: null, points, change: null };
  const at = look.row === 'first' ? 0 : rows.length - 1;
  const number = rows[at]![value]!;
  if (number === null) return { problem: `The number is NULL, so the database has none: ${whyNone(source.rows) ?? 'for example there is nothing to divide by, or nothing to add up'}. Ask in another way, or say with does_not_say what is missing.`, code: 'no_value' };
  const before = label === null ? undefined : rows[look.row === 'first' ? 1 : at - 1];
  return { value: number.trim(), points, change: before && isNumberText(before[value]) ? { ...changeOf(number, before[value]), label: short(before[label!]!) } : null };
}

function changeOf(now: string, before: string): { percent: number | null; value: string } {
  const [a, b] = [Number(now), Number(before)];
  return { percent: b === 0 ? null : Math.round(((a - b) / Math.abs(b)) * 1_000) / 10, value: before.trim() };
}

function pointsOf({ columns, rows, isCut }: AnswerSource['rows'], label: number, value: number, series: number | null): AnswerPoints | Problem {
  const cycleOf = (at: number): LineCycle | undefined => LINE_CYCLES.find((one) => one === columns[at]?.kind);
  const [of, seriesOf] = [cycleOf(label), series === null ? undefined : cycleOf(series)];
  const kept = rows.slice(0, ANSWER_LIMITS.points);
  const more = isCut || rows.length > kept.length;
  if (series === null) return { ...(of && { of }), labels: kept.map((row) => short(row[label]!)), series: [{ name: '', values: kept.map((row) => row[value]?.trim() ?? null) }], isCut: more };
  const [labels, names] = [[...new Set(kept.map((row) => short(row[label]!)))], [...new Set(kept.map((row) => short(row[series]!)))]];
  if (names.length > ANSWER_LIMITS.series) return { problem: `"series_column" has ${names.length} different values, and a chart with more than ${ANSWER_LIMITS.series} colours cannot be read. Ask for the largest ones and put the others together.` };
  const byName = new Map(names.map((name) => [name, new Map<string, string | null>()]));
  for (const row of kept) byName.get(short(row[series]!))!.set(short(row[label]!), row[value]?.trim() ?? null);
  return { ...(of && { of }), ...(seriesOf && { seriesOf }), labels, series: names.map((name) => ({ name, values: labels.map((one) => byName.get(name)!.get(one) ?? null) })), isCut: more };
}

/** What the second question says to the same: each row, when it has the same rows, or else the one number. `value`: what it says instead, when it differs. */
function compare(first: Read, asked: AnswerSource, checked: AnswerSource, look: AnswerLook): { isSame: boolean; value: string | null; words: string } | Problem {
  const { rows } = checked.rows;
  if (rows.length === 0) return { problem: 'The second question gave no row, so it proves nothing. Count in another way.' };
  const labels = look.labelColumn === null ? -1 : checked.rows.columns.findIndex(({ name }) => sameName(name, look.labelColumn!));
  const value = columnOf(checked.rows, look.checkColumn, { what: 'the second question', but: labels < 0 ? [] : [labels] });
  if (typeof value !== 'number') return value;
  if (first.points !== null && labels >= 0 && look.seriesColumn === null) {
    const other = new Map(rows.map((row) => [short(row[labels]!), row[value]?.trim() ?? null]));
    const own = first.points.labels.map((label, at) => ({ label, value: first.points!.series[0]!.values[at] ?? null }));
    const wrong = own.filter((one) => { const second = other.get(one.label); return second === undefined || (one.value === null || second === null ? one.value !== second : !isSameNumber(one.value, second)); });
    const missing = [...other.keys()].filter((label) => !first.points!.isCut && !first.points!.labels.includes(label));
    const last = first.value === null ? null : (other.get(own[look.row === 'first' ? 0 : own.length - 1]!.label) ?? null);
    if (wrong.length + missing.length === 0) return { isSame: true, value: last, words: 'every row is the same' };
    const said = [...wrong.map(({ label, value: mine }) => `${label}: ${mine ?? 'NULL'} and ${other.get(label) ?? 'nothing'}`), ...missing.map((label) => `${label}: nothing and ${other.get(label) ?? 'NULL'}`)];
    return { isSame: false, value: last, words: `${said.length} of the rows differ, for example ${said.slice(0, 5).join('; ')}` };
  }
  // a question in the names of the company map cannot add up its own rows, so its parts are added up here
  const parts = checked.across && first.value !== null && rows.length > 1 && !checked.rows.isCut ? rows.map((row) => row[value] ?? null).filter((one) => one !== null) : null;
  if (parts && parts.length > 0) {
    const sum = sumOf(parts);
    const isSame = isSameNumber(first.value!, sum);
    return { isSame, value: sum, words: isSame ? `both give ${first.value}, the second one as the sum of its ${rows.length} rows` : `${first.value} and ${sum}, which is the sum of the ${rows.length} rows of the second one` };
  }
  if (rows.length > 1) return { problem: 'The second question gave several rows without the label_column of the first one. Give it the same column, or let it count the one number.' };
  const second = rows[0]![value]!;
  if (second === null) return { problem: 'The second question gave NULL, so it proves nothing. Count in another way.' };
  // rows that are the answer are held against their sum
  const own = first.value ?? sumOf(asked.rows.rows.map((row) => row[columnAt(asked, look)] ?? null).filter(isNumberText));
  if (first.value === null && asked.rows.isCut) return { problem: 'There are more rows than the limit gives, so their sum says nothing. Let the second question give the same rows.' };
  const isSame = isSameNumber(own, second);
  return { isSame, value: second.trim(), words: isSame ? `both give ${own}` : `${own} and ${second.trim()}` };
}
/** The column of the number, which `read` has found before. */
const columnAt = (source: AnswerSource, look: AnswerLook): number => {
  const but = [look.labelColumn, look.seriesColumn].flatMap((name) => (name === null ? [] : [source.rows.columns.findIndex((column) => sameName(column.name, name))]));
  const at = columnOf(source.rows, look.valueColumn, { what: 'the question', but });
  return typeof at === 'number' ? at : -1;
};

const MOVES = /\b(?:current_date|current_time|current_timestamp|current_datetime|localtimestamp|localtime|now|getdate|getutcdate|sysdate|sysdatetime|sysdatetimeoffset|sysutcdatetime|curdate|curtime|utc_date|utc_timestamp|today|yesterday|unix_timestamp)\b|\bmax\s*\(/i;
const HAS_DATE = /(?<!\d)(?:19|20)\d\d(?:\d{4}|\d\d)?(?!\d)/;
/**
 * The time that an answer is about when it is asked again. With a label it is the row's own ("2026-W52"). Without one the words of before hold only where the statement
 * names its dates itself: "last week" of a statement that goes by the date of today is another week now.
 */
function periodAgain(look: AnswerLook, statement: string, points: AnswerPoints | null): string | null {
  if (points && points.labels.length > 0 && look.labelColumn !== null) return look.row === 'all' ? null : (points.labels.at(look.row === 'first' ? 0 : -1) ?? null);
  return !MOVES.test(statement) && HAS_DATE.test(statement) ? look.period : null;
}

const plain = (statement: string): string => statement.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim().toLowerCase();

export type MadeAnswer = { card: AnswerCard; words: string } | Problem;

/** For an agent that can say so. On the page Ask nobody can, so it is told something else there. */
export const SAY_WHERE_FROM = 'Only when both are right in their own way, say in because where the difference comes from.';

/** The card of an answer. `problem`: why there is none, for whoever asked. A difference between the two ways is a problem until `because` says where it comes from. */
export function makeAnswer({ look, asked, checked, notes, isAgain = false, notTaken }: { look: AnswerLook; asked: AnswerSource; checked: AnswerSource | null; notes: readonly AnswerNote[]; /** A page that asks again. What differs is shown, and nobody can say why. What was said of the numbers of before (their time, up to when the data goes, why) is not said of these. */ isAgain?: boolean; notTaken?: AnswerCard['notTaken'] }): MadeAnswer {
  if (checked && plain(checked.statement) === plain(asked.statement)) return { problem: 'Both questions have the same statement, so the second one proves nothing. Count in another way: from another table, by another column, or as a sum of parts.' };
  // what people approved as it stands does not have to be counted in a second way
  const isApproved = approvedIn(asked, look) !== undefined;
  if (!checked && look.because === null && !isAgain && !isApproved) return { problem: 'Count it in a second way first, with database_ask or data_ask, and give the id of that question in checked. When there is no second way, say in because why.' };
  const first = read(asked, look);
  if ('problem' in first) return first;
  const compared = checked ? compare(first, asked, checked, look) : null;
  if (compared && 'problem' in compared && !isAgain) return compared;
  // asked again, a second way that says nothing any more is shown as one that does not say the same
  const check = compared && 'problem' in compared ? { isSame: false, value: null, words: compared.problem } : compared;
  if (check && !check.isSame && look.because === null && !isAgain) {
    return { problem: `The two ways of counting differ: ${check.words}. Do not give a number yet. Look for the reason: rows that count twice after a join, rows that are deleted or a test, NULL, time zones, the ends of the period. Correct the one that is wrong and ask again. ${SAY_WHERE_FROM}` };
  }
  const state = check === null ? ('none' as const) : check.isSame ? ('same' as const) : ('differs' as const);
  const { points, value, change } = first;
  // what the map says that is counted goes before what somebody calls it
  const unit = asked.rows.columns[columnAt(asked, look)]?.unit ?? look.unit;
  const said = isAgain ? { period: periodAgain(look, asked.statement, points), dataUntil: null, why: null } : { period: look.period, dataUntil: look.dataUntil, why: look.why };
  return {
    card: {
      version: 1, kind: value === null ? 'rows' : 'number', question: look.question, connection: asked.connection, value, unit, ...said, askedAt: asked.at, change,
      points: points && points.labels.length > 0 ? points : null, statement: asked.statement, tables: [...asked.tables], bytes: asked.bytes === null && !checked?.bytes ? null : (asked.bytes ?? 0) + (checked?.bytes ?? 0),
      usd: asked.usd === null && !checked?.usd ? null : (asked.usd ?? 0) + (checked?.usd ?? 0),
      check: { state, statement: checked?.statement ?? null, value: check?.value ?? null, how: look.checkedHow, because: state === 'same' ? null : look.because, ...elsewhere(asked, checked) }, notes: notes.slice(0, ANSWER_LIMITS.notes), asked: asked.id, checked: checked?.id ?? null,
      // by its name from now on: a page that finds NULL there says so
      look: { ...look, unit, valueColumn: asked.rows.columns[columnAt(asked, look)]?.name ?? look.valueColumn },
      ...hasOwnRows(asked, checked), ...(asked.rows.differs?.length ? { differs: asked.rows.differs.slice(0, ANSWER_LIMITS.notes) } : {}), ...restsOf(asked.outsideMap ? { from: [fromOne(asked)] } : { ...asked.rows, ...(asked.across && { says: notesForReaders(asked.rows.notes, asked.rows.differs) }) }), ...wayOf(asked), ...countedOf(asked, notes), ...(isApproved && { checkedNumber: approvedIn(asked, look)! }), ...(notTaken && { notTaken }),
    },
    words: `${check?.words ?? (isApproved ? 'it is an approved number of the company map' : 'it was counted in one way only')}${value === null ? '. It has rows and no number of its own: when the person asked for one number, such as that of a whole year, ask for that one and make the card of it' : ''}`,
  };
}

/** The card for a question that the data cannot answer. */
export const nothingSaid = ({ question, connection, why, asked, notes }: { question: string; connection: string; why: string; asked: AnswerSource | null; notes: readonly AnswerNote[] }): AnswerCard => ({
  version: 1, kind: 'nothing', question, connection, value: null, unit: null, period: null, dataUntil: null, askedAt: asked?.at ?? null, change: null, points: null, why, statement: asked?.statement ?? null, tables: [...(asked?.tables ?? [])],
  bytes: asked?.bytes ?? null, usd: asked?.usd ?? null, check: { state: 'none', statement: null, value: null, how: null, because: null }, notes: notes.slice(0, ANSWER_LIMITS.notes), asked: asked?.id ?? null, checked: null, look: null, ...hasOwnRows(asked), ...wayOf(asked), ...countedOf(asked, notes),
});

/** Beside answers of the company map, one that is not out of it says as they do where it comes from. */
const fromOne = ({ connection, tables, rows, at, behind }: AnswerSource): AnswerFrom => ({ source: connection.slice(0, MISSING_LIMITS.nameChars), about: tables.join(', ').slice(0, MISSING_LIMITS.nameChars), rows: rows.rows.length, at, ...(behind !== undefined && { behind }) });
/** The sources that the second way alone asked. */
function elsewhere(asked: AnswerSource, checked: AnswerSource | null): { sources?: string[] } {
  const of = ({ connection, rows: { from = [] } }: AnswerSource): string[] => (from.length > 0 ? from.map(({ source }) => source) : [connection.slice(0, MISSING_LIMITS.nameChars)]);
  const before = new Set(of(asked));
  const sources = checked ? [...new Set(of(checked))].filter((source) => !before.has(source)).slice(0, MISSING_LIMITS.from) : [];
  return sources.length === 0 ? {} : { sources };
}
/** Where the number came from, as the card keeps it. */
const wayOf = (asked: AnswerSource | null): Pick<AnswerCard, 'across' | 'mapAt' | 'outsideMap'> => ({ ...(asked?.across && { across: { id: asked.across.id } }), ...(asked?.mapAt && { mapAt: asked.mapAt }), ...(asked?.outsideMap && { outsideMap: true as const }) });
/** The approved number in the column of the number. */
const approvedIn = (asked: AnswerSource, look: AnswerLook): string | undefined => asked.rows.columns[columnAt(asked, look)]?.number ?? undefined;
const ORDER = ['number', 'thing', 'word', 'rule', 'object'];
/**
 * The entries on a card: numbers, then things, words, rules and tables. A table of a thing is told by its thing, and what a link is called says nothing without its two ends. Only for a question
 * in the names of the map, and only those of the number itself: what its second way rests on is not where it came from. A word has no place in a question, so it is one that the answer went by.
 */
function countedOf(asked: AnswerSource | null, notes: readonly AnswerNote[]): { counted?: CountedOnCard[] } {
  if (!asked?.across) return {};
  const wentBy = notes.flatMap(({ entry, about }): CountedEntry[] => { const [, kind, id] = /^([a-z]+)\/(.+)$/.exec(entry ?? '') ?? []; return kind && id ? [{ kind, id, title: about }] : []; });
  const all = [...wentBy, ...(asked.uses ?? [])].filter(({ kind, isPart }) => ORDER.includes(kind) && !isPart);
  // field by field: an entry of the record knows more, such as the card of a number, and a card with a field that nobody knows is read by nobody
  const entries = [...new Map(all.map(({ kind, id, title, approvedAt, sources }): [string, CountedOnCard] => [`${kind}/${id}`, { kind, id, title, ...(approvedAt !== undefined && { approvedAt }), ...(sources !== undefined && { sources }) }])).values()];
  return entries.length === 0 ? {} : { counted: entries.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).slice(0, ANSWER_LIMITS.counted) };
}
const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';
const LOOK_TEXTS = ['unit', 'period', 'dataUntil', 'why', 'valueColumn', 'labelColumn', 'seriesColumn', 'checkColumn', 'checkedHow', 'because'] as const satisfies ReadonlyArray<keyof AnswerLook>;
const isLook = (value: unknown): value is AnswerLook => isObject(value) && isText(value.question) && ['first', 'last', 'all'].includes(value.row as string) && LOOK_TEXTS.every((key) => isTextOrNull(value[key]));
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** A card from a file that anybody in the workspace could have written. Null: it is none. */
export function cardOf(value: unknown): AnswerCard | null {
  if (!isObject(value) || value.version !== 1 || !['number', 'rows', 'nothing'].includes(value.kind as string) || !isText(value.question) || !isText(value.connection)) return null;
  for (const key of ['value', 'unit', 'period', 'dataUntil', 'askedAt', 'why', 'statement', 'asked', 'checked'] as const) if (!isTextOrNull(value[key])) return null;
  for (const key of ['bytes', 'usd'] as const) if (value[key] !== null && !(typeof value[key] === 'number' && Number.isFinite(value[key]))) return null;
  const { change, points, check, tables, notes } = value;
  if (value.kind === 'number' && !isNumberText(value.value as string | null)) return null;
  if (change !== null && !(isObject(change) && (change.percent === null || typeof change.percent === 'number') && isText(change.value) && isText(change.label))) return null;
  if (points !== null && !(isObject(points) && [points.of, points.seriesOf].every((one) => one === undefined || LINE_CYCLES.includes(one as LineCycle)) && Array.isArray(points.labels) && points.labels.every(isText) && typeof points.isCut === 'boolean' && Array.isArray(points.series)
    && points.series.every((one) => isObject(one) && isText(one.name) && Array.isArray(one.values) && one.values.length === (points.labels as string[]).length && one.values.every((number) => number === null || isNumberText(number as string))))) return null;
  if (!isObject(check) || !['same', 'differs', 'none'].includes(check.state as string) || ![check.statement, check.value, check.how, check.because].every(isTextOrNull) || (check.sources !== undefined && !(Array.isArray(check.sources) && check.sources.every(isText)))) return null;
  if (value.look !== null && !isLook(value.look)) return null;
  if (value.ownRows !== undefined && value.ownRows !== true) return null;
  if (value.differs !== undefined && !(Array.isArray(value.differs) && value.differs.every(isText))) return null;
  if ((value.from !== undefined && !isFrom(value.from)) || (value.missing !== undefined && !isMissing(value.missing)) || (value.notCounted !== undefined && !isNotCounted(value.notCounted)) || (value.says !== undefined && !(Array.isArray(value.says) && value.says.every(isText)))) return null;
  if ((value.outsideMap !== undefined && value.outsideMap !== true) || (value.notOurs !== undefined && value.notOurs !== true)) return null;
  if ((value.checkedNumber !== undefined && !isText(value.checkedNumber)) || (value.mapAt !== undefined && !isText(value.mapAt))) return null;
  if (value.counted !== undefined && !(Array.isArray(value.counted) && value.counted.every((one) => isObject(one) && isText(one.kind) && isText(one.id) && isText(one.title) && (one.approvedAt === undefined || isText(one.approvedAt)) && (one.sources === undefined || typeof one.sources === 'number') && (one.isNew === undefined || one.isNew === true)))) return null;
  if (value.notTaken !== undefined && !(isObject(value.notTaken) && isTextOrNull(value.notTaken.why) && Array.isArray(value.notTaken.numbers) && value.notTaken.numbers.every((one) => isObject(one) && isText(one.id) && isText(one.title)))) return null;
  if (value.older !== undefined && !(isObject(value.older) && isText(value.older.at) && Array.isArray(value.older.labels) && value.older.labels.length > 0 && value.older.labels.every(isText))) return null;
  if (value.across !== undefined && !(isObject(value.across) && isText(value.across.id))) return null;
  if (!Array.isArray(tables) || !tables.every(isText) || !Array.isArray(notes) || !notes.every((one) => isObject(one) && isText(one.about) && isText(one.note) && isTextOrNull(one.by) && (one.id === undefined || isText(one.id)) && (one.entry === undefined || isText(one.entry)))) return null;
  return value as unknown as AnswerCard;
}
