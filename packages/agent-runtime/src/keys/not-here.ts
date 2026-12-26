/**
 * A program that meets something encrypted with a key which its settings lack (#1643). `keys` and the look at the start hold that up, so there are two
 * ways to it: the settings say that nobody has the key any more, or this program was away for so long that the others began without it.
 */
import { KeyNotHere } from '../record/case-keys.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'

/** Which key it is, or null when the error is another one. `isLost`: nobody has it any more. Else a program beside this one has it, or somebody can put it back. */
export function keyNotHere(err: unknown): { keyId: string; isLost: boolean } | null {
  if (err instanceof KeyNotHere) return { keyId: err.keyId, isLost: err.isLost }
  return err instanceof SecretUnreadable && err.keyId !== undefined ? { keyId: err.keyId, isLost: err.code !== 'away' } : null
}

/** Whoever has time waits: another program, or this one with other settings, can go on. */
export const isKeyAway = (err: unknown): boolean => keyNotHere(err)?.isLost === false
