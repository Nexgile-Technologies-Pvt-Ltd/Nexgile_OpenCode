/** PLT-17's class of the page of a published creation (SHW-3): one version, as its frame gets it. Only the publications module reads it, for whoever may open it. */
import { PUBLICATION_LIMITS, PUBLISHED_PAGE_TYPE } from '@nexgile/platform-client'
import type { ObjectClassSpec } from '../storage/classes.ts'

export const PUBLISHED_PAGE_CLASS = 'published_page'

export const PUBLISHED_PAGE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'SHW-3',
  maxBytes: PUBLICATION_LIMITS.pageBytes,
  contentTypes: [PUBLISHED_PAGE_TYPE],
  uploadedBy: 'server',
  // Deleted with its version, with the page, or with the organisation
  retentionDays: null,
  countsTowardQuota: true,
  canRead: async () => false,
}
