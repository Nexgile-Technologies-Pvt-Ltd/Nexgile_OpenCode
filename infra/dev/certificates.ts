/** Certificates that are made up on the spot, for the made-up systems here and for the tests of packages that may not reach into another package. */
import { createCertificateDer, derToPem, newRsaKeyPair } from '../../packages/server-core/src/office/x509.ts'

export { createCertificateDer, derToPem, newRsaKeyPair }

/** A certificate to sign in with that has signed itself, with its key: no authority knows it. It holds for so many days. */
export function selfSignedClient(days = 1): { certificate: string; key: string } {
  const { publicKey, privateKey } = newRsaKeyPair()
  const day = 86_400_000
  const who = { commonName: 'eve', organization: 'x', publicKey }
  const certificate = createCertificateDer({ ...who, signingKey: privateKey, issuer: who, notBefore: new Date(Date.now() - day), notAfter: new Date(Date.now() + days * day), isCa: false, usage: 'client' })
  return { certificate: derToPem(certificate), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string }
}
