/**
 * A digest that nobody can guess who has only a copy of the database. The digest of a card number or of the number of a customer says which
 * one it is: there are few enough of them to try all. So it is made once more, with a key of the Runtime that is never in the database.
 */
import { createHmac, hkdfSync } from 'node:crypto'
import type { RuntimeKeys } from '../record/case-keys.ts'

export interface KeyedDigest {
  /** The name of the key in the settings. */
  key: string
  digest: string
}

/** From a plain digest to one for each key of the settings, that of the current one first. Look for all of them, and write the first. */
export function keyedDigests({ current, keys }: RuntimeKeys, use: string): (digest: string) => [KeyedDigest, ...KeyedDigest[]] {
  if (!keys.has(current)) throw new TypeError('The current key of the Runtime is missing')
  // a key for each use, so that nothing of one says anything about another
  const secretOf = (name: string) => new Uint8Array(hkdfSync('sha256', keys.get(name)!, new Uint8Array(0), use, 32))
  const others = [...keys.keys()].filter((name) => name !== current).map((name) => ({ name, secret: secretOf(name) }))
  const first = { name: current, secret: secretOf(current) }
  const made = ({ name, secret }: typeof first, digest: string): KeyedDigest => ({ key: name, digest: createHmac('sha256', secret).update(digest).digest('hex') })
  return (digest) => [made(first, digest), ...others.map((one) => made(one, digest))]
}
