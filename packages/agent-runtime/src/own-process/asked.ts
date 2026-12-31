/**
 * The bytes of the file that a process of its own works on, on the side of that process. It gets all of them over its standard input, or, when the Runtime says how many there are
 * (`FILE_BYTES`), it asks for those that it needs: with a line such as `?0 1048576` on its standard output, and they come over its standard input. So a file of 100 MB lies in no memory
 * as a whole, and of one that stays in another system only the parts are fetched that somebody reads (STP-7).
 */
import { readSync, writeSync } from 'node:fs'
import type { FileBytes } from '@nexgile/file-readers/bytes'

/** The name of the variable that says how many bytes there are. */
export const FILE_BYTES = 'FILE_BYTES'
/** Bytes that are asked for at once, from a place that is a multiple of it. Most files lie in parts of this size in the object store. */
export const BLOCK = 1024 * 1024
/** The name of the variable that says another size, for a file that comes over the line of another system: of one with a thousand pages, a few bytes are read at a thousand places. */
export const FILE_BLOCK = 'FILE_BLOCK'
export const BLOCK_FROM_AWAY = 64 * 1024
/** So many bytes stay at hand: the list at the end of an archive, and the places at which somebody reads. */
const KEPT_BYTES = 8 * BLOCK
/** The memory of the older ones is free only when somebody tidies up, and by itself Bun does that late. */
const TIDY_EVERY = 64 * BLOCK

/** Asks for the bytes from `from` up to `to`, and waits for them. */
export type Ask = (from: number, to: number, into: Uint8Array) => void

export class AskedBytes implements FileBytes {
  private readonly blocks = new Map<number, Uint8Array>()
  private asked = 0

  constructor(readonly length: number, private readonly ask: Ask, private readonly size = BLOCK) {}

  subarray(from: number, to: number = this.length): Uint8Array {
    const start = Math.min(Math.max(0, from), this.length)
    const end = Math.min(Math.max(start, to), this.length)
    if (end === start) return new Uint8Array(0)
    const { size } = this
    const first = Math.floor(start / size)
    if (end <= (first + 1) * size) return this.block(first).subarray(start - first * size, end - first * size)
    const all = new Uint8Array(end - start)
    this.copy(start, end, all)
    return all
  }

  /** Writes them there, and keeps none. */
  copy(from: number, to: number, into: Uint8Array): void {
    const { size } = this
    for (let at = from; at < to; ) {
      const number = Math.floor(at / size)
      const until = Math.min(to, (number + 1) * size)
      const known = this.blocks.get(number)
      if (known) into.set(known.subarray(at - number * size, until - number * size), at - from)
      else this.fetch(at, until, into.subarray(at - from, until - from))
      at = until
    }
  }

  private block(number: number): Uint8Array {
    const known = this.blocks.get(number)
    if (known) {
      // the one that was asked for last goes last
      this.blocks.delete(number)
      this.blocks.set(number, known)
      return known
    }
    const from = number * this.size
    const block = new Uint8Array(Math.min(this.size, this.length - from))
    this.fetch(from, from + block.length, block)
    if (this.blocks.size * this.size >= KEPT_BYTES) this.blocks.delete(this.blocks.keys().next().value!)
    this.blocks.set(number, block)
    return block
  }

  private fetch(from: number, to: number, into: Uint8Array): void {
    this.ask(from, to, into)
    this.asked += to - from
    if (this.asked < TIDY_EVERY) return
    this.asked = 0
    Bun.gc(true)
  }
}

/** Over the lines to the Runtime. Everything waits meanwhile: the readers know only bytes that are there. */
const askRuntime: Ask = (from, to, into) => {
  writeSync(1, `?${from} ${to}\n`)
  for (let at = 0; at < into.length; ) {
    try {
      const count = readSync(0, into, at, into.length - at, null)
      if (count === 0) throw new Error('The Runtime gives no more of the file.')
      at += count
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error
      Bun.sleepSync(1)
    }
  }
}

/** The file on which this process works. */
export async function givenFile(): Promise<FileBytes> {
  const length = process.env[FILE_BYTES]
  return length === undefined ? new Uint8Array(await Bun.stdin.arrayBuffer()) : new AskedBytes(Number(length), askRuntime, Number(process.env[FILE_BLOCK] ?? BLOCK))
}
