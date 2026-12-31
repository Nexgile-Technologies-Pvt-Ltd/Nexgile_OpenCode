/** The few parts of Protocol Buffers that the emulator's service needs (https://protobuf.dev/programming-guides/encoding/). */

/** Fields by number: whole numbers and true/false as varints, `double` as 64 bits, text, bytes and messages with their length. */
export interface Fields {
  [field: number]: number | string | boolean | Uint8Array | { double: number } | Fields | undefined
}

const VARINT = 0
const BITS_64 = 1
const LENGTH = 2
const BITS_32 = 5

function varint(value: number): number[] {
  const bytes: number[] = []
  let rest = BigInt.asUintN(64, BigInt(Math.trunc(value)))
  while (rest > 0x7fn) {
    bytes.push(Number(rest & 0x7fn) | 0x80)
    rest >>= 7n
  }
  bytes.push(Number(rest))
  return bytes
}

/** A message. A value that is the default (0, false, '') is left out, as the format does it. */
export function encode(fields: Fields): Buffer {
  const parts: Uint8Array[] = []
  for (const [number, value] of Object.entries(fields)) {
    const field = Number(number)
    const key = (type: number) => Uint8Array.from(varint(field * 8 + type))
    const long = (bytes: Uint8Array) => parts.push(key(LENGTH), Uint8Array.from(varint(bytes.length)), bytes)
    if (value === undefined || value === 0 || value === false || value === '') continue
    if (typeof value === 'number' || value === true) parts.push(key(VARINT), Uint8Array.from(varint(Number(value))))
    else if (typeof value === 'string') long(Buffer.from(value, 'utf8'))
    else if (value instanceof Uint8Array) long(value)
    else if (typeof (value as { double?: unknown }).double === 'number') {
      const bits = Buffer.alloc(8)
      bits.writeDoubleLE((value as { double: number }).double)
      parts.push(key(BITS_64), bits)
    } else long(encode(value as Fields))
  }
  return Buffer.concat(parts)
}

/** What a message says, field by field; the last one of a number counts, as the format has it. */
export class Message {
  private readonly numbers = new Map<number, number>()
  private readonly bytes = new Map<number, Buffer>()

  constructor(source: Buffer) {
    let at = 0
    const next = (): number => {
      let value = 0n
      for (let shift = 0n; ; shift += 7n) {
        const byte = source[at++]
        if (byte === undefined || shift > 63n) throw new Error('This is not a message of the emulator.')
        value |= BigInt(byte & 0x7f) << shift
        if (byte < 0x80) return Number(BigInt.asIntN(64, value))
      }
    }
    while (at < source.length) {
      const key = next()
      const field = Math.floor(key / 8)
      const type = key % 8
      if (type === VARINT) this.numbers.set(field, next())
      else if (type === LENGTH) {
        const length = next()
        if (length < 0 || at + length > source.length) throw new Error('This is not a message of the emulator.')
        this.bytes.set(field, source.subarray(at, at + length))
        at += length
      } else if (type === BITS_64) {
        this.numbers.set(field, source.readDoubleLE(at))
        at += 8
      } else if (type === BITS_32) {
        this.numbers.set(field, source.readFloatLE(at))
        at += 4
      } else throw new Error('This is not a message of the emulator.')
    }
  }

  number(field: number): number {
    return this.numbers.get(field) ?? 0
  }

  text(field: number): string {
    return this.bytes.get(field)?.toString('utf8') ?? ''
  }

  data(field: number): Buffer {
    return this.bytes.get(field) ?? Buffer.alloc(0)
  }

  message(field: number): Message {
    return new Message(this.data(field))
  }
}
