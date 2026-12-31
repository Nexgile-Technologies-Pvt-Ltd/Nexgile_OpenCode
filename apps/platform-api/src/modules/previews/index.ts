/** Preview addresses (SHW-1, docs/cloud/previews.md), made from the installation's settings. */
import type { AppDeps } from '../../http/deps.ts'
import type { UpgradeMeta } from '../../server.ts'
import { type DoorMeta, type DoorOf, PreviewsDoor } from './door.ts'
import { PREVIEWS_FLAG } from './service.ts'

export { previewHandlers } from './handlers.ts'
export { runnerPreviewHandlers } from './making.ts'
export { orgPreviewHandlers } from './org-handlers.ts'
export { registerPreviewJobs, sweepPreviews } from './jobs.ts'
export { PREVIEW_SOCKET_KIND, previewSocketRoute } from './socket.ts'
export { parsePreviews, type PreviewsConfig } from './settings.ts'
export type { DoorMeta, UpgradeMeta }

const doors = new WeakMap<object, PreviewsDoor>()

/** The door of this copy; null without an address for the previews. */
export function previewsDoor(deps: AppDeps, more: Pick<DoorOf, 'recheckMs' | 'answerMs' | 'places'> = {}): PreviewsDoor | null {
  const { previews } = deps.config
  if (!previews) return null
  let door = doors.get(deps)
  if (!door) doors.set(deps, door = new PreviewsDoor({ deps, previews, isOn: (orgId) => deps.flags.isEnabled(PREVIEWS_FLAG, { orgId }), ...more }))
  return door
}
