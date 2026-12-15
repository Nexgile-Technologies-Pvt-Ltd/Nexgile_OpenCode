/**
 * The DER (ASN.1 Distinguished Encoding Rules, X.690) that `runner-ca.ts` needs to issue an X.509 certificate, and no
 * more: a builder for the types a certificate uses (SEQUENCE, SET, INTEGER, OBJECT IDENTIFIER, NULL, BOOLEAN, OCTET
 * STRING, BIT STRING, the string types, UTCTime and GeneralizedTime, context-specific tags) and a reader that walks
 * definite-length TLVs, so the CA certificate's subject, public key and extensions can be taken out byte for byte.
 *
 * Every function either returns a well-formed encoding or throws: lengths are minimal (short form below 128, the
 * fewest length octets above), INTEGERs are minimal two's complement, BOOLEAN TRUE is 0xFF, and times are in UTC to the
 * second (UTCTime for 1950 to 2049, GeneralizedTime otherwise, as RFC 5280 4.1.2.5 asks). The reader refuses
 * indefinite lengths, high tag numbers, non-minimal lengths and anything that runs past its parent.
 */

export const TAG = Object.freeze({
  BOOLEAN: 0x01,
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  UTF8_STRING: 0x0c,
  PRINTABLE_STRING: 0x13,
  IA5_STRING: 0x16,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
  SEQUENCE: 0x30,
  SET: 0x31,
})

export class DerError extends Error {
  constructor(message: string) {
    super(`DER: ${message}`)
    this.name = 'DerError'
  }
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0
  for (const p of parts) length += p.length
  const out = new Uint8Array(length)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** The length octets of a content of `n` bytes (X.690 8.1.3, minimal). */
export function encodeLength(n: number): Uint8Array {
  if (!Number.isSafeInteger(n) || n < 0) throw new DerError(`bad length ${n}`)
  if (n < 0x80) return Uint8Array.of(n)
  const bytes: number[] = []
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256)
  if (bytes.length > 4) throw new DerError('content longer than 4 GiB')
  return Uint8Array.of(0x80 | bytes.length, ...bytes)
}

/** One TLV with a single-octet tag (every tag a certificate uses). */
export function tlv(tag: number, content: Uint8Array): Uint8Array {
  if (!Number.isInteger(tag) || tag < 0 || tag > 0xff || (tag & 0x1f) === 0x1f) throw new DerError(`tag ${tag} is not a single-octet tag`)
  return concat([Uint8Array.of(tag), encodeLength(content.length), content])
}

export const sequence = (...items: Uint8Array[]): Uint8Array => tlv(TAG.SEQUENCE, concat(items))

/** A SET OF, its elements sorted by their encodings as DER requires (X.690 11.6). */
export function setOf(...items: Uint8Array[]): Uint8Array {
  const sorted = [...items].sort(compareBytes)
  return tlv(TAG.SET, concat(sorted))
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number)
  return a.length - b.length
}

/** A non-negative INTEGER from a number, a bigint or big-endian magnitude bytes (minimal, with a 0x00 when the top bit is set). */
export function integer(value: number | bigint | Uint8Array): Uint8Array {
  let bytes: Uint8Array
  if (value instanceof Uint8Array) {
    let start = 0
    while (start < value.length - 1 && value[start] === 0) start++
    bytes = value.slice(start)
    if (bytes.length === 0) bytes = Uint8Array.of(0)
  } else {
    let v = typeof value === 'bigint' ? value : BigInt(value)
    if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new DerError(`integer ${value} is not a safe integer`)
    if (v < 0n) throw new DerError('negative integers are not needed here')
    const out: number[] = []
    do {
      out.unshift(Number(v & 0xffn))
      v >>= 8n
    } while (v > 0n)
    bytes = Uint8Array.from(out)
  }
  if ((bytes[0] as number) & 0x80) bytes = concat([Uint8Array.of(0), bytes])
  return tlv(TAG.INTEGER, bytes)
}

/** An OBJECT IDENTIFIER from its dotted form (X.690 8.19). */
export function oid(dotted: string): Uint8Array {
  if (!/^[0-2](\.(0|[1-9][0-9]*))+$/.test(dotted)) throw new DerError(`"${dotted}" is not an object identifier`)
  const arcs = dotted.split('.').map((a) => BigInt(a))
  const [first, second] = arcs as [bigint, bigint]
  if (first < 2n && second > 39n) throw new DerError(`"${dotted}": the second arc must be below 40`)
  const values = [first * 40n + second, ...arcs.slice(2)]
  const out: number[] = []
  for (const v of values) {
    const group: number[] = [Number(v & 0x7fn)]
    for (let rest = v >> 7n; rest > 0n; rest >>= 7n) group.unshift(Number(rest & 0x7fn) | 0x80)
    out.push(...group)
  }
  return tlv(TAG.OID, Uint8Array.from(out))
}

