/**
 * From bytes to text and back, so that a file that only changes in one place keeps everything else: its byte order mark, its line ends,
 * and whether it ends with an empty line.
 */
import { PACKAGE_LIMITS, type PartName } from '../schema/index.ts'

export interface TextFile {
  /** With "\n" as the only line end, and without a byte order mark. */
  text: string
  mark: boolean
  /** The line ends of the file as it was: all the same, or one for each line. */
  ends: '\n' | '\r\n' | ('\n' | '\r\n')[]
}

const MARK = '\uFEFF'
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const encoder = new TextEncoder()

/** Why a file of so many bytes cannot be taken. */
export const tooLarge = (bytes: number, part?: PartName): string =>
  `A file has at most ${PACKAGE_LIMITS.fileBytes} bytes (1 MB). This one has ${bytes}.${part === 'templates' ? ' The pictures in it are what makes it large: Word, Excel and PowerPoint make them smaller with "Compress Pictures".' : ''}`

export function decode(bytes: Uint8Array): { ok: true; file: TextFile } | { ok: false; code: 'too_large' | 'wrong_value'; message: string } {
  if (bytes.byteLength > PACKAGE_LIMITS.fileBytes) return { ok: false, code: 'too_large', message: tooLarge(bytes.byteLength) }
  // without its mark it has a zero beside each letter of our alphabet
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes.byteLength > 3 && ((bytes[0] === 0 && bytes[2] === 0) || (bytes[1] === 0 && bytes[3] === 0)))) return { ok: false, code: 'wrong_value', message: 'This file is saved as UTF-16. Save it as UTF-8.' }
  let raw: string
  try {
    raw = decoder.decode(bytes)
  } catch {
    return { ok: false, code: 'wrong_value', message: 'This file is not saved as UTF-8. Save it again as UTF-8.' }
  }
  const mark = raw.startsWith(MARK)
  if (mark) raw = raw.slice(1)
  if (!raw.includes('\r\n')) return { ok: true, file: { text: raw, mark, ends: '\n' } }
  const ends = [...raw.matchAll(/\r?\n/g)].map(([end]) => end as '\n' | '\r\n')
  return { ok: true, file: { text: raw.replaceAll('\r\n', '\n'), mark, ends: ends.every((end) => end === '\r\n') ? '\r\n' : ends } }
}

/** Turns the place of a character into its line and its column, both from 1. The column counts characters as a person does. */
export function placesOf(text: string): (offset: number) => { line: number; column: number } {
  const starts = [0]
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
  // a file can be one line of 1 MB with thousands of mistakes, so nothing is counted from the beginning of the line
  const pairs = Array.from(text.matchAll(/[\ud800-\udbff][\udc00-\udfff]/g), ({ index }) => index + 2)
  return (offset) => {
    const line = upTo(starts, offset) - 1
    return { line: line + 1, column: offset - starts[line]! - (upTo(pairs, offset) - upTo(pairs, starts[line]!)) + 1 }
  }
}

/** How many of these numbers, from the smallest on, are not larger than `most`. */
function upTo(numbers: readonly number[], most: number): number {
  let [from, to] = [0, numbers.length]
  while (from < to) {
    const middle = (from + to) >> 1
    if (numbers[middle]! <= most) from = middle + 1
    else to = middle
  }
  return from
}

/** The bytes of a changed text, with the line ends that `before` has. */
export function encode(text: string, before?: TextFile): Uint8Array {
  const mark = before?.mark ? MARK : ''
  if (!before || before.ends === '\n') return encoder.encode(mark + text)
  if (before.ends === '\r\n') return encoder.encode(mark + text.replaceAll('\n', '\r\n'))
  return encoder.encode(mark + withMixedEnds(text, before.text, before.ends))
}

/** A file with both kinds of line ends: each line that was there keeps its own, a new one gets that of the line above it. */
function withMixedEnds(text: string, before: string, ends: ('\n' | '\r\n')[]): string {
  const old = before.split('\n')
  const lines = text.split('\n')
  let head = 0
  while (head < old.length && head < lines.length && old[head] === lines[head]) head++
  let tail = 0
  while (tail < old.length - head && tail < lines.length - head && old[old.length - 1 - tail] === lines[lines.length - 1 - tail]) tail++
  let written = ''
  let last: '\n' | '\r\n' = ends[Math.max(0, head - 1)] ?? '\n'
  // Between the parts that did not change, a line with the same text takes the end that it had.
  const middle = new Map(old.slice(head, old.length - tail).map((line, index) => [line, ends[head + index]] as const))
  lines.forEach((line, index) => {
    written += line
    if (index === lines.length - 1) return
    if (index < head) last = ends[index]!
    else if (index >= lines.length - tail) last = ends[old.length - (lines.length - index)] ?? last
    else last = (lines.length === old.length ? ends[index] : middle.get(line)) ?? last
    written += last
  })
  return written
}
