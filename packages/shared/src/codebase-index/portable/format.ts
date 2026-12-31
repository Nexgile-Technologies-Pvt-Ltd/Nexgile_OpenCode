/**
 * The portable form of a code index (WIS-1): one file with everything that a search needs of a repository at one commit,
 * laid out so that a question reads a few small pieces of it. The kept copy of an index (`CodebaseIndex.save`) is read
 * from its first line to its last for each question and has no text of the files; this one is searched where the
 * repository is not, by a program that holds the indexes of hundreds of repositories and has little memory.
 *
 *   magic | text | records | names | paths | postings | dictionary | map | head | length of the head | magic
 *
 * - **text**: the bytes of the indexed files, one after the other, cut into blocks of `TEXT_BLOCK_BYTES`. What looks like a
 *   credential is made something else before (`write.ts`): it does not leave the machine that has the repository.
 * - **records**: what the index knows of each file apart from its words, `RECORDS_PER_BLOCK` files in a block.
 * - **names**: a line for each symbol, for the search by names.
 * - **paths**: the files with their sizes, for what goes over all of them.
 * - **postings**: for each key of the dictionary where it is, as varints: a word with the passages that have it and how
 *   often, a symbol's name with the passages that define it, and so on (`KEY`).
 * - **dictionary**: the keys by their hash, `ENTRY_BYTES` each; the map says where each group of hashes begins.
 * - **map**: what is held in memory while the index is in use: the length of each passage, the blocks, the groups.
 * - **head**: `PortableHead` as JSON.
 *
 * Text, records, names, paths and the map are compressed, each block by itself. Passages and files are numbers in the order of
 * the kept copy. `read.ts` finds with the postings which files can be in an answer, and gives those to the search of
 * `codebase-index.ts` itself: the answers are the same, whichever form the index has.
 */
import { createHash } from 'node:crypto'
import type { PersistedFile } from '../codebase-index.ts'

/** Raised when the layout or what a key means changes. A reader refuses other ones. */
export const PORTABLE_VERSION = 1
export const MAGIC = Buffer.from('NXINDEX1')
export const TEXT_BLOCK_BYTES = 128 * 1024
export const RECORDS_PER_BLOCK = 16
/** A block of names ends with the first line that takes it past this. */
export const NAMES_BLOCK_BYTES = 256 * 1024
/** A key's hash, where its postings are and how long. */
export const ENTRY_BYTES = 8 + 6 + 4
/** As many keys as a group of the dictionary has, more or less: a look-up reads one group. */
export const KEYS_PER_GROUP = 32
/** Of a larger file no text is kept: a hit in it names its lines only. */
export const KEPT_TEXT_MAX_BYTES = 16 * 1024 * 1024

/** What a key stands for: its first letter. */
export const KEY = {
  /** A word → passages, with how often it is there. */
  word: 't',
  /** A symbol's name, in no case → passages, once for each symbol. */
  name: 'n',
  /** A word of a condition, a form or a rule → passages. */
  worded: 'w',
  /** The table of a trigger, in no case, and the stem of it → passages, once for each trigger. */
  table: 'o',
  tableStem: 's',
  /** A word of a path → files. */
  pathWord: 'p',
  /** One half of a package or type → files. */
  half: 'h',
  /** The file that can hold the code of a page → pages. */
  page: 'g',
  /** A path in no case → the .NET code file. */
  codeFile: 'c',
  /** A path → the file. */
  file: 'f',
} as const

export interface PortableHead {
  v: number
  /** `INDEX_FORMAT_VERSION` of the index it was made of. */
  index: number
  commit: string
  files: number
  /** The files it would hold with room for all. */
  total: number
  truncated: boolean
  passages: number
  /** The words of all passages. */
  words: number
  symbols: number
  keys: number
  /** The bytes of the text before it was compressed. */
  text: number
  /** When the index last changed (ms). */
  at: number | null
  codePage?: string
  plainFiles?: true
  sections: Record<'text' | 'records' | 'names' | 'paths' | 'postings' | 'dictionary' | 'map', [offset: number, length: number]>
}

/** A file's record: the one of the kept copy without its words, and where its text is. */
export type PortableRecord = Omit<PersistedFile, 'm' | 'c'> & { c: Array<[start: number, end: number, length: number]>; t?: [from: number, length: number] }

/** The `paths` section: every file and its size in bytes. */
export type PortablePaths = [paths: string[], sizes: number[]]

/** The hash of a key as two numbers of 32 bits. */
export function keyHash(key: string): [number, number] {
  const digest = createHash('sha1').update(key).digest()
  return [digest.readUInt32BE(0), digest.readUInt32BE(4)]
}

/** The group of the dictionary that a hash is in; there are `2 ** bits`. */
export const groupOf = (hi: number, bits: number): number => (bits === 0 ? 0 : hi >>> (32 - bits))

export const groupBits = (keys: number): number => Math.min(24, Math.max(0, Math.ceil(Math.log2(Math.max(1, keys / KEYS_PER_GROUP)))))

/** Whole numbers of up to 53 bits, seven bits in a byte. */
export class Varints {
  private bytes: Buffer
  length = 0

  constructor(room = 1024) {
    this.bytes = Buffer.allocUnsafe(room)
  }

  add(value: number): void {
    if (this.length + 8 > this.bytes.length) {
      const wider = Buffer.allocUnsafe(this.bytes.length * 2)
      this.bytes.copy(wider, 0, 0, this.length)
      this.bytes = wider
    }
    let rest = value
    while (rest >= 0x80) {
      this.bytes[this.length++] = (rest % 0x80) | 0x80
      rest = Math.floor(rest / 0x80)
    }
    this.bytes[this.length++] = rest
  }

  /** What was added since the last `take`; good until the next `add`. */
  take(): Buffer {
    const out = this.bytes.subarray(0, this.length)
    this.length = 0
    return out
  }
}

/** Reads what `Varints` wrote. Throws `RangeError` past the end, so that a file that was cut is an error and not a wrong answer. */
export class VarintReader {
  at = 0
  constructor(private readonly bytes: Uint8Array) {}

  next(): number {
    let value = 0
    let factor = 1
    for (;;) {
      if (this.at >= this.bytes.length) throw new RangeError('portable index: cut short')
      const byte = this.bytes[this.at++]!
      value += (byte & 0x7f) * factor
      if (byte < 0x80) return value
      factor *= 0x80
    }
  }
}
