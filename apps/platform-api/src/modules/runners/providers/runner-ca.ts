/**
 * The runner CA (OPS-11 M2, the trust plan on #437 of 2026-12-03): `RunnerTlsIssuer` from the environment's internal
 * CA, whose certificate is RUNNER_TLS_CA_FILE (which platform-api's `callRunner` and gateway trust) and whose key is
 * RUNNER_TLS_CA_KEY_FILE (platform-api's role is its only reader). The same CA issues platform-api's internal listener
 * certificate, so a runner trusts that listener through `NODE_EXTRA_CA_CERTS` on the CA file the provider mounts.
 *
 * Each runner instance gets its own leaf: a new ECDSA P-256 key, the SAN dNSName the adapter asks for (the sandbox's
 * cluster name), serverAuth only, `CA:FALSE`, digitalSignature only, a random 127-bit serial, valid for `validHours`
 * from five minutes ago (clock skew between platform-api and the runner's node), never beyond the CA's own expiry: in
 * the CA's last `validHours` a leaf ends with the CA, and in its last hour (MIN_LEAF_HOURS) none is issued. The
 * certificate is built with `der.ts` and signed with `node:crypto`; before it is handed out it is parsed back with
 * `X509Certificate` and checked against the CA's key and the name, so a builder bug can never ship a bad certificate.
 *
 * Refused when loading (startup) and again when the files change: a key that matches no certificate of the file, a
 * certificate without the CA basic constraint, one whose key usage lacks keyCertSign, one that is not valid yet or has
 * expired, and key types other than ECDSA P-256/P-384 and RSA (2048 bits or more). Refused when issuing: a name that
 * is not a lower-case DNS name, and a CA that expires within the hour. Nothing here logs or puts a key in an error.
 * platform-api's `runner_tls_ca_expiry_timestamp_seconds` reads `expiresAt` (index.ts), and the RunnerCaExpiring
 * alerts (infra/observability/alerts/runners.yaml) open tickets 45 and 14 days ahead.
 *
 * The files are read again when they change (a rotated secret mount), so a new CA needs no restart: during a rotation
 * RUNNER_TLS_CA_FILE holds the new and the old certificate, the key is the new one, and the CA bundle given to runners
 * is the whole file, so they trust platform-api's listener whichever of the two issued its certificate.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { bitString, boolean, children, explicit, implicitPrimitive, integer, namedBits, octetString, oid, pem, pemBlocks, readBoolean, readNamedBits, readOid, readSmallInteger, readTlv, sequence, setOf, TAG, time, utf8String, type Tlv, derNull, ia5String } from './der.ts'
import type { RunnerTlsIssuer, RunnerTlsMaterial } from './hosted.ts'
import { RunnerHostError, type HostCall } from './runner-host.ts'

export const OIDS = Object.freeze({
  ecdsaWithSha256: '1.2.840.10045.4.3.2',
  ecdsaWithSha384: '1.2.840.10045.4.3.3',
  sha256WithRsa: '1.2.840.113549.1.1.11',
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  subjectKeyIdentifier: '2.5.29.14',
  keyUsage: '2.5.29.15',
  subjectAltName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  authorityKeyIdentifier: '2.5.29.35',
  extKeyUsage: '2.5.29.37',
  serverAuth: '1.3.6.1.5.5.7.3.1',
})

/** KeyUsage bit numbers (RFC 5280 4.2.1.3). */
export const KEY_USAGE = Object.freeze({ digitalSignature: 0, keyEncipherment: 2, keyCertSign: 5, cRLSign: 6 })

/** How far a leaf's notBefore is set back, for a runner node whose clock is behind platform-api's. */
export const BACKDATE_MS = 5 * 60_000
/** The longest leaf validity asked of the CA (a runner instance lives far shorter; the adapter asks 720 h). */
export const MAX_VALID_HOURS = 24 * 397
/**
 * The certificate of platform-api's own listener, which a person makes once (CTL-10, infra/single-customer/first-start.ts):
 * as long as the authority of an installation, so that nobody has to think of it in between.
 */
