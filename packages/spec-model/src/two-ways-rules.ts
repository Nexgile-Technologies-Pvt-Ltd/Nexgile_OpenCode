/**
 * What an agent that writes is told of a day or an amount that can be two (#2547, docs/specs/checks.md#days-and-amounts-that-can-be-two): it asks,
 * with both readings, and never chooses. The checks find such a value on a page (`two-ways.ts`), but once an agent has written "3 April 2027" for the
 * "03/04/2027" of a letter the page is clear, and nobody sees that a program has chosen.
 *
 * Words only: the reader of such values (`two-ways.ts`) knows the languages and is too much for a page that only builds a prompt.
 */
const WHAT =
  'A day or an amount in figures can be two in an English text: "03/04/2027" is 3 April 2027 or 4 March 2027, "1.500 EUR" is one thousand five hundred or one and a half. In a text of another language, such as German or French, the language settles it. In an English one only another place of the same source does: a day that can only be one, such as "31/03/2027", an amount that can only be one, such as "12,50", or a line that says how it writes them. Where none does, never choose: not by who wrote it or where, not by what is usual or likely, and not for now.';

const BOTH = 'write both, in words that can only be one, such as "3 April 2027 or 4 March 2027"';

/** How an agent asks: the means that it has at the place where it writes. */
const ASK = {
  flag: `Where a page needs it, ${BOTH}, and give a flag of the kind unclear there, with those words as its \`quote\` and an answer for each of the two. This is the one case in which a criterion says two things.`,
  comment: `Where a page needs it, ${BOTH}, and start a comment_on_document thread there that asks which of the two is meant. In an answer, name both.`,
  question:
    'It is no assumption either: leave the criterion that needs it out of the document, and ask which of the two is meant in the block for questions, with two answers, each the whole criterion with one of the two in words that can only be one ("3 April 2027"), and without `recommended`.',
  guess: `It is no assumption either: where the document needs it, ${BOTH}, and name the place in the block for guesses, with the question which of the two is meant as its text.`,
  text: `It is no assumption either: where the document needs it, ${BOTH}, and say beside it that this is open and which words of which source it is from.`,
  open: `Where a page needs it, ${BOTH}, and ask in a line under **Open** which of the two is meant.`,
  tell: 'Say both in your answer, with the exact words and where they stand.',
} as const;

export type TwoWaysAsk = keyof typeof ASK;

export const twoWaysRules = (ask: TwoWaysAsk): string => `${WHAT} ${ASK[ask]}`;

/** At most so many of them are named one by one; the rule holds for the rest. */
export const TWO_WAYS_NAMED = 20;

/** In front of a page of a file, for whoever reads it with a tool. Null for none. */
export function twoWaysFound(values: ReadonlyArray<{ written: string; readings: readonly string[] }>): string | null {
  const named = [...new Set(values.map(({ written, readings }) => `${written} (${readings.join(' or ')})`))];
  if (named.length === 0) return null;
  const more = named.length > TWO_WAYS_NAMED ? `, and ${named.length - TWO_WAYS_NAMED} more` : '';
  return `_Can be read in two ways, and nothing in this file says which is meant: ${named.slice(0, TWO_WAYS_NAMED).join(', ')}${more}. Never choose one: where you write it, write both and ask a person._`;
}
