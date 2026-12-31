/** A certificate authority that a made-up system makes itself, so that a program reaches it with TLS as it reaches a real one: it trusts this authority by its settings. */
import { createPrivateKey, createPublicKey, type KeyObject, X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCertificateDer, derToPem, newRsaKeyPair } from './certificates.ts'

const DAY = 86_400_000
const ORGANIZATION = 'Nexgile development'

export interface Authority { certificate: string; key: string }

const pemOf = (key: KeyObject): string => key.export({ type: 'pkcs8', format: 'pem' }) as string

/** Two that one program trusts have names of their own: a program looks for the right one by its name. */
export function newAuthority(name: string): Authority {
  const { publicKey, privateKey } = newRsaKeyPair()
  const certificate = createCertificateDer({ commonName: name, organization: ORGANIZATION, publicKey, signingKey: privateKey, notBefore: new Date(Date.now() - DAY), notAfter: new Date(Date.now() + 730 * DAY), isCa: true })
  return { certificate: derToPem(certificate), key: pemOf(privateKey) }
}

/** The one of the folder, as long as it holds for another month. Its certificate is `authority.pem` there. */
export function authorityIn(folder: string, name: string): Authority {
  const [certificateAt, keyAt] = [join(folder, 'authority.pem'), join(folder, 'authority.key')]
  if (existsSync(certificateAt) && existsSync(keyAt)) {
    const kept = { certificate: readFileSync(certificateAt, 'utf8'), key: readFileSync(keyAt, 'utf8') }
    if (Date.parse(new X509Certificate(kept.certificate).validTo) > Date.now() + 30 * DAY) return kept
  }
  const made = newAuthority(name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(keyAt, made.key, { mode: 0o600 })
  writeFileSync(certificateAt, made.certificate)
  return made
}

/** What a server with these names shows, signed by the authority; and with these IP addresses, for a program that calls it by one. */
export function certificateFor(authority: Authority, names: readonly [string, ...string[]], ipAddresses: readonly string[] = []): { cert: string; key: string } {
  const signingKey = createPrivateKey(authority.key)
  const { publicKey, privateKey } = newRsaKeyPair()
  const commonName = /^CN=(.+)$/m.exec(new X509Certificate(authority.certificate).subject)![1]!
  const issuer = { commonName, organization: ORGANIZATION, publicKey: createPublicKey(signingKey) }
  const certificate = createCertificateDer({ commonName: names[0], organization: ORGANIZATION, publicKey, signingKey, issuer, notBefore: new Date(Date.now() - DAY), notAfter: new Date(Date.now() + 90 * DAY), isCa: false, dnsNames: [...names], ipAddresses: [...ipAddresses] })
  return { cert: derToPem(certificate), key: pemOf(privateKey) }
}
