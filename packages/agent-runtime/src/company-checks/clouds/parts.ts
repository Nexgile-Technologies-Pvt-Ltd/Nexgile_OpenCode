/** The texts of one value as the parts that a service takes in one request: short ones together, and a long one cut, with an overlap. */

/** A piece of one of the texts, and where it stands in the part. */
export interface Piece {
  text: number
  /** Its first character in the text. */
  from: number
  /** Its first character in the part. */
  at: number
  length: number
}
export interface Part {
  text: string
  pieces: Piece[]
}
export interface Span {
  text: number
  start: number
  end: number
}

/** So much of the end of a part stands at the beginning of the next one too: what lies on the border is whole in one of the two. */
const OVERLAP = 500
/** So far back a cut goes to the end of a word. */
const WORD = 100

const isInCharacter = (text: string, at: number): boolean => /^[\uDC00-\uDFFF]/.test(text.slice(at, at + 1))
/** The last border between two words before `at`, or a place that divides no character. */
function borderBefore(text: string, at: number, back: number): number {
  for (let i = at; i > at - back; i--) if (/\s/.test(text.charAt(i - 1))) return i
  return isInCharacter(text, at) ? at - 1 : at
}

/** `longest`: in characters of JavaScript, which are never fewer than those that a service counts. */
export function partsOf(texts: readonly string[], longest: number): Part[] {
  const parts: Part[] = []
  let isFull = true
  // small numbers are for tests: a part always goes on behind the one before it
  const [overlap, back] = [Math.min(OVERLAP, longest >> 2), Math.min(WORD, longest >> 2)]
  const add = (text: number, from: number, piece: string): void => {
    if (isFull) parts.push({ text: '', pieces: [] })
    isFull = false
    const part = parts.at(-1)!
    const at = part.text === '' ? 0 : part.text.length + 1
    part.text += `${at === 0 ? '' : '\n'}${piece}`
    part.pieces.push({ text, from, at, length: piece.length })
  }
  for (const [index, text] of texts.entries()) {
    if (!/[\p{L}\p{N}]/u.test(text)) continue
    if (!isFull && parts.at(-1)!.text.length + 1 + text.length > longest) isFull = true
    let from = 0
    while (text.length - from > longest) {
      const end = borderBefore(text, from + longest, back)
      add(index, from, text.slice(from, end))
      isFull = true
      from = borderBefore(text, end - overlap, back)
    }
    add(index, from, text.slice(from))
  }
  return parts
}

/** A place in a part as places in the texts. More than one, when it goes over the end of a text. */
export function inTexts({ pieces }: Part, start: number, end: number): Span[] {
  return pieces.flatMap(({ text, from, at, length }) => {
    const [first, last] = [Math.max(start, at), Math.min(end, at + length)]
    return first < last ? [{ text, start: from + first - at, end: from + last - at }] : []
  })
}