export const LISTENER_VALID_HOURS = 24 * 3652
/** The shortest leaf issued: a leaf is cut to end with the CA, and refused when less than this would be left. */
export const MIN_LEAF_HOURS = 1

// `_` in a label after the first: Fly.io's DNS names a runner's Machine `<sandbox>.<key>.kv._metadata.<app>.internal`
// (fly-machines-host.ts). The first label, the sandbox's own name, stays letters, digits and `-`.
const DNS_NAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?)*$/

// ── Reading a certificate ───────────────────────────────────────────────────────────────────────────────────────

export interface ParsedCertificate {
  der: Uint8Array
  issuer: Uint8Array
  subject: Uint8Array
  /** The SubjectPublicKeyInfo TLV. */
  spki: Uint8Array
  /** The subjectPublicKey BIT STRING's bytes (for key identifiers). */
  publicKeyBits: Uint8Array
  notBefore: Date
  notAfter: Date
  basicConstraints: { ca: boolean; pathLen: number | null; critical: boolean } | null
  keyUsage: { bits: number[]; critical: boolean } | null
  subjectKeyId: Uint8Array | null
  extendedKeyUsage: string[] | null
  dnsNames: string[]
}

function readTime(t: Tlv): Date {
  const text = new TextDecoder().decode(t.content)
  const m = t.tag === TAG.UTC_TIME ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text) : t.tag === TAG.GENERALIZED_TIME ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text) : null
  if (!m) throw new Error('a certificate time is not UTCTime or GeneralizedTime in UTC')
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number]
  const year = t.tag === TAG.UTC_TIME ? (y < 50 ? 2000 + y : 1900 + y) : y
  return new Date(Date.UTC(year, mo - 1, d, h, mi, s))
}

/** The parts of an X.509 certificate the CA needs, read from its DER (RFC 5280 4.1). */
export function parseCertificate(der: Uint8Array): ParsedCertificate {
  const cert = readTlv(der)
  if (cert.tag !== TAG.SEQUENCE || cert.end !== der.length) throw new Error('not a DER certificate')
  const [tbs] = children(cert)
  if (!tbs || tbs.tag !== TAG.SEQUENCE) throw new Error('not a DER certificate')
  const fields = children(tbs)
  let i = fields[0]?.tag === 0xa0 ? 1 : 0
  const take = () => {
    const f = fields[i++]
    if (!f) throw new Error('a certificate field is missing')
    return f
  }
  take() // serialNumber
  take() // signature
  const issuer = take()
  const validity = children(take())
  const subject = take()
  const spki = take()
  const [, keyBits] = children(spki)
  if (!keyBits || keyBits.tag !== TAG.BIT_STRING) throw new Error('the public key is not a BIT STRING')
  const out: ParsedCertificate = {
    der,
    issuer: issuer.bytes,
    subject: subject.bytes,
    spki: spki.bytes,
    publicKeyBits: keyBits.content.subarray(1),
    notBefore: readTime(validity[0] as Tlv),
    notAfter: readTime(validity[1] as Tlv),
    basicConstraints: null,
    keyUsage: null,
    subjectKeyId: null,
    extendedKeyUsage: null,
    dnsNames: [],
  }
  for (; i < fields.length; i++) {
    const f = fields[i] as Tlv
    if (f.tag !== 0xa3) continue
    const [list] = children(f)
    for (const ext of children(list as Tlv)) {
      const parts = children(ext)
      const id = readOid(parts[0] as Tlv)
      const critical = parts.length === 3 ? readBoolean(parts[1] as Tlv) : false
      const value = readTlv((parts[parts.length - 1] as Tlv).content)
      if (id === OIDS.basicConstraints) {
        const inner = children(value)
        let ca = false
        let pathLen: number | null = null
        for (const x of inner) {
          if (x.tag === TAG.BOOLEAN) ca = readBoolean(x)
          else if (x.tag === TAG.INTEGER) pathLen = readSmallInteger(x)
        }
        out.basicConstraints = { ca, pathLen, critical }
      } else if (id === OIDS.keyUsage) out.keyUsage = { bits: readNamedBits(value), critical }
      else if (id === OIDS.subjectKeyIdentifier) out.subjectKeyId = value.content.slice()
      else if (id === OIDS.extKeyUsage) out.extendedKeyUsage = children(value).map(readOid)
      else if (id === OIDS.subjectAltName) out.dnsNames = children(value).filter((n) => n.tag === 0x82).map((n) => new TextDecoder().decode(n.content))
    }
  }
  return out
}

