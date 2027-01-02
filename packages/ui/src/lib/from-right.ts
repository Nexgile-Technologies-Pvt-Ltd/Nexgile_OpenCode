/**
 * A name in Arabic or Hebrew inside a sentence of ours. A browser lays a number that follows such letters on their other side, because nobody
 * tells it where the name ends: "Anna pays <name> 12.50 EUR" stands on the page as "Anna pays 12.50 <name> EUR", and a name and an amount
 * change places. Two signs of Unicode that nobody sees hold the name together, and everything else stays where it was written.
 *
 * They are for the eyes only. What goes to the server, into a field, into a file or into the clipboard is the text itself (`plain-copy.ts`).
 */
const FROM_RIGHT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u

/** A name that is held together already, such as one in a sentence that stands in another sentence. A sentence that begins with it has one more sign before it (`sentenceInPlace`). */
export const HELD = /(\u200e?\u2068[^\n\u2068\u2069]*\u2069)/

/** The text, held together when it has such letters. Each line for itself: a line ends what its beginning held together. */
export const inItsPlace = (text: string): string => (FROM_RIGHT.test(text) && !HELD.test(text) ? text.replace(/[^\n]+/g, '\u2068$&\u2069') : text)
/** The signs of this module, in any text. */
export const SIGNS = /\u200e(?=\u2068)|[\u2068\u2069]/g
/** The text itself again, for what goes out of the page. */
export const outOfItsPlace = (text: string): string => text.replace(SIGNS, '')

/**
 * What stands right behind such a name and changes places with it: after signs alone a number, or another name that runs from the right. A word of ours between
 * them keeps both where they are. At the end of a sentence nobody knows what the page puts behind it.
 */
const CROWDED = new RegExp(`^[^\\p{L}\\p{N}]*(?:\\p{N}|${FROM_RIGHT.source}|$)`, 'u')
const LETTER = /\p{L}/u
const WORD = /[\p{L}\p{N}]/u

/**
 * A sentence that has its values already, as i18next gives it: each name in it that would change places with what stands behind it is held.
 *
 * Where a sentence begins with such a name, a third sign before it (U+200E) says that the sentence is ours and runs from the left: with `dir="auto"` a browser
 * takes the direction of the whole line from its first letter, and "<name>, 3 Jan 2027" would read "Jan 2027 3 ,<name>".
 */
export function sentenceInPlace(sentence: string, values: Iterable<unknown>): string {
  if (!FROM_RIGHT.test(sentence)) return sentence
  const names = new Set([...values].filter((value): value is string => typeof value === 'string' && FROM_RIGHT.test(value) && !HELD.test(value)))
  let all = sentence
  // the longest first: a name can stand within another one
  for (const name of [...names].sort((one, other) => other.length - one.length)) {
    const parts = all.split(HELD)
    for (let at = 0; at < parts.length; at += 2) {
      const pieces = parts[at]!.split(name)
      if (pieces.length === 1) continue
      let said = pieces[0]!
      pieces.slice(1).forEach((piece, index) => {
        // what is held already stands there like a sign: nothing behind it changes places with it
        const after = [piece, ...pieces.slice(index + 2).flatMap((next) => [name, next]), ...parts.slice(at + 1).map((part, next) => (next % 2 === 0 ? ' ' : part))].join('')
        const before = [...parts.slice(0, at), said].join('')
        const isFirst = !LETTER.test(before) && WORD.test(`${before}${after}`)
        said += `${isFirst && startsFromRight(name) ? `\u200e${inItsPlace(name)}` : CROWDED.test(after) ? inItsPlace(name) : name}${piece}`
      })
      parts[at] = said
    }
    all = parts.join('')
  }
  return startsWithHeld(all, values) ? all.replace('\u2068', '\u200e\u2068') : all
}

/**
 * Whether a sentence begins with a value that held its names itself before it came here ("<spec>: Requirements" of two names), and has words of its own around
 * it: it runs from the left like every other one.
 */
function startsWithHeld(sentence: string, values: Iterable<unknown>): boolean {
  const first = LETTER.exec(sentence)
  if (!first || !startsFromRight(sentence) || !/(?<!\u200e)\u2068[^\p{L}]*$/u.test(sentence.slice(0, first.index))) return false
  const value = [...values].find((one) => typeof one === 'string' && HELD.test(one) && sentence.includes(one))
  return typeof value === 'string' && WORD.test(sentence.replace(value, ''))
}

/** Whether the first letter of a text runs from the right. */
function startsFromRight(text: string): boolean {
  const first = LETTER.exec(text)
  return first !== null && FROM_RIGHT.test(String.fromCodePoint(text.codePointAt(first.index)!))
}
