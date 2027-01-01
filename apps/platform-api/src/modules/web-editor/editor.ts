/**
 * One person's editor in one workspace (SHW-6, docs/cloud/web-editor.md), as the routes and the door of the preview addresses need it. The editor itself
 * runs in the workspace (apps/cloud-runner/src/web-editor); here are what the runner is asked, and its address.
 */
import type { OrgTx } from '@nexgile/db'
import type { WebEditorStatus } from '@nexgile/platform-client'
import { WEB_EDITOR_PORT, type WebEditorOpenArgs, webEditorOwner, WebEditorOpenResult, type WebEditorProfile } from '@nexgile/platform-client/internal'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { newPreviewName } from '../previews/names.ts'
import { endPreview } from '../previews/service.ts'
import { editorAddress, endedEditorAddresses, insertEditorAddress, type PreviewRow } from '../previews/store.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { readProfile } from './profiles.ts'

/** The runner answers at once; what takes long goes on without the call. */
const ASK_MS = 20_000
/** The address holds as long after the person opened something last. */
export const EDITOR_DAYS = 7
const NAME_TRIES = 5

export type EditorDeps = Pick<AppDeps, 'db' | 'keys' | 'logger' | 'runnerCalls'>
export interface WhoseEditor {
  orgId: string
  workspaceId: string
  userId: string
}
export type WhatToOpen = Pick<WebEditorOpenArgs, 'folder' | 'file' | 'line' | 'column' | 'anew'>

const callEditor = (deps: EditorDeps, { orgId, workspaceId, userId }: WhoseEditor, channel: 'webEditor:open' | 'webEditor:state' | 'webEditor:close', args: object, wake: boolean): Promise<unknown> =>
  deps.runnerCalls.callRunner({ orgId, workspaceId }, channel, [{ person: userId, ...args }], { service: 'web-editor', actingFor: { userId }, timeoutMs: ASK_MS, wake, isOften: channel === 'webEditor:state' })

/** What is kept for the person. Null: it cannot be read, and then nothing that is missing counts as taken away. */
async function profileOf(deps: EditorDeps, { orgId, userId }: WhoseEditor): Promise<WebEditorProfile | null> {
  try {
    return (await deps.db.withOrg(orgId, (tx) => readProfile(tx, deps.keys, userId), { userId, name: 'web_editor.profile' })).profile
  } catch (err) {
    deps.logger.warn("A person's editor settings could not be read; their editor starts without them", { event: 'web_editor_settings_unread', org_id: orgId, err })
    return null
  }
}

/** Starts it when it does not run, and says at once how far it is. Rejects with `RunnerCallError`. */
export async function openEditor(deps: EditorDeps, whose: WhoseEditor, what: WhatToOpen, wake: boolean): Promise<WebEditorOpenResult> {
  const said = WebEditorOpenResult.safeParse(await callEditor(deps, whose, 'webEditor:open', { ...what, profile: await profileOf(deps, whose) }, wake))
  if (!said.success) throw new RunnerCallError('runner_error', 'The runner answered something else than an editor', 'answer_invalid')
  return said.data
}

export const askEditor = (deps: EditorDeps, whose: WhoseEditor, channel: 'webEditor:state' | 'webEditor:close'): Promise<unknown> => callEditor(deps, whose, channel, {}, false)

/** For whoever may not have one there any more. A workspace that does not run has none; one that cannot be asked ends it when nobody looks at it for a while. */
export async function endEditor(deps: EditorDeps, whose: WhoseEditor): Promise<void> {
  await askEditor(deps, whose, 'webEditor:close').catch((err: unknown) => {
    if (!(err instanceof RunnerCallError)) throw err
    if (err.reason !== 'workspace_unavailable') deps.logger.info('A runner did not end an editor', { event: 'web_editor_not_ended', org_id: whose.orgId, workspace_id: whose.workspaceId, reason: err.reason, detail: err.detail })
  })
}

export const OFF: WebEditorStatus = {
  phase: 'off', percent: null, problem: null, detail: null, startedAt: null, readyMs: null, memoryMb: null, workspaceMemoryMb: null, fetchMb: null, windows: 0, folder: null, store: null, storeHost: '', extensions: [], settings: 'kept',
}

/** The person's address in this workspace: the one they have, or a new one. */
export async function addressOf(deps: Pick<AppDeps, 'auditSink'>, tx: OrgTx, workspaceId: string, userId: string, at: Date): Promise<PreviewRow> {
  const until = new Date(at.getTime() + EDITOR_DAYS * 86_400_000)
  const there = await editorAddress(tx, workspaceId, userId, at, until)
  if (there) return there
  for (const old of await endedEditorAddresses(tx, workspaceId, userId, at)) await endPreview(deps.auditSink, tx, old, at, 'expired', { actor: { type: 'system', id: 'web_editor.open' } })
  for (let tries = 1; tries <= NAME_TRIES; tries++) {
    await insertEditorAddress(tx, { id: Bun.randomUUIDv7(), workspaceId, name: newPreviewName(), port: WEB_EDITOR_PORT, owner: webEditorOwner(userId), userId, at, until })
    // Also when another request of the person made it at this moment
    const made = await editorAddress(tx, workspaceId, userId, at, until)
    if (made) return made
  }
  throw new ApiError('unavailable', 'No free name was found. Try again.')
}
