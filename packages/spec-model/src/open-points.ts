/**
 * REG-1: which passage of a text a quote stands for, so that the same contradiction is proposed once however much of the
 * two passages an agent copies the second time.
 *
 * A passage is the sentences (list items, table rows) that the quoted words touch. Two quotes of one source are of the
 * same passage when they touch a sentence in common; a sentence that was changed is another one, also when only its
 * number changed. Pure and browser-safe.
 */
import type { QuotePassage } from './quote-find.ts';
import { sentencePieces } from './quote-pieces.ts';

/** Signs two quotes have in common at their ends before they count as touching. */
const OVERLAP = 8;
/** Pieces of the text after the one a quote starts in, in which it may end. */
const PASSAGES_READ = 3;

/** A sentence as two are compared: its letters and digits, with a mark between two numbers, and what compares amounts. */
export const sentenceKey = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?<=\p{N})[^\p{L}\p{N}]+(?=\p{N})/gu, '\u0001')
    .replace(/[^\p{L}\p{M}\p{N}\u0001<>≤≥%]/gu, '');

/** Whether the end of `a` is the start of `b`, by at least `OVERLAP` signs. */
function runsInto(a: string, b: string): boolean {
  for (let n = Math.min(a.length, b.length) - 1; n >= OVERLAP; n--) if (a.endsWith(b.slice(0, n))) return true;
  return false;
}

/**
 * The sentences that `words` touch, each as `sentenceKey` writes it. `passages`: the text they stand in, from the piece
 * they start in on (`FoundQuote.passage`); without it (what a person said) the sentences of the words themselves.
 */
export function sentencesTouched(words: string, passages: readonly QuotePassage[] = []): string[] {
  const quote = sentenceKey(words);
  const out = new Set<string>();
  for (const passage of passages.slice(0, PASSAGES_READ)) {
    for (const piece of sentencePieces(passage.text)) {
      const sentence = sentenceKey(piece);
      if (sentence && (sentence.includes(quote) || quote.includes(sentence) || runsInto(sentence, quote) || runsInto(quote, sentence))) out.add(sentence);
    }
  }
  if (out.size === 0) for (const piece of sentencePieces(words)) if (sentenceKey(piece)) out.add(sentenceKey(piece));
  return [...out];
}

/** What a side of a point stands on: the thing it names, and the sentences of it (hashed or not, the same way). */
export interface Passage {
  source: string;
  sentences: readonly string[];
}

const same = (a: Passage, b: Passage) => a.source === b.source && a.sentences.some((s) => b.sentences.includes(s));

/** Whether two points are about the same passages: every side of the one with fewer sides has its own side in the other. */
export function samePassages(a: readonly Passage[], b: readonly Passage[]): boolean {
  const [few, many] = a.length <= b.length ? [a, b] : [b, a];
  if (few.length === 0) return false;
  const free = [...many];
  return few.every((side) => {
    const at = free.findIndex((other) => same(side, other));
    if (at < 0) return false;
    free.splice(at, 1);
    return true;
  });
}
