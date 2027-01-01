/**
 * How a copy of a hosted Runtime is written (RDY-7): pressed, and encrypted with a key that lies with the platform and never beside the copies.
 *
 * A file is a row of pieces. Each one is encrypted for itself, together with the name of the file, its place in the row and whether it is the last one. So a file under another name, pieces in another order and a
 * file that was cut off are all noticed, and no byte of such a file is taken for good.
 *
 *     NXC1 | length of the name of the key | name of the key | ( length | nonce | bytes | tag ) …
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { inParts } from '../bucket.ts'

export interface CopyKey {
  id: string
  /** 32 bytes, as base64. */
  key: string
}

const MAGIC = new TextEncoder().encode('NXC1')
/** Of what is copied, before it is pressed. */
export const PIECE_BYTES = 4 * 1024 * 1024
const NONCE = 12
const TAG = 16
/** Pressed bytes can be a little more than before. */
const MOST_PIECE = PIECE_BYTES + 64 * 1024
const LEVEL = 3

/** It was cut off or changed, or the key is another one. The words name the file and nothing of what is in it. */
export class CopyBroken extends Error {
  override readonly name = 'CopyBroken'
  constructor(file: string, why: string) {
    super(`The copy ${file} cannot be read: ${why}`)
  }
}

const aadOf = (file: string, n: number, isLast: boolean): Buffer => Buffer.from(JSON.stringify([file, n, isLast]))

function headOf(id: string): Uint8Array {
  const name = new TextEncoder().encode(id)
  if (name.byteLength < 1 || name.byteLength > 255) throw new Error('This is no name of a key')
  return Buffer.concat([MAGIC, Uint8Array.of(name.byteLength), name])
}

async function sealPiece(key: Buffer, file: string, n: number, isLast: boolean, bytes: Uint8Array): Promise<Uint8Array> {
  const pressed = await Bun.zstdCompress(bytes, { level: LEVEL })
  const nonce = randomBytes(NONCE)
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(aadOf(file, n, isLast))
  const body = Buffer.concat([cipher.update(pressed), cipher.final()])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(NONCE + body.byteLength + TAG)
  return Buffer.concat([length, nonce, body, cipher.getAuthTag()])
}

/** The bytes of the copy `file`. */
export async function* seal(file: string, { id, key }: CopyKey, bytes: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const secret = Buffer.from(key, 'base64')
  yield headOf(id)
  let n = 0
  // one piece is held back: only then it is known which one is the last
  let held: Uint8Array | null = null
  for await (const piece of inParts(bytes, PIECE_BYTES)) {
    if (held) yield await sealPiece(secret, file, n++, false, held)
    held = piece
  }
  yield await sealPiece(secret, file, n, true, held!)
}

/** What was copied. It throws a `CopyBroken` at the first piece that is not right, and never ends well without the last one. */
export async function* open(file: string, keys: readonly CopyKey[], sealed: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = new Reader(sealed)
  const head = await reader.take(MAGIC.byteLength + 1)
  if (!head || !MAGIC.every((byte, i) => head[i] === byte)) throw new CopyBroken(file, 'it is no copy')
  const name = await reader.take(head[MAGIC.byteLength]!)
  const id = name ? new TextDecoder().decode(name) : ''
  const known = keys.find((one) => one.id === id)
  if (!known) throw new CopyBroken(file, name ? 'its key is not here' : 'it was cut off')
  const secret = Buffer.from(known.key, 'base64')
  for (let n = 0; ; n++) {
    const length = await reader.take(4)
    if (!length) throw new CopyBroken(file, 'it was cut off')
    const size = Buffer.from(length).readUInt32BE()
    if (size < NONCE + TAG || size > NONCE + MOST_PIECE + TAG) throw new CopyBroken(file, 'it was changed')
    const piece = await reader.take(size)
    if (!piece) throw new CopyBroken(file, 'it was cut off')
    const isLast = await reader.isOver()
    let pressed: Buffer
    try {
      const cipher = createDecipheriv('aes-256-gcm', secret, piece.subarray(0, NONCE), { authTagLength: TAG }).setAAD(aadOf(file, n, isLast)).setAuthTag(piece.subarray(size - TAG))
      pressed = Buffer.concat([cipher.update(piece.subarray(NONCE, size - TAG)), cipher.final()])
    } catch {
      throw new CopyBroken(file, isLast ? 'it was cut off or changed' : 'it was changed')
    }
    yield await Bun.zstdDecompress(pressed)
    if (isLast) return
  }
}

/** Takes so many bytes at a time out of pieces of any size. */
class Reader {
  private readonly from: AsyncIterator<Uint8Array>
  private rest: Uint8Array[] = []
  private held = 0
  private isDone = false

  constructor(from: AsyncIterable<Uint8Array>) {
    this.from = from[Symbol.asyncIterator]()
  }

  private async fill(size: number): Promise<boolean> {
    while (this.held < size && !this.isDone) {
      const { done, value } = await this.from.next()
      if (done) this.isDone = true
      else if (value.byteLength > 0) {
        this.rest.push(value)
        this.held += value.byteLength
      }
    }
    return this.held >= size
  }

  /** Null: there are not so many any more. */
  async take(size: number): Promise<Uint8Array | null> {
    if (!(await this.fill(size))) return null
    const all = this.rest.length === 1 ? this.rest[0]! : Buffer.concat(this.rest)
    this.rest = all.byteLength > size ? [all.subarray(size)] : []
    this.held = all.byteLength - size
    return all.subarray(0, size)
  }

  isOver = async (): Promise<boolean> => !(await this.fill(1))
}

/** All of a small one at once. */
export async function whole(pieces: AsyncIterable<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  const all: Uint8Array[] = []
  for await (const piece of pieces) all.push(piece)
  return new Uint8Array(Buffer.concat(all))
}

export async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}
