/**
 * Minimal X.509 certificate generation with node:crypto (no dependencies).
 *
 * Office add-ins must be served over HTTPS, so the Office bridge needs a certificate for
 * localhost that Office (and the browser, for Office on the web) trusts. We create a local
 * certificate authority the user trusts once, and a short-lived localhost certificate signed by
 * it — the same setup Microsoft's office-addin-dev-certs uses.
 *
 * Only what those two certificates need is implemented: a DER encoder, RSA keys, SHA-256 RSA
 * signatures, and the basicConstraints / keyUsage / extKeyUsage / subjectAltName /
 * subject+authority key identifier extensions.
 */

import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'

// ── DER encoding ─────────────────────────────────────────────────────────────

function length(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n])
  const bytes: number[] = []
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

export function tlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), length(value.length), value])
}

const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items))
const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items))
const octets = (value: Buffer) => tlv(0x04, value)
const utf8 = (value: string) => tlv(0x0c, Buffer.from(value, 'utf8'))
const bool = (value: boolean) => tlv(0x01, Buffer.from([value ? 0xff : 0x00]))
const explicit = (n: number, value: Buffer) => tlv(0xa0 + n, value)

function integer(value: Buffer | number): Buffer {
  let bytes = typeof value === 'number' ? Buffer.from([value]) : value
  // Strip leading zeros, then keep the number positive (a set high bit would make it negative).
  while (bytes.length > 1 && bytes[0] === 0 && (bytes[1]! & 0x80) === 0) bytes = bytes.subarray(1)
  if (bytes[0]! & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes])
  return tlv(0x02, bytes)
}

function bitString(value: Buffer, unusedBits = 0): Buffer {
  return tlv(0x03, Buffer.concat([Buffer.from([unusedBits]), value]))
}

export function oid(dotted: string): Buffer {
  const parts = dotted.split('.').map(Number)
  const bytes: number[] = [parts[0]! * 40 + parts[1]!]
  for (const part of parts.slice(2)) {
    const chunk: number[] = [part & 0x7f]
    for (let v = Math.floor(part / 128); v > 0; v = Math.floor(v / 128)) chunk.unshift((v & 0x7f) | 0x80)
    bytes.push(...chunk)
  }
  return tlv(0x06, Buffer.from(bytes))
}

function time(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0')
  const body = `${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  const year = date.getUTCFullYear()
  // RFC 5280: UTCTime through 2049, GeneralizedTime from 2050.
  return year < 2050
    ? tlv(0x17, Buffer.from(`${pad(year % 100)}${body}`, 'ascii'))
    : tlv(0x18, Buffer.from(`${year}${body}`, 'ascii'))
}

// ── Certificate pieces ───────────────────────────────────────────────────────

const OID = {
  sha256WithRSA: '1.2.840.113549.1.1.11',
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  subjectAltName: '2.5.29.17',
  subjectKeyId: '2.5.29.14',
  authorityKeyId: '2.5.29.35',
  serverAuth: '1.3.6.1.5.5.7.3.1',
  clientAuth: '1.3.6.1.5.5.7.3.2',
} as const

function name(commonName: string, organization: string): Buffer {
  return seq(
    set(seq(oid(OID.organization), utf8(organization))),
    set(seq(oid(OID.commonName), utf8(commonName))),
  )
}

function extension(id: string, critical: boolean, value: Buffer): Buffer {
  return critical ? seq(oid(id), bool(true), octets(value)) : seq(oid(id), octets(value))
}

/** SHA-1 of the public key bits (RFC 5280 method 1). For RSA these are the PKCS#1 RSAPublicKey. */
function keyId(publicKey: KeyObject): Buffer {
  return createHash('sha1').update(publicKey.export({ type: 'pkcs1', format: 'der' })).digest()
}

function ipBytes(ip: string): Buffer {
  if (ip.includes(':')) {
    // Expand "::1"-style IPv6.
    const [head = '', tail = ''] = ip.split('::')
    const h = head ? head.split(':') : []
    const t = tail ? tail.split(':') : []
    const groups = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t]
    return Buffer.from(groups.flatMap(g => { const v = parseInt(g || '0', 16); return [v >> 8, v & 0xff] }))
  }
  return Buffer.from(ip.split('.').map(Number))
}

export interface CertificateSpec {
  commonName: string
  organization: string
  publicKey: KeyObject
  /** Key that signs the certificate (the CA's, or the certificate's own for a root) */
  signingKey: KeyObject
  /** Issuer name parts (defaults to the subject: self-signed) */
  issuer?: { commonName: string; organization: string; publicKey: KeyObject }
  notBefore: Date
  notAfter: Date
  isCa: boolean
  /** What a certificate that is no authority proves: a server (the default), or whoever calls one */
  usage?: 'server' | 'client'
  dnsNames?: string[]
  ipAddresses?: string[]
}

/** DER-encoded X.509 v3 certificate. */
export function createCertificateDer(spec: CertificateSpec): Buffer {
  const algorithm = seq(oid(OID.sha256WithRSA), tlv(0x05, Buffer.alloc(0)))
  const issuer = spec.issuer ?? { commonName: spec.commonName, organization: spec.organization, publicKey: spec.publicKey }
  const serial = randomBytes(16)
  serial[0] = serial[0]! & 0x7f

  const extensions: Buffer[] = [
    extension(OID.basicConstraints, true, spec.isCa ? seq(bool(true), integer(0)) : seq()),
    // keyUsage bits: CA = keyCertSign(5) | cRLSign(6); server = digitalSignature(0) | keyEncipherment(2).
    extension(OID.keyUsage, true, spec.isCa ? bitString(Buffer.from([0x06]), 1) : bitString(Buffer.from([0xa0]), 5)),
    extension(OID.subjectKeyId, false, octets(keyId(spec.publicKey))),
    extension(OID.authorityKeyId, false, seq(tlv(0x80, keyId(issuer.publicKey)))),
  ]
  if (!spec.isCa) {
    extensions.push(extension(OID.extKeyUsage, false, seq(oid(spec.usage === 'client' ? OID.clientAuth : OID.serverAuth))))
    const names = [
      ...(spec.dnsNames ?? []).map(dns => tlv(0x82, Buffer.from(dns, 'ascii'))),
      ...(spec.ipAddresses ?? []).map(ip => tlv(0x87, ipBytes(ip))),
    ]
    if (names.length > 0) extensions.push(extension(OID.subjectAltName, false, seq(...names)))
  }

  const tbs = seq(
    explicit(0, integer(2)),
    integer(serial),
    algorithm,
    name(issuer.commonName, issuer.organization),
    seq(time(spec.notBefore), time(spec.notAfter)),
    name(spec.commonName, spec.organization),
    spec.publicKey.export({ type: 'spki', format: 'der' }),
    explicit(3, seq(...extensions)),
  )
  const signature = sign('sha256', tbs, spec.signingKey)
  return seq(tbs, algorithm, bitString(signature))
}

export function derToPem(der: Buffer, label = 'CERTIFICATE'): string {
  const b64 = der.toString('base64').match(/.{1,64}/g)!.join('\n')
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`
}

export function newRsaKeyPair(): { publicKey: KeyObject; privateKey: KeyObject } {
  return generateKeyPairSync('rsa', { modulusLength: 2048 })
}
