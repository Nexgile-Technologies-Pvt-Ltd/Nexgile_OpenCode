/**
 * Where an answer over several sources comes from, and which rows found no partner (ACR-6 #2461, docs/cloud/data-questions.md). One shape for every place where an answer is read: the card, a page,
 * a channel, a mail, a file, a tool. A program counts it, and no model has a say in it. Browser-safe: no Node imports.
 */

import { isBesideNote, noteInWords } from './answer-notes.ts';
import { unbroken } from './name-marks.ts';

/** A source of the answer: what it was asked about, when, and how many rows came. */
export interface AnswerFrom {
  source: string;
  about: string;
  rows: number;
  /** When it was asked last. */
  at: string;
  /** It gave sums, so its rows are groups. */
  isAddedUp?: true | undefined;
  /** It is a copy, and so many seconds behind. `unknown`: a little. */
  behind?: number | 'unknown' | undefined;
}
/**
 * - `lost`: a row without a partner is not in the answer. `empty`: it is, and what would come from the partner is empty.
 * - `below`: so few that it stands below the number. `beside`: it stands beside it. `no_number`: so many that there is none.
 */
export interface AnswerMissing {
  kind: 'lost' | 'empty';
  /** What people call the rows that look for a partner, and where they lie. */
  of: string;
  in: string;
  partner: string;
  partnerIn: string;
  rows: number;
  without: number;
  /** Different keys that the other source does not have. A row without any key is none of them. */
  keys: number;
  level: 'below' | 'beside' | 'no_number';
}
/** Nobody counted it. `rights`: whoever asked may see only some rows of the partner, and that one is missing would tell them of one that is not for them. */
export interface AnswerNotCounted extends Pick<AnswerMissing, 'of' | 'in' | 'partner' | 'partnerIn'> {
  why: 'rights' | 'too_large' | 'not_possible' | 'failed';
}
/** What can be asked where there is no number. `missing`: so many rows without a partner are why. `alone`: what each of the other sources holds of the question. */
export interface AnswerInstead {
  missing?: AnswerMissing | undefined;
  alone: ReadonlyArray<Pick<AnswerMissing, 'of' | 'in'>>;
}
export const MISSING_LIMITS = { from: 20, missing: 20, nameChars: 300 } as const;

/** In percent of the rows. */
export const shareOf = ({ rows, without }: Pick<AnswerMissing, 'rows' | 'without'>): number => (rows === 0 ? 0 : (100 * without) / rows);
/** `0.3 %`, and never 0 where one is missing, nor 100 where one is there. `above`: a limit that it stands beside, and is more than: 20.08 % beside 20 % is `20.1 %`. */
export function shareInWords(one: Pick<AnswerMissing, 'rows' | 'without'>, language: string, above?: number): string {
  const share = shareOf(one);
  const usual = (value: number): number => (value < 10 ? 1 : 0);
  const digits = above === undefined || share <= above ? usual(share) : ([0, 1, 2, 3].find((at) => at >= usual(share) && Number(share.toFixed(at)) > above) ?? usual(share));
  const percent = (value: number, maximumFractionDigits = usual(value)): string => new Intl.NumberFormat(language, { style: 'unit', unit: 'percent', maximumFractionDigits }).format(value);
  if (one.without > 0 && share < 0.1) return `< ${percent(0.1)}`;
  if (one.without < one.rows && share > 99) return `> ${percent(99)}`;
  return percent(share, digits);
}

/** A key of `en.json` with its values, for the app, a mail and a message in the language of whoever reads. */
export interface MissingWords {
  key: string;
  values: Record<string, string | number>;
}
export const missingWords = (one: AnswerMissing, language: string): MissingWords => {
  const number = new Intl.NumberFormat(language);
  return { key: `dataAnswer.missing.${one.kind}`, values: { count: one.without, without: number.format(one.without), rows: number.format(one.rows), share: shareInWords(one, language), of: one.of, in: one.in, partner: one.partner, partnerIn: one.partnerIn } };
};
/** Where several of them ask for the same one that is not there: 40 rows of 3 customers. Null: nothing more to say. */
export const keysWords = ({ keys, without, partner, partnerIn }: AnswerMissing, language: string): MissingWords | null =>
  (keys === 0 || keys >= without ? null : { key: 'dataAnswer.missing.keys', values: { count: keys, keys: new Intl.NumberFormat(language).format(keys), partner, partnerIn } });
