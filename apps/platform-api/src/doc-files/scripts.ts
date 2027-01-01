/**
 * Which script a piece of text is in (SGN-3): a file names a font and a direction for each, so a document in German,
 * Arabic and Japanese is complete in one file. Signs that belong to no script (digits, spaces, punctuation) go with the
 * text before them, or with the first text after them.
 */
export type Script = 'latin' | 'east_asian' | 'right_to_left'

const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u
const EAST_ASIAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303f\uff00-\uffef]/u
const LETTER = /\p{L}/u
/** Nothing outside Latin's neighbourhood: the usual text, which needs no look at each character. */
const PLAIN = /^[\u0000-\u024f\u2010-\u2027\u2030-\u205e\u20ac]*$/

/** U+200E, a letter that nobody sees: it runs from the left, and what stands behind it too (`languages/in-place.ts`). */
const FROM_LEFT = '\u200e'

const scriptOf = (char: string): Script | null => (char === FROM_LEFT ? 'latin' : RIGHT_TO_LEFT.test(char) ? 'right_to_left' : EAST_ASIAN.test(char) ? 'east_asian' : LETTER.test(char) ? 'latin' : null)

/** The text cut where its script changes. */
export function scriptRuns(text: string): { script: Script; text: string }[] {
  if (PLAIN.test(text)) return text ? [{ script: 'latin', text }] : []
  const runs: { script: Script | null; text: string }[] = []
  for (const char of text) {
    const script = scriptOf(char)
    const last = runs[runs.length - 1]
    if (last && (script === null || last.script === null || last.script === script)) {
      last.text += char
      last.script ??= script
    } else runs.push({ script, text: char })
  }
  return runs.map((run) => ({ script: run.script ?? 'latin', text: run.text }))
}

/** Whether a paragraph is written from right to left: its first letter decides, as in a browser (`dir="auto"`), and what is set apart has no say. */
export function isRightToLeft(text: string): boolean {
  if (PLAIN.test(text)) return false
  let depth = 0
  for (const char of text) {
    if (char >= '\u2066' && char <= '\u2068') depth++
    else if (char === '\u2069') depth = Math.max(0, depth - 1)
    else if (depth === 0 && char === FROM_LEFT) return false
    else if (depth === 0 && LETTER.test(char)) return RIGHT_TO_LEFT.test(char)
  }
  return false
}

/**
 * Words of a person as they go into a sentence of ours. A name that is written from right to left is set apart from the words around it (Unicode's
 * first-strong isolate), which else change places with its brackets and numbers. A sign with which somebody turns the direction of a text goes.
 */
export const apart = (words: string): string =>
  words
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .split('\n')
    .map((line) => (RIGHT_TO_LEFT.test(line) ? `\u2068${line}\u2069` : line))
    .join('\n')

/** The language East Asian text is most likely in: kana is Japanese, hangul Korean, and Han characters alone are read as Chinese. */
export function eastAsianLanguage(text: string): 'ja' | 'ko' | 'zh' | null {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja'
  if (/\p{Script=Hangul}/u.test(text)) return 'ko'
  return /\p{Script=Han}/u.test(text) ? 'zh' : null
}
