/**
 * The bytes of a file that need not lie in the memory as a whole (STP-7): a reader of an archive, of an Office file or of a PDF asks how many there are, and for some of them.
 * Every `Uint8Array` is such a file. One of 100 MB, or one that stays in another system, answers from where it lies.
 */
export interface FileBytes {
  readonly length: number
  /** Those from `from` on, up to `to`, or up to the end. Nobody writes into them. */
  subarray(from: number, to?: number): Uint8Array
}

/** All of them at once, for a reader that cannot do with less. */
export const wholeOf = (bytes: FileBytes): Uint8Array => (bytes instanceof Uint8Array ? bytes : bytes.subarray(0))

/** Some of them as a file of their own. Nothing is fetched before somebody asks. */
export function partOf(bytes: FileBytes, from: number, to: number): FileBytes {
  if (bytes instanceof Uint8Array) return bytes.subarray(from, to)
  const [start, end] = [Math.min(from, bytes.length), Math.min(Math.max(from, to), bytes.length)]
  return { length: end - start, subarray: (a, b = end - start) => bytes.subarray(start + Math.max(0, a), Math.max(start, Math.min(end, start + b))) }
}

/** So much is read before what nobody needs any more is given back. */
const TIDY_EVERY = 32 * 1024 * 1024
const engine = (globalThis as { Bun?: { gc(now: boolean): void } }).Bun

/**
 * Says after each piece how much was read. What a reader has let go takes room until the engine tidies up, and in a process of Bun that comes late: the rows of a large sheet took 1.5 GB,
 * of which a tenth was in use. A browser does it by itself.
 */
export function tidier(): (bytes: number) => void {
  let since = 0
  return (bytes) => {
    since += bytes
    if (since < TIDY_EVERY) return
    since = 0
    engine?.gc(true)
  }
}

export const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/** Pieces of a file as one. */
export function together(pieces: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const piece of pieces) {
    all.set(piece, at)
    at += piece.length
  }
  return all
}

export const inHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
