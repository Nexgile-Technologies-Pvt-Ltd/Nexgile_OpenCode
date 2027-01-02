/** Preview addresses (SHW-1, docs/cloud/previews.md), made from the installation's settings. */
import { speaksFor } from '../../languages/index.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { UpgradeMeta } from '../../server.ts'
import { type DoorMeta, type DoorOf, PreviewsDoor } from './door.ts'
import { endEditor, openEditor } from '../web-editor/editor.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { flagOf } from './service.ts'

export { previewHandlers } from './handlers.ts'
export { runnerPreviewHandlers } from './making.ts'
export { orgPreviewHandlers } from './org-handlers.ts'
export { registerPreviewJobs, sweepPreviews } from './jobs.ts'
export { PREVIEW_SOCKET_KIND, previewSocketRoute } from './socket.ts'
export { parsePreviews, type PreviewsConfig } from './settings.ts'
export type { DoorMeta, UpgradeMeta }

const editorsOf = (deps: AppDeps): DoorOf['editors'] => ({
  start: (of) => openEditor(deps, of, {}, false).then(({ status }) => status, (err: unknown) => {
    if (!(err instanceof RunnerCallError)) throw err
    deps.logger.info('A runner did not start an editor', { event: 'web_editor_no_answer', org_id: of.orgId, workspace_id: of.workspaceId, reason: err.reason, detail: err.detail })
    return null
  }),
  end: (of) => endEditor(deps, of),
})

const doors = new WeakMap<object, PreviewsDoor>()

/** The door of this copy; null without an address for the previews. */
export function previewsDoor(deps: AppDeps, more: Pick<DoorOf, 'recheckMs' | 'answerMs' | 'places'> = {}): PreviewsDoor | null {
  const { previews } = deps.config
  if (!previews) return null
  let door = doors.get(deps)
  if (!door) doors.set(deps, door = new PreviewsDoor({ deps, previews, isOn: (orgId, kind) => deps.flags.isEnabled(flagOf(kind), { orgId }), speaks: speaksFor(deps.flags), editors: editorsOf(deps), ...more }))
  return door
}
