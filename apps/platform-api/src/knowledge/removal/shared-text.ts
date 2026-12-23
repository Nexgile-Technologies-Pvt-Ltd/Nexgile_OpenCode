/**
 * SRC-19: where the words of removed files stand in other texts. A run counts from `QUOTE_MIN_CHARS` characters on.
 *
 * Texts are compared as people read them: without regard to capitals, dashes, Markdown's marks and how a line is broken
 * (each run of spaces, line breaks and table bars is one space). A run needs `QUOTE_MIN_SIGNS` letters or digits, so that
 * a line of dots or an empty table is nobody's quote.
 *
 * How: of the files' text every `STEP`th piece of `PIECE` characters is in a table. A run of 40 characters holds at least
 * three of those whole, wherever it starts, so one pass over the other text finds it, and the run is then compared
 * character by character. The files' text is in memory once, the other texts pass through. Pure.
 */

/** A quote counts from this length on, in characters as they are compared. */
export const QUOTE_MIN_CHARS = 40
/** Letters and digits it needs. */
export const QUOTE_MIN_SIGNS = 24

const PIECE = 16
const STEP = 8
/** Letters and digits that a piece in the table needs: a run that counts has at least one such piece. */
const PIECE_MIN_SIGNS = 8
/** Places of one piece that are kept: a sentence that stands more often in the files is found by its other pieces, or there. */
const SAME_PIECE_MAX = 64
const FACTOR = 0x01000193

const GAP = 32
/** Between two parts of a text: no run goes over it. */
const BREAK = 1
const DROP = 0

/** What an ASCII character is compared as. */
const ASCII = (() => {
  const to = new Uint16Array(128)
  for (let c = 33; c < 127; c++) to[c] = c >= 65 && c <= 90 ? c + 32 : c
  for (const c of [9, 10, 11, 12, 13, 32, 124]) to[c] = GAP
  for (const c of '*_`\\#>~-') to[c.charCodeAt(0)] = DROP
  return to
})()
const NOT_READ = /[\p{Pd}\u00AD\u200B-\u200D\u2060\uFEFF\u2212]/u
const SPACE = /\s/
const SIGN = /[\p{L}\p{N}]/u
const QUOTES: Record<string, string> = { '\u2018': "'", '\u2019': "'", '\u201A': "'", '\u201C': '"', '\u201D': '"', '\u201E': '"', '\u00AB': '"', '\u00BB': '"' }

/** What each other character is compared as, and which characters are letters or digits, learned once. */
const others = new Map<number, number>()
const isSign = new Uint8Array(65_536)
for (let c = 48; c < 123; c++) if (c < 58 || c > 96) isSign[c] = 1

function other(code: number): number {
  let to = others.get(code)
  if (to === undefined) {
    const ch = String.fromCharCode(code)
    if (SPACE.test(ch)) to = GAP
    else if (NOT_READ.test(ch)) to = DROP
    else {
      const plain = (QUOTES[ch] ?? ch).toLowerCase()
      to = plain.charCodeAt(0)
      // half of a pair counts as a letter: rare scripts and emoji
      if (to > 127 && (SIGN.test(plain) || (code >= 0xd800 && code <= 0xdfff))) isSign[to] = 1
    }
    others.set(code, to)
  }
  return to
}

/** The characters of the parts as they are compared, one part after the other with a break between them. */
export function comparable(parts: readonly string[]): Uint16Array {
  let room = 0
  // eslint-disable-next-line no-control-regex -- everything but ASCII is put in one form first
  const texts = parts.map((p) => (/[^\x00-\x7f]/.test(p) ? p.normalize('NFKC') : p))
  for (const t of texts) room += t.length + 1
  const out = new Uint16Array(room)
  let n = 0
  for (const text of texts) {
    if (n > 0) {
      if (out[n - 1] === GAP) n--
      if (n > 0 && out[n - 1] !== BREAK) out[n++] = BREAK
    }
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      const to = code < 128 ? ASCII[code]! : other(code)
      if (to === DROP) continue
      if (to === GAP && (n === 0 || out[n - 1] === GAP || out[n - 1] === BREAK)) continue
      out[n++] = to
    }
  }
  while (n > 0 && (out[n - 1] === GAP || out[n - 1] === BREAK)) n--
  return out.slice(0, n)
}

/** Every text in a value of a JSON column, however deep. */
export function textsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const v of value) textsIn(v, out)
  else if (value !== null && typeof value === 'object') for (const v of Object.values(value)) textsIn(v, out)
  return out
}

/** What a text holds of one file. */
export interface SharedRuns {
  /** How many runs, and the characters of the longest. */
  passages: number
  chars: number
}

