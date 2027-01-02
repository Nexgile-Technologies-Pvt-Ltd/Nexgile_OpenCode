/** Which texts of a case somebody reads, and the pieces in which a model gets them. */

/** More than this a person does not read before they decide, and a model takes a minute for it. */
export const MOST_LETTERS = 20_000
/** So much goes to the model at once. Several such parts are asked at the same time. */
export const AT_ONCE_LETTERS = 2_500
/** A paragraph that is longer stands beside its translation like a wall, and nobody finds a sentence again. */
const LONGEST_PIECE = 1_200

/** Languages that write no space between two words. */
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]{2}/u

/** Whether somebody has written it in a language: a number, a code, an address, a single word and what a program has written are none. */
export function isInWords(text: string): boolean {
  if (WITHOUT_SPACES.test(text)) return true
  if (/^\s*[{[<]/.test(text)) return false
  let words = 0
  for (const [word] of text.matchAll(/\S+/g)) if (/\p{L}{2}/u.test(word.slice(0, 50)) && !/@|:\/\//.test(word) && ++words === 2) return true
  return false
}

/** All texts in a value, each once, in their order. The names of its fields are not among them. */
export function textsIn(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === 'string') {
    if (isInWords(value)) found.add(value)
  } else if (Array.isArray(value)) for (const one of value) textsIn(one, found)
  else if (typeof value === 'object' && value !== null && !(value instanceof Date)) for (const one of Object.values(value)) textsIn(one, found)
  return found
}

/**
 * The paragraphs of a text, in their order and with nothing lost but the empty lines between them. A long one is cut behind a line, behind a sentence, or where
 * there is nothing of both behind a word.
 */
export function piecesOf(text: string): string[] {
  const paragraphs: string[][] = [[]]
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') paragraphs.push([])
    else paragraphs.at(-1)!.push(line)
  }
  return paragraphs.flatMap((lines) => cut(lines.join('\n'))).map((piece) => piece.trim()).filter((piece) => piece !== '')
}

function cut(piece: string): string[] {
  const pieces: string[] = []
  let rest = piece
  while (rest.length > LONGEST_PIECE) {
    const head = rest.slice(0, LONGEST_PIECE)
    const ends = [/^[\s\S]*\n/, /^[\s\S]*[.!?…](?=\s)|^[\s\S]*[。！？।]/u, /^[\s\S]*\s/].map((end) => end.exec(head)?.[0].length ?? 0)
    // behind the first half, so that no piece has only two words
    const at = ends.find((end) => end > LONGEST_PIECE / 2) ?? (/[\ud800-\udbff]$/.test(head) ? LONGEST_PIECE - 1 : LONGEST_PIECE)
    pieces.push(rest.slice(0, at))
    rest = rest.slice(at)
  }
  return [...pieces, rest]
}

/** In groups of `most` letters at the most. A piece is never longer than that. */
export function inGroups<T extends { text: string }>(pieces: readonly T[], most = AT_ONCE_LETTERS): T[][] {
  const groups: T[][] = []
  let size = Infinity
  for (const piece of pieces) {
    if (size + piece.text.length > most) {
      groups.push([])
      size = 0
    }
    groups.at(-1)!.push(piece)
    size += piece.text.length
  }
  return groups
}
