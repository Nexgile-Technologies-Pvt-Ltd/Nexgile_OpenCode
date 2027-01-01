/**
 * The certificate with which the bot proves itself at Microsoft Entra in place of its secret (CHN-2): a statement signed with its key,
 * https://learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials (read on 28 December 2026)
 */
import { createHash, createPrivateKey, type KeyObject, X509Certificate } from 'node:crypto'
import { SignJWT } from 'jose'

/** "nbf … exp: 5 to 10 minutes" */
const HOLDS_S = 5 * 60
const LEAST_BITS = 2048

interface Certificate {
  key: KeyObject
  thumbprint: string
  until: Date
}

/** What can be wrong with it, each as the end of a sentence ("This text …"). */
export const CERTIFICATE_PROBLEMS = {
  noCertificate: 'has no certificate in it, which begins with "-----BEGIN CERTIFICATE-----"',
  noKey: 'has no private key in it, which begins with "-----BEGIN PRIVATE KEY-----"', // gitleaks:allow
  password: 'has a key with a password. Give it without one: it is stored encrypted here',
  weak: `is not made with an RSA key of ${LEAST_BITS} bits or more, which Microsoft needs`,
  notOne: 'has a certificate and a key that do not belong together',
  unreadable: 'cannot be read: it is the text of a PEM file with the certificate and its private key',
} as const

/** Reads a certificate and its key from one text. What is wrong with it is said in the words of the page, without a part of it. */
export function readCertificate(pem: string): Certificate | { problem: string } {
  const both = [/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/.exec(pem)?.[0], /-----BEGIN (?:RSA |ENCRYPTED )?PRIVATE KEY-----[^]+?-----END (?:RSA |ENCRYPTED )?PRIVATE KEY-----/.exec(pem)?.[0]]
  const [certificate, privateKey] = both
  if (certificate === undefined) return { problem: CERTIFICATE_PROBLEMS.noCertificate }
  if (privateKey === undefined) return { problem: CERTIFICATE_PROBLEMS.noKey }
  if (/ENCRYPTED/.test(privateKey)) return { problem: CERTIFICATE_PROBLEMS.password }
  try {
    const [read, key] = [new X509Certificate(certificate), createPrivateKey(privateKey)]
    if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < LEAST_BITS) return { problem: CERTIFICATE_PROBLEMS.weak }
    if (!read.checkPrivateKey(key)) return { problem: CERTIFICATE_PROBLEMS.notOne }
    return { key, thumbprint: createHash('sha256').update(read.raw).digest('base64url'), until: new Date(read.validTo) }
  } catch {
    return { problem: CERTIFICATE_PROBLEMS.unreadable }
  }
}

/** What stands in the request for a token in place of the secret. */
export async function assertionOf({ key, thumbprint }: Certificate, { appId, address, now }: { appId: string; address: string; now: Date }): Promise<string> {
  const at = Math.floor(now.getTime() / 1000)
  return new SignJWT({ jti: crypto.randomUUID() }).setProtectedHeader({ alg: 'PS256', typ: 'JWT', 'x5t#S256': thumbprint })
    .setIssuer(appId).setSubject(appId).setAudience(address).setNotBefore(at).setIssuedAt(at).setExpirationTime(at + HOLDS_S).sign(key)
}
