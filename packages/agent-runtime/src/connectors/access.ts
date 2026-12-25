/** What a connector needs to sign in, and how it keeps that to itself. */
import type { Json, ToolOutcome } from '../contracts/index.ts'
import { withoutSecrets } from '../models/secrets.ts'
import { CallFailure } from './failure.ts'

/** What the Runtime knows about a connection. Why it cannot be read stays out of the message: that can name where a secret is. */
export async function readable<T>(connection: string, asked: Promise<T>): Promise<T> {
  try {
    return await asked
  } catch {
    throw new CallFailure('not_sent', 'no_settings', `The settings or the secret of the connection "${connection}" cannot be read at the moment.`)
  }
}

/** Whether this can be the value of a header. One with a line break would be two headers. */
export const isHeaderValue = (text: string): boolean => /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(text)

/** The secret, when there is one and it can be sent. */
export function usableSecret(secret: string | null, system: string): string {
  if (secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection to ${system} needs a secret, and none is stored.`)
  if (!isHeaderValue(secret)) throw new CallFailure('not_sent', 'bad_secret', `The secret of the connection to ${system} has a sign in it that cannot be sent.`)
  return secret
}

/** A system that repeats a secret in its answer gives it to nobody. */
export function cleaned(outcome: ToolOutcome, secrets: readonly string[]): ToolOutcome {
  if (secrets.length === 0) return outcome
  const clean = (value: Json): Json => {
    if (typeof value === 'string') return withoutSecrets(value, secrets)
    if (typeof value !== 'object' || value === null) return value
    return Array.isArray(value) ? value.map(clean) : Object.fromEntries(Object.entries(value).map(([name, item]) => [name, clean(item)]))
  }
  return outcome.kind === 'done' ? { ...outcome, output: clean(outcome.output) } : { ...outcome, message: withoutSecrets(outcome.message, secrets) }
}
