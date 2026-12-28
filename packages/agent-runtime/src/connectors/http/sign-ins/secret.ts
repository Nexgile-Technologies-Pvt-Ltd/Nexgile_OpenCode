/**
 * The secret of a connection over HTTP. For most ways to sign in it is one word, and stands as it is. A way that needs more than one thing, such
 * as a key and a certificate, has JSON with a field for each part. (docs/agents/sign-ins.md)
 */
import { type PartName, partsFor, type SecretPart, type SignsIn } from '@nexgile/agent-connectors/secrets'
import { CallFailure } from '../../failure.ts'
import { type Certificate, certificateIn, certificatesIn, holdsKey, privateKeyIn, type PrivateKey, UnusableKey } from '../../../secrets/keys.ts'

/** The parts by name, and `undefined` for one that is not there. */
export type Parts = Partial<Record<PartName, string>>

/** The secret, taken apart. `system` is for the message, which says what has to be there and never what is. */
export function partsIn(settings: SignsIn, text: string, system: string): Parts {
  const parts = partsFor(settings)
  const needed = parts.filter(({ isRequired }) => isRequired)
  const [first] = needed
  if (parts.length === 0) return {}
  if (parts.length === 1) return { [first!.name]: text }
  const given = fieldsOf(text, parts)
  if (!given && needed.length === 1) return { [first!.name]: text }
  const missing = needed.find(({ name }) => !given?.[name as PartName])
  if (!given || missing) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has to be JSON with ${listed(needed)}${missing && given ? `, and "${missing.name}" is missing` : ''}. It can also have ${listed(parts.filter(({ isRequired }) => !isRequired))}.`)
  return given
}

const listed = (parts: readonly SecretPart[]): string => parts.map(({ name }) => `"${name}"`).join(', ').replace(/, ([^,]*)$/, ' and $1')

/** Undefined when it is no JSON, or JSON that is one part itself, such as the key file of a cloud. */
function fieldsOf(text: string, parts: readonly SecretPart[]): Parts | undefined {
  if (!/^\s*\{/.test(text)) return undefined
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null || !parts.some(({ name }) => Object.hasOwn(value, name))) return undefined
  // a key can stand in it as the object that it is
  const words = Object.entries(value).flatMap(([name, one]): [string, string][] => (one === null || !parts.some((part) => part.name === name) ? [] : [[name, typeof one === 'object' ? JSON.stringify(one) : String(one)]]))
  return Object.fromEntries(words)
}

const unusable = (what: string, system: string, error: unknown): never => {
  if (error instanceof UnusableKey) throw new CallFailure('not_sent', 'bad_secret', `${what} in the secret of the connection to ${system} ${error.message}.`)
  throw error
}

/** The certificate that the connection shows on the line. */
export function clientCertificate({ certificate, certificate_key: keyText, certificate_password: password }: Parts, system: string): Certificate {
  try {
    return certificateIn(certificate!, { ...(keyText !== undefined && { keyText }), password })
  } catch (error) {
    return unusable('The certificate', system, error)
  }
}

/** The key that a token is signed with, and the certificate that belongs to it, when the service wants to read it. */
export function signingKey(parts: Parts, wantsCertificate: boolean, system: string): PrivateKey & { chain: ReturnType<typeof certificatesIn> } {
  // beside the certificate, or as the key of the one that is shown on the line
  const text = parts.key ?? (parts.certificate !== undefined && holdsKey(parts.certificate) ? parts.certificate : parts.certificate_key)
  try {
    if (text === undefined) throw new UnusableKey('is missing: neither "key" nor "certificate" has one')
    const found = privateKeyIn(text, parts.key === undefined ? (parts.key_password ?? parts.certificate_password) : parts.key_password)
    if (!wantsCertificate) return { ...found, chain: [] }
    const all = certificatesIn(parts.certificate!)
    const own = all.find((one) => one.checkPrivateKey(found.key))
    if (!own) throw new UnusableKey('belongs to no certificate that is there')
    return { ...found, chain: [own, ...all.filter((one) => one !== own)] }
  } catch (error) {
    return unusable('The key', system, error)
  }
}
