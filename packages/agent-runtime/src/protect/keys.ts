/**
 * The keys of an area with which a step `protect` works (STP-1). They are secrets of the area with a purpose, and nobody outside of this folder and of
 * the program that reads them ever has one: a step hands over a name and a value, and gets a value back.
 */
import type { KeyPurpose, ProtectWay } from '@nexgile/agent-spec/protect'
import type { KeyRing } from '@nexgile/protect'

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

/** The key that a name has in tests and in tries, always the same one. A real one would open the texts of the partners of the area, and sign for it. */
export { madeUpRing } from '@nexgile/protect'
