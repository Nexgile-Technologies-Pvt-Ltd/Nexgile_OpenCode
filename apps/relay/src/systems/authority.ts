/**
 * MCH-12 (#2337): the relay's own certificate authority. It answers programs in the place of an `https` system, so that it can hold
 * each request to the paths and methods of its file and sign in; for this it needs a certificate for the system's name.
 *
 * - **The key is made here and stays in the relay's folder** (`systems-authority.json`, for the account of the relay alone). Nexgile and the
 *   workspaces get the certificate, never the key: nobody else can read what a program sends to an `https` system.
 * - **It is good for the names of the file alone.** The certificate says so itself (name constraints of RFC 5280, critical), and every
 *   program checks that: with it nobody can answer for another address. When the names change, the same key gets a new certificate.
 * - **A certificate for a system** is made when the first program asks for its name, and is good for some days.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { z } from 'zod'
import { bitString, boolean, children, explicit, implicitPrimitive, integer, namedBits, octetString, oid, pem, readTlv, sequence, setOf, time, tlv, utf8String, type Tlv } from '../../../platform-api/src/modules/runners/providers/der.ts'

const DAY = 86_400_000
const AUTHORITY_DAYS = 3650
/** Programs refuse one that is good for much longer than a year. */
const LEAF_DAYS = 30
const RENEW_DAYS = 10
const OIDS = {
  ecdsaWithSha256: '1.2.840.10045.4.3.2',
  organization: '2.5.4.10',
  commonName: '2.5.4.3',
  subjectKeyId: '2.5.29.14',
  keyUsage: '2.5.29.15',
  subjectAltName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  nameConstraints: '2.5.29.30',
  authorityKeyId: '2.5.29.35',
  extKeyUsage: '2.5.29.37',
  serverAuth: '1.3.6.1.5.5.7.3.1',
} as const
const KEY_USAGE = { digitalSignature: 0, keyCertSign: 5 } as const

const Kept = z.object({ key: z.string(), names: z.array(z.string()), certificate: z.string() })

const extension = (id: string, critical: boolean, value: Uint8Array) => sequence(oid(id), ...(critical ? [boolean(true)] : []), octetString(value))
const nameOf = (commonName: string) => sequence(setOf(sequence(oid(OIDS.organization), utf8String('Nexgile relay'))), setOf(sequence(oid(OIDS.commonName), utf8String(commonName))))
const sha1 = (bytes: Uint8Array) => new Uint8Array(createHash('sha1').update(bytes).digest())
const second = (ms: number) => new Date(Math.floor(ms / 1000) * 1000)

function serial(): Uint8Array {
  const bytes = new Uint8Array(randomBytes(16))
  bytes[0] = (bytes[0]! & 0x3f) | 0x40
  return bytes
}

/** The bytes of an IP address. */
export function ipBytes(text: string): Uint8Array {
  if (isIP(text) === 4) return Uint8Array.from(text.split('.').map(Number))
  const [head = '', tail] = text.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a: string, b: string, c: string, d: string) => `${(Number(a) * 256 + Number(b)).toString(16)}:${(Number(c) * 256 + Number(d)).toString(16)}`).split('::')
  const groups = (part: string) => (part === '' ? [] : part.split(':').map((g) => Number.parseInt(g, 16)))
  const [first, last] = [groups(head), tail === undefined ? [] : groups(tail)]
  return Uint8Array.from([...first, ...Array<number>(8 - first.length - last.length).fill(0), ...last].flatMap((g) => [g >> 8, g & 255]))
}

const publicBits = (spki: Uint8Array) => (children(readTlv(spki))[1] as Tlv).content.subarray(1)

interface Certificate {
  subject: Uint8Array
  issuer: Uint8Array
  spki: Uint8Array
  from: number
  to: number
  extensions: Uint8Array[]
}
function certificateOf(of: Certificate, key: KeyObject): string {
  const algorithm = sequence(oid(OIDS.ecdsaWithSha256))
  const tbs = sequence(explicit(0, integer(2)), integer(serial()), algorithm, of.issuer, sequence(time(second(of.from)), time(second(of.to))), of.subject, of.spki, explicit(3, sequence(...of.extensions)))
  return pem('CERTIFICATE', sequence(tbs, algorithm, bitString(new Uint8Array(sign('sha256', tbs, key)))))
}

