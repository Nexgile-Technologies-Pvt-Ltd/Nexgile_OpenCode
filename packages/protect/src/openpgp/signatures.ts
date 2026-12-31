/** Signatures of OpenPGP (RFC 9580, section 5.2): over a file, and over keys, to say what they are for. */
import { constants, createHash, createSign, createVerify, type Hash, privateEncrypt, publicDecrypt, sign, timingSafeEqual, verify } from 'node:crypto'
import { joined, number, toText } from '../encode.ts'
import { broken, Fields } from './bytes.ts'
import { ALGO, CURVES, fingerprintOf, numberOf, type PgpPart } from './names.ts'
import { mpi, packet, sized, TAG } from './packets.ts'

/** SHA-1 and MD5 are not among them: somebody could make another text with the same digest. */
export const HASHES: Readonly<Record<number, 'sha256' | 'sha384' | 'sha512'>> = { 8: 'sha256', 9: 'sha384', 10: 'sha512' }
export const TYPE = { file: 0, text: 1, certified: 0x10, certifiedWell: 0x13, bound: 0x18, boundBack: 0x19, ofKey: 0x1f, keyTakenBack: 0x20, partTakenBack: 0x28 } as const

export interface Signature {
  type: number
  algo: number
  hash: number
  madeAt: Date
  /** After so many seconds it does not count any more. 0: always. */
  lastsS: number
  /** The key that it speaks about ends so many seconds after it was made. 0: never. */
  keyLastsS: number
  /** What the key that it speaks about may be used for, one bit for each. */
  uses: number
  /** The number of the key that has signed. Null: it does not say. */
  by: string | null
  /** One of another key that stands inside of it. */
  inside: Signature | null
  /** What goes into the digest behind the text. */
  end: Uint8Array
  values: Uint8Array[]
  /** It asks for something that is not known here, so it does not count. */
  asksMore: boolean
}

const KNOWN = new Set([2, 3, 4, 7, 9, 11, 16, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 39])

/** Null: a signature of a version that is not read here. It says nothing then. */
export function readSignature(bytes: Uint8Array): Signature | null {
  const fields = new Fields(bytes)
  if (fields.number(1) !== 4) return null
  const [type, algo, hash] = [fields.number(1), fields.number(1), fields.number(1)]
  const size = fields.number(2)
  const signed = fields.take(size)
  const free = fields.take(fields.number(2))
  fields.take(2)
  const found: Signature = {
    type, algo, hash, madeAt: new Date(0), lastsS: 0, keyLastsS: 0, uses: 0, by: null, inside: null, values: [], asksMore: false,
    end: joined(bytes.subarray(0, 6 + size), new Uint8Array([4, 0xff]), number(6 + size, 4)),
  }
  const isSigned = readLines(new Fields(signed), found, true)
  readLines(new Fields(free), found, false)
  // without a time, nobody knows whether the key was good then
  if (!isSigned) found.asksMore = true
  if (algo === ALGO.ed25519) found.values.push(fields.take(64))
  else while (fields.left > 1) found.values.push(fields.mpi())
  return found
}

/** What stands in it about itself. Only who has made it can have written the signed ones. True: it says when it was made. */
function readLines(fields: Fields, found: Signature, areSigned: boolean): boolean {
  let hasTime = false
  while (fields.left > 0) {
    const first = fields.number(1)
    const size = first < 192 ? first : first < 255 ? (first - 192) * 256 + fields.number(1) + 192 : fields.number(4)
    const line = new Fields(fields.take(size))
    const kind = line.number(1)
    const what = kind & 0x7f
    if (what === 16) found.by ??= toText(line.take(8), 'hex')
    else if (what === 33) {
      if (line.number(1) === 4) found.by = toText(line.take(20), 'hex').slice(-16)
    } else if (what === 32) found.inside = readSignature(line.rest())
    else if (!areSigned) continue
    else if (what === 2) {
      found.madeAt = new Date(line.number(4) * 1000)
      hasTime = true
    } else if (what === 3) found.lastsS = line.number(4)
    else if (what === 9) found.keyLastsS = line.number(4)
    else if (what === 27) found.uses = line.left > 0 ? line.number(1) : 0
    else if ((kind & 0x80) !== 0 && !KNOWN.has(what)) found.asksMore = true
  }
  return hasTime
}

const DIGEST_INFO = {
  sha256: '3031300d060960864801650304020105000420', sha384: '3041300d060960864801650304020205000430', sha512: '3051300d060960864801650304020305000440',
} as const
const infoOf = (hash: keyof typeof DIGEST_INFO, digest: Uint8Array): Uint8Array => joined(Buffer.from(DIGEST_INFO[hash], 'hex'), digest)
const same = (one: Uint8Array, other: Uint8Array): boolean => one.length === other.length && timingSafeEqual(one, other)
const isRsa = (algo: number): boolean => algo === ALGO.rsa || algo === ALGO.rsaSign
const familyOf = (algo: number): string => (isRsa(algo) ? 'rsa' : String(algo))