// ── The CA ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface Signer {
  algorithmId: Uint8Array
  hash: 'sha256' | 'sha384'
}

function signerOf(key: KeyObject): Signer {
  if (key.asymmetricKeyType === 'ec') {
    const curve = key.asymmetricKeyDetails?.namedCurve
    if (curve === 'prime256v1' || curve === 'P-256') return { algorithmId: sequence(oid(OIDS.ecdsaWithSha256)), hash: 'sha256' }
    if (curve === 'secp384r1' || curve === 'P-384') return { algorithmId: sequence(oid(OIDS.ecdsaWithSha384)), hash: 'sha384' }
    throw new Error(`the CA key is on curve ${curve ?? 'unknown'}; ECDSA P-256 or P-384 is needed`)
  }
  if (key.asymmetricKeyType === 'rsa') {
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new Error('the CA key is RSA shorter than 2048 bits')
    return { algorithmId: sequence(oid(OIDS.sha256WithRsa), derNull()), hash: 'sha256' }
  }
  throw new Error(`the CA key is ${key.asymmetricKeyType ?? 'of an unknown type'}; ECDSA P-256, P-384 or RSA is needed`)
}

const sha1 = (bytes: Uint8Array) => new Uint8Array(createHash('sha1').update(bytes).digest())

/** A CA that can issue now: its key, signer, subject (byte for byte, the leaves' issuer) and key identifier. */
export interface LoadedRunnerCa {
  key: KeyObject
  publicKey: KeyObject
  signer: Signer
  certificate: ParsedCertificate
  /** The CA certificate that matches the key, as PEM. */
  certificatePem: string
  /** Every certificate of the file, as PEM (what runners trust). */
  bundlePem: string
  selfIssued: boolean
  keyId: Uint8Array
}

/**
 * Checks a CA certificate file (one or more PEM certificates) and the PEM key against each other at `now`; throws an
 * Error naming the problem (never the key). The certificate is the one of the file whose public key is the key's.
 */
export function loadRunnerCa(certFileText: string, keyPem: string, now: number = Date.now()): LoadedRunnerCa {
  let key: KeyObject
  try {
    key = createPrivateKey(keyPem)
  } catch {
    throw new Error('the CA key is not a PEM private key')
  }
  if (key.type !== 'private') throw new Error('the CA key is not a private key')
  const signer = signerOf(key)
  const publicKey = createPublicKey(key)
  const spki = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }))
  const blocks = pemBlocks(certFileText, 'CERTIFICATE')
  if (blocks.length === 0) throw new Error('the CA file holds no PEM certificate')
  let match: { parsed: ParsedCertificate; x509: X509Certificate } | null = null
  for (const der of blocks) {
    let x509: X509Certificate
    let parsed: ParsedCertificate
    try {
      x509 = new X509Certificate(der)
      parsed = parseCertificate(der)
    } catch {
      throw new Error('the CA file holds a certificate that cannot be parsed')
    }
    if (Buffer.compare(Buffer.from(parsed.spki), Buffer.from(spki)) === 0) {
      match = { parsed, x509 }
      break
    }
  }
  if (!match || !match.x509.checkPrivateKey(key)) throw new Error('the CA key does not belong to any certificate of the CA file (they do not match)')
  const c = match.parsed
  if (!c.basicConstraints?.ca) throw new Error('the CA certificate is not a certificate authority (no CA:TRUE basic constraint)')
  if (c.keyUsage && !c.keyUsage.bits.includes(KEY_USAGE.keyCertSign)) throw new Error('the CA certificate may not sign certificates (its key usage lacks keyCertSign)')
  if (!match.x509.ca) throw new Error('the CA certificate is not a certificate authority as TLS libraries read it')
  if (now < c.notBefore.getTime()) throw new Error(`the CA certificate is not valid until ${c.notBefore.toISOString()}`)
  if (now >= c.notAfter.getTime()) throw new Error(`the CA certificate expired on ${c.notAfter.toISOString()}`)
  return {
    key,
    publicKey,
    signer,
    certificate: c,
    certificatePem: pem('CERTIFICATE', c.der),
    bundlePem: blocks.map((b) => pem('CERTIFICATE', b)).join(''),
    selfIssued: Buffer.compare(Buffer.from(c.subject), Buffer.from(c.issuer)) === 0,
    keyId: c.subjectKeyId ?? sha1(c.publicKeyBits),
  }
}

