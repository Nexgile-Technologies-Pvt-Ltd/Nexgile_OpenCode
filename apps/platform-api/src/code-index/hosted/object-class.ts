/**
 * PLT-17's object class of the code index on the platform (WIS-1). A file is sealed with a key of its own before it gets here (seal.ts), and nobody downloads
 * it. It does not count toward the storage of the plan, which would fill up by itself with what the organisation never stored: the plan says of how many
 * repositories there is an index (`code_index.repositories.max`).
 */
import type { RequestContext } from '../../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'

export const CODE_INDEX_CONTENT_TYPE = 'application/octet-stream'

export const CODE_INDEX_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'WIS-1',
  maxBytes: 4 * 1024 ** 3,
  contentTypes: [CODE_INDEX_CONTENT_TYPE],
  uploadedBy: 'server',
  retentionDays: null,
  countsTowardQuota: false,
  partOfAnother: true,
  canRead: async (_ctx: RequestContext, _object: ObjectRow) => false,
}
