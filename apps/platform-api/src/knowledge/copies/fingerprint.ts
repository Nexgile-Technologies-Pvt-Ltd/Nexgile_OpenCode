/**
 * REG-2: the fingerprint of a text, by which two files are seen to say nearly the same. No model reads the text, and
 * nothing of it leaves the database: a fingerprint is 128 numbers.
 *
 * MinHash (Broder 1997) over groups of five words: each of `HASHES` hash functions keeps the lowest value it gives any
 * group of the text. Two texts agree in one of these numbers as often as a group is in both of them (their groups in
 * common, of all their groups), so the share of equal numbers is how far the texts agree, within about 4 points of 100.
 *
 * `bands` finds the candidates among many files by an index: a number for each pair of hashes. Files that agree in 40 of
 * 100 share one with a chance of more than 99.99 in 100, and files that agree in 5 of 100 with one of 15. The
 * organisation's id goes into each, so files of two organisations never meet in the index.
 *
 * Words are what is written between other signs, in lower case, so punctuation, line ends and the layout count for
 * nothing. In a script that is written without spaces (Chinese, Japanese, Thai) each character is a word.
 */
import { createHash } from 'node:crypto'

/** Raised when the same text gives other numbers: every file is then compared again (`compare-job.ts`). */
export const FINGERPRINT_VERSION = 2
export const HASHES = 128
export const BANDS = HASHES / 2
export const GROUP_WORDS = 5
/** A text with fewer different groups has no fingerprint: a title and a line agree by chance. */
export const LEAST_GROUPS = 16

export interface Fingerprint {
  /** 128 signed 32-bit numbers. */
  hashes: number[]
  /** 64 signed 32-bit numbers, each of two hashes and the organisation. */
  bands: number[]
}

const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]|[[\p{L}\p{M}\p{N}]--[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]]+/gv

/** Spreads each bit of `h` over all of them (the end of MurmurHash3). */
function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return h ^ (h >>> 16)
}

function wordHash(word: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 0x01000193)
  return mix(h)
}

/** The factors and addends of the hash functions: always the same ones, since stored numbers are compared with new ones. */
const FACTORS = Int32Array.from({ length: HASHES }, (_, i) => mix(2 * i + 1) | 1)
const ADDENDS = Int32Array.from({ length: HASHES }, (_, i) => mix(2 * i + 2))

/** Reads a text piece by piece, so that a long one is never held as a whole. */
export class FingerprintReader {
  private readonly lowest = new Int32Array(HASHES).fill(0x7fffffff)
  /** The groups seen, until there are enough of them. */
  private readonly groups = new Set<number>()

  /** One piece; no group goes from one piece into the next. */
  add(text: string): void {
    const recent = new Int32Array(GROUP_WORDS)
    let words = 0
    for (const [word] of text.normalize('NFKC').toLowerCase().matchAll(WORD)) {
      recent[words % GROUP_WORDS] = wordHash(word)
      words += 1
      if (words < GROUP_WORDS) continue
      let group = 0
      for (let i = 0; i < GROUP_WORDS; i++) group = mix(Math.imul(group, 31) + recent[(words + i) % GROUP_WORDS]!)
      if (this.groups.size < LEAST_GROUPS) this.groups.add(group)
      for (let i = 0; i < HASHES; i++) {
        const value = (Math.imul(group, FACTORS[i]!) + ADDENDS[i]!) | 0
        if (value < this.lowest[i]!) this.lowest[i] = value
      }
    }
  }

  /** Null for a text too short to compare. */
  finish(orgId: string): Fingerprint | null {
    if (this.groups.size < LEAST_GROUPS) return null
    const hashes = [...this.lowest]
    const org = createHash('sha256').update(orgId).digest().readInt32LE(0)
    const bands = Array.from({ length: BANDS }, (_, i) => mix(mix(mix(org + i) ^ hashes[2 * i]!) ^ hashes[2 * i + 1]!))
    return { hashes, bands }
  }
}

export function fingerprintOf(pieces: Iterable<string>, orgId: string): Fingerprint | null {
  const reader = new FingerprintReader()
  for (const piece of pieces) reader.add(piece)
  return reader.finish(orgId)
}

/** How far two texts agree, 0 to 100, by their fingerprints' `hashes`. */
export function agreementOf(a: readonly number[], b: readonly number[]): number {
  return Math.floor((100 * a.filter((value, i) => value === b[i]).length) / HASHES)
}

export interface Passage {
  headingPath: readonly string[]
  text: string
}

/**
 * What the service itself writes into a copied text (`connectors/notion-values.ts`, `connectors/sharepoint-list-text.ts`,
 * `threads/render.ts`). It is the same in every row of a table and in every thread of a channel, so two files that have
 * only this in common say nothing alike. Of a row the values go too: rows of one table share the names of its columns.
 */
const OURS = [
  /^This is a row of the Notion table[^\n]*(?:\n+- [^\n]*)*/gm,
  /^(?:This is a Notion table|This is a SharePoint list|This file has the rows )[^\n]* People are shown by their initials, and times in UTC\.[^\n]*/gm,
  /^Thread in [^\n]* Times are UTC\.[^\n]*/gm,
  /^\*\*[^*\n]{1,40}\*\* \(\d{1,2} [A-Z][a-z]+ \d{4}, \d\d:\d\d\):/gm,
]
const ownWords = (text: string): string => OURS.reduce((left, ours) => left.replace(ours, ''), text)

/**
 * A file's passages as the pieces to read: the text of each without what the service wrote into it, the first one of a section after its heading (`after`: the
 * passage read before these). Passages of one section repeat the end of the one before (`CHUNK_OVERLAP_CHARS`), so every
 * group of words is in one of them, wherever the text was cut.
 */
export function piecesOf(passages: readonly Passage[], after?: Passage): string[] {
  const section = (p: Passage | undefined) => p?.headingPath.join('\n')
  return passages.map((p, i) => (section(p) === section(passages[i - 1] ?? after) ? ownWords(p.text) : `${p.headingPath.at(-1) ?? ''}\n${ownWords(p.text)}`))
}
