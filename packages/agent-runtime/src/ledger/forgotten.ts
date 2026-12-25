/**
 * The key of an action whose case was forgotten or whose record was deleted (RTM-8). It has to stay, so that the action is not done a second
 * time. But a key is the digest of its fields, such as the number of a customer, and whoever has a copy of the database could try them all.
 */
import type { RuntimeKeys } from '../record/case-keys.ts'
import { keyedDigests } from './keyed-digest.ts'

/** From the digest of a key to what stands in its place: one for each key of the settings, that of the current one first. Look for all of them, and write the first. */
export function forgottenKeys(keys: RuntimeKeys): (digest: string) => string[] {
  const of = keyedDigests(keys, 'keys of forgotten actions: digest')
  return (digest) => of(digest).map((one) => `forgotten:${one.key}:${one.digest}`)
}