export const derNull = (): Uint8Array => Uint8Array.of(TAG.NULL, 0)
export const boolean = (value: boolean): Uint8Array => Uint8Array.of(TAG.BOOLEAN, 1, value ? 0xff : 0)
export const octetString = (bytes: Uint8Array): Uint8Array => tlv(TAG.OCTET_STRING, bytes)

/** A BIT STRING of whole bytes, or of named bits (`unusedBits` trailing zero bits of the last byte). */
export function bitString(bytes: Uint8Array, unusedBits = 0): Uint8Array {
  if (!Number.isInteger(unusedBits) || unusedBits < 0 || unusedBits > 7) throw new DerError('unused bits must be 0 to 7')
  if (bytes.length === 0 && unusedBits !== 0) throw new DerError('an empty BIT STRING has no unused bits')
  if (unusedBits > 0 && ((bytes[bytes.length - 1] as number) & ((1 << unusedBits) - 1)) !== 0) throw new DerError('the unused bits must be zero')
  return tlv(TAG.BIT_STRING, concat([Uint8Array.of(unusedBits), bytes]))
}

/**
 * A named-bit BIT STRING (KeyUsage) from the bit numbers that are set: DER drops trailing zero bits (X.690 11.2.2), so
 * the encoding ends at the highest set bit.
 */
export function namedBits(bits: readonly number[]): Uint8Array {
  if (bits.length === 0) return bitString(new Uint8Array(0))
  for (const b of bits) if (!Number.isInteger(b) || b < 0 || b > 63) throw new DerError(`bit ${b} is out of range`)
  const highest = Math.max(...bits)
  const bytes = new Uint8Array(Math.floor(highest / 8) + 1)
  for (const b of bits) bytes[Math.floor(b / 8)] = (bytes[Math.floor(b / 8)] as number) | (0x80 >> b % 8)
  return bitString(bytes, 7 - (highest % 8))
}

