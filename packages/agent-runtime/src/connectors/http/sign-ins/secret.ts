/**
 * The secret of a connection over HTTP. For most ways to sign in it is one word, and stands as it is. A way that needs more than one thing, such
 * as a key and a certificate, has JSON with a field for each part. (docs/agents/sign-ins.md)
 */
import { CallFailure } from '../../failure.ts'
import type { SecretPart } from '../../sql/secret.ts'
import { type Certificate, certificateIn, certificatesIn, holdsKey, privateKeyIn, type PrivateKey, UnusableKey } from './keys.ts'

/** The settings that say which parts there are. The kinds of connections without the new ways have the first field alone. */
export interface SignsIn {
  sign_in?: unknown
  client_certificate?: boolean | undefined
}

/** The parts by name, and `undefined` for one that is not there. */
export type Parts = Partial<Record<PartName, string>>
type PartName = 'token' | 'key' | 'password' | 'secret' | 'key_password' | 'certificate' | 'certificate_key' | 'certificate_password' | 'access_key_id' | 'secret_access_key' | 'session_token'

const need = (name: PartName, isLong = false): SecretPart => ({ name, isRequired: true, isLong })
const may = (name: PartName, isLong = false): SecretPart => ({ name, isRequired: false, isLong })
/** Where the certificate has the key beside it, no other key is needed. */
const signing = (as: unknown): SecretPart[] => (as === undefined ? [need('key', true), may('key_password')] : [need('certificate', true), may('key', true), may('key_password')])

/** What a person has to give for this way to sign in, for a form too. None: nothing, and the connection has no secret. */
export function partsFor({ sign_in: signIn, client_certificate: shows = false }: SignsIn): SecretPart[] {
  const own = ofWay(signIn)
  if (!shows) return own
  // one certificate serves both: the line and the head of a token
  return [...own.filter(({ name }) => name !== 'certificate'), need('certificate', true), may('certificate_key', true), may('certificate_password')]
}

function ofWay(signIn: unknown): SecretPart[] {
  if (signIn === 'none' || signIn === undefined) return []
  if (typeof signIn !== 'object' || signIn === null) return [need('token')]
  const [[way, given] = ['', {}]] = Object.entries(signIn) as [string, Record<string, unknown>][]
  switch (way) {
    case 'header': return [need('key')]
    case 'basic':
    case 'soap_header': return [need('password')]
    case 'signed_body': return [need('key')]
    case 'signed_token': return signing(given.certificate_as)
    case 'aws': return given.access === 'machine' ? [] : [need('access_key_id'), need('secret_access_key'), may('session_token')]
    case 'oauth': {
      const signed = given.signed as { as?: string; certificate_as?: string } | undefined
      const secret = given.client_in === 'certificate' || (signed && given.client_in === undefined) ? [] : [need('secret')]
      return signed ? [...signing(signed.certificate_as), ...secret] : secret
    }
    // of a person, and what a later version brings
    default: return ['none', 'signed', 'certificate'].includes(String(given.client_in)) ? [] : [need('secret')]
  }
}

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
