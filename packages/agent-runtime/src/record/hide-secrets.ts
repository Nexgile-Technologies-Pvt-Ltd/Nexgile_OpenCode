/**
 * Takes passwords, keys and tokens out of an event before it is written (RTM-8). A record stays for years, and nobody
 * can take a secret out of it again. The content checks (SHP-3) find more, and earlier; this is the last look.
 *
 * Only what is surely a secret goes. `redactSensitiveValues` of @nexgile/redaction hides every field whose name has
 * "key" or "auth" in it: that is right for a log, but the record would lose `author` and `authorizedAmount`.
 */

import { REDACTED_VALUE, redactSecretsInText } from '@nexgile/redaction'
import type { Json } from '../contracts/index.ts'

const SECRET_NAMES = /(?:password|passwd|passphrase|pwd|secret|apikey|accesskey|secretkey|privatekey|signingkey|encryptionkey|(?:access|refresh|session|auth|bearer|id|csrf|api)token|connectionstring|setcookie)$/
const SECRET_WHOLE_NAMES = new Set(['token', 'cookie', 'authorization', 'proxyauthorization', 'credential', 'credentials'])

function isSecretName(name: string): boolean {
  const letters = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  return SECRET_WHOLE_NAMES.has(letters) || SECRET_NAMES.test(letters)
}

export function hideSecrets<T extends Json>(value: T): T {
  if (typeof value === 'string') return redactSecretsInText(value) as T
  if (Array.isArray(value)) return value.map((item) => hideSecrets(item)) as T
  if (value === null || typeof value !== 'object') return value
  const entries = Object.entries(value).map(([name, inner]): [string, Json] => {
    const isSecret = isSecretName(name) && (typeof inner === 'string' || typeof inner === 'number') && inner !== ''
    return [name, isSecret ? REDACTED_VALUE : hideSecrets(inner)]
  })
  // `fromEntries` keeps a field called `__proto__` as a field.
  return Object.fromEntries(entries) as T
}
