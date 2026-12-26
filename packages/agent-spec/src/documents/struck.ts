/**
 * Words with a line through them. Everybody who opens the document sees that they do not hold any more, so an agent has to know it too: they
 * come as `[struck out: within 60 days]`. Until a text is cut into its parts they stand between two signs, so that each part says for itself
 * what is struck out in it.
 */

/** Signs without a meaning of their own, which stand in the text of a reader only. */
const [BEGIN, END] = ['\uE000', '\uE001']
const MARK = '[struck out: '

export const struck = (text: string): string => BEGIN + text + END

/**
 * The words of a document, in which these signs mean nothing: some fonts have a picture at their place. The sign 0 and half of a sign stand
 * as one that cannot be read. No text goes to `struck` or to `Blocks` before.
 */
export const plainWords = (text: string): string => text.replace(/[\uE000\uE001]/g, '').replaceAll('\0', '\uFFFD').toWellFormed()

/** How many characters a text has when its signs are written out. */
export const writtenLength = (text: string): number => text.length + (text.split(BEGIN).length - 1) * (MARK.length - 1)

/** The pieces of one text that was cut, each with its own signs. */
export function eachStruck(pieces: readonly string[]): string[] {
  let isOpen = false
  return pieces.map((piece) => {
    const before = isOpen ? BEGIN : ''
    const [last, end] = [piece.lastIndexOf(BEGIN), piece.lastIndexOf(END)]
    if (last !== end) isOpen = last > end
    return `${before}${piece}${isOpen ? END : ''}`
  })
}

/** The text as an agent reads it. No pattern here looks for an end that may not be there: with many beginnings, that takes hours. */
export function written(text: string): string {
  if (!/[\uE000\uE001]/.test(text)) return text
  return plainWords(text
    .replace(/\uE001(\s*)\uE000/g, '$1')
    .replace(/\uE000([^\uE000\uE001]*)\uE001/g, (_, inside: string) => {
      const words = inside.trim()
      if (words === '') return inside
      const from = inside.indexOf(words)
      return `${inside.slice(0, from)}${MARK}${inBrackets(words)}]${inside.slice(from + words.length)}`
    }))
    .replace(/ {2,}/g, ' ').replace(/ ?\n ?/g, '\n').trim()
}

/** The mark ends where its own bracket ends. */
function inBrackets(words: string): string {
  let depth = 0
  for (const sign of words) {
    if (sign === '[') depth++
    else if (sign === ']' && --depth < 0) break
  }
  return depth === 0 ? words : words.replaceAll('[', '(').replaceAll(']', ')')
}

/** A text of an agent without what is struck out in it. */
export function withoutStruck(text: string): string {
  let kept = ''
  let at = 0
  for (let from = text.indexOf(MARK); from >= 0; from = text.indexOf(MARK, at)) {
    kept += text.slice(at, from)
    let depth = 0
    for (at = from; at < text.length; at++) {
      if (text[at] === '[') depth++
      else if (text[at] === ']' && --depth === 0) break
    }
    at++
  }
  return kept + text.slice(at)
}
