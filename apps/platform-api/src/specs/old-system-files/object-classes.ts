/** PLT-17's object class of OLD-7: the files that an old system was published as. */
import { OLD_SYSTEM_FILE_LIMITS, PDF_CONTENT_TYPE } from '@nexgile/platform-client'
import type { RequestContext } from '../../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'

export const FORM_FILES = {
  pages: { ending: 'pages.zip', contentType: 'application/zip' },
  excel: { ending: 'xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  pdf: { ending: 'pdf', contentType: PDF_CONTENT_TYPE },
  json: { ending: 'json', contentType: 'application/json' },
} as const

/** `specs.oldSystemFiles.download` checks that the reader may open all that is in one, which the object routes cannot: nobody reads one through those. */
export const OLD_SYSTEM_FILE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'exports',
  owner: 'OLD-7',
  maxBytes: 500 * 1024 * 1024,
  contentTypes: [...new Set(Object.values(FORM_FILES).map((f) => f.contentType))],
  uploadedBy: 'server',
  retentionDays: OLD_SYSTEM_FILE_LIMITS.keptDays,
  countsTowardQuota: false,
  canRead: async (_ctx: RequestContext, _object: ObjectRow) => false,
}
