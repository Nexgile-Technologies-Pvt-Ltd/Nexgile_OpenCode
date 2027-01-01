/**
 * A saved email with large files on it (STP-7). They stand in it as lines of letters (base64), and a parser would hold them three times: as they came, as text and as bytes. So the
 * large ones are taken out before the parser reads the message, with a sign in their place, and one is read from the file when somebody asks for it.
 */
import { type FileBytes } from './bytes.ts'

/** So many bytes of such lines behind each other are a file. Nobody writes a letter as long. */
const LARGE = 1024 * 1024
const STEP = 1024 * 1024
const [CR, LF, EQUALS, DASH] = [13, 10, 61, 45]
/** In the message, as such a line; what it says is the sign with its number. */
const SIGN = 'large file taken out '

const VALUES = new Uint8Array(256).fill(255)
for (const [value, letter] of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].entries()) VALUES[letter.charCodeAt(0)] = value

interface TakenOut {
  from: number
  to: number
  /** What the parser finds in its place, and how that stands in the message. */
  sign: string
  line: string
}

export interface LightEmail {
  /** The message without its large files. */
  bytes: Uint8Array
  /** What the parser gave for an attached file, with the large file that belongs there. */
  restored(content: Uint8Array): Uint8Array
  /** Whether a sign stands in what the parser took for the text of the message. */
  isIn(text: string | null | undefined): boolean
}

/** Null: there is no large file on it. `mark`: what no sender can know, so that nobody writes a sign himself. */
export function withoutLargeFiles(bytes: FileBytes, mark: string = crypto.randomUUID()): LightEmail | null {
  if (bytes.length < LARGE) return null
  const runs = runsOfLetters(bytes).filter((run) => isAlone(bytes, run))
  if (runs.length === 0) return null
  const out = runs.map(({ from, to }, index): TakenOut => {
    const sign = `${SIGN}${mark} ${index}`.padEnd(72)
    return { from, to, sign, line: `${btoa(sign)}\r\n` }
  })
  const text = new TextEncoder()
  const pieces: Uint8Array[] = []
  let at = 0
  for (const { from, to, line } of out) {
    pieces.push(bytes.subarray(at, from), text.encode(line))
    at = to
  }
  pieces.push(bytes.subarray(at, bytes.length))
  return {
    bytes: joined(pieces),
    restored: (content) => restored(bytes, out, content),
    isIn: (given) => given?.includes(`${SIGN}${mark}`) === true || out.some(({ line }) => given?.includes(line.trimEnd()) === true),
  }
}

/** The file itself, or a message in the message in which such lines stand. */
function restored(bytes: FileBytes, out: readonly TakenOut[], content: Uint8Array): Uint8Array {
  if (content.length < 1_000) {
    const own = new TextDecoder().decode(content)
    const one = out.find(({ sign }) => sign === own)
    if (one) return decoded(bytes, one)
  }
  const there = out.flatMap((one) => {
    const at = placeOf(content, new TextEncoder().encode(one.line.trimEnd()))
    return at < 0 ? [] : [{ at, ...one }]
  }).sort((a, b) => a.at - b.at)
  if (there.length === 0) return content
  const pieces: Uint8Array[] = []
  let last = 0
  for (const { at, from, to, line } of there) {
    pieces.push(content.subarray(last, at), bytes.subarray(from, to))
    last = Math.min(content.length, at + line.length)
  }
  return joined([...pieces, content.subarray(last)])
}

function placeOf(content: Uint8Array, wanted: Uint8Array): number {
  for (let at = content.indexOf(wanted[0]!); at >= 0; at = content.indexOf(wanted[0]!, at + 1)) if (wanted.every((byte, index) => content[at + index] === byte)) return at
  return -1
}

/** Lines of nothing but these letters, one behind the other. */
function runsOfLetters(bytes: FileBytes): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = []
  /** Where the run began, and where the line did that is read now. */
  let [run, line] = [0, 0]
  let isLetters = true
  let isEmpty = true
  /** Behind the sign that ends a file comes nothing more of it. */
  let hasEnd = false
  const end = (to: number): void => {
    if (to - run >= LARGE) runs.push({ from: run, to })
  }
  for (let start = 0; start < bytes.length; start += STEP) {
    const piece = bytes.subarray(start, start + STEP)
    for (let index = 0; index < piece.length; index++) {
      const byte = piece[index]!
      if (byte === LF) {
        const next = start + index + 1
        if (!isLetters || isEmpty) {
          end(line)
          run = next
        } else if (hasEnd) {
          end(next)
          run = next
        }
        ;[line, isLetters, isEmpty, hasEnd] = [next, true, true, false]
      } else if (byte !== CR) {
        isEmpty = false
        if (byte === EQUALS) hasEnd = true
        else if (VALUES[byte] === 255 || hasEnd) isLetters = false
      }
    }
  }
  // a message that ends without its last line was cut off, and the parser takes what is there
  end(isLetters && !isEmpty ? bytes.length : line)
  return runs
}

/** An empty line stands before it, and behind it an empty line, the end of its part, or nothing: it is all that this part of the message has. */
function isAlone(bytes: FileBytes, { from, to }: { from: number; to: number }): boolean {
  const [before, behind] = [bytes.subarray(Math.max(0, from - 4), from), bytes.subarray(to, to + 2)]
  const last = [...before].filter((byte) => byte !== CR)
  return last.at(-1) === LF && last.at(-2) === LF && (behind.length === 0 || behind[0] === CR || behind[0] === LF || (behind[0] === DASH && behind[1] === DASH))
}

function decoded(bytes: FileBytes, { from, to }: TakenOut): Uint8Array {
  const all = new Uint8Array(Math.ceil(((to - from) * 3) / 4))
  let length = 0
  let [held, bits] = [0, 0]
  for (let at = from; at < to; at += STEP) {
    const piece = bytes.subarray(at, Math.min(to, at + STEP))
    for (let index = 0; index < piece.length; index++) {
      const value = VALUES[piece[index]!]!
      if (value === 255) continue
      held = ((held << 6) | value) & 0xffffff
      bits += 6
      if (bits < 8) continue
      bits -= 8
      all[length++] = (held >> bits) & 0xff
    }
  }
  return all.subarray(0, length)
}

function joined(pieces: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const piece of pieces) {
    all.set(piece, at)
    at += piece.length
  }
  return all
}
