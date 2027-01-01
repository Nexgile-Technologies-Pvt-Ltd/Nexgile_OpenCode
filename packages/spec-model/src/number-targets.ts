/**
 * A number of the company map as the target of a requirement (USE-5, docs/specs/measurements.md#a-number-of-the-company-map-as-a-target): "… and the number returns paid on time SHALL stay above
 * 95 %". The sentence is the one place where the target stands: nothing is kept beside it, so it can be written, reviewed and approved as every other sentence, and another tool reads the same.
 *
 * Read are English, German and French. What is not plain is no target: a second number in the sentence, a range, or a unit that the value does not have gives none, and nobody is told that a
 * target was reached which the sentence does not say.
 *
 * Pure and browser-safe.
 */

export const NUMBER_TARGET_SIDES = ['above', 'at_least', 'below', 'at_most'] as const;
export type NumberTargetSide = (typeof NUMBER_TARGET_SIDES)[number];
export interface NumberTarget {
  is: NumberTargetSide;
  value: number;
  /** As it is written: `%`, `days`, `EUR`. Null: none. */
  unit: string | null;
  /** The words of the sentence: `above 95 %`. */
  text: string;
}

const before = '(?<![\\p{L}\\p{N}])';
const after = '(?![\\p{L}\\p{N}])';
/** What turns a side round comes first: "not below" is "at least". */
const SIDES: ReadonlyArray<readonly [NumberTargetSide, RegExp]> = (
  [
    ['at_least', 'at least|(?:not|never|no) (?:(?:be|drop|fall|go|sink) )?(?:below|under|less than|lower than|fewer than)|a minimum of|mindestens|wenigstens|(?:nicht|nie(?:mals)?) (?:unter|weniger als)|au moins|au minimum|≥|>='],
    ['at_most', 'at most|(?:not|never|no) (?:(?:be|rise|go|get|grow) )?(?:above|over|more than|higher than|longer than|exceed(?:ing)?)|a maximum of|up to|höchstens|maximal|(?:nicht|nie(?:mals)?) (?:über|mehr als|länger als)|bis zu|au plus|au maximum|≤|<='],
    ['above', 'above|over|more than|greater than|higher than|exceeds?|über|mehr als|höher als|größer als|oberhalb von|au-dessus de|plus de|supérieure? à|>'],
    ['below', 'below|under|less than|fewer than|lower than|shorter than|unter|weniger als|kleiner als|kürzer als|unterhalb von|en dessous de|au-dessous de|moins de|inférieure? à|<'],
  ] as const
).map(([side, words]) => [side, new RegExp(`(?:${words.split('|').map((word) => (/^\p{L}|^\(/u.test(word) ? `${before}${word}${after}` : word)).join('|')})`, 'iu')]);
/** French splits its negation around the verb: "ne dépasse pas", "ne descend pas sous". */
const FRENCH_NOT = /(?<!\p{L})n(?:e |['’])[^.;]{0,40}?(?:dépasse\p{L}*)\s+(?:pas|jamais)(?!\p{L})/iu;

const AMOUNT = /^\s*([-−]?\d+(?:[  .,'’]\d{3})*(?:[.,]\d+)?|[-−]?\d+(?:[.,]\d+)?)(?:\s?(%|‰|€|\$|£)|\s(\p{L}[\p{L}./]{0,19}))?/u;
const NO_UNIT = /^(?:and|or|at|in|on|of|for|to|by|from|when|while|und|oder|am|im|in|an|auf|für|bis|von|wenn|et|ou|en|à|au|pour|de|par|per|pro|each|every|je)$/iu;
const PERCENT = /^(?:%|percent|per cent|prozent|pourcent|pour cent)$/iu;

/** `95`, `1,200,000`, `1.234,5`, `0,5`. Null: nobody can say which of the marks is which. */
export function amountOf(written: string): number | null {
  const text = written.replace(/[  '’]/g, '').replace('−', '-');
  const [, whole, mark, part] = /^(-?\d+(?:[.,]\d{3})*)(?:([.,])(\d+))?$/.exec(text) ?? [];
  if (whole === undefined) return null;
  const groups = /[.,]/.exec(whole)?.[0];
  // "1.200" alone is twelve hundred in one language and one and a bit in the other
  if (groups !== undefined && mark === undefined && whole.split(groups).length === 2) return /^-?0/.test(whole) ? Number(whole.replace(',', '.')) : groups === ',' ? Number(whole.replaceAll(',', '')) : null;
  if (groups !== undefined && mark === groups) return null;
  const value = Number(`${whole.replace(/[.,]/g, '')}${part === undefined ? '' : `.${part}`}`);
  return Number.isFinite(value) ? value : null;
}

/** Where the sentence around a place begins and ends. A point inside a number ends none. */
function sentenceAround(text: string, from: number, to: number): [start: number, end: number] {
  let start = 0;
  for (const match of text.slice(0, from).matchAll(/[.!?;](?=\s)|[。！？；]/gu)) start = match.index + match[0].length;
  const end = /[.!?;](?=\s|$)|[。！？；]/u.exec(text.slice(to));
  return [start, end ? to + end.index : text.length];
}

/** What the sentence wants of the number whose name stands from `from` to `to`. Null: nothing that a program could compare. */
export function numberTargetAt(text: string, from: number, to: number): NumberTarget | null {
  const [, end] = sentenceAround(text, from, to);
  const rest = text.slice(to, end);
  const found = [...SIDES.flatMap(([is, words]) => { const match = words.exec(rest); return match ? [{ is, at: match.index, words: match[0] }] : []; })];
  const french = FRENCH_NOT.exec(rest);
  if (french) found.push({ is: 'at_most', at: french.index, words: french[0] });
  // the first one, and of two at one place the longer one
  const [side, ...others] = found.sort((a, b) => a.at - b.at || b.words.length - a.words.length);
  if (!side) return null;
  const tail = rest.slice(side.at + side.words.length);
  const amount = AMOUNT.exec(tail);
  const value = amount === null ? null : amountOf(amount[1]!);
  if (amount === null || value === null) return null;
  // "between 90 and 95", "above 95 % and below 99 %": two conditions are not one
  if (others.some((one) => one.at > side.at + side.words.length)) return null;
  const word = amount[2] ?? (amount[3] !== undefined && !NO_UNIT.test(amount[3]) ? amount[3].replace(/[./]+$/u, '') : undefined);
  const length = word === undefined ? amount[1]!.length + (amount[0].length - amount[0].trimStart().length) : amount[0].indexOf(word, amount[0].indexOf(amount[1]!) + amount[1]!.length) + word.length;
  return { is: side.is, value, unit: word ?? null, text: `${side.words}${tail.slice(0, length)}`.replace(/\s+/gu, ' ').trim() };
}

/** Whether both mean the same unit: "percent" and "%". A target without a unit means the one of the number. */
export function isSameUnit(target: string | null, number: string | null): boolean {
  if (target === null) return true;
  if (number === null) return false;
  if (PERCENT.test(target) || PERCENT.test(number)) return PERCENT.test(target) && PERCENT.test(number);
  const plain = (unit: string): string => ({ '€': 'eur', euro: 'eur', euros: 'eur', $: 'usd', dollars: 'usd', '£': 'gbp' })[unit.toLowerCase()] ?? unit.toLowerCase().replace(/(?<=\p{L}{2})(?:s|en|e)$/u, '');
  return plain(target) === plain(number);
}

/** Whether a value, as the company map gives it, is what the sentence wants. Null: the two cannot be compared. */
export function isReached({ is, value, unit }: Pick<NumberTarget, 'is' | 'value' | 'unit'>, now: string | null, unitOfNumber: string | null): boolean | null {
  if (now === null || now.trim() === '' || !isSameUnit(unit, unitOfNumber)) return null;
  const given = Number(now);
  if (!Number.isFinite(given)) return null;
  return is === 'above' ? given > value : is === 'at_least' ? given >= value : is === 'below' ? given < value : given <= value;
}
