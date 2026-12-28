/**
 * The secret of a connection to a database. For an account with a password it is the password, as it stands, and so is the secret of a client
 * that asks for tokens. An account that shows a certificate or signs with a key has a second part, so there it is JSON with a field for each
 * (`partsOfKind`).
 */
import { z } from 'zod'
import { SqlFailure } from './failure.ts'
import { type SqlSettings, wayOf } from './settings.ts'

export interface DatabaseSecret {
  /** Empty when the certificate alone says who it is. */
  password: string
  /** What proves the account by a certificate: the certificate with those behind it, and its key, all as PEM in one text. */
  certificate?: { pem: string; password?: string }
  /** The private key with which the program signs, as PEM. */
  key?: { pem: string; password?: string }
}

const pem = z.string().max(100_000).refine((text) => text.includes('-----BEGIN CERTIFICATE-----') && /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text))
const password = z.string().max(10_000)
const WITH_CERTIFICATE = z.strictObject({ certificate: pem, certificate_password: password.optional(), password: password.optional() })
const WITH_WALLET = z.strictObject({ wallet: pem, wallet_password: password.optional(), password: password.optional() })
const WITH_KEY = z.strictObject({ private_key: z.string().max(100_000).regex(/-----BEGIN [A-Z ]*PRIVATE KEY-----/), private_key_password: password.optional() })

/** Rejects with a `SqlFailure` that says which parts there have to be, and never what is there. */
export function secretOf(settings: SqlSettings, text: string): DatabaseSecret {
  const way = wayOf(settings)
  if (way === 'password' || way === 'oauth') return { password: text }
  const given = jsonOf(text)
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
export const secretsIn = (text: string, { password, certificate, key }: DatabaseSecret): string[] => [text, password, certificate?.pem ?? '', certificate?.password ?? '', key?.pem ?? '', key?.password ?? ''].filter((part) => part !== '')
