/**
 * What a person has to give as the secret of a connection over HTTP, for each way to sign in (docs/agents/sign-ins.md). The page asks for these
 * parts, and the Runtime looks for the same ones. For most ways it is one word, which is the secret as it stands. Several parts are JSON with a
 * field for each.
 */
export interface SecretPart {
  name: string
  isRequired: boolean
  /** Several lines, such as a certificate with its key. */
  isLong: boolean
}

/** The settings that say which parts there are. The kinds of connections without the new ways have the first field alone. */
export interface SignsIn {
  sign_in?: unknown
  client_certificate?: boolean | undefined
}

export type PartName = 'token' | 'key' | 'password' | 'secret' | 'key_password' | 'certificate' | 'certificate_key' | 'certificate_password' | 'access_key_id' | 'secret_access_key' | 'session_token'
interface Part extends SecretPart {
  name: PartName
}

const need = (name: PartName, isLong = false): Part => ({ name, isRequired: true, isLong })
const may = (name: PartName, isLong = false): Part => ({ name, isRequired: false, isLong })
/** Where the certificate has the key beside it, no other key is needed. */
const signing = (as: unknown): Part[] => (as === undefined ? [need('key', true), may('key_password')] : [need('certificate', true), may('key', true), may('key_password')])

/** None: nothing, and the connection has no secret. */
export function partsFor({ sign_in: signIn, client_certificate: shows = false }: SignsIn): Part[] {
  const own = ofWay(signIn)
  if (!shows) return own
  // one certificate serves both: the line and the head of a token
  return [...own.filter(({ name }) => name !== 'certificate'), need('certificate', true), may('certificate_key', true), may('certificate_password')]
}

function ofWay(signIn: unknown): Part[] {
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
