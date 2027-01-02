/**
 * The numbers of a drafted business case (SCP-8): each one in an agent's text says where it comes from.
 *
 * A number is marked in its own sentence, after it: `40 clerks (FB-12)` is given by that feedback item, `(THM-3)` by the
 * theme itself (its title, description or brief), and `about 300 orders a day (guess)` is a guess. A mark counts for
 * every number of its sentence that has none before it. A number without a mark, or one that the text it names does not
 * have, is a problem, and the tool that takes the draft refuses it: no number gets in that looks known and is not.
 *
 * Not numbers here: a key (`FB-12`, `NEX-4`), a number inside a word (`B2B`, `Q4`), the number of a list line (`2. …`).
 * Numbers written as words ("forty") are not found.
 */

import { OF_A_WORD } from './word-edges.ts';

export const CASE_GUESS_MARK = '(guess)';

export type CaseNumberProblemKind = 'unmarked' | 'not_in_source' | 'unknown_source';

export interface CaseNumberProblem {
  kind: CaseNumberProblemKind;
  /** The number as the text has it. */
  number: string;
  /** What the mark names, for `not_in_source` and `unknown_source`. */
  source: string | null;
}

/** `1 200`, `1,200.50`, `1.200,50`, `40`, `0.5`; digits of any script. Groups of three may be split by a space. */
const NUMBER = /\p{Nd}{1,3}(?:[ \u00a0\u202f'’]\p{Nd}{3})+(?:[.,]\p{Nd}+)?(?!\p{Nd})|\p{Nd}+(?:[.,]\p{Nd}+)*/gu;
const MARK = /\(\s*(guess|(?:FB|THM)-\p{Nd}+(?:\s*,\s*(?:FB|THM)-\p{Nd}+)*)\s*\)/giu;
const KEY = new RegExp(String.raw`(?<!${OF_A_WORD}|_)\p{Lu}[\p{Lu}\p{Nd}]*-\p{Nd}+(?!${OF_A_WORD}|_)`, 'gu');
/** The end of a sentence: a line break, or a full stop, question or exclamation mark before a space or the end. */
const SENTENCE_END = /\n|[.!?](?=\s|$)|[。！？]/gu;

interface Found {
  number: string;
  at: number;
}

/** The digits of any script as 0 to 9. */
function ascii(text: string): string {
  return text.replace(/\p{Nd}/gu, (d) => {
    const code = d.codePointAt(0)!;
    if (code < 128) return d;
    // the ten digits of a script stand in a row: count back to its zero
    let zero = code;
    while (zero > code - 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero--;
    return String((code - zero) % 10);
  });
}

function numbersIn(text: string): Found[] {
  const keys: Array<[number, number]> = [...text.matchAll(KEY)].map((m) => [m.index, m.index + m[0].length]);
  const out: Found[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const at = m.index;
    if (keys.some(([from, to]) => at >= from && at < to)) continue;
    const before = [...text.slice(Math.max(0, at - 2), at)].at(-1) ?? '';
    if (/[\p{L}_]/u.test(before)) continue;
    // the number of a list line
    const start = text.lastIndexOf('\n', at - 1) + 1;
    if (text.slice(start, at).trim() === '' && /^\p{Nd}{1,3}[.)]\s/u.test(text.slice(at))) continue;
    out.push({ number: m[0], at });
  }
  return out;
}

const trimZeros = (whole: string, decimals: string) => {
  const w = whole.replace(/^0+(?=\d)/, '');
  const d = decimals.replace(/(?<!0)0+$/, '');
  return d ? `${w}.${d}` : w;
};

/** What a written number may mean: `1.200` is one thousand two hundred to some and one point two to others. */
export function caseNumberReadings(number: string): string[] {
  const s = ascii(number).replace(/[ \u00a0\u202f'’]/g, '');
  const parts = s.split(/[.,]/);
  if (parts.length === 1) return [trimZeros(s, '')];
  const out = new Set<string>();
  const last = parts.at(-1)!;
  // every group after the first has three digits: they may all be thousands
  if (parts[0]!.length <= 3 && parts.slice(1).every((p) => p.length === 3)) out.add(trimZeros(parts.join(''), ''));
  // the last one may be the decimals, when what stands before it is one number
  if (parts.length === 2 || (parts[0]!.length <= 3 && parts.slice(1, -1).every((p) => p.length === 3))) out.add(trimZeros(parts.slice(0, -1).join(''), last));
  return out.size > 0 ? [...out] : parts.map((p) => trimZeros(p, ''));
}

/** Whether `text` has the number, however it writes it. */
export function textHasNumber(text: string, number: string): boolean {
  const wanted = new Set(caseNumberReadings(number));
  return numbersIn(text).some((n) => caseNumberReadings(n.number).some((r) => wanted.has(r)));
}

/** The numbers of a drafted text that no mark explains, or whose mark is wrong; `sources` holds the text of each key. */
export function checkCaseNumbers(text: string, sources: ReadonlyMap<string, string>): CaseNumberProblem[] {
  const marks = [...text.matchAll(MARK)].map((m) => ({ at: m.index, says: m[1]! }));
  const ends = [...text.matchAll(SENTENCE_END)].map((m) => m.index);
  const out: CaseNumberProblem[] = [];
  let [nextEnd, nextMark] = [0, 0];
  for (const { number, at } of numbersIn(text)) {
    // a stop inside or right after the number (`3.5`) is not the end of its sentence, but one after it (`40. Then`) is
    while (nextEnd < ends.length && ends[nextEnd]! < at + number.length) nextEnd++;
    while (nextMark < marks.length && marks[nextMark]!.at <= at) nextMark++;
    const mark = marks[nextMark];
    if (!mark || mark.at >= (ends[nextEnd] ?? text.length)) {
      out.push({ kind: 'unmarked', number, source: null });
      continue;
    }
    if (mark.says.toLowerCase() === 'guess') continue;
    const keys = ascii(mark.says.toUpperCase()).split(/(?:(?<!\s)\s+)?,\s*/);
    const unknown = keys.find((k) => !sources.has(k));
    if (unknown) out.push({ kind: 'unknown_source', number, source: unknown });
    else if (!keys.some((k) => textHasNumber(sources.get(k)!, number))) out.push({ kind: 'not_in_source', number, source: keys.join(', ') });
  }
  return out;
}

/** The keys a text's marks name (`FB-12`, `THM-3`), once each: the sources to read before the check. */
export function caseSourceKeys(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(MARK)) if (m[1]!.toLowerCase() !== 'guess') for (const k of ascii(m[1]!.toUpperCase()).split(/(?:(?<!\s)\s+)?,\s*/)) out.add(k);
  return [...out];
}

// ---- a whole draft ----

export interface CaseDraftNumber {
  amount: number;
  unit?: string | undefined;
  basis: 'given' | 'guess';
  from?: string | null | undefined;
}

/** What `update_feedback_theme` takes as a drafted case: texts, and numbers with where they come from. */
export interface CaseDraftInput {
  texts: ReadonlyArray<readonly [field: string, text: string]>;
  numbers: ReadonlyArray<readonly [field: string, value: CaseDraftNumber]>;
}

/** The key a number names, as the sources have it; null for a guess, which names none. */
export const caseNumberSource = (n: CaseDraftNumber): string | null => (n.basis === 'given' ? ascii((n.from ?? '').trim().toUpperCase()) : null);

/** Every key a draft names. */
export function caseDraftSourceKeys(draft: CaseDraftInput): string[] {
  return [...new Set([...draft.texts.flatMap(([, text]) => caseSourceKeys(text)), ...draft.numbers.flatMap(([, n]) => caseNumberSource(n) || [])])];
}

/** What a theme itself says, as a source: its own texts, and how many feedback items ask for it. */
export function caseThemeSource(theme: { title: string; description: string | null; brief: string | null; items: number }): string {
  return [theme.title, theme.description, theme.brief, `${theme.items} feedback items`].filter(Boolean).join('\n');
}

const PROBLEM_WORDS: Record<CaseNumberProblemKind, (p: CaseNumberProblem) => string> = {
  unmarked: (p) => `the number ${p.number} has no mark: put (FB-n) after it when that item says it, (THM-n) when the theme itself does, else (guess)`,
  not_in_source: (p) => `the text of ${p.source} does not have the number ${p.number}: name the item that says it, or mark it (guess)`,
  unknown_source: (p) => `${p.source || 'an empty `from`'} is not an item of this theme (or the theme itself): name one that says ${p.number}, or mark it (guess)`,
};

/** The first number of a draft that is neither in the source it names nor a guess, with words for whoever wrote it. */
export function checkCaseDraft(draft: CaseDraftInput, sources: ReadonlyMap<string, string>): { field: string; problem: CaseNumberProblem; message: string } | null {
  const found = (field: string, problem: CaseNumberProblem, message = PROBLEM_WORDS[problem.kind](problem)) => ({ field, problem, message: `${field}: ${message}.` });
  for (const [field, text] of draft.texts) {
    const problem = checkCaseNumbers(text, sources)[0];
    if (problem) return found(field, problem);
  }
  for (const [field, n] of draft.numbers) {
    const inUnit = numbersIn(n.unit ?? '')[0];
    if (inUnit) return found(`${field}.unit`, { kind: 'unmarked', number: inUnit.number, source: null }, `must be words only, without the number ${inUnit.number}`);
    const from = caseNumberSource(n);
    if (from === null) continue;
    const number = String(n.amount);
    const text = sources.get(from);
    if (text === undefined) return found(`${field}.from`, { kind: 'unknown_source', number, source: from });
    if (!textHasNumber(text, number)) return found(field, { kind: 'not_in_source', number, source: from });
  }
  return null;
}
