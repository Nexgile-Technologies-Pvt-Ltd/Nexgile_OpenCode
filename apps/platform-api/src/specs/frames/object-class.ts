/** PLT-17's object class of DSI-5: the picture of a frame in Figma, as it was when the frame was read. */
import { FIGMA_LIMITS } from '@nexgile/platform-client'
import type { RequestContext } from '../../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'

/**
 * Kept as long as the version of the frame (`figma_frame_versions`); `specs.figma.sweep` takes one without a version away.
 * `specs.figma.picture` checks the person's role on the project, which the object routes cannot, so nobody reads one
 * through those.
 */
export const FIGMA_PICTURE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'DSI-5',
  maxBytes: FIGMA_LIMITS.pictureBytes,
  contentTypes: ['image/png'],
  uploadedBy: 'server',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: async (_ctx: RequestContext, _object: ObjectRow) => false,
}
