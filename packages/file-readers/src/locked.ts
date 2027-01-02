/**
 * A file that says itself why it cannot be read (DRD-13): it needs a password, the password given for it is wrong, or it
 * is protected by a company's rights management, which no password opens.
 */
import { type FileBytes, wholeOf } from './bytes.ts'

export const LOCKED_REASONS = ['needs_password', 'wrong_password', 'rights_protected'] as const
export type LockedReason = (typeof LOCKED_REASONS)[number]

export class FileLocked extends Error {
  constructor(readonly reason: LockedReason) {
    super(`the file is locked: ${reason}`)
    this.name = 'FileLocked'
  }
}

/** The name Microsoft's rights management has in a PDF: as its lock, or in the page that stands for the locked file inside. */
const RIGHTS_MANAGEMENT = '/MicrosoftIRMServices'
export function hasRightsInPdf(bytes: FileBytes): boolean {
  const whole = wholeOf(bytes)
  return Buffer.from(whole.buffer, whole.byteOffset, whole.byteLength).includes(RIGHTS_MANAGEMENT)
}
