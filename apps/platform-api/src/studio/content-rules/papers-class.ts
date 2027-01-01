/** PLT-17's object class of GRD-3: a file for somebody who assesses the organisation (papers.ts). */
import { STUDIO_RULE_PAPERS_LIMITS as L } from '@nexgile/platform-client'
import type { ObjectClassSpec } from '../../modules/storage/classes.ts'

export const STUDIO_RULE_PAPER_CLASS = 'studio_rule_paper'

/** Nobody has looked for viruses in it, so it is only ever saved and never shown. Whoever may read the audit log gets it, over a route of its own. */
export const STUDIO_RULE_PAPER_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'GRD-3',
  maxBytes: L.fileBytes,
  contentTypes: ['application/octet-stream'],
  uploadedBy: 'server',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: async () => false,
}
