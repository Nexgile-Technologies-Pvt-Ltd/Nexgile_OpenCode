/**
 * A word in other letters than the rest of the text: "Bitte senden Sie uns die 订单号." Models slip into another language for one word, most of all those that
 * have learned mainly from texts in it. Whoever reads the letter does not know what it says.
 */
import type { Stretch } from '../claims/sentences.ts'

const SCRIPTS = { zh: /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u, ko: /\p{sc=Hangul}/u, ru: /\p{sc=Cyrillic}/u, ar: /\p{sc=Arabic}/u, he: /\p{sc=Hebrew}/u, el: /\p{sc=Greek}/u, th: /\p{sc=Thai}/u, hi: /\p{sc=Devanagari}/u, la: /\p{sc=Latin}/u } as const
type Script = keyof typeof SCRIPTS
const scriptOf = (sign: string): Script | null => (Object.keys(SCRIPTS) as Script[]).find((script) => SCRIPTS[script].test(sign)) ?? null

export interface StrayLetters extends Stretch {
  written: string
  /** A language that is written so, for the name of its letters: `zh`, `ru`. */
  letters: string
}

/** More of it is a text in two languages, and no slip. */
const MOST_SHARE = 0.3
/** One sign can be a unit or a formula: Ω, α. */
const LEAST = { zh: 1, ko: 1, th: 2, ru: 3, ar: 3, he: 3, el: 3, hi: 3, la: Infinity } as const satisfies Record<Script, number>
/** Somebody has put it there on purpose: in quotes, in brackets, or as the whole of a line or a cell. */
const MEANT_BEFORE = /["'“”„‚‘«»「『(（[*_|:=–—-][ \t]*$|(?:^|\n)[ \t>*#•\d.)-]*$/u
const MEANT_BEHIND = /^[ \t]*["'“”‘’«»」』)）\]*_]/u

/** `given`: all that the writer has read. What stands there is a name or a title, and it has not made it up. */
export function strayLettersIn(text: string, given: readonly string[]): StrayLetters[] {
  const counts = new Map<Script, number>()
  let all = 0
  for (const sign of text) {
    const script = /\p{L}/u.test(sign) ? scriptOf(sign) : null
    if (script === null) continue
    counts.set(script, (counts.get(script) ?? 0) + 1)
    all++
  }
  const [main] = [...counts].sort((a, b) => b[1] - a[1])
  // in a text in Japanese, Korean or Chinese a name in Latin letters is right, and one in Chinese signs in a Korean one too
  if (main === undefined || main[1] === all || main[0] === 'zh' || main[0] === 'ko') return []
  const found: StrayLetters[] = []
  for (const script of counts.keys()) {
    if (script === main[0] || script === 'la' || counts.get(script)! > all * MOST_SHARE) continue
    const signs = SCRIPTS[script].source
    for (const { 0: written, index: start } of text.matchAll(new RegExp(`${signs}(?:[\\p{M}’'ー-]*${signs})*`, 'gu'))) {
      const end = start + written.length
      if (written.length < LEAST[script] || (MEANT_BEFORE.test(text.slice(Math.max(0, start - 40), start)) && !/[\p{L}\p{N}][-–—][ \t]*$/u.test(text.slice(Math.max(0, start - 5), start))) || MEANT_BEHIND.test(text.slice(end, end + 5))) continue
      if (!given.some((one) => one.includes(written))) found.push({ start, end, written, letters: script })
    }
  }
  return found.sort((a, b) => a.start - b.start)
}
