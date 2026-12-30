/**
 * Why a secret cannot be read.
 *
 * - `not_there`: nobody has stored it, or its place is empty
 * - `not_allowed`: the place is not open to the area, or the key service says no
 * - `not_usable`: what lies there is no secret that can be used
 * - `away`: the key service does not answer now, or this program lacks the key that opens it and another one has it. The only one that passes by itself.
 */
export type UnreadableCode = 'not_there' | 'not_allowed' | 'not_usable' | 'away'

/** The message is for an operator. It names the place and never a value, and nothing of what a key service wrote. */
export class SecretUnreadable extends Error {
  override readonly name = 'SecretUnreadable'
  constructor(
    readonly code: UnreadableCode,
    message: string,
    /** It is encrypted with this key of the Runtime, which its settings do not have. */
    readonly keyId?: string,
  ) {
    super(message)
  }
}

/** No secret of a person or a program is longer; the key of a certificate has about 3 KB. */
export const MOST_BYTES = 64 * 1024

/** The text of a secret. A byte that is no text would become another sign, and the secret another one. The mark that some editors write in front is cut. */
export function textOfSecret(bytes: Uint8Array, place: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new SecretUnreadable('not_usable', `${place} is no text.`)
  }
}

/** Written in place of a field: all of them together, for a sign-in that needs a key and a certificate. */
const EVERY_FIELD = '*'

/** One field of a secret that holds several values, or each of them, as JSON. */
export function fieldOf(values: unknown, field: string, place: string): string {
  const fields = typeof values === 'object' && values !== null && !Array.isArray(values) ? (values as Record<string, unknown>) : {}
  const value = Object.hasOwn(fields, field) ? fields[field] : undefined
  if (field === EVERY_FIELD && value === undefined && Object.keys(fields).length > 0) return JSON.stringify(fields)
  if (value === undefined || value === null) throw new SecretUnreadable('not_there', `${place} has no field "${field}".`)
  // a number may have lost digits on its way
  if (typeof value !== 'string') throw new SecretUnreadable('not_usable', `The field "${field}" of ${place} is no text.`)
  return value
}

/** The same secret with another value in one of its fields. The others stay as they are. */
export function withField(values: unknown, field: string, value: string, place: string): string {
  if (field === EVERY_FIELD) {
    const all: unknown = fieldsIn(value)
    if (all === null) throw new SecretUnreadable('not_usable', `All fields of ${place} together are JSON with one text for each: {"user":"…","password":"…"}.`)
    return JSON.stringify(all)
  }
  if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new SecretUnreadable('not_usable', `${place} is no JSON, so it has no field "${field}".`)
  return JSON.stringify({ ...values, [field]: value })
}
function fieldsIn(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
