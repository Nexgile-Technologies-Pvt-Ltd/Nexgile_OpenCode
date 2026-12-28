/**
 * The secret of a connection to a database. For an account with a password it is the password, as it stands. An account that shows a
 * certificate has a key beside it, so there it is JSON with a field for each part.
 */
import { z } from 'zod'
import { SqlFailure } from './failure.ts'
import type { SqlSettings } from './settings.ts'

export interface DatabaseSecret {
  /** Empty when the certificate alone says who it is. */
  password: string
  /** What proves the account by a certificate: the certificate with those behind it, and its key, all as PEM in one text. */
  certificate?: { pem: string; password?: string }
}

const pem = z.string().max(100_000).refine((text) => text.includes('-----BEGIN CERTIFICATE-----') && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text))
const password = z.string().max(10_000)
const WITH_CERTIFICATE = z.strictObject({ certificate: pem, certificate_password: password.optional(), password: password.optional() })
const WITH_WALLET = z.strictObject({ wallet: pem, wallet_password: password.optional(), password: password.optional() })

export interface SecretPart {
  name: string
  isRequired: boolean
  /** Several lines, such as a certificate with its key. */
  isLong: boolean
}
/** What a person has to give for each way to sign in. One part is the secret as it stands, several are JSON with these fields. */
export function secretParts(way: string): SecretPart[] {
  if (way === 'password') return [{ name: 'password', isRequired: true, isLong: false }]
  const { shape } = way === 'wallet' ? WITH_WALLET : WITH_CERTIFICATE
  return Object.entries(shape).map(([name, part]) => ({ name, isRequired: !part.isOptional(), isLong: name === way }))
}

/** Rejects with a `SqlFailure` that says which parts there have to be, and never what is there. */
export function secretOf(settings: SqlSettings, text: string): DatabaseSecret {
  const way = 'sign_in' in settings ? settings.sign_in : undefined
  if (way === undefined || way === 'password') return { password: text }
  const given = jsonOf(text)
  if (way === 'wallet') {
    const { success, data } = WITH_WALLET.safeParse(given)
    if (success) return { password: data.password ?? '', certificate: { pem: data.wallet, ...(data.wallet_password !== undefined && { password: data.wallet_password }) } }
  } else {
    const { success, data } = WITH_CERTIFICATE.safeParse(given)
    if (success) return { password: data.password ?? '', certificate: { pem: data.certificate, ...(data.certificate_password !== undefined && { password: data.certificate_password }) } }
  }
  const what = way === 'wallet' ? 'the text of the file "ewallet.pem"' : 'the certificate and its key as PEM in one text'
  throw new SqlFailure('not_sent', 'bad_connection', `The secret of this connection has to be JSON with the fields "${way}" (${what}), "${way}_password" when the key has one, and "password" when the account has one.`)
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Each part that must stand in no message. */
export const secretsIn = (text: string, { password, certificate }: DatabaseSecret): string[] => [text, password, certificate?.pem ?? '', certificate?.password ?? ''].filter((part) => part !== '')
