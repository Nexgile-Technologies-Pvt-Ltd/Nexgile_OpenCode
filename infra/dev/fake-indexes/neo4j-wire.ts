/** How values lie in the messages of Bolt: https://neo4j.com/docs/bolt/current/packstream/. */
import { Moment, Node, Relation, type Value } from './cypher-values.ts'
import { isObject } from './shelf.ts'

/** A message, or a value with parts of its own: a sign for what it is, and its fields. */
export class Structure {
  constructor(readonly sign: number, readonly fields: readonly unknown[]) {}
}

/** The first message of these bytes. */
export function unpacked(bytes: Buffer): unknown {
  let at = 0
  const take = (size: number): Buffer => bytes.subarray(at, (at += size))
  const text = (size: number): string => take(size).toString('utf8')
  const list = (size: number): unknown[] => Array.from({ length: size }, () => value())
  const map = (size: number): Record<string, unknown> => Object.fromEntries(Array.from({ length: size }, () => [value(), value()] as [string, unknown]))
  const size = (sign: number, first: number): number => take(2 ** (sign - first)).readUIntBE(0, 2 ** (sign - first))
  function value(): unknown {
    const sign = take(1)[0]!
    const [kind, few] = [sign >> 4, sign & 0xf]
    if (sign < 0x80) return BigInt(sign)
    if (kind === 0xf) return BigInt(sign - 256)
    if (kind === 0x8) return text(few)
    if (kind === 0x9) return list(few)
    if (kind === 0xa) return map(few)
    if (kind === 0xb) return new Structure(take(1)[0]!, list(few))
    if (sign === 0xc0) return null
    if (sign === 0xc1) return take(8).readDoubleBE()
    if (sign === 0xc2 || sign === 0xc3) return sign === 0xc3
    if (sign === 0xcb) return take(8).readBigInt64BE()
    if (sign >= 0xc8 && sign <= 0xca) return BigInt(take(2 ** (sign - 0xc8)).readIntBE(0, 2 ** (sign - 0xc8)))
    if (sign >= 0xcc && sign <= 0xce) return take(size(sign, 0xcc))
    if (sign >= 0xd0 && sign <= 0xd2) return text(size(sign, 0xd0))
    if (sign >= 0xd4 && sign <= 0xd6) return list(size(sign, 0xd4))
    if (sign >= 0xd8 && sign <= 0xda) return map(size(sign, 0xd8))
    throw new Error(`0x${sign.toString(16)} begins no value`)
  }
  return value()
}

const bytesOf = (sign: number, size: number, write: (bytes: Buffer) => void): Buffer => {
  const bytes = Buffer.alloc(size + 1, sign)
  write(bytes)
  return bytes
}
/** The sign of a text, a list or a map with its size. */
const sized = (size: number, few: number, more: number): Buffer => (size < 16 ? Buffer.from([few + size]) : size < 256 ? Buffer.from([more, size]) : size < 65_536 ? bytesOf(more + 1, 2, (bytes) => bytes.writeUInt16BE(size, 1)) : bytesOf(more + 2, 4, (bytes) => bytes.writeUInt32BE(size, 1)))
const whole = (value: bigint): Buffer => (value >= -16n && value < 128n ? Buffer.from([Number(value) & 0xff]) : bytesOf(0xcb, 8, (bytes) => bytes.writeBigInt64BE(value, 1)))

export function packed(value: unknown): Buffer {
  if (value === null || value === undefined) return Buffer.from([0xc0])
  if (typeof value === 'boolean') return Buffer.from([value ? 0xc3 : 0xc2])
  if (typeof value === 'bigint') return whole(value)
  if (typeof value === 'number') return bytesOf(0xc1, 8, (bytes) => bytes.writeDoubleBE(value, 1))
  if (typeof value === 'string') { const bytes = Buffer.from(value); return Buffer.concat([sized(bytes.length, 0x80, 0xd0), bytes]) }
  if (Array.isArray(value)) return Buffer.concat([sized(value.length, 0x90, 0xd4), ...value.map(packed)])
  if (value instanceof Structure) return Buffer.concat([Buffer.from([0xb0 + value.fields.length, value.sign]), ...value.fields.map(packed)])
  if (value instanceof Moment) return packed(momentOf(value))
  if (value instanceof Node) return packed(new Structure(0x4e, [BigInt(value.number), [...value.labels], value.values, value.id]))
  if (value instanceof Relation) return packed(new Structure(0x52, [BigInt(value.number), BigInt(value.from.number), BigInt(value.to.number), value.type, value.values, value.id, value.from.id, value.to.id]))
  if (!isObject(value)) throw new Error('this is no value')
  const all = Object.entries(value as Record<string, Value>)
  return Buffer.concat([sized(all.length, 0xa0, 0xd8), ...all.flatMap(([name, one]) => [packed(name), packed(one)])])
}
function momentOf({ type, at }: Moment): Structure {
  const [seconds, parts] = [BigInt(Math.floor(at / 1000)), BigInt((((at % 1000) + 1000) % 1000) * 1_000_000)]
  return type === 'DATE' ? new Structure(0x44, [BigInt(Math.floor(at / 86_400_000))]) : type === 'LOCAL DATETIME' ? new Structure(0x64, [seconds, parts]) : new Structure(0x49, [seconds, parts, 0n])
}

/** A message in pieces of at most 65,535 bytes, with two empty bytes behind the last one. */
export function framed(message: Buffer): Buffer {
  const all: Buffer[] = []
  for (let at = 0; at < message.length; at += 65_535) {
    const piece = message.subarray(at, at + 65_535)
    all.push(Buffer.from([piece.length >> 8, piece.length & 0xff]), piece)
  }
  return Buffer.concat([...all, Buffer.from([0, 0])])
}
/** The whole messages at the beginning of these bytes, and what is left of them. */
export function messagesIn(bytes: Buffer): { messages: Buffer[]; rest: Buffer } {
  const messages: Buffer[] = []
  let [from, at, pieces]: [number, number, Buffer[]] = [0, 0, []]
  while (at + 2 <= bytes.length) {
    const size = bytes.readUInt16BE(at)
    if (at + 2 + size > bytes.length) break
    if (size > 0) pieces.push(bytes.subarray(at + 2, at + 2 + size))
    at += 2 + size
    if (size > 0) continue
    // two empty bytes alone only say that somebody is still there
    if (pieces.length > 0) messages.push(Buffer.concat(pieces))
    ;[pieces, from] = [[], at]
  }
  return { messages, rest: bytes.subarray(from) }
}
