/** PLT-17's object classes of SGN-3: the files made from documents, and an organisation's Word template. */
import { DOCUMENT_FILE_LIMITS, DOCX_CONTENT_TYPE, PDF_CONTENT_TYPE, SPEC_ZIP_MEDIA_TYPE } from '@nexgile/platform-client'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'
import type { RequestContext } from '../../http/context.ts'

/**
 * A made file is a copy for the person who asked for it, for seven days. `specs.documentFiles.download` checks that they
 * may still read what is in it, which the object routes cannot, so nobody reads one through those.
 */
export const SPEC_DOCUMENT_FILE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'exports',
  owner: 'SGN-3',
  maxBytes: 500 * 1024 * 1024,
  contentTypes: [DOCX_CONTENT_TYPE, PDF_CONTENT_TYPE, SPEC_ZIP_MEDIA_TYPE],
  uploadedBy: 'server',
  retentionDays: DOCUMENT_FILE_LIMITS.keptDays,
  countsTowardQuota: false,
  canRead: async (_ctx: RequestContext, _object: ObjectRow) => false,
}

/** The cleaned template, kept until it is replaced or taken away; only the file maker reads it. */
export const WORD_TEMPLATE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'SGN-3',
  maxBytes: 20 * 1024 * 1024,
  contentTypes: [DOCX_CONTENT_TYPE],
  uploadedBy: 'server',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: async (_ctx: RequestContext, _object: ObjectRow) => false,
}
