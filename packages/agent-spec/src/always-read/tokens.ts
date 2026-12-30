/**
 * About how many tokens a text has. Each maker of models counts in its own way, and nobody wants to load a dictionary of a megabyte for a number
 * on a page. So the parts of the text are counted: a word is nearly always one token, a long one more, and in most other languages more than in
 * English, because the makers learned their tokens from English texts first.
 *
 * The weights were fitted to a common tokenizer (o200k), on our own guides and pages in English and in German. On 853 other pieces of them with 2,500
 * characters each, the number was wrong by 1.3 % in the middle and by less than 5 % for 95 of 100. A model of another maker counts in another way:
 * German has about 15 % more tokens in an older tokenizer.
 */
const PART = /(\p{L}[\p{L}\p{M}]*)|(\p{N}+)|([^\s\p{L}\p{N}]+)|((?<!\s)\s*\n\s*)|([ \t]{2,})/gu
/** Words that nearly every English text has. */
const ENGLISH = /^(?:the|and|of|to|is|a|in|that|it|for|not|has|what)$/

/** For a word, for each letter after the fifth, and what a letter after the ninth counts beside that. */
const WORD = { english: [0.991, 0.029, 0.161], other: [0.994, 0.156, -0.056] } as const
/** Signs in a row, such as `**`: for the first one, and for each further one. */
const SIGNS = [0.832, 0.27] as const
const DIGITS = 1.584
const LINE = 0.969
const SPACES = 0.615
/** Writing without spaces between the words. */
const EACH_SIGN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}\p{Script=Myanmar}]/gu
const OF_SIGN = 0.85
/** A word in another alphabet, such as Greek, Arabic or Cyrillic, has more tokens than one in ours. */
const OTHER_ALPHABET = /[^\p{Script=Latin}\p{M}\p{N}]/u
const MORE = 1.3

export function aboutTokens(text: string): number {
  if (text.trim() === '') return 0
  const parts = [...text.matchAll(PART)]
  const words = parts.flatMap(([, word]) => (word === undefined ? [] : [word.toLowerCase()]))
  const [first, further, long] = words.filter((word) => ENGLISH.test(word)).length >= words.length * 0.08 ? WORD.english : WORD.other
  let tokens = 0
  for (const [, word, digits, signs, line] of parts) {
    if (word !== undefined) {
      const alone = word.match(EACH_SIGN)?.length ?? 0
      const letters = [...word].length - alone
      const all = letters === 0 ? 0 : first + further * Math.max(0, letters - 5) + long * Math.max(0, letters - 9)
      tokens += OF_SIGN * alone + (alone === 0 && OTHER_ALPHABET.test(word) ? MORE : 1) * all
    } else if (digits !== undefined) tokens += DIGITS * Math.ceil(digits.length / 3)
    else if (signs !== undefined) tokens += SIGNS[0] + SIGNS[1] * ([...signs].length - 1)
    else tokens += line === undefined ? SPACES : LINE
  }
  return Math.max(1, Math.round(tokens))
}
