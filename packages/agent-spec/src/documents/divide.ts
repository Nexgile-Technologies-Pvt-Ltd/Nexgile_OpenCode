/** A text that is longer than one document may be becomes several, cut where a reader would cut it. */
import { PACKAGE_LIMITS } from '../schema/limits.ts'

/** The head of the file has a place in it, too. */
const HEAD_BYTES = 8 * 1024
const MOST = { characters: PACKAGE_LIMITS.documentBody, bytes: PACKAGE_LIMITS.fileBytes - HEAD_BYTES }

const HEADING = /^ {0,3}(#{1,6})[ \t]/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

interface Size {
  characters: number
  bytes: number
}
function sizeOf(text: string): Size {
  const size = { characters: 0, bytes: 0 }
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (code >= 0xd800 && code < 0xdc00 && at + 1 < text.length) at++
    size.characters++
    size.bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xd800 && code < 0xdc00 ? 4 : 3
  }
  return size
}
const fits = (a: Size, b: Size, most: Size): boolean => a.characters + b.characters <= most.characters && a.bytes + b.bytes <= most.bytes

/** The lines from one heading to the next. A line of code that begins with "#" is none. */
function chaptersOf(text: string): string[] {
  const chapters: string[] = []
  let from = 0
  let at = 0
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const mark = FENCE.exec(line)?.[1]
    if (mark !== undefined && (fence === null || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence === null ? mark : null
    else if (fence === null && HEADING.test(line) && at > from) {
      chapters.push(text.slice(from, at))
      from = at
    }
    at += line.length + 1
  }
  chapters.push(text.slice(from))
  return chapters
}

/** A chapter that is too long by itself: at empty lines, then at line ends, then after spaces, and in the end anywhere between two signs. */
function* smaller(text: string, most: Size): Generator<string> {
  for (const end of [/\n{2,}/g, /\n/g, /\s+/g]) {
    const pieces: string[] = []
    let from = 0
    for (const { 0: mark, index } of text.matchAll(end)) {
      pieces.push(text.slice(from, index + mark.length))
      from = index + mark.length
    }
    if (from < text.length) pieces.push(text.slice(from))
    if (pieces.length > 1) {
      for (const piece of pieces) {
        if (fits(sizeOf(piece), { characters: 0, bytes: 0 }, most)) yield piece
        else yield* smaller(piece, most)
      }
      return
    }
  }
  let piece = ''
  let size: Size = { characters: 0, bytes: 0 }
  for (const sign of text) {
    const own = sizeOf(sign)
    if (!fits(size, own, most)) {
      yield piece
      ;[piece, size] = ['', { characters: 0, bytes: 0 }]
    }
    piece += sign
    size = { characters: size.characters + own.characters, bytes: size.bytes + own.bytes }
  }
  if (piece !== '') yield piece
}

/** The text in as many parts as it needs, in their order. Nothing of it is lost: together they are the text again. */
export function divide(text: string, most: Size = MOST): string[] {
  const whole = sizeOf(text)
  if (fits(whole, { characters: 0, bytes: 0 }, most)) return [text]
  const parts: string[] = []
  let [part, size] = ['', { characters: 0, bytes: 0 }] as [string, Size]
  const add = (piece: string, own: Size) => {
    if (part !== '' && !fits(size, own, most)) {
      parts.push(part)
      ;[part, size] = ['', { characters: 0, bytes: 0 }]
    }
    part += piece
    size = { characters: size.characters + own.characters, bytes: size.bytes + own.bytes }
  }
  for (const chapter of chaptersOf(text)) {
    const own = sizeOf(chapter)
    if (fits(own, { characters: 0, bytes: 0 }, most)) add(chapter, own)
    else for (const piece of smaller(chapter, most)) add(piece, sizeOf(piece))
  }
  if (part !== '') parts.push(part)
  return parts
}