const PRINTABLE = /^[A-Za-z0-9 '()+,\-./:=?]*$/
/** IA5String is ASCII; control characters are refused here. */
const IA5 = /^[ -~]*$/

export const utf8String = (text: string): Uint8Array => tlv(TAG.UTF8_STRING, new TextEncoder().encode(text))

export function printableString(text: string): Uint8Array {
  if (!PRINTABLE.test(text)) throw new DerError('not a PrintableString')
  return tlv(TAG.PRINTABLE_STRING, new TextEncoder().encode(text))
}

export function ia5String(text: string, tag: number = TAG.IA5_STRING): Uint8Array {
  if (!IA5.test(text)) throw new DerError('not printable ASCII')
  return tlv(tag, new TextEncoder().encode(text))
}

/** RFC 5280 4.1.2.5: UTCTime through 2049, GeneralizedTime from 2050; whole seconds, UTC, `Z`. */
export function time(date: Date): Uint8Array {
  const ms = date.getTime()
  if (!Number.isFinite(ms)) throw new DerError('not a date')
  const year = date.getUTCFullYear()
  if (year < 1950 || year > 9999) throw new DerError(`year ${year} is outside 1950 to 9999`)
  const two = (n: number) => String(n).padStart(2, '0')
  const rest = `${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`
  if (year < 2050) return tlv(TAG.UTC_TIME, new TextEncoder().encode(`${two(year % 100)}${rest}`))
  return tlv(TAG.GENERALIZED_TIME, new TextEncoder().encode(`${year}${rest}`))
}

/** `[n] EXPLICIT`: a constructed context-specific tag around one encoding. */
export const explicit = (n: number, inner: Uint8Array): Uint8Array => tlv(0xa0 | n, inner)
/** `[n] IMPLICIT` of a primitive type: the content with a context-specific primitive tag. */
export const implicitPrimitive = (n: number, content: Uint8Array): Uint8Array => tlv(0x80 | n, content)

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Tlv {
  tag: number
  /** The whole TLV (tag, length and content). */
  bytes: Uint8Array
  content: Uint8Array
  /** Offset of the byte after this TLV in the buffer it was read from. */
  end: number
}

/** The TLV at `offset` of `buf`, within `limit` (default the end of `buf`). */
export function readTlv(buf: Uint8Array, offset = 0, limit = buf.length): Tlv {
  if (offset + 2 > limit) throw new DerError('truncated')
  const tag = buf[offset] as number
  if ((tag & 0x1f) === 0x1f) throw new DerError('high tag numbers are not used here')
  let at = offset + 1
  const first = buf[at++] as number
  let length: number
  if (first < 0x80) length = first
  else {
    const count = first & 0x7f
    if (count === 0) throw new DerError('indefinite lengths are not DER')
    if (count > 4) throw new DerError('length too large')
    if (at + count > limit) throw new DerError('truncated length')
    length = 0
    for (let i = 0; i < count; i++) length = length * 256 + (buf[at++] as number)
    if (length < 0x80 || (count > 1 && buf[at - count] === 0)) throw new DerError('non-minimal length')
  }
  const end = at + length
  if (end > limit) throw new DerError('content runs past its parent')
  return { tag, bytes: buf.subarray(offset, end), content: buf.subarray(at, end), end }
}

/** The TLVs inside a constructed TLV's content. */
export function children(parent: Tlv): Tlv[] {
  if ((parent.tag & 0x20) === 0) throw new DerError(`tag 0x${parent.tag.toString(16)} is not constructed`)
  const out: Tlv[] = []
  const buf = parent.content
  let at = 0
  while (at < buf.length) {
    const child = readTlv(buf, at)
    out.push(child)
    at = child.end
  }
  return out
}

/** The dotted form of an OBJECT IDENTIFIER's content. */
export function readOid(t: Tlv): string {
  if (t.tag !== TAG.OID || t.content.length === 0) throw new DerError('not an object identifier')
  const values: bigint[] = []
  let v = 0n
  for (let i = 0; i < t.content.length; i++) {
    const b = t.content[i] as number
    if (v === 0n && b === 0x80) throw new DerError('non-minimal arc')
    v = (v << 7n) | BigInt(b & 0x7f)
    if ((b & 0x80) === 0) {
      values.push(v)
      v = 0n
    } else if (i === t.content.length - 1) throw new DerError('truncated arc')
  }
  const head = values[0] as bigint
  const first = head < 40n ? 0n : head < 80n ? 1n : 2n
  return [first, head - first * 40n, ...values.slice(1)].map(String).join('.')
}

/** A BOOLEAN, strictly DER (0x00 or 0xFF). */
export function readBoolean(t: Tlv): boolean {
  if (t.tag !== TAG.BOOLEAN || t.content.length !== 1 || (t.content[0] !== 0 && t.content[0] !== 0xff)) throw new DerError('not a DER BOOLEAN')
  return t.content[0] === 0xff
}

/** A small non-negative INTEGER. */
export function readSmallInteger(t: Tlv): number {
  if (t.tag !== TAG.INTEGER || t.content.length === 0 || t.content.length > 6 || ((t.content[0] as number) & 0x80) !== 0) throw new DerError('not a small non-negative INTEGER')
  let v = 0
  for (const b of t.content) v = v * 256 + b
  return v
}

/** The set bit numbers of a named-bit BIT STRING. */
export function readNamedBits(t: Tlv): number[] {
  if (t.tag !== TAG.BIT_STRING || t.content.length === 0) throw new DerError('not a BIT STRING')
  const unused = t.content[0] as number
  if (unused > 7) throw new DerError('bad unused bit count')
  const bits: number[] = []
  const data = t.content.subarray(1)
  for (let i = 0; i < data.length * 8 - unused; i++) if (((data[Math.floor(i / 8)] as number) & (0x80 >> i % 8)) !== 0) bits.push(i)
  return bits
}

/** Base64 PEM of DER bytes, 64 characters a line. */
export function pem(label: string, der: Uint8Array): string {
  const b64 = Buffer.from(der).toString('base64')
  const lines = b64.match(/.{1,64}/g) ?? []
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`
}

/** Every PEM block of `label` in `text`, decoded. */
export function pemBlocks(text: string, label: string): Uint8Array[] {
  const out: Uint8Array[] = []
  const re = new RegExp(`-----BEGIN ${label}-----([A-Za-z0-9+/=\\s]*?)-----END ${label}-----`, 'g')
  for (const m of text.matchAll(re)) out.push(new Uint8Array(Buffer.from((m[1] ?? '').replace(/\s+/g, ''), 'base64')))
  return out
}
