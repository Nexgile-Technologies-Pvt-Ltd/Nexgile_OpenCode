/**
 * A document of ours as a file in a store that cuts it itself, and the way back (KNW-1): marks stand where our parts begin, and inside a long one, too,
 * so that whatever piece the store finds has one of them.
 */
import type { PartKey } from '../store/index.ts'

/** Tokens between two marks, as far as one can tell from the letters. A piece of the store has more than twice as many. */
const MARKED_EVERY = 200
const MARK = /\[#(\d{1,9})(\+?)\]/g
/** `[#7]` begins the part 7, and `[#7+]` stands inside it. */
function marked(number: number, text: string): string {
  const pieces: string[] = []
  let begun = 0
  let at = 0
  let tokens = 0
  let space = 0
  for (const sign of text) {
    at += sign.length
    if (/\s/.test(sign)) space = at
    // of Chinese and Japanese, each sign is about one
    tokens += sign > '\u2e80' ? 1 : 1 / 3
    if (tokens < MARKED_EVERY) continue
    // at the end of a word, where there is one
    const cut = space > begun + (at - begun) / 2 ? space : at
    pieces.push(text.slice(begun, cut))
    begun = cut
    tokens = 0
  }
  if (begun < text.length || pieces.length === 0) pieces.push(text.slice(begun))
  return pieces.map((one, n) => `[#${number}${n === 0 ? '' : '+'}] ${one}`).join('')
}

/** The last piece of a file can be a short one, with nothing but the end of a long part in it. */
const LONG_END = 300
const closed = (file: string, number: number): string => (file.length - file.lastIndexOf('[#') > LONG_END ? `${file} [#${number}+]` : file)

/** The parts of a document as files of the store: nearly always one. */
export function filesOf(title: string, parts: ReadonlyArray<{ number: number; text: string }>, longest: number): string[] {
  const files: string[] = []
  let now = ''
  let bytes = 0
  let last = 0
  for (const { number, text } of parts) {
    const next = `\n\n${marked(number, text)}`
    const size = Buffer.byteLength(next)
    if (now !== '' && bytes + size > longest) {
      files.push(closed(now, last))
      now = ''
    }
    if (now === '') [now, bytes] = [title, Buffer.byteLength(title)]
    now += next
    bytes += size
    last = number
  }
  if (now !== '') files.push(closed(now, last))
  return files
}

/** Which parts of ours stand in the pieces that a store has found. The nearest piece comes first. */
export function partsIn(pieces: ReadonlyArray<{ name: string; text: string }>): PartKey[] {
  const found = new Map<string, PartKey>()
  for (const { name, text } of pieces) {
    const document = name.slice(0, 36)
    const add = (number: number): void => {
      if (number > 0 && !found.has(`${document}#${number}`)) found.set(`${document}#${number}`, { document, number })
    }
    let isFirst = true
    for (const { 1: number, 2: inside, index } of text.matchAll(MARK)) {
      // before the first mark stands the end of the part before it
      if (isFirst && inside === '' && text.slice(0, index).trim() !== '') add(Number(number) - 1)
      add(Number(number))
      isFirst = false
    }
  }
  return [...found.values()]
}