/** Names and addresses that the authority is good for: of the other kind it is good for none, which has to be said too. */
function constraintsOf(names: readonly string[]): Uint8Array {
  const dns = names.filter((n) => !isIP(n)).map((n) => sequence(tlv(0x82, new TextEncoder().encode(n))))
  const ips = names.filter((n) => isIP(n)).map((n) => {
    const bytes = ipBytes(n)
    return sequence(tlv(0x87, Uint8Array.from([...bytes, ...bytes.map(() => 255)])))
  })
  const permitted = [...dns, ...ips]
  const everyIp = [4, 16].map((n) => sequence(tlv(0x87, new Uint8Array(n * 2))))
  const everyName = [sequence(tlv(0x82, new Uint8Array()))]
  // a permitted name of one kind says nothing about the other kind; and an address of the other family is not permitted by one of the first
  const excluded = [...(dns.length === 0 ? everyName : []), ...(ips.length === 0 ? everyIp : [])]
  const list = (tag: number, items: Uint8Array[]) => tlv(tag, Buffer.concat(items))
  return sequence(list(0xa0, permitted), ...(excluded.length > 0 ? [list(0xa1, excluded)] : []))
}

export interface Leaf {
  key: string
  cert: string
}

export class Authority {
  private readonly leaves = new Map<string, Leaf & { until: number }>()

  private constructor(
    private readonly key: KeyObject,
    /** PEM. */
    readonly certificate: string,
    private readonly names: ReadonlySet<string>,
    private readonly now: () => number,
  ) {}

  /** The one of the folder, with a certificate for exactly these names; it is made when there is none. */
  static in(folder: string, names: readonly string[], now: () => number = Date.now): Authority {
    const at = join(folder, 'systems-authority.json')
    const wanted = [...new Set(names)].sort()
    let kept: z.infer<typeof Kept> | null = null
    try {
      kept = Kept.parse(JSON.parse(readFileSync(at, 'utf8')))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${at} cannot be read. Take it away, and the relay makes a new one.`)
    }
    const key = kept ? createPrivateKey({ key: Buffer.from(kept.key, 'base64'), format: 'der', type: 'pkcs8' }) : generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey
    const isGood = kept && kept.names.join(' ') === wanted.join(' ') && Date.parse(new X509Certificate(kept.certificate).validTo) > now() + 365 * DAY
    if (kept && isGood) return new Authority(key, kept.certificate, new Set(wanted), now)
    const certificate = ownCertificate(key, wanted, now())
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    writeFileSync(`${at}.new`, `${JSON.stringify({ key: key.export({ format: 'der', type: 'pkcs8' }).toString('base64'), names: wanted, certificate }, null, 2)}\n`, { mode: 0o600 })
    chmodSync(`${at}.new`, 0o600)
    renameSync(`${at}.new`, at)
    return new Authority(key, certificate, new Set(wanted), now)
  }

  /** What the relay shows a program that asked for this name; null: the file does not have it. */
  leafFor(name: string): Leaf | null {
    if (!this.names.has(name)) return null
    const at = this.now()
    const made = this.leaves.get(name)
    if (made && made.until > at) return made
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const spki = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }))
    const issuer = new X509Certificate(this.certificate)
    const issuerSpki = new Uint8Array(issuer.publicKey.export({ type: 'spki', format: 'der' }))
    const cert = certificateOf(
      {
        // no name in it: some programs hold the common name to the constraints too, and it has room for 64 signs only
        subject: sequence(setOf(sequence(oid(OIDS.organization), utf8String('Nexgile relay')))),
        issuer: nameOf('Nexgile relay authority'),
        spki,
        from: at - DAY,
        to: at + LEAF_DAYS * DAY,
        extensions: [
          extension(OIDS.basicConstraints, true, sequence()),
          extension(OIDS.keyUsage, true, namedBits([KEY_USAGE.digitalSignature])),
          extension(OIDS.extKeyUsage, false, sequence(oid(OIDS.serverAuth))),
          extension(OIDS.subjectAltName, false, sequence(isIP(name) ? tlv(0x87, ipBytes(name)) : tlv(0x82, new TextEncoder().encode(name)))),
          extension(OIDS.subjectKeyId, false, octetString(sha1(publicBits(spki)))),
          extension(OIDS.authorityKeyId, false, sequence(implicitPrimitive(0, sha1(publicBits(issuerSpki))))),
        ],
      },
      this.key,
    )
    const leaf = { cert: `${cert}${this.certificate}`, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, until: at + (LEAF_DAYS - RENEW_DAYS) * DAY }
    this.leaves.set(name, leaf)
    return leaf
  }
}

function ownCertificate(key: KeyObject, names: readonly string[], now: number): string {
  const spki = new Uint8Array(createPublicKey(key).export({ type: 'spki', format: 'der' }))
  const subject = nameOf('Nexgile relay authority')
  return certificateOf(
    {
      subject,
      issuer: subject,
      spki,
      from: now - DAY,
      to: now + AUTHORITY_DAYS * DAY,
      extensions: [
        extension(OIDS.basicConstraints, true, sequence(boolean(true), integer(0))),
        extension(OIDS.keyUsage, true, namedBits([KEY_USAGE.keyCertSign])),
        extension(OIDS.nameConstraints, true, constraintsOf(names)),
        extension(OIDS.subjectKeyId, false, octetString(sha1(publicBits(spki)))),
      ],
    },
    key,
  )
}
