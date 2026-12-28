/**
 * HLP-2: what one or two sentences ask for, by their words: something that is wrong, a small change, or something new, and the
 * page of the project that is about it already. The skill **Get started** ("A new change") tells the agent the same rules, and the
 * agent also understands what no word says. Where no agent can answer, these choose alone: whoever writes a page themselves gets
 * the kind that their sentence asks for.
 *
 * Pure and browser-safe.
 */
import { plainLetters } from './plain-letters.ts';

export const CHANGE_KINDS = ['feature', 'bug', 'small'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** Words that say that something is wrong now. `builtin/get-started.md` names each of them. */
export const BUG_WORDS = ['wrong', 'error', 'broken', 'bug', 'crash', 'fails', 'does not work', 'stopped working', 'no longer', 'since the update'] as const;
/** Words that say that a small thing of a page that is there changes. The skill names each of them too. */
export const SMALL_WORDS = ['rename', 'reword', 'typo', 'color', 'colour', 'the text of', 'the label', 'the order of', 'larger', 'smaller', 'hide'] as const;

/** `crash` is in "it crashes", and `error` in "errors", and not in "terror". */
const wordOf = (word: string): RegExp => new RegExp(String.raw`(?<![\p{L}\p{N}])${word.replaceAll(' ', String.raw`\s+`)}(?:s|es|ed|ing)?(?![\p{L}\p{N}])`, 'iu');
const BUG = BUG_WORDS.map(wordOf);
const SMALL = SMALL_WORDS.map(wordOf);
/** "doesn't work" is "does not work". */
const spelledOut = (text: string): string => text.replace(/n['’]t\b/giu, ' not').replace(/\bcan not\b/giu, 'cannot');

/** What the words of a text ask for. `feature` when no word says another: also in a language whose words are not here. */
export function changeKindOf(text: string): ChangeKind {
  const said = spelledOut(text);
  if (BUG.some((word) => word.test(said))) return 'bug';
  return SMALL.some((word) => word.test(said)) ? 'small' : 'feature';
}

/** Words that tell no page from another. */
const EMPTY_WORDS = new Set(['a', 'an', 'the', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'and', 'or', 'with', 'from', 'my', 'your', 'our', 'their', 'its', 'new', 'page']);

/** `baskets` and `basket` are one word, so are `returned` and `returns`, `rating` and `ratings`. */
function stemOf(word: string): string {
  const stem = word.replace(/ies$/u, 'y').replace(/(?<=\p{L}{3})e?s$/u, '').replace(/(?<=\p{L}{3})(?:ed|ing)$/u, '');
  return stem.length > 3 ? stem.replace(/e$/u, '') : stem;
}

/** The words of a text that carry its meaning, each once. Letters with and without a mark are the same. */
function meaningOf(text: string): Set<string> {
  // the vowels of Hindi are marks: only Latin letters lose theirs
  const plain = (word: string) => (/^[\p{Script=Latin}\p{M}\p{N}]+$/u.test(word) ? plainLetters(word) : word.toLowerCase());
  const words = (text.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map(plain);
  const said = words.filter((word) => !EMPTY_WORDS.has(word));
  return new Set((said.length > 0 ? said : words).map(stemOf));
}

/** Two names that people would take for the same page: `Saved basket`, `Saved baskets`, `The basket, saved`, `Saved baskt`. */
export function isNearlySameName(a: string, b: string): boolean {
  const [x, y] = [meaningOf(a), meaningOf(b)];
  if (x.size === 0 || x.size !== y.size) return false;
  const others = [...x].filter((word) => !y.has(word));
  if (others.length === 0) return true;
  if (others.length > 1) return false;
  const [left, right] = [others[0]!, [...y].find((word) => !x.has(word))!];
  return Math.min(left.length, right.length) >= 5 && isOneLetterOff(left, right);
}

/** One letter more, less, another, or two that changed places. */
function isOneLetterOff(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length - short.length > 1) return false;
  let at = 0;
  while (at < short.length && short[at] === long[at]) at++;
  if (long.length !== short.length) return short.slice(at) === long.slice(at + 1);
  return short.slice(at + 1) === long.slice(at + 1) || (short[at] === long[at + 1] && short[at + 1] === long[at] && short.slice(at + 2) === long.slice(at + 2));
}

/**
 * The page that a text is about, among those that are there: every word of its name stands in the text. The longest name wins, so
 * "Saved basket" before "Basket". A name of one word is too little to say so: "Basket" is in every sentence about a shop.
 */
export function pageAbout<T extends { title: string }>(text: string, pages: readonly T[]): T | null {
  const said = meaningOf(text);
  let found: T | null = null;
  let most = 1;
  for (const page of pages) {
    const words = meaningOf(page.title);
    if (words.size > most && [...words].every((word) => said.has(word))) [found, most] = [page, words.size];
  }
  return found ?? pages.find((page) => isNearlySameName(page.title, text)) ?? null;
}
