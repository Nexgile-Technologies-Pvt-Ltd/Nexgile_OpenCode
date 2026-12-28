/** PLT-17's object classes of CWK-5: the video of how the change of a cloud run was tried out, and the pictures of its results. */
import { RUN_FILM_LIMITS } from '@nexgile/platform-client'
import { RUN_PICTURE_TYPE, RUN_VIDEO_TYPE } from '@nexgile/platform-client/internal'
import type { RequestContext } from '../../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'

const COMMON = {
  bucket: 'objects',
  owner: 'CWK-5',
  uploadedBy: 'server',
  countsTowardQuota: true,
  // `specs.cloudRuns.film*` check the person's role on the run's project, which the object routes cannot
  canRead: async (_ctx: RequestContext, _object: ObjectRow) => false,
} as const

/** Kept for the days that the project says (`spec_projects.settings.runVideos`); `handoff.films.sweep` deletes it then. */
export const RUN_FILM_OBJECT_CLASS: ObjectClassSpec = {
  ...COMMON,
  maxBytes: RUN_FILM_LIMITS.videoBytes,
  contentTypes: [RUN_VIDEO_TYPE],
  retentionDays: null,
  // long enough to load it whole; the player asks again when a link is over
  downloadLinkSeconds: 900,
}

/** Kept as long as the run; `handoff.films.sweep` deletes one without a film. */
export const RUN_FILM_PICTURE_OBJECT_CLASS: ObjectClassSpec = {
  ...COMMON,
  maxBytes: RUN_FILM_LIMITS.pictureBytes,
  contentTypes: [RUN_PICTURE_TYPE],
  retentionDays: null,
  partOfAnother: true,
}
