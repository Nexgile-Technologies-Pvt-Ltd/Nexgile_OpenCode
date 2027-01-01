/**
 * The names under which the Runtime knows again what a run has worked on in another system. In the database stands only a digest of each: it says
 * nothing about a customer to whoever has a copy, and is the same for the action and for what begins a run afterwards.
 */
import { createHash } from 'node:crypto'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { keyedDigests } from './keyed-digest.ts'

export function thingNames(keys?: RuntimeKeys): (name: string) => string {
  const plain = (name: string): string => createHash('sha256').update(name).digest('hex')
  const keyed = keys && keyedDigests(keys, 'things of other systems: digest')
  return (name) => (keyed ? keyed(plain(name))[0].digest : plain(name))
}
