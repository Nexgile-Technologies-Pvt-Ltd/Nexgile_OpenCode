/**
 * The key of an action whose case was forgotten or whose record was deleted (RTM-8). It has to stay, so that the action is not done a second
 * time. But a key is the digest of its fields, such as the number of a customer, and whoever has a copy of the database could try them all.
 * So it is made once more, with a key of the Runtime that is never in the database.
 */
import { createHmac, hkdfSync } from 'node:crypto'
import type { RuntimeKeys } from '../record/case-keys.ts'

/** From the digest of a key to what stands in its place: one for each key of the settings, that of the current one first. Look for all of them, and write the first. */
export function forgottenKeys({ current, keys }: RuntimeKeys): (digest: string) => string[] {
  if (!keys.has(current)) throw new TypeError('The current key of the Runtime is missing')
  const names = [current, ...[...keys.keys()].filter((name) => name !== current)]
  // a key for each use, so that nothing of one says anything about another
  const secrets = names.map((name) => [name, new Uint8Array(hkdfSync('sha256', keys.get(name)!, new Uint8Array(0), 'keys of forgotten actions: digest', 32))] as const)
  return (digest) => secrets.map(([name, secret]) => `forgotten:${name}:${createHmac('sha256', secret).update(digest).digest('hex')}`)
}
