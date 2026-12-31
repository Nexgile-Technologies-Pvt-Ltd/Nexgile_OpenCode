/** Reads bytes that come one piece after the other, so that no message is ever whole in the memory. */
import { cannotOpen, ProtectProblem } from '../problem.ts'
import { viewOf } from '../encode.ts'

const EMPTY = new Uint8Array(0)

export class ByteReader {
  private rest: Uint8Array = EMPTY
  private readonly source: AsyncIterator<Uint8Array>

  constructor(source: AsyncIterable<Uint8Array>) {
    this.source = source[Symbol.asyncIterator]()
  }

  private async more(): Promise<boolean> {
    while (this.rest.length === 0) {
      const next = await this.source.next()
      if (next.done) return false
      this.rest = next.value
    }
    return true
  }

  async atEnd(): Promise<boolean> {
    return !(await this.more())
  }

  /** The next byte, without taking it. Null: the end. */
  async peek(): Promise<number | null> {
    return (await this.more()) ? this.rest[0]! : null
  }

  /** At least one byte and at most `most`. Null: the end. */
  async some(most: number): Promise<Uint8Array | null> {
    if (!(await this.more())) return null
    const taken = this.rest.subarray(0, most)
    this.rest = this.rest.subarray(taken.length)
    return taken
  }

  /** Exactly so many. The message was cut when there are fewer. */
  async take(count: number): Promise<Uint8Array> {
    const all = new Uint8Array(count)
    for (let at = 0; at < count; ) {
      const piece = await this.some(count - at)
      if (piece === null) throw cannotOpen('message')
      all.set(piece, at)
      at += piece.length
    }
    return all
  }

  async byte(): Promise<number> {
    return (await this.take(1))[0]!
  }

  async number(bytes: 2 | 4): Promise<number> {
    const read = viewOf(await this.take(bytes))
    return bytes === 2 ? read.readUInt16BE(0) : read.readUInt32BE(0)
  }

  async *upTo(count: number): AsyncGenerator<Uint8Array> {
    for (let left = count; left > 0; ) {
      const piece = await this.some(left)
      if (piece === null) throw cannotOpen('message')
      left -= piece.length
      yield piece
    }
  }

  async *all(): AsyncGenerator<Uint8Array> {
    for (let piece = await this.some(Number.POSITIVE_INFINITY); piece !== null; piece = await this.some(Number.POSITIVE_INFINITY)) yield piece
  }
}

/** The bytes of one small packet, read from its beginning. Whatever is not as it has to be is a broken packet. */
export class Fields {
  private at = 0
  constructor(private readonly bytes: Uint8Array) {}

  get left(): number {
    return this.bytes.length - this.at
  }

  take(count: number): Uint8Array {
    if (count > this.left) throw broken()
    this.at += count
    return this.bytes.subarray(this.at - count, this.at)
  }

  number(bytes: 1 | 2 | 4): number {
    return this.take(bytes).reduce((sum, one) => sum * 256 + one, 0)
  }

  /** A large number: how many bits it has, and its bytes without zeros before them. */
  mpi(): Uint8Array {
    return this.take(Math.ceil(this.number(2) / 8))
  }

  rest(): Uint8Array {
    return this.take(this.left)
  }

  /** What is left, without taking it. */
  copy(): Uint8Array {
    return this.bytes.slice(this.at)
  }
}

export const broken = (): ProtectProblem => new ProtectProblem('not_locked', 'This is no OpenPGP that somebody can read: one of its parts is not as it has to be.')
