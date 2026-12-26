/**
 * A digest that nobody can guess who has only a copy of the database. The digest of a card number or of the number of a customer says which
 * one it is: there are few enough of them to try all. So it is made once more, with a key of the Runtime that is never in the database.
 */
import { createHmac, hkdfSync } from 'node:crypto'
import { currentFirst, type RuntimeKeys } from '../record/case-keys.ts'

export interface KeyedDigest {
  /** The name of the key in the settings. */
  key: string
  digest: string
}

/** From a plain digest to one for each key of the settings, that of the current one first. Look for all of them, and write the first. */
export function keyedDigests(runtime: RuntimeKeys, use: string): (digest: string) => [KeyedDigest, ...KeyedDigest[]] {
  if (!runtime.keys.has(runtime.current)) throw new TypeError('The current key of the Runtime is missing')
  // a key for each use, so that nothing of one says anything about another
  const secrets = new Map([...runtime.keys].map(([name, key]) => [name, new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), use, 32))]))
  return (digest) => currentFirst(runtime).map((name) => ({ key: name, digest: createHmac('sha256', secrets.get(name)!).update(digest).digest('hex') })) as [KeyedDigest, ...KeyedDigest[]]
}
