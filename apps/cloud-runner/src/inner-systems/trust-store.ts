/**
 * MCH-12 (#2337): the certificates that programs in the sandbox trust, for Java. It reads no PEM file, only a store of its own, so the
 * runner writes one in Java's oldest form (JKS, which every version reads): a list of certificates and a checksum. It holds no secret, and
 * the password is the one that Java's own store has everywhere.
 *
 * The form: https://github.com/openjdk/jdk/blob/master/src/java.base/share/classes/sun/security/provider/JavaKeyStore.java
 */
import { createHash } from 'node:crypto'

export const JAVA_STORE_PASSWORD = 'changeit'

const PEM = /-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----/g

/** The certificates of a PEM text, as bytes, each once. */
export function certificatesOf(pem: string): Buffer[] {
  const found = new Map<string, Buffer>()
  for (const [, body = ''] of pem.matchAll(PEM)) {
    const der = Buffer.from(body, 'base64')
    if (der.length > 0) found.set(createHash('sha256').update(der).digest('hex'), der)
  }
  return [...found.values()]
}

const int = (n: number): Buffer => {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(n)
  return out
}
/** Java's `writeUTF`, for the names below, which are ASCII. */
const word = (text: string): Buffer => {
  const bytes = Buffer.from(text, 'latin1')
  const size = Buffer.alloc(2)
  size.writeUInt16BE(bytes.length)
  return Buffer.concat([size, bytes])
}

const MAGIC = 0xfeedfeed
const VERSION = 2
const TRUSTED = 2

export function javaTrustStore(certificates: readonly Buffer[]): Buffer {
  const entries = certificates.flatMap((der, i) => [int(TRUSTED), word(`authority-${i + 1}`), Buffer.alloc(8), word('X.509'), int(der.length), der])
  const body = Buffer.concat([int(MAGIC), int(VERSION), int(certificates.length), ...entries])
  const digest = createHash('sha1').update(Buffer.from(JAVA_STORE_PASSWORD, 'utf16le').swap16()).update('Mighty Aphrodite').update(body).digest()
  return Buffer.concat([body, digest])
}
