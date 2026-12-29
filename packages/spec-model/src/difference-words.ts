/**
 * DFT-3: which words of each side of a difference are the ones that differ, so that a page can mark them: "After **90 days** without
 * use, the shop empties the basket." beside `const KEEP_DAYS = **60**`.
 *
 * A side has the few words it comes to (`value`, "60 days"). They are found as they are written, else as the number they are
 * (`ninety days`, `60`, `2160 hours`). Of a value with several numbers ("two letters from more than 28 days late") it is the one that the
 * sides differ in. Where neither stands in the text, the words are marked that no other text has, and in code the numbers that no text
 * has. What cannot be told is not marked: a mark on everything helps nobody.
 *
 * Pure and browser-safe.
 */
import { differIn, isTimeUnit, numbersOf, partsOfValue, sameValue, withoutComments, type DifferenceSide } from './differences.ts';

/** From the first character to the one behind the last, in UTF-16 units. */
export interface WordRange {
  from: number;
  to: number;
}

export interface SaidSide {
  kind: DifferenceSide;
  says: string | null;
  value: string | null;
}

/**
 * The pieces that a value is made of: an ID or a name whole (`AC-002.2`, `sha256`), a day, a time, a number with its separators, a
 * character of a language that writes no spaces, a word, a sign of money or of a share.
 */
const PIECE =
  /[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){0,9}-\d+(?:\.\d+)*|[A-Za-z\u00c0-\u024f_$][\w$\u00c0-\u024f]*|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(?::\d{2})?|0[xX][0-9a-fA-F]+|\d+(?:[.,_'\u2019\u00a0\u202f]\d+)*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{M}\p{N}]+|[%€£¥]/gu;
/** A value is at most this many pieces: "ninety-five working days", 下午两点半. */
const VALUE_PIECES = 6;
/** Words of a text that are compared with another; a longer one stays without marks. */
const COMPARED = 400;
/** Two sentences with fewer of their words in common are not two wordings of one. */
const ALIKE = 0.6;
/** Words that say nothing alone. */
const SMALL_WORDS = new Set(['the', 'and', 'for', 'not', 'but', 'are', 'was', 'has', 'its', 'with', 'from', 'that', 'this', 'than', 'then', 'when', 'first', 'must', 'may', 'can', 'one']);

const MONEY = /^[€$£¥]$/;
/** A number with its unit behind it: `90 days`, 九十天, `90%`. */
const UNIT_IN = /\d[\s-]*[\p{L}%]|[\p{Script=Han}]$/u;

const isPart = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_]/u.test(c);
const hasSpaces = (word: string): boolean => !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word);

/** Everywhere the words stand as they are, with any capitals and spaces between them. */
function asWritten(says: string, value: string): WordRange[] {
  const words = value.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words[0] === '') return [];
  return [...says.matchAll(new RegExp(words.join('\\s+'), 'giu'))].flatMap((m) => {
    const [from, to] = [m.index, m.index + m[0].length];
    // "9 days" is no part of "19 days" or "2.9 days", "all" none of "allow"
    if (isPart(says[from]) && hasSpaces(says[from]!) && (isPart(says[from - 1]) || /\d[.,]$/.test(says.slice(Math.max(0, from - 2), from)))) return [];
    if (isPart(says[to - 1]) && hasSpaces(says[to - 1]!) && ((isPart(says[to]) && hasSpaces(says[to]!)) || (/\d/.test(says[to - 1]!) && /^[.,]\d/.test(says.slice(to, to + 2))))) return [];
    return [{ from, to }];
  });
}

/**
 * Everywhere a text comes to the number of the value: `ninety days`, `90-day` and `2160 hours` for "90 days", `90` alone too, each with
 * its unit when it has one.
 */
function byNumber(text: string, value: string): WordRange[] {
  if (numbersOf(value, 'requirement').length !== 1) return [];
  const hasUnit = /[\p{L}%€$£¥]/u.test(value.replace(/^.*?(?=\d)[\d.,:_]*/u, '')) || /[€$£¥]/.test(value) || !/\d/.test(value);
  const pieces = [...text.matchAll(PIECE)].map((m) => ({ from: m.index, to: m.index + m[0].length, is: m[0] }));
  const words = (a: number, b: number) => text.slice(pieces[a]!.from, pieces[b]!.to);
  const isOne = (a: number, b: number) => a <= b && b < pieces.length && !/[\n;!?]|[.,:]\s/.test(words(a, b)) && sameValue(words(a, b), value);
  const out: WordRange[] = [];
  for (let i = 0; i < pieces.length; i++) {
    let end = i;
    while (end < pieces.length && end < i + VALUE_PIECES && !isOne(i, end)) end++;
    if (!isOne(i, end)) continue;
    // 在九十天 begins with a word before it
    let start = i;
    while (!MONEY.test(pieces[start]!.is) && isOne(start + 1, end)) start++;
    // `ninety`, and its unit behind it; "90 days" is no "90 hours"
    const next = pieces[end + 1];
    const isBeside = next !== undefined && /^[\s-]*$/.test(text.slice(pieces[end]!.to, next.from));
    if (isBeside && isTimeUnit(next.is) && !isOne(start, end + 1)) continue;
    if (isBeside && hasUnit && !UNIT_IN.test(words(start, end)) && isOne(start, end + 1)) end++;
    out.push({ from: pieces[start]!.from, to: pieces[end]!.to });
    i = end;
  }
  return out;
}

