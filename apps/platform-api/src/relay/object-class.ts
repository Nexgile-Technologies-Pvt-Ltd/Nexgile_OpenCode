/** PLT-17's object class of SRC-10: an original on its way from a customer's relay to the process that copies it. */
import { RELAY_LIMITS } from '@nexgile/platform-client'
import type { RequestContext } from '../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../modules/storage/classes.ts'

/**
 * The relay sends it to whichever process answers, and another one copies it: it lies here for the seconds between, and is
 * deleted when it was read. `storage.sweep` takes one away that nobody read. Nobody can ask for one, so the audit log, which
 * has the copy, has nothing of it.
 */
export const RELAY_FILE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'exports',
  owner: 'SRC-10',
  maxBytes: RELAY_LIMITS.fileBytes,
  contentTypes: ['application/octet-stream'],
  uploadedBy: 'server',
  retentionDays: 1,
  countsTowardQuota: false,
  partOfAnother: true,
  canRead: async (_ctx: RequestContext, _object: ObjectRow) => false,
}
