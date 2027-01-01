/**
 * Takes passwords, keys and tokens out of an event before it is written (RTM-8). A record stays for years, and nobody
 * can take a secret out of it again. The content checks (SHP-3) find more, and earlier; this is the last look.
 *
 * Only what is surely a secret goes. `redactSensitiveValues` of @nexgile/redaction hides every field whose name has
 * "key" or "auth" in it: that is right for a log, but the record would lose `author` and `authorizedAmount`.
 */

import { REDACTED_VALUE, redactSecretsInText } from '@nexgile/redaction'
import { atOnce } from '../clock/index.ts'
import type { Json } from '../contracts/index.ts'

const SECRET_NAMES = /(?:password|passwd|passphrase|pwd|secret|apikey|accesskey|secretkey|privatekey|signingkey|encryptionkey|(?:access|refresh|session|auth|bearer|id|csrf|api)token|connectionstring|setcookie)$/
const SECRET_WHOLE_NAMES = new Set(['token', 'cookie', 'authorization', 'proxyauthorization', 'credential', 'credentials'])
const PASSWORD_AGAIN = /^(?:password|passwd|pwd)(?:confirmation|confirm|confirmed|repeat|repeated|again|verify|verification|hash|old|new|current|value)$/
/** In a list of fields, such as `{ name: "password", value: "…" }`. */
const NAMES_OF_FIELDS = new Set(['name', 'key', 'field', 'header', 'label', 'id', 'type'])
const VALUES_OF_FIELDS = new Set(['value', 'values'])
/** A header as one text. With the first `name=`, so that nobody's order of cookies goes. */
const COOKIE_LINE = /^([ \t]*(?:set-)?cookie[ \t]*:[ \t]*)[^\s=;,]+=.*$/gim

/** Whether a field with this name holds a secret. `words`: not when it is a number, which counts something, such as `tokens: 512` or `pass: 3`. */
export type Secret = 'all' | 'words'

export function secretOf(name: string): Secret | null {
  const letters = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (SECRET_WHOLE_NAMES.has(letters) || SECRET_NAMES.test(letters) || PASSWORD_AGAIN.test(letters)) return 'all'
  const one = letters.replace(/s$/, '')
  return letters === 'pass' || (one !== letters && (SECRET_WHOLE_NAMES.has(one) || SECRET_NAMES.test(one))) ? 'words' : null
}

/** Everything below the name of a secret. Which fields there were stays, and so does a yes or no. */
function hideAll(value: Json, secret: Secret): Json {
  if (typeof value === 'string') return value === '' ? value : REDACTED_VALUE
  if (typeof value === 'number') return secret === 'all' ? REDACTED_VALUE : value
  if (Array.isArray(value)) return value.map((item) => hideAll(item, secret))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, hideAll(inner, secret)]))
}

/** The answer of a business system stands in an event and can be long, so this rests between two texts (`inTurns`). */
export function* secretsHidden(value: Json): Generator<void, Json> {
  yield
  if (typeof value === 'string') return redactSecretsInText(value).replace(COOKIE_LINE, `$1${REDACTED_VALUE}`)
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const items: Json[] = []
    for (const item of value) items.push(yield* secretsHidden(item))
    return items
  }
  const fields = Object.entries(value)
  const named = fields.flatMap(([name, inner]) => (NAMES_OF_FIELDS.has(name.toLowerCase()) && typeof inner === 'string' && inner.length <= 100 ? [secretOf(inner)] : [])).find((secret) => secret !== null)
  const entries: Array<[string, Json]> = []
  for (const [name, inner] of fields) {
    const secret = secretOf(name) ?? (named && VALUES_OF_FIELDS.has(name.toLowerCase()) ? named : null)
    entries.push([name, secret ? hideAll(inner, secret) : yield* secretsHidden(inner)])
  }
  // `fromEntries` keeps a field called `__proto__` as a field.
  return Object.fromEntries(entries)
}

export const hideSecrets = <T extends Json>(value: T): T => atOnce(secretsHidden(value)) as T