function extension(id: string, critical: boolean, value: Uint8Array): Uint8Array {
  return sequence(oid(id), ...(critical ? [boolean(true)] : []), octetString(value))
}

function name(parts: Array<[string, string]>): Uint8Array {
  return sequence(...parts.map(([type, value]) => setOf(sequence(oid(type), utf8String(value)))))
}

/** A random positive serial of 16 octets whose top byte is 0x40 to 0x7F (127 random bits, minimal DER, never zero). */
function serial(): Uint8Array {
  const bytes = new Uint8Array(randomBytes(16))
  bytes[0] = ((bytes[0] as number) & 0x3f) | 0x40
  return bytes
}

/** Issues one leaf certificate (the runner's RPC certificate) under `ca`. Exported for the tests; use `RunnerCaIssuer`. */
export function issueLeaf(ca: LoadedRunnerCa, request: { dnsName: string; validHours: number; /** MCH-9: a runner on a customer's machine is called by its port there, `127.0.0.1`. */ ipv4?: string; /** platform-api's own listener, not a runner. */ isListener?: true }, now: number): RunnerTlsMaterial {
  const { dnsName, validHours, ipv4 } = request
  const longest = request.isListener ? LISTENER_VALID_HOURS : MAX_VALID_HOURS
  if (ipv4 !== undefined && !isIPv4(ipv4)) throw new RunnerHostError('invalid', 'runner CA: the certificate address must be an IPv4 address')
  if (typeof dnsName !== 'string' || !DNS_NAME.test(dnsName)) throw new RunnerHostError('invalid', 'runner CA: the certificate name must be a lower-case DNS name')
  if (!Number.isInteger(validHours) || validHours < 1 || validHours > longest) throw new RunnerHostError('invalid', `runner CA: validHours must be a whole number from 1 to ${longest}`)
  const caFrom = ca.certificate.notBefore.getTime()
  const caTo = ca.certificate.notAfter.getTime()
  if (now < caFrom || now >= caTo) throw new RunnerHostError('invalid', `runner CA: the CA is not valid now (valid ${ca.certificate.notBefore.toISOString()} to ${ca.certificate.notAfter.toISOString()}); renew it`)
  const notBefore = new Date(Math.max(caFrom, Math.floor((now - BACKDATE_MS) / 1000) * 1000))
  // Never past the CA's own expiry: in the CA's last `validHours` the leaf ends with the CA (the expiry alert has
  // fired long before), and below MIN_LEAF_HOURS it is refused, since a runner would barely start before it expired.
  const caEnd = Math.floor(caTo / 1000) * 1000
  if (caEnd - now < MIN_LEAF_HOURS * 3_600_000) {
    throw new RunnerHostError('invalid', `runner CA: the CA expires ${ca.certificate.notAfter.toISOString()}, less than ${MIN_LEAF_HOURS} h from now, so no runner certificate is issued; renew the CA`)
  }
  const notAfter = new Date(Math.min(Math.floor((now + validHours * 3_600_000) / 1000) * 1000, caEnd))

  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const spki = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }))
  const spkiTlv = readTlv(spki)
  const keyBits = (children(spkiTlv)[1] as Tlv).content.subarray(1)
  const label = dnsName.split('.')[0] as string
  const tbs = sequence(
    explicit(0, integer(2)),
    integer(serial()),
    ca.signer.algorithmId,
    ca.certificate.subject,
    sequence(time(notBefore), time(notAfter)),
    name([[OIDS.commonName, label]]),
    spki,
    explicit(
      3,
      sequence(
        extension(OIDS.basicConstraints, true, sequence()),
        extension(OIDS.keyUsage, true, namedBits([KEY_USAGE.digitalSignature])),
        extension(OIDS.extKeyUsage, false, sequence(oid(OIDS.serverAuth))),
        extension(OIDS.subjectAltName, false, sequence(ia5String(dnsName, 0x82), ...(ipv4 === undefined ? [] : [implicitPrimitive(7, new Uint8Array(ipv4.split('.').map(Number)))]))),
        extension(OIDS.subjectKeyIdentifier, false, octetString(sha1(keyBits))),
        extension(OIDS.authorityKeyIdentifier, false, sequence(implicitPrimitive(0, ca.keyId))),
      ),
    ),
  )
  const signature = new Uint8Array(sign(ca.signer.hash, tbs, ca.key))
  const der = sequence(tbs, ca.signer.algorithmId, bitString(signature))

  // The certificate leaves only once it parses, verifies against the CA's key and names `dnsName`.
  const x509 = new X509Certificate(der)
  if (!x509.verify(ca.publicKey) || x509.checkHost(dnsName) === undefined || (ipv4 !== undefined && x509.checkIP(ipv4) === undefined) || x509.ca || !x509.checkIssued(new X509Certificate(ca.certificate.der))) {
    throw new RunnerHostError('unavailable', 'runner CA: the issued certificate did not verify')
  }
  const leafPem = pem('CERTIFICATE', der)
  return {
    // An intermediate CA's certificate goes with the leaf, so a client that trusts only the root builds the chain.
    certPem: ca.selfIssued ? leafPem : leafPem + ca.certificatePem,
    keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    caPem: ca.bundlePem,
  }
}

