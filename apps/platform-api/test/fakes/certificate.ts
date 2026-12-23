/** A made-up certificate of an app in Entra ID, and the statement its key signs in place of a secret (SRC-6.1, #907). No openssl needed. */
import { createHash, createPublicKey, sign, verify, X509Certificate } from 'node:crypto'
import { createRunnerCa } from '../../src/modules/runners/providers/runner-ca.ts'

export interface AppCertificate {
  certificate: string
  privateKey: string
}

/** RSA, the only kind Entra ID takes for an app. */
export function madeUpCertificate(): AppCertificate {
  const { certPem, keyPem } = createRunnerCa({ commonName: 'made-up', keyType: 'rsa-2048', ca: false, keyUsage: null })
  return { certificate: certPem, privateKey: keyPem }
}

/** The fields of a token request that signs in with the certificate (`now` in milliseconds). */
export function signedInWith(app: AppCertificate, clientId: string, tenantId: string, now: number): Record<string, string> {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const der = Buffer.from(app.certificate.replace(/-----[^-]+-----|\s/g, ''), 'base64')
  const seconds = Math.floor(now / 1000)
  const text = `${part({ alg: 'RS256', typ: 'JWT', 'x5t#S256': createHash('sha256').update(der).digest('base64url') })}.${part({ aud: `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, iss: clientId, sub: clientId, jti: crypto.randomUUID(), nbf: seconds, exp: seconds + 300 })}`
  return { client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: `${text}.${sign('sha256', Buffer.from(text), app.privateKey).toString('base64url')}` }
}

/** What Entra ID checks of such a statement: `aud` the token endpoint, `iss` and `sub` the app, signed by the certificate's key. */
export function assertionHolds(certificatePem: string, clientId: string, assertion: string, now: number): boolean {
  const [header, payload, signature] = assertion.split('.')
  if (!header || !payload || !signature) return false
  try {
    const certificate = new X509Certificate(certificatePem)
    const head = JSON.parse(Buffer.from(header, 'base64url').toString()) as { alg?: string; x5t?: string; 'x5t#S256'?: string }
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { aud?: string; iss?: string; sub?: string; exp?: number }
    const der = certificate.raw
    const known = head['x5t#S256'] === createHash('sha256').update(der).digest('base64url') || head.x5t === createHash('sha1').update(der).digest('base64url')
    const pss = head.alg === 'PS256'
    if (!known || (!pss && head.alg !== 'RS256')) return false
    if (claims.iss !== clientId || claims.sub !== clientId || !claims.aud?.startsWith('https://login.microsoftonline.com/') || !(claims.exp! * 1000 > now)) return false
    const key = createPublicKey(certificate.publicKey.export({ type: 'spki', format: 'pem' }))
    return verify('sha256', Buffer.from(`${header}.${payload}`), pss ? { key, padding: 6, saltLength: 32 } : key, Buffer.from(signature, 'base64url'))
  } catch {
    return false
  }
}
