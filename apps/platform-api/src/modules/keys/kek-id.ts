/**
 * The id of a master key (PLT-09 step 1): the first 8 hex characters of its SHA-256. Stored as `kek_id` next to
 * everything the key wraps, and logged at startup, so an operator can tell which key a row needs without the key
 * itself ever being printed. Kept apart from provider.ts so config.ts can name keys without loading the provider.
 */
import { createHash } from 'node:crypto'

export function kekIdOf(key: Uint8Array): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 8)
}