/** The code with what is no code taken out, each line where it was. */
function codeLines(code: string): Array<{ text: string; at: number }> {
  const plain = withoutComments(code).split('\n');
  let at = 0;
  return code.split('\n').map((line, i) => {
    const one = { text: plain[i] ?? '', at };
    at += line.length + 1;
    return one;
  });
}

const inLines = (code: string, find: (line: string) => WordRange[]): WordRange[] => codeLines(code).flatMap(({ text, at }) => find(text).map((r) => ({ from: r.from + at, to: r.to + at })));

const stem = (word: string): string => word.toLowerCase().replace(/(?<=.{3})s$/, '');
const tellingWords = (value: string): string[] => [...value.matchAll(PIECE)].map((m) => stem(m[0])).filter((w) => w.length > 2 && !/^\d/.test(w) && !SMALL_WORDS.has(w));

/** The words that a name in code is made of: `take`, `payment` of `takePayment`. */
const inName = (name: string): string[] => (name.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+/gu) ?? []).map(stem);

/** The words of a value that is no number and stands nowhere as it is: `clerk` for "managers and clerks" beside "managers only". */
function byWords(text: string, value: string, others: readonly string[]): WordRange[] {
  const [own, known] = [tellingWords(value), new Set(others.flatMap(tellingWords))];
  const at = (words: readonly string[]) => [...text.matchAll(PIECE)].flatMap((m) => (words.includes(stem(m[0])) || inName(m[0]).some((w) => words.includes(w)) ? [{ from: m.index, to: m.index + m[0].length }] : []));
  const only = at(own.filter((w) => !known.has(w)));
  return only.length > 0 ? only : at(own);
}

function byTheValue({ kind, says, value }: SaidSide, others: readonly string[], about: ReadonlySet<string>): WordRange[] {
  if (!says || !value?.trim()) return [];
  const byNumbers = (text: string) => partsOfValue(value, about).flatMap((part) => byNumber(text, part)).sort((a, b) => a.from - b.from);
  for (const find of [...(about.size > 0 ? [byNumbers] : []), asWritten, byNumber, byNumbers, (text: string) => (numbersOf(value, 'requirement').length === 0 ? byWords(text, value, others) : [])]) {
    const own = kind === 'code' ? inLines(says, (line) => find(line, value)) : find(says, value);
    if (own.length > 0) return own;
  }
  return [];
}

/** The words of `text` that `other` does not have, in its order; none when they have hardly a word in common. */
function newWords(text: string, other: string): WordRange[] {
  const words = (s: string) => [...s.matchAll(PIECE)].map((m) => ({ from: m.index, to: m.index + m[0].length, word: m[0].toLowerCase() }));
  const [a, b] = [words(text), words(other)];
  if (a.length === 0 || b.length === 0 || a.length > COMPARED || b.length > COMPARED) return [];
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i]![j] = a[i]!.word === b[j]!.word ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  if (common[0]![0]! < Math.max(a.length, b.length) * ALIKE) return [];
  const out: WordRange[] = [];
  for (let i = 0, j = 0; i < a.length; ) {
    if (j < b.length && a[i]!.word === b[j]!.word) {
      i++;
      j++;
    } else if (j < b.length && common[i]![j + 1]! > common[i + 1]![j]!) j++;
    else {
      const last = out.at(-1);
      // words beside each other are one mark
      if (last && /^\s*$/.test(text.slice(last.to, a[i]!.from))) last.to = a[i]!.to;
      else out.push({ from: a[i]!.from, to: a[i]!.to });
      i++;
    }
  }
  return out;
}

/** The words of each side that make the difference, in the order of `sides`: none for a side that says nothing, or of which it cannot be told. */
export function differingWords(sides: readonly SaidSide[]): WordRange[][] {
  const texts = sides.filter((s) => s.kind !== 'code' && s.says);
  const about = differIn(sides);
  return sides.map((side) => {
    if (!side.says) return [];
    const own = byTheValue(side, sides.flatMap((s) => (s !== side && s.value ? [s.value] : [])), about);
    if (own.length > 0) return own;
    if (side.kind === 'code') {
      const known = new Set(texts.flatMap((t) => numbersOf(t.says!, t.kind)));
      const numbers = inLines(side.says, (line) => [...line.matchAll(PIECE)].flatMap((m) => {
        const n = numbersOf(m[0], 'code');
        return n.length === 1 && !known.has(n[0]!) ? [{ from: m.index, to: m.index + m[0].length }] : [];
      }));
      return known.size > 0 && numbers.length <= 3 ? numbers : [];
    }
    const other = texts.find((t) => t !== side);
    return other ? newWords(side.says, other.says!) : [];
  });
}