export interface RunnerCaIssuerOptions {
  /** RUNNER_TLS_CA_FILE: the CA certificate (and, during a rotation, the previous one), PEM. */
  certFile: string
  /** RUNNER_TLS_CA_KEY_FILE: the CA's private key, PEM. */
  keyFile: string
  now?: () => number
}

/** `RunnerTlsIssuer` over the CA files; throws at construction when they are unusable (startup stops). */
export class RunnerCaIssuer implements RunnerTlsIssuer {
  private ca: LoadedRunnerCa | null = null
  private failure: string | null = null
  private stamp = ''
  private readonly now: () => number

  constructor(private readonly o: RunnerCaIssuerOptions) {
    this.now = o.now ?? Date.now
    this.reload(true)
  }

  /** The CA's expiry, from the files as they are now (the expiry alert's gauge); null while they do not load. */
  get expiresAt(): Date | null {
    this.reload(false)
    return this.ca?.certificate.notAfter ?? null
  }

  async issue(request: { runnerInstanceId: string; dnsName: string; validHours: number }, c: HostCall): Promise<RunnerTlsMaterial> {
    if (c.signal.aborted) throw new RunnerHostError('timeout', 'runner CA: the deadline passed before the certificate was issued')
    this.reload(false)
    if (!this.ca) throw new RunnerHostError('invalid', `runner CA: ${this.failure ?? 'not loaded'}`)
    return issueLeaf(this.ca, request, this.now())
  }

  private fingerprint(): string {
    const parts: string[] = []
    for (const file of [this.o.certFile, this.o.keyFile]) {
      try {
        const s = statSync(file)
        parts.push(`${s.ino}:${s.size}:${s.mtimeMs}`)
      } catch {
        parts.push('missing')
      }
    }
    return parts.join('|')
  }

