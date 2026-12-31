/**
 * The text of a file, piece by piece, for one that is too large to have its text in the memory as a whole (STP-7): a table of 100 MB would take three times as much. A file up to
 * `WHOLE_BYTES` is read as `encoding.ts` reads it. Of a larger one, a part of the size that nobody can read alone says how the rest is written.
 */
import { type FileBytes, partOf, tidier, wholeOf } from './bytes.ts'
import { decodeText, inDos, sampleEncoding, withLineFeeds } from './encoding.ts'

/** Files up to this size are read as a whole. */
export const WHOLE_BYTES = 8 * 1024 * 1024
/** So much is decoded at once. */
const PIECE_BYTES = 1024 * 1024
/** Of a large file, so much is looked at to find out how it is written. */
const SAMPLE_BYTES = 4 * 1024 * 1024
/** A larger one is a file that lies somewhere else and comes over a line. Nobody goes through all of it only to find out how it is written. */
const LOOKED_THROUGH_BYTES = 128 * 1024 * 1024

export interface TextInPieces {
  /** The name of the encoding, when nothing but the bytes themselves told it. */
  guessed: string | null
  /** From the beginning, each time. An end of a line can stand in two of them. */
  pieces(): Iterable<string>
}

/** `isPage`: a web page, which may name its encoding. Throws for a file that is no text. `whole`: for a test. */
export function openText(file: FileBytes, { isPage = false, whole = WHOLE_BYTES }: { isPage?: boolean; whole?: number } = {}): TextInPieces {
  if (file.length <= whole) {
    const { text, guessed } = decodeText(wholeOf(file), { isPage })
    return { guessed, pieces: () => [text] }
  }
  const { encoding, guessed, text } = encodingOf(file, isPage)
  const isOldMac = !text.includes('\n') && text.includes('\r')
  return {
    guessed,
    *pieces() {
      for (const piece of decoded(file, encoding)) yield isOldMac ? withLineFeeds(piece) : piece
    },
  }
}

/** How a large file is written, and the beginning of its text, or of what is not plain in it. */
function encodingOf(file: FileBytes, isPage: boolean): ReturnType<typeof sampleEncoding> {
  const head = sampleEncoding(file.subarray(0, SAMPLE_BYTES), isPage)
  if (head.encoding !== 'utf-8' || head.guessed !== null) return head
  // so far it is valid UTF-8, and mostly plain letters only
  const isLookedThrough = file.length <= LOOKED_THROUGH_BYTES
  const odd = firstOdd(isLookedThrough ? file : partOf(file, 0, 2 * SAMPLE_BYTES))
  if (odd === null) return isLookedThrough ? head : { ...head, guessed: 'UTF-8' }
  const from = lineBegin(file, Math.max(0, odd - PIECE_BYTES))
  const found = sampleEncoding(file.subarray(from, from + SAMPLE_BYTES), false)
  return { ...found, text: head.text, ...(found.guessed === null && { guessed: 'UTF-8' }) }
}

/** Where a piece begins that is no valid UTF-8. A last character that is not whole does not count. */
function firstOdd(file: FileBytes): number | null {
  const strict = new TextDecoder('utf-8', { fatal: true })
  for (let at = 0; at < file.length; at += PIECE_BYTES) {
    try {
      strict.decode(file.subarray(at, at + PIECE_BYTES), { stream: true })
    } catch {
      return at
    }
  }
  return null
}

/** The first line that begins behind this place, so that no character is cut. */
function lineBegin(file: FileBytes, from: number): number {
  if (from === 0) return 0
  const end = file.subarray(from, from + PIECE_BYTES).findIndex((byte) => byte === 0x0a || byte === 0x0d)
  return end < 0 ? from : from + end + 1
}

function* decoded(file: FileBytes, encoding: string): Generator<string> {
  // in code page 850 one byte is one character
  const decoder = encoding === 'cp850' ? null : new TextDecoder(encoding as ConstructorParameters<typeof TextDecoder>[0])
  const tidy = tidier()
  for (let at = 0; at < file.length; at += PIECE_BYTES) {
    const bytes = file.subarray(at, at + PIECE_BYTES)
    yield decoder ? decoder.decode(bytes, { stream: true }) : inDos(bytes)
    tidy(bytes.length)
  }
  const rest = decoder?.decode() ?? ''
  if (rest !== '') yield rest
}

/** The lines of a text that comes in pieces, whatever ends them. */
export function* linesIn(pieces: Iterable<string>): Generator<string> {
  /** The line that has not ended yet. */
  let open: string[] = []
  /** The sign behind a last `\r` tells whether both are one end. */
  let held = ''
  for (const piece of pieces) {
    const text = held + piece
    held = text.endsWith('\r') ? '\r' : ''
    const [first, ...others] = text.slice(0, text.length - held.length).split(LINE_END)
    open.push(first!)
    if (others.length === 0) continue
    yield open.join('')
    open = [others.pop()!]
    yield* others
  }
  yield* `${open.join('')}${held}`.split(LINE_END)
}
const LINE_END = /\r\n|\r|\n/

/** Its beginning, with at least so many characters if it has them. */
export function beginningOf(pieces: Iterable<string>, characters: number): string {
  const taken: string[] = []
  let length = 0
  for (const piece of pieces) {
    taken.push(piece)
    length += piece.length
    if (length >= characters) break
  }
  return taken.join('')
}
