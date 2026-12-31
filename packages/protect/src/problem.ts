/** Why something was not locked, opened, signed or checked (STP-1). `message` is for people: it holds no key and nothing of the text. */
export const PROTECT_CODES = [
  /** It was changed or cut on its way, or another key has locked it. With most ways nobody can tell which of the two it is. */
  'cannot_open',
  /** It names the key that has locked it, and the area has not that one. */
  'other_key',
  /** It is no text of this way at all. */
  'not_locked',
  /** The way is old and weak, or this Runtime does not know it. */
  'way_not_offered',
  /** What an administrator gave as the key is none for this way. */
  'key_not_right',
  /** The key, or its certificate, has run out, or its owner has taken it back. */
  'key_ended',
  /** What was opened had to be signed, and is not, or not rightly. */
  'signature_wrong',
  'too_large',
] as const
export type ProtectCode = (typeof PROTECT_CODES)[number]

export class ProtectProblem extends Error {
  override readonly name = 'ProtectProblem'
  constructor(readonly code: ProtectCode, message: string) {
    super(message)
  }
}

/** The same words for a wrong key, a changed byte and a missing end: whoever sends us texts to try learns nothing from the answer. */
export const cannotOpen = (what = 'text'): ProtectProblem =>
  new ProtectProblem('cannot_open', `This ${what} cannot be opened. It was locked with another key, or something in it was changed or is missing. Nothing of it is given out.`)
