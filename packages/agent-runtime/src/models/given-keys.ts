/**
 * What an administrator gives on a page for a connection to models, held to the connection before anything is saved: so nobody finds out from an
 * agent that a key was cut, belongs to a person, or has ended. No message repeats a value.
 */
import { certificateIn, checkFits, privateKeyIn, UnusableKey } from '../secrets/keys.ts'
import { usableAsSecret } from '../secrets/kept.ts'
import type { AzureAccess } from '../secrets/places.ts'
import { GoogleAccessProblem, parseAccount } from './google-access.ts'
import { type ConnectionSettings, keysIn } from './settings.ts'

/** What this connection needs from an administrator: `key`, or `certificate` and `password`. Empty: it needs nothing, or its secrets lie elsewhere. */
export const partsToGive = (connection: ConnectionSettings): string[] => keysIn(connection).flatMap(({ place }) => ('kept' in place ? [place.part] : []))

/** A person signs in with it, and not a program. Anthropic takes it back when somebody uses it for one. */
const OF_A_PERSON = 'sk-ant-oat'
/** Where Google gives tokens. The file with the key names the address itself, and nobody may lead what is signed with it to another one. */
const isOfGoogle = (address: string): boolean => {
  const { protocol, hostname } = new URL(address)
  return protocol === 'https:' && hostname.endsWith('.googleapis.com')
}

/** The others are a file, or what somebody has thought of. */
const isOneLine = (part: string): boolean => !['certificate', 'password', 'serviceAccount'].includes(part)

export type GivenKeys = { ok: true; parts: Record<string, string> } | { ok: false; part: string; message: string }

/** All that was given, as it is kept, or what is wrong with it. */
export function givenKeys(connection: ConnectionSettings, given: Readonly<Record<string, string>>, now: Date): GivenKeys {
  const needed = partsToGive(connection)
  const other = Object.keys(given).find(part => !needed.includes(part))
  if (other !== undefined) return { ok: false, part: other, message: 'is nothing that this connection signs in with' }
  const parts: Record<string, string> = {}
  for (const part of needed) {
    if (!Object.hasOwn(given, part)) return { ok: false, part, message: 'is missing' }
    const text = given[part]!
    // whoever copies a key takes a space with it. A password can have one
    const usable = usableAsSecret(isOneLine(part) ? text.trim() : text)
    if ('problem' in usable) return { ok: false, part, message: usable.problem }
    parts[part] = usable.value
  }
  for (const part of needed) {
    const message = problemOfKey(connection, part, parts, now)
    if (message !== null) return { ok: false, part, message }
  }
  return { ok: true, parts }
}

/** What is wrong with one of them, by its form. Null: nothing. */
export function problemOfKey(connection: ConnectionSettings, part: string, parts: Readonly<Record<string, string>>, now: Date): string | null {
  const value = parts[part]!
  if (part === 'serviceAccount') return ofGoogle(value)
  if (part === 'certificate') return ofCertificate(value, parts.password, now)
  // it opens the key of the certificate, or that one says so
  if (part === 'password') return null
  if (!/^[!-~]+$/.test(value)) return 'has a space or another sign in it that no key has. Copy it once more'
  if (connection.kind === 'anthropic' && value.includes(OF_A_PERSON)) return 'is the sign-in of a person and not a key of the API. Make a key in the Claude Console'
  return null
}

function ofGoogle(text: string): string | null {
  try {
    const { key, tokenAddress } = parseAccount(text)
    checkFits(privateKeyIn(key).key, 'RS256')
    return isOfGoogle(tokenAddress) ? null : 'has a "token_uri" that is not Google\'s. Download the key once more, in the form JSON'
  } catch (error) {
    if (error instanceof GoogleAccessProblem) return 'is not the key of a service account. Download it from Google Cloud in the form JSON, and give the whole file'
    if (error instanceof UnusableKey) return `has a private key that ${error.message}`
    throw error
  }
}

function ofCertificate(text: string, password: string | undefined, now: Date): string | null {
  try {
    const { endsAt } = certificateIn(text, { password })
    checkFits(privateKeyIn(text, password).key, 'PS256')
    return endsAt <= now ? `has ended on ${endsAt.toISOString().slice(0, 10)}` : null
  } catch (error) {
    if (error instanceof UnusableKey) return error.message
    throw error
  }
}

/** The program itself signs in, as who it is at the vendor: nobody gives it a secret, and what it may do there is the right of the installation. */
export const isOfMachine = (connection: ConnectionSettings): boolean => {
  const access: AzureAccess | object | string | undefined = 'access' in connection ? connection.access : undefined
  return access === 'machine' || (typeof access === 'object' && ('identity' in access || 'tokenFile' in access))
}
