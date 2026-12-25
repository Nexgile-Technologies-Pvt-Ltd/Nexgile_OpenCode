/**
 * Whether an input is the one that came before. Its digest says so, and stands beside the input itself, in which the area may hide something
 * (SHP-3): then a plain digest would tell the hidden value to whoever tries all of them, because the rest of the input can be read.
 */
import type { RuntimeKeys } from '../record/case-keys.ts'
import { keyedDigests } from './keyed-digest.ts'

export interface SameInput {
  /** What to write for this plain digest. `isHidden`: the input holds something that whoever reads the database may not see. */
  write(plain: string, isHidden: boolean): string
  /** Whether this was written for it, with any key of the settings, or before the area hid something in it. */
  is(written: string, plain: string): boolean
}

/** Without keys, as in some tests, all digests are plain. */
export function sameInput(keys?: RuntimeKeys): SameInput {
  const of = keys ? keyedDigests(keys, 'inputs with hidden values: digest') : null
  return {
    write: (plain, isHidden) => (isHidden && of ? `hidden:${of(plain)[0].digest}` : plain),
    is: (written, plain) => written === plain || (of !== null && of(plain).some(({ digest }) => written === `hidden:${digest}`)),
  }
}
