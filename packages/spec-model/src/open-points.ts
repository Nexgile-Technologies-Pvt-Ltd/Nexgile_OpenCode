/**
 * REG-1: which passage of a text a quote stands for, so that the same contradiction is proposed once however much of the
 * two passages an agent copies the second time.
 *
 * A passage is the sentences (list items, table rows) that the quoted words touch. Two quotes of one source are of the
 * same passage when they touch a sentence in common; a sentence that was changed is another one, also when only its
 * number changed.
 *
 * REG-4: and which question of a chat an assumption asks that the agent proposed in fewer words. Pure and browser-safe.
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

/** How much of a title's words a question must have to be the same, and how many of them at the least. */
const SAME_QUESTION = { share: 0.7, words: 3 } as const;

/** The words of a text that say something: without "a", "of" and "in", but with the short words of scripts whose words are short. */
const wordsOf = (text: string): Set<string> =>
  new Set(
    [...new Intl.Segmenter('en', { granularity: 'word' }).segment(text.normalize('NFKC').toLowerCase())]
      .filter((part) => part.isWordLike && (part.segment.length > 2 || /\P{Script=Latin}/u.test(part.segment)))
      .map((part) => part.segment),
  );

/** "insert" and "inserts" are one word here. */
const sameWord = (a: string, b: string): boolean =>
  a === b || (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)));

/**
 * REG-4: which of these questions of a chat asks what one of these points asks in fewer words. The agent shortens the
 * questions of its cards when it proposes them as assumptions, because "Is that intended?" says little as a title. Each
 * question and each point at most once, the likest first. Only for points that the agent proposed in the same chat.
 */
export function questionsInFewerWords<T extends { title: string }>(questions: readonly string[], points: readonly T[]): Map<string, T> {
  const asked = questions.map((question) => ({ question, words: [...wordsOf(question)] }));
  const pairs = points.flatMap((point) => {
    const words = [...wordsOf(point.title)];
    return asked.flatMap(({ question, words: there }) => {
      const same = words.filter((word) => there.some((other) => sameWord(word, other))).length;
      return same >= SAME_QUESTION.words && same / words.length >= SAME_QUESTION.share ? [{ question, point, share: same / words.length }] : [];
    });
  });
  const out = new Map<string, T>();
  const taken = new Set<T>();
  for (const { question, point } of pairs.sort((a, b) => b.share - a.share)) {
    if (out.has(question) || taken.has(point)) continue;
    out.set(question, point);
    taken.add(point);
  }
  return out;
}