/** Goes over a text once, for one signature of it. */
export class Over {
  private readonly digest: Hash
  /** For keys of which nobody can check a digest alone. */
  private readonly whole: ReturnType<typeof createVerify> | null
  private readonly made: ReturnType<typeof createSign> | null
  private isAfterReturn = false

  constructor(private readonly part: PgpPart, private readonly hash: number, private readonly type: number, isMade = false) {
    const name = HASHES[hash]!
    this.digest = createHash(name)
    const isEcdsa = part.algo === ALGO.ecdsa
    this.whole = isEcdsa && !isMade ? createVerify(name) : null
    this.made = isEcdsa && isMade ? createSign(name) : null
  }

  update(bytes: Uint8Array): void {
    this.add(this.type === TYPE.text ? this.withReturns(bytes) : bytes)
  }

  private add(bytes: Uint8Array): void {
    this.whole?.update(bytes)
    this.made?.update(bytes)
    this.digest.update(bytes)
  }

  /** A signature of a text is the same whatever the system does at the end of a line. */
  private withReturns(bytes: Uint8Array): Uint8Array {
    let more = 0
    const isAlone = (at: number): boolean => bytes[at] === 10 && (at === 0 ? !this.isAfterReturn : bytes[at - 1] !== 13)
    for (let at = 0; at < bytes.length; at++) if (isAlone(at)) more++
    const out = new Uint8Array(bytes.length + more)
    let to = 0
    for (let at = 0; at < bytes.length; at++) {
      if (isAlone(at)) out[to++] = 13
      out[to++] = bytes[at]!
    }
    if (bytes.length > 0) this.isAfterReturn = bytes.at(-1) === 13
    return out
  }

  isRight({ values, end, algo, hash, type }: Signature): boolean {
    const { part } = this
    if (familyOf(algo) !== familyOf(part.algo) || hash !== this.hash || type !== this.type) return false
    try {
      const key = part.publicKey
      if (this.whole) {
        const { size } = CURVES[part.curve!]
        this.whole.update(end)
        return this.whole.verify({ key, dsaEncoding: 'ieee-p1363' }, joined(...pair(values).map((value) => sized(value, size))))
      }
      const digest = this.digest.update(end).digest()
      if (part.algo === ALGO.ed25519) return verify(null, digest, key, values[0]!)
      if (part.algo === ALGO.eddsa) return verify(null, digest, key, joined(...pair(values).map((value) => sized(value, 32))))
      const [value] = values
      return value !== undefined && same(publicDecrypt({ key, padding: constants.RSA_PKCS1_PADDING }, sized(value, part.size)), infoOf(HASHES[hash]!, digest))
    } catch {
      return false
    }
  }

  /** The packet of the signature. */
  sign({ at, more = [], free = [] }: { at: Date; more?: readonly Uint8Array[]; free?: readonly Uint8Array[] }): Uint8Array {
    const { part } = this
    const signed = joined(line(2, number(Math.floor(at.getTime() / 1000), 4)), line(33, new Uint8Array([4]), Buffer.from(part.fingerprint, 'hex')), ...more)
    const head = joined(new Uint8Array([4, this.type, part.algo, this.hash]), number(signed.length, 2), signed)
    const end = joined(head, new Uint8Array([4, 0xff]), number(head.length, 4))
    const key = part.privateKey!
    const digest = this.digest.update(end).digest()
    const halves = (both: Uint8Array): Uint8Array[] => [mpi(both.subarray(0, both.length / 2)), mpi(both.subarray(both.length / 2))]
    const values = this.made ? halves(this.made.update(end).sign({ key, dsaEncoding: 'ieee-p1363' }))
      : part.algo === ALGO.ed25519 ? [sign(null, digest, key)]
      : part.algo === ALGO.eddsa ? halves(sign(null, digest, key))
      : [mpi(privateEncrypt({ key, padding: constants.RSA_PKCS1_PADDING }, infoOf(HASHES[this.hash]!, digest)))]
    const unsigned = joined(line(16, Buffer.from(numberOf(part), 'hex')), ...free)
    return packet(TAG.signature, joined(head, number(unsigned.length, 2), unsigned, digest.subarray(0, 2), ...values))
  }
}

export const line = (kind: number, ...what: readonly Uint8Array[]): Uint8Array => {
  const body = joined(new Uint8Array([kind]), ...what)
  // none that is written here is longer
  return joined(new Uint8Array(body.length < 192 ? [body.length] : [((body.length - 192) >> 8) + 192, (body.length - 192) & 0xff]), body)
}
const pair = (values: readonly Uint8Array[]): readonly Uint8Array[] => {
  if (values.length !== 2) throw broken()
  return values
}

/** Whether this key has signed these pieces, one behind the other. */
export function isRight(signature: Signature, by: Omit<PgpPart, 'canLock' | 'canSign' | 'until' | 'isTakenBack'>, over: readonly Uint8Array[]): boolean {
  if (signature.asksMore || !HASHES[signature.hash]) return false
  if (signature.by !== null && signature.by !== fingerprintOf(by.body).slice(-16)) return false
  const look = new Over(by as PgpPart, signature.hash, signature.type)
  for (const piece of over) look.update(piece)
  return look.isRight(signature)
}