  private reload(first: boolean): void {
    const stamp = this.fingerprint()
    if (!first && stamp === this.stamp) return
    this.stamp = stamp
    let certText: string
    let keyText: string
    try {
      certText = readFileSync(this.o.certFile, 'utf8')
    } catch {
      return this.fail(first, `cannot read the CA certificate file ${this.o.certFile}`)
    }
    try {
      keyText = readFileSync(this.o.keyFile, 'utf8')
    } catch {
      return this.fail(first, `cannot read the CA key file ${this.o.keyFile}`)
    }
    try {
      this.ca = loadRunnerCa(certText, keyText, this.now())
      this.failure = null
    } catch (err) {
      this.fail(first, err instanceof Error ? err.message : String(err))
    }
  }

  private fail(first: boolean, message: string): void {
    // A rotated pair that does not check out is never used, and neither is the old one: fail closed until it is fixed.
    this.ca = null
    this.failure = message
    if (first) throw new Error(`runner CA: ${message}`)
  }
}

// ── A CA for tests and the environment's CA script ─────────────────────────────────────────────────────────────

export interface NewCaOptions {
  commonName: string
  notBefore?: Date
  notAfter?: Date
  /** Default ec-p256. */
  keyType?: 'ec-p256' | 'ec-p384' | 'rsa-2048'
  /** False makes a certificate without the CA constraint (tests of the refusal). */
  ca?: boolean
  /** Default keyCertSign and cRLSign; null leaves the extension out. */
  keyUsage?: number[] | null
  /** Sign with this CA instead of self-signing (an intermediate). */
  issuer?: LoadedRunnerCa
}

/** A new CA certificate and key, PEM. The environment's CA is made once at the first apply, never by OpenTofu. */
export function createRunnerCa(o: NewCaOptions): { certPem: string; keyPem: string } {
  const now = Date.now()
  const notBefore = o.notBefore ?? new Date(Math.floor((now - BACKDATE_MS) / 1000) * 1000)
  const notAfter = o.notAfter ?? new Date(Math.floor((now + 5 * 365 * 86_400_000) / 1000) * 1000)
  const pair =
    o.keyType === 'rsa-2048'
      ? generateKeyPairSync('rsa', { modulusLength: 2048 })
      : generateKeyPairSync('ec', { namedCurve: o.keyType === 'ec-p384' ? 'secp384r1' : 'prime256v1' })
  const spki = new Uint8Array(pair.publicKey.export({ type: 'spki', format: 'der' }))
  const keyBits = (children(readTlv(spki))[1] as Tlv).content.subarray(1)
  const subject = name([
    [OIDS.organization, 'Nexgile'],
    [OIDS.commonName, o.commonName],
  ])
  const signerKey = o.issuer?.key ?? pair.privateKey
  const signer = o.issuer?.signer ?? signerOf(pair.privateKey)
  const ku = o.keyUsage === undefined ? [KEY_USAGE.keyCertSign, KEY_USAGE.cRLSign] : o.keyUsage
  const extensions = [
    extension(OIDS.basicConstraints, true, o.ca === false ? sequence() : sequence(boolean(true))),
    ...(ku === null ? [] : [extension(OIDS.keyUsage, true, namedBits(ku))]),
    extension(OIDS.subjectKeyIdentifier, false, octetString(sha1(keyBits))),
    ...(o.issuer ? [extension(OIDS.authorityKeyIdentifier, false, sequence(implicitPrimitive(0, o.issuer.keyId)))] : []),
  ]
  const tbs = sequence(
    explicit(0, integer(2)),
    integer(serial()),
    signer.algorithmId,
    o.issuer?.certificate.subject ?? subject,
    sequence(time(notBefore), time(notAfter)),
    subject,
    spki,
    explicit(3, sequence(...extensions)),
  )
  const der = sequence(tbs, signer.algorithmId, bitString(new Uint8Array(sign(signer.hash, tbs, signerKey))))
  return { certPem: pem('CERTIFICATE', der), keyPem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string }
}