type Translate = (key: string, values: Record<string, string | number>) => string;
/** Those that nobody counted for the same reason, in the order in which they came: one sentence for all of them, because whoever sees only some rows of a source reads it below most answers. */
const byWhy = (all: readonly AnswerNotCounted[]): Array<[AnswerNotCounted['why'], AnswerNotCounted[]]> => [...new Set(all.map(({ why }) => why))].map((why) => [why, all.filter((one) => one.why === why)]);
export const notCountedInWords = (all: readonly AnswerNotCounted[], language: string, t: Translate): Array<{ why: AnswerNotCounted['why']; says: string }> =>
  byWhy(all).map(([why, some]) => ({ why, says: t(`dataAnswer.notCounted.${why}`, { pairs: new Intl.ListFormat(language).format(some.map(({ of, in: where, partner, partnerIn }) => t('dataAnswer.notCounted.pair', { of, in: where, partner, partnerIn }))) }) }));

/** What came of a source: "1,204 rows of “Complaints”". */
export function fromWords({ about, rows, isAddedUp }: AnswerFrom, language: string): MissingWords {
  const values = { count: rows, number: new Intl.NumberFormat(language).format(rows) };
  return about === '' ? { key: 'dataAnswer.from.lines', values } : { key: isAddedUp ? 'dataAnswer.from.addedUp' : 'dataAnswer.from.rows', values: { ...values, about } };
}
/** How old its copy is. Null: it is none. */
export const behindWords = ({ behind }: Pick<AnswerFrom, 'behind'>, language: string): MissingWords | null =>
  (behind === undefined ? null : behind === 'unknown' ? { key: 'dataAnswer.from.copy', values: {} } : { key: 'dataAnswer.from.behind', values: { time: durationInWords(behind, language) } });
