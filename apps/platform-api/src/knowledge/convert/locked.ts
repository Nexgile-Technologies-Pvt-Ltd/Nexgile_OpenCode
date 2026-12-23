/**
 * A file that says itself why it cannot be read (DRD-13): it needs a password, the password given for it is wrong, or it
 * is protected by a company's rights management, which no password opens.
 */
import type { KnowledgeLockedReason } from '@nexgile/platform-client/schemas/specs-knowledge'

export class FileLocked extends Error {
  constructor(readonly reason: KnowledgeLockedReason) {
    super(`the file is locked: ${reason}`)
    this.name = 'FileLocked'
  }
}
