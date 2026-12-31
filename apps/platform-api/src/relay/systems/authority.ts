/**
 * MCH-12 (#2337): whether the certificate that a relay sent is one that programs in a workspace may trust: a certificate authority that is
 * good for the names of the relay's own systems and for no other name (name constraints of RFC 5280, which every program checks). One
 * without that could answer for any address of the internet, so nothing here takes it.
 */
import { X509Certificate } from 'node:crypto'
import { isIP } from 'node:net'
import { children, DerError, pemBlocks, readBoolean, readOid, readTlv, TAG, type Tlv } from '../../modules/runners/providers/der.ts'

const NAME_CONSTRAINTS = '2.5.29.30'
/** The kinds of names in a GeneralName: a DNS name, and an IP address with its mask. */
const DNS = 0x82
const IP = 0x87

export type AuthorityProblem = 'not_one_certificate' | 'no_authority' | 'expired' | 'names_not_limited' | 'other_names'

/** An address as RFC 5952 writes it, for a comparison: an IPv6 address has many ways to be written. */
const sameForm = (host: string): string => (isIP(host) === 6 ? new URL(`http://[${host}]/`).hostname.slice(1, -1) : host.toLowerCase())

const addressOf = (bytes: Uint8Array): string =>
  bytes.length === 4 ? [...bytes].join('.') : sameForm(Array.from({ length: 8 }, (_, i) => ((bytes[i * 2]! << 8) | bytes[i * 2 + 1]!).toString(16)).join(':'))

/** The names that the certificate is good for; null: it does not say so in a way that every program has to obey. */
function permittedNames(der: Uint8Array): string[] | null {
  const tbs = children(readTlv(der))[0]!
  const extensions = children(tbs).find((t) => t.tag === 0xa3)
  if (!extensions) return null
  const found = children(children(extensions)[0]!).map((e) => children(e)).find((e) => readOid(e[0]!) === NAME_CONSTRAINTS)
  if (!found) return null
  const isCritical = found.length === 3 && readBoolean(found[1]!)
  const value = found.at(-1)!
  if (!isCritical || value.tag !== TAG.OCTET_STRING) return null
  const [permitted, excluded] = [0xa0, 0xa1].map((tag) => children(readTlv(value.content)).find((t) => t.tag === tag))
  const subtrees = (list: Tlv | undefined) => (list ? children(list).map((s) => children(s)[0]!) : [])
  const names: string[] = []
  const has = { dns: false, v4: false, v6: false }
  for (const { tag, content } of subtrees(permitted)) {
    if (tag === DNS) {
      has.dns = true
      names.push(new TextDecoder().decode(content))
    } else if (tag === IP && (content.length === 8 || content.length === 32)) {
      const half = content.length / 2
      // one address, not a network
      if (content.subarray(half).some((b) => b !== 255)) return null
      has[half === 4 ? 'v4' : 'v6'] = true
      names.push(addressOf(content.subarray(0, half)))
    } else return null
  }
  // of a kind that is not named, everything would be permitted: it has to be excluded
  const none = subtrees(excluded)
  const isShut = (tag: number, length: number) => none.some((n) => n.tag === tag && n.content.length === length && n.content.every((b) => b === 0))
  if (!has.dns && !isShut(DNS, 0)) return null
  if (!has.v4 && !has.v6 && !(isShut(IP, 8) && isShut(IP, 32))) return null
  return names
}

/** Null: programs may trust it, for `hosts` and nothing else. */
export function authorityProblem(text: string, hosts: readonly string[], now: number): AuthorityProblem | null {
  try {
    const blocks = pemBlocks(text, 'CERTIFICATE')
    if (blocks.length !== 1) return 'not_one_certificate'
    const certificate = new X509Certificate(blocks[0]!)
    if (!certificate.ca || !certificate.verify(certificate.publicKey)) return 'no_authority'
    if (Date.parse(certificate.validTo) < now) return 'expired'
    const names = permittedNames(blocks[0]!)
    if (!names || names.length === 0) return 'names_not_limited'
    const offered = new Set(hosts.map(sameForm))
    return names.every((n) => offered.has(n)) ? null : 'other_names'
  } catch (err) {
    if (err instanceof DerError) return 'names_not_limited'
    return 'not_one_certificate'
  }
}
