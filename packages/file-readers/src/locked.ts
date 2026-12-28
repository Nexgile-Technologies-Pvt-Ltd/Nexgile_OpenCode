/**
 * A file that says itself why it cannot be read (DRD-13): it needs a password, the password given for it is wrong, or it
 * is protected by a company's rights management, which no password opens.
 */
export const LOCKED_REASONS = ['needs_password', 'wrong_password', 'rights_protected'] as const
export type LockedReason = (typeof LOCKED_REASONS)[number]

export class FileLocked extends Error {
  constructor(readonly reason: LockedReason) {
    super(`the file is locked: ${reason}`)
    this.name = 'FileLocked'
  }
}
