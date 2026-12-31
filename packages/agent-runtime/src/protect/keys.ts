/**
 * The keys of an area with which a step `protect` works (STP-1). They are secrets of the area with a purpose, and nobody outside of this folder and of
 * the program that reads them ever has one: a step hands over a name and a value, and gets a value back.
 */
import type { KeyPurpose, ProtectWay } from '@nexgile/agent-spec/protect'
import { type KeyRing, madeUpKeyText, readProtectKey } from '@nexgile/protect'

export interface ProtectKeys {
  /**
   * The key with this name, with those that it had before. Fails with a `StepProblem` when the area has none for this purpose, and with `NotNow` while
   * the place where it lies gives no answer.
   *
   * - Repeat: the same keys, until an administrator renews one.
   * - Restart: they are read anew.
   * - Cancel: does not concern it.
   *
   * `way`: what the step does with it. On the machine of a developer, a name that no setting has gives the made-up key of this way.
   */
  read(areaId: string, name: string, purpose: KeyPurpose, way: ProtectWay): Promise<KeyRing>
}

const madeUp = new Map<string, Promise<KeyRing>>()
/** So many made-up keys stay at hand. To make one of RSA takes a while. */
const MOST_MADE_UP = 200

/** The key that a name has in tests and in tries, always the same one. A real one would open the texts of the partners of the area, and sign for it. */
export function madeUpRing(name: string, way: ProtectWay): Promise<KeyRing> {
  const id = `${way} ${name}`
  let ring = madeUp.get(id)
  if (!ring) {
    ring = readProtectKey(madeUpKeyText(name, way)).then((key) => ({ name, keys: [key] }))
    if (madeUp.size >= MOST_MADE_UP) madeUp.delete(madeUp.keys().next().value!)
    madeUp.set(id, ring)
  }
  return ring
}
