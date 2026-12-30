/**
 * The secret of a connection to a database. For an account with a password it is the password, as it stands, and so is the secret of a client
 * that asks for tokens. An account that shows a certificate or signs with a key has a second part, so there it is JSON with a field for each
 * (`partsOfKind`).
 */
import { z } from 'zod'
import { partsOfKind } from '@nexgile/agent-connectors/secrets'
import { type Parts, partsIn } from '../http/sign-ins/secret.ts'
import { CallFailure } from '../failure.ts'
import { addressSchema } from '../settings.ts'
import { SqlFailure } from './failure.ts'
import { type SqlSettings, wayOf } from './settings.ts'

export interface DatabaseSecret {
  /** Empty when the certificate alone says who it is. */
  password: string
  /** What proves the account by a certificate: the certificate with those behind it, and its key, all as PEM in one text. */
  certificate?: { pem: string; password?: string }
  /** What the program signs with: a private key as PEM, or the file of a service account that holds one. */
  key?: { pem: string; password?: string }
  /** An access key of AWS, with which a password for a while is asked for. */
  access?: Parts
}

const pem = z.string().max(100_000).refine((text) => text.includes('-----BEGIN CERTIFICATE-----') && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text))
const password = z.string().max(10_000)
const WITH_CERTIFICATE = z.strictObject({ certificate: pem, certificate_password: password.optional(), password: password.optional() })
const WITH_WALLET = z.strictObject({ wallet: pem, wallet_password: password.optional(), password: password.optional() })
const WITH_KEY = z.strictObject({ private_key: z.string().max(100_000).regex(/-----BEGIN [A-Z ]*PRIVATE KEY-----/), private_key_password: password.optional() })

/** Where the token comes from stands in the file, and what is signed for it goes there. */
const KEY_FILE = z.looseObject({ client_email: z.string().min(3).max(500), private_key: z.string().max(100_000).regex(/-----BEGIN [A-Z ]*PRIVATE KEY-----/), token_uri: addressSchema('https://oauth2.googleapis.com/token') })

/** The rules for the addresses of a connection never see what stands in a file. So it names a service of Google, or the machine that the settings name. */
function isOfGoogle(address: string, own: string | undefined): boolean {
  const { hostname } = new URL(address)
  return hostname.endsWith('.googleapis.com') || hostname === 'accounts.google.com' || hostname === own?.toLowerCase()
}

/** For a store of vectors at Google. `host`: of the settings. `isHidden`: nobody on the way there can read along. */
export function isKeyFileOfGoogle(text: string, { host, isHidden }: { host: string | undefined; isHidden(address: string): boolean }): boolean {
  const { success, data } = KEY_FILE.safeParse(jsonOf(text))
  return success && isHidden(data.token_uri) && isOfGoogle(data.token_uri, host)
}

/** Rejects with a `SqlFailure` that says which parts there have to be, and never what is there. */
export function secretOf(settings: SqlSettings, text: string): DatabaseSecret {
  const way = wayOf(settings)
  if (way === 'password' || way === 'oauth') return { password: text }
  if (way === 'machine' || way === 'kerberos') return { password: '' }
  if (way === 'access_key') {
    try {
      return { password: '', access: partsIn({ sign_in: { aws: {} } }, text, settings.system === 'dynamodb' ? 'DynamoDB' : 'Redshift') }
    } catch (error) {
      throw error instanceof CallFailure ? new SqlFailure('not_sent', 'bad_connection', error.message) : error
    }
  }
  const given = jsonOf(text)
  if (way === 'key') {
    const { success, data } = KEY_FILE.safeParse(given)
    // what the key has signed opens the door for an hour, so it never travels where others can read it
    const isHidden = success && (settings.tls === 'off' || data.token_uri.startsWith('https://'))
    if (isHidden && isOfGoogle(data.token_uri, 'host' in settings ? settings.host : undefined)) return { password: '', key: { pem: text } }
    throw new SqlFailure('not_sent', 'bad_connection', 'The secret of this connection has to be the key file of a service account, as Google gives it: JSON with "client_email", "private_key" and a "token_uri" that begins with "https://".')
  }
  if (way === 'key_pair') {
    // a key without a password is one part, and often a file as it is
    const { success, data } = WITH_KEY.safeParse(given ?? { private_key: text })
    if (success) return { password: '', key: { pem: data.private_key, ...(data.private_key_password !== undefined && { password: data.private_key_password }) } }
    throw new SqlFailure('not_sent', 'bad_connection', 'The secret of this connection has to be a private key as PEM, or JSON with the fields "private_key" and, when the key is locked, "private_key_password".')
  }
  if (way === 'wallet') {
    const { success, data } = WITH_WALLET.safeParse(given)
    if (success) return { password: data.password ?? '', certificate: { pem: data.wallet, ...(data.wallet_password !== undefined && { password: data.wallet_password }) } }
  } else {
    const { success, data } = WITH_CERTIFICATE.safeParse(given)
    if (success && (data.password === undefined || partsOfKind('sql', settings).some(({ name }) => name === 'password'))) return { password: data.password ?? '', certificate: { pem: data.certificate, ...(data.certificate_password !== undefined && { password: data.certificate_password }) } }
  }
  const what = way === 'wallet' ? 'the text of the file "ewallet.pem"' : 'the certificate and its key as PEM in one text'
  const hasPassword = partsOfKind('sql', settings).some(({ name }) => name === 'password')
  throw new SqlFailure('not_sent', 'bad_connection', `The secret of this connection has to be JSON with the fields "${way}" (${what})${hasPassword ? `, "${way}_password" when the key has one, and "password" when the account has one` : ` and, when the key has one, "${way}_password"`}.`)
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Each part that must stand in no message. */
export const secretsIn = (text: string, { password, certificate, key, access = {} }: DatabaseSecret): string[] => [text, password, ...Object.values(access), certificate?.pem ?? '', certificate?.password ?? '', key?.pem ?? '', key?.password ?? '', (jsonOf(key?.pem ?? '') as { private_key?: string } | undefined)?.private_key ?? ''].filter((part) => part !== '')
