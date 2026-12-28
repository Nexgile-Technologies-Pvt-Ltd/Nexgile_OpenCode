/** PLT-17's object class of FIL-1: a file that somebody handed in to try a draft with (files.ts). */
import { STUDIO_TRY_FILE_LIMITS as L } from '@nexgile/platform-client'
import type { RequestContext } from '../../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'

export const STUDIO_TRY_FILE_CLASS = 'studio_try_file'

/**
 * It is there for the tries of one project, and a Runtime fetches it for each of them. Nobody has looked for viruses in it: the Runtime does,
 * and only the person who chose it has seen it. So it goes to nobody through the object routes.
 */
export const STUDIO_TRY_FILE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'FIL-1',
  maxBytes: L.fileBytes,
  contentTypes: ['application/octet-stream'],
  uploadedBy: 'server',
  retentionDays: L.days,
  countsTowardQuota: true,
  canRead: async (_ctx: RequestContext, _object: ObjectRow) => false,
}