/** The files whose words are looked for. */
export class SharedText {
  private readonly text: Uint16Array
  /** Where the text of each file ends in `text`. */
  private readonly ends: number[] = []
  private readonly table: Int32Array
  private readonly mask: number

  /** `files`: the parts of each file's text. */
  constructor(files: ReadonlyArray<readonly string[]>) {
    const texts = files.map((parts) => comparable(parts))
    let length = 0
    for (const t of texts) length += t.length + 1
    this.text = new Uint16Array(length)
    let at = 0
    for (const t of texts) {
      this.text.set(t, at)
      at += t.length
      this.ends.push(at)
      this.text[at++] = BREAK
    }
    let size = 1024
    while (size < (length / STEP) * 2) size *= 2
    this.mask = size - 1
    this.table = new Int32Array(size).fill(-1)
    for (let from = 0; from + PIECE <= length; from += STEP) this.keep(from)
  }

  private keep(from: number): void {
    let hash = 0
    let signs = 0
    for (let i = from; i < from + PIECE; i++) {
      const c = this.text[i]!
      if (c === BREAK) return
      hash = (Math.imul(hash, FACTOR) + c) | 0
      signs += isSign[c]!
    }
    if (signs < PIECE_MIN_SIGNS) return
    let same = 0
    let slot = this.slotOf(hash)
    for (let at = this.table[slot]!; at !== -1; at = this.table[slot]!) {
      if (this.samePiece(this.text, from, at) && ++same >= SAME_PIECE_MAX) return
      slot = (slot + 1) & this.mask
    }
    this.table[slot] = from
  }

  private slotOf(hash: number): number {
    return (Math.imul(hash ^ (hash >>> 15), 0x9e3779b1) >>> 7) & this.mask
  }

  private samePiece(text: Uint16Array, from: number, at: number): boolean {
    for (let i = 0; i < PIECE; i++) if (text[from + i] !== this.text[at + i]) return false
    return true
  }

  private fileAt(position: number): number {
    let low = 0
    let high = this.ends.length - 1
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.ends[middle]! > position) high = middle
      else low = middle + 1
    }
    return low
  }

  /** What the parts of another text hold of each file (by its place in the constructor's list). */
  find(parts: readonly string[]): Map<number, SharedRuns> {
    const found = new Map<number, SharedRuns>()
    const text = comparable(parts)
    if (text.length < QUOTE_MIN_CHARS) return found
    /** To where the runs that count reach, by file: the rest of a run is not looked at again. */
    const reached = new Map<number, number>()
    // FACTOR to the power of PIECE - 1: what the character that leaves the piece counted for
    let leaves = 1
    for (let i = 1; i < PIECE; i++) leaves = Math.imul(leaves, FACTOR)
    let hash = 0
    for (let i = 0; i < text.length; i++) {
      if (i >= PIECE) hash = (hash - Math.imul(text[i - PIECE]!, leaves)) | 0
      hash = (Math.imul(hash, FACTOR) + text[i]!) | 0
      if (i < PIECE - 1) continue
      const from = i - PIECE + 1
      let slot = this.slotOf(hash)
      for (let at = this.table[slot]!; at !== -1; at = this.table[slot]!) {
        slot = (slot + 1) & this.mask
        if (!this.samePiece(text, from, at)) continue
        const file = this.fileAt(at)
        if ((reached.get(file) ?? -1) >= i) continue
        let back = 0
        while (from - back > 0 && at - back > 0 && text[from - back - 1] !== BREAK && text[from - back - 1] === this.text[at - back - 1]) back++
        let on = PIECE
        while (from + on < text.length && at + on < this.text.length && text[from + on] !== BREAK && text[from + on] === this.text[at + on]) on++
        // a space at an end is no part of what is quoted
        const chars = back + on - (text[from - back] === GAP ? 1 : 0) - (text[from + on - 1] === GAP ? 1 : 0)
        if (chars < QUOTE_MIN_CHARS) continue
        let signs = 0
        for (let k = from - back; k < from + on; k++) signs += isSign[text[k]!]!
        if (signs < QUOTE_MIN_SIGNS) continue
        const before = found.get(file)
        // a run that begins in one that is counted already goes on with it: one passage
        const goesOn = before !== undefined && from - back <= (reached.get(file) ?? -1)
        found.set(file, { passages: (before?.passages ?? 0) + (goesOn ? 0 : 1), chars: Math.max(before?.chars ?? 0, chars) })
        reached.set(file, from + on - 1)
      }
    }
    return found
  }
}