const PER: ReadonlyArray<readonly ['day' | 'hour' | 'minute' | 'second', number]> = [['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1]];
/** "9 hours", in the largest measure that it has, and rounded up: a copy is never said to be newer than it is. */
export function durationInWords(seconds: number, language: string): string {
  const [unit, size] = PER.find(([, of]) => seconds >= of) ?? PER[3]!;
  return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(Math.max(1, Math.ceil(seconds / size)));
}
/** Each source of the answer once, in the order in which it was asked. `behind`: it is a copy, and as old as the oldest of what came out of it. */
export function sourcesIn(from: readonly AnswerFrom[]): Array<Pick<AnswerFrom, 'source' | 'behind'>> {
  return [...new Set(from.map(({ source }) => source))].map((source) => {
    const copies = from.flatMap((one) => (one.source === source && one.behind !== undefined ? [one.behind] : []));
    const seconds = copies.filter((one) => one !== 'unknown');
    return { source, ...(copies.length > 0 && { behind: seconds.length === 0 ? ('unknown' as const) : Math.max(...seconds) }) };
  });
}
/** "CRM (a copy that is up to 9 hours behind)", for a place that has no room for what each of them gave. */
export const sourceInWords = ({ source, behind }: Pick<AnswerFrom, 'source' | 'behind'>, language: string, t: Translate): string => {
  const old = behindWords({ behind }, language);
  return old === null ? source : `${source} ${t(old.key, old.values)}`;
};
/** So many that they are said where the number is read, and not below it. */
export const isBeside = ({ level }: Pick<AnswerMissing, 'level'>): boolean => level !== 'below';
/** What is said of the rest, one sentence for each. `says`: what else the answer says beside its rows. `t` writes a key of `en.json` in the language of whoever reads. */
export function restsInWords({ from = [], missing = [], notCounted = [], says = [] }: { says?: readonly string[] | undefined; from?: readonly AnswerFrom[] | undefined; missing?: readonly AnswerMissing[] | undefined; notCounted?: readonly AnswerNotCounted[] | undefined }, language: string, t: Translate): { beside: string[]; below: string[]; from: Array<Pick<AnswerFrom, 'source' | 'at'> & { says: string }> } {
  const say = (...words: ReadonlyArray<MissingWords | null>): string => words.flatMap((one) => (one === null ? [] : [unbroken(t(one.key, one.values), language)])).join(' ');
  const saysOf = (all: readonly AnswerMissing[]): string[] => all.map((one) => say(missingWords(one, language), keysWords(one, language)));
  const notes = (isOne: boolean): string[] => says.filter((note) => isBesideNote(note) === isOne).map((note) => noteInWords(note, language, t));
  return {
    beside: [...saysOf(missing.filter(isBeside)), ...notes(true)], below: [...saysOf(missing.filter((one) => !isBeside(one))), ...notCountedInWords(notCounted, language, t).map((one) => one.says), ...notes(false)],
    from: from.map((one) => ({ source: one.source, at: one.at, says: say(fromWords(one, language), behindWords(one, language)) })),
  };
}

/** What to read where there is no number, in the language of whoever reads. Empty: nothing of it has one. */
export function insteadInWords({ missing, alone }: AnswerInstead, language: string, t: Translate): string[] {
  const things = new Intl.ListFormat(language).format(alone.map(({ of, in: where }) => t('dataAnswer.instead.of', { of, in: where })));
  return [
    ...(missing ? [t('dataAnswer.instead.tooMany', missingWords(missing, language).values)] : []),
    ...(alone.length === 0 ? [] : [t(missing ? 'dataAnswer.instead.alone' : 'dataAnswer.instead.without', { things })]),
  ];
}

const named = (name: string): string => `"${name.replace(/\s+/g, ' ').trim()}"`;
/** For an agent, and for a program of somebody else, in English. */
export function missingText(one: AnswerMissing): string {
  const isOne = one.without === 1;
  const begin = `${one.without.toLocaleString('en-US')} of ${one.rows.toLocaleString('en-US')} rows of ${named(one.of)} in ${named(one.in)} (${shareInWords(one, 'en-US').replace(/(\d)%/, '$1 %')}) ${isOne ? 'has' : 'have'} no ${named(one.partner)} in ${named(one.partnerIn)}`;
  return one.kind === 'lost' ? `${begin}, so ${isOne ? 'it is' : 'they are'} not in this answer.` : `${begin}, so what comes from there is empty for ${isOne ? 'it' : 'them'}.`;
}
/** One source of the answer, for an agent or a program of somebody else. */
export function fromText({ source, about, rows, at, isAddedUp, behind }: AnswerFrom): string {
  const many = `${rows.toLocaleString('en-US')} ${rows === 1 ? 'row' : 'rows'}`;
  const copy = behind === undefined ? '' : behind === 'unknown' ? ', out of a copy that is a little behind' : `, out of a copy that is up to ${durationInWords(behind, 'en-US')} behind`;
  return `${named(source)}, asked ${at.slice(0, 16).replace('T', ' ')} UTC: ${about === '' ? many : isAddedUp ? `${named(about)}, added up there into ${many}` : `${many} of ${named(about)}`}${copy}.`;
}
const WHY: Readonly<Record<AnswerNotCounted['why'], string>> = {
  rights: 'because the person who asks may see only some rows there', too_large: 'because too much would be read for that alone', not_possible: 'because a row counts here only together with others', failed: 'because a source gave no answer to that in time',
};
export const notCountedText = (all: readonly AnswerNotCounted[]): string[] => byWhy(all).map(([why, some]) =>
  `Nobody counted ${new Intl.ListFormat('en-US').format(some.map(({ of, in: where, partner, partnerIn }) => `how many rows of ${named(of)} in ${named(where)} have no ${named(partner)} in ${named(partnerIn)}`))}, ${WHY[why]}. They would not be in this answer, or stand in it without what comes from there.`);

/** The same for an agent, where a source is away. Null: nothing of the question is left. */
export const withoutText = ({ alone }: AnswerInstead): string | null =>
  (alone.length === 0 ? null : `Without it can be asked: ${new Intl.ListFormat('en-US').format(alone.map(({ of, in: where }) => `${named(of)} in ${named(where)}`))}.`);

const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= 2_000;
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** From a file that anybody in the workspace could have written. */
export const isFrom = (value: unknown): value is AnswerFrom[] => Array.isArray(value) && value.length <= MISSING_LIMITS.from && value.every((one) => isObject(one) && [one.source, one.about, one.at].every(isText) && !Number.isNaN(Date.parse(one.at as string)) && isCount(one.rows) && (one.isAddedUp === undefined || one.isAddedUp === true) && (one.behind === undefined || one.behind === 'unknown' || isCount(one.behind)));
export const isMissing = (value: unknown): value is AnswerMissing[] => Array.isArray(value) && value.length <= MISSING_LIMITS.missing && value.every((one) => isObject(one) && ['lost', 'empty'].includes(one.kind as string) && ['below', 'beside', 'no_number'].includes(one.level as string) && [one.of, one.in, one.partner, one.partnerIn].every(isText) && [one.rows, one.without, one.keys].every(isCount));
export const isNotCounted = (value: unknown): value is AnswerNotCounted[] => Array.isArray(value) && value.length <= MISSING_LIMITS.missing && value.every((one) => isObject(one) && Object.hasOwn(WHY, one.why as string) && [one.of, one.in, one.partner, one.partnerIn].every(isText));
