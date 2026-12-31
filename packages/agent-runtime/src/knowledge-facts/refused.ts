/** Why somebody cannot do something with the facts of a knowledge base (KBS-9). */

/**
 * - `changed`: somebody else was faster, and nothing of this was kept
 * - `person_only`: a program cannot say this
 * - `no_kinds`: nobody has approved a kind of link yet, so nothing can be read
 * - `bad_kinds`: these kinds do not fit together
 * - `is_reading`: documents are being read already
 * - `nothing_to_read`: every one of these documents was read
 * - `not_paused`: this reading does not wait for anybody
 * - `too_little`: the new amount is not more than what was spent
 * - `full`: the base has as many facts as there may be
 * - `too_slow`: the database has not answered in time, also not for a part of it
 */
export type FactRefusal = 'changed' | 'person_only' | 'no_kinds' | 'bad_kinds' | 'is_reading' | 'nothing_to_read' | 'not_paused' | 'too_little' | 'full' | 'too_slow'
export class FactsRefused extends Error {
  override readonly name = 'FactsRefused'
  constructor(
    readonly code: FactRefusal,
    message: string,
  ) {
    super(message)
  }
}
