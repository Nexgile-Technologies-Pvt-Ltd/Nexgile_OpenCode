/**
 * The certificate with which a system signs in when it opens the connection (FLW-2, #2063). The connection ends at the proxy in front of this
 * program, so the proxy hands the certificate on in a header, as RFC 9440 says. It has asked for it; whose it is, is decided here.
 */
import { X509Certificate } from 'node:crypto'

export type CertificateProblem = 'no_certificate' | 'wrong_certificate' | 'old_certificate'

/** A certificate of a chain with long names has a few thousand signs. */
const LONGEST = 20_000

function read(source: string | Buffer): X509Certificate | null {
  try {
    return new X509Certificate(source)
  } catch {
    return null
  }
}

/** `:MIIC…:` of RFC 9440, the text of a PEM file with "%" signs as nginx and the load balancers of the clouds send it, or base64 alone. */
export function certificateIn(header: string): X509Certificate | null {
  const text = header.trim()
  if (text === '' || text.length > LONGEST) return null
  const rfc = /^:([A-Za-z0-9+/=]+):$/.exec(text)
  if (rfc) return read(Buffer.from(rfc[1]!, 'base64'))
  if (/^[A-Za-z0-9+/=]+$/.test(text)) return read(Buffer.from(text, 'base64'))
  try {
    const pem = decodeURIComponent(text)
    return pem.includes('-----BEGIN CERTIFICATE-----') ? read(pem) : null
  } catch {
    return null
  }
}

/** Null: this is no certificate. */
export const certificateOf = (pem: string): X509Certificate | null => (pem.length <= LONGEST && pem.trim().startsWith('-----BEGIN CERTIFICATE-----') ? read(pem) : null)

export interface CertificateRule {
  /** The certificate of the sender itself, or that of who has issued it. */
  certificates: readonly string[]
  /** One of these names has to stand in it. Needed when who has issued it issues them for others too. */
  names?: readonly string[] | undefined
}

export function certificateProblem(header: string | null, { certificates, names }: CertificateRule, now: Date): CertificateProblem | null {
  if (header === null || header.trim() === '') return 'no_certificate'
  const given = certificateIn(header)
  if (!given) return 'wrong_certificate'
  const known = certificates.map(certificateOf).filter((one) => one !== null)
  const isItself = known.some((one) => one.raw.equals(given.raw))
  if (!isItself && !known.some((one) => one.ca && isIssuedBy(given, one))) return 'wrong_certificate'
  if (names !== undefined && !names.some((name) => namesIn(given).includes(name.toLowerCase()))) return 'wrong_certificate'
  return now.getTime() < Date.parse(given.validFrom) || now.getTime() > Date.parse(given.validTo) ? 'old_certificate' : null
}

function isIssuedBy(given: X509Certificate, issuer: X509Certificate): boolean {
  try {
    return given.checkIssued(issuer) && given.verify(issuer.publicKey)
  } catch {
    return false
  }
}

/** Those for which it was made, and the one of its owner. In small letters. */
export function namesIn(certificate: X509Certificate): string[] {
  const others = (certificate.subjectAltName ?? '').split(/,\s*/).flatMap((one) => /^(?:DNS|URI|email):(.+)$/.exec(one)?.[1] ?? [])
  const own = certificate.subject?.split('\n').flatMap((one) => /^CN=(.+)$/.exec(one)?.[1] ?? []) ?? []
  return [...others, ...own].map((name) => name.toLowerCase())
}

export interface EndOfSender {
  /** Its own name, or that of who has issued it. */
  name: string
  /** It issues those of others. */
  isAuthority: boolean
  begin: Date
  end: Date
}
/** The certificates of a rule that nobody has put a newer one beside: one with the same name that holds longer takes the place of the one before. */
export function endsOfSenders({ certificates }: Pick<CertificateRule, 'certificates'>): EndOfSender[] {
  const all = certificates.map(certificateOf).filter((one) => one !== null).map((one): EndOfSender => ({ name: /^CN=(.+)$/m.exec(one.subject ?? '')?.[1] ?? one.serialNumber, isAuthority: one.ca, begin: new Date(one.validFrom), end: new Date(one.validTo) }))
  return all.filter((one) => !all.some((other) => other.name === one.name && other.end > one.end))
}
