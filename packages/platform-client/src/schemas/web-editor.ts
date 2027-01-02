/**
 * The editor that developers know, in the browser (SHW-6, docs/cloud/web-editor.md): an open build of VS Code that runs in the workspace, one for each
 * person, at an address of its own.
 *
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/editor        webEditor.state   the workspace's owner or an editor: their own one
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/editor        webEditor.open    the same: starts it, opens a file, and gives a way in
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/editor        webEditor.close   the same
 * DELETE /api/v1/orgs/:orgId/editor-settings                       webEditor.forget  the person: what is kept of their settings and extensions
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The memory that it needs, open and idle, in MB: what the page says before the start. */
export const WEB_EDITOR_MEMORY_MB = 450
/** Workspaces with less memory than this are told so before the start. */
export const WEB_EDITOR_ROOMY_MB = 4_096

/** `off`: it does not run. `fetching`: the workspace gets the editor, once. */
export const WebEditorPhase = z.enum(['off', 'fetching', 'starting', 'ready', 'failed'])
export type WebEditorPhase = z.infer<typeof WebEditorPhase>

/**
 * Why it does not run: `memory` and `disk`: there is no room. `processor`: there is none for this machine. `not_reached`: the place that the editor comes
 * from did not answer. `damaged`: what came is not the editor that we checked. `ended`: it stopped by itself. `not_started`: it could not be started.
 * `busy`: too many people of this workspace have one open. `switched_off`: the terminal or the editor is switched off.
 * `workspace_not_running`: the platform's word, for the whole workspace.
 */
export const WebEditorProblem = z.enum(['memory', 'disk', 'processor', 'not_reached', 'damaged', 'ended', 'not_started', 'busy', 'switched_off', 'workspace_not_running'])
export type WebEditorProblem = z.infer<typeof WebEditorProblem>

export const WebEditorExtension = z.object({ id: z.string().max(201), name: z.string().max(120), version: z.string().max(80), isMissing: z.boolean() })
export type WebEditorExtension = z.infer<typeof WebEditorExtension>

export const WebEditorStatus = z.object({
  phase: WebEditorPhase,
  /** Of `fetching`: 0 to 100. */
  percent: z.number().int().min(0).max(100).nullable(),
  problem: WebEditorProblem.nullable(),
  /** One sentence of the editor itself about it, for whoever wants to know more. */
  detail: z.string().max(400).nullable(),
  /** When the one that runs, or starts, was started: a page that belongs to an earlier one has no editor behind it any more. */
  startedAt: Timestamp.nullable(),
  /** How long the last start took, in ms. */
  readyMs: z.number().int().nullable(),
  memoryMb: z.number().int().nullable(),
  /** The memory of the whole workspace; null: nobody set a limit. */
  workspaceMemoryMb: z.number().int().nullable(),
  /** What a start has to fetch before, in MB; null: nothing. */
  fetchMb: z.number().int().nullable(),
  windows: z.number().int().min(0),
  folder: z.string().max(4_096).nullable(),
  /** The store of the extensions. `not_allowed`: its host is not on the workspace's network list. Null: not asked yet. */
  store: z.enum(['ok', 'not_allowed', 'away']).nullable(),
  storeHost: z.string().max(253),
  extensions: z.array(WebEditorExtension).max(400),
  /** Whether the person's settings are safe with the platform. `too_large`: they stay in this workspace. */
  settings: z.enum(['kept', 'waiting', 'too_large']),
})
export type WebEditorStatus = z.infer<typeof WebEditorStatus>

const Path = z.string().min(1).max(4_096).startsWith('/')

export const WebEditorOpen = z.strictObject({
  folder: Path.optional(),
  file: Path.optional(),
  line: z.number().int().min(1).max(10_000_000).optional(),
  column: z.number().int().min(1).max(100_000).optional(),
  /** A way in also when a window that is open could show it: for a new window. */
  anew: z.boolean().optional(),
  /** The colours that the person has here, for an editor that has none of its own yet. */
  theme: z.enum(['light', 'dark']).optional(),
})
export type WebEditorOpen = z.infer<typeof WebEditorOpen>

export const WebEditorOpened = z.object({
  editor: WebEditorStatus,
  /** The way in, good once and for a minute; null while it is not ready. `isShown`: a window that is open shows it already. */
  url: z.string().max(16_000).nullable(),
  /** The origin of that address, which the page that shows it needs to know. */
  origin: z.string().max(400).nullable(),
  isShown: z.boolean(),
})
export type WebEditorOpened = z.infer<typeof WebEditorOpened>

/** When something of the person's settings was kept last; null: nothing is kept. */
export const WebEditorState = z.object({ editor: WebEditorStatus, settingsKeptAt: Timestamp.nullable() })
export type WebEditorState = z.infer<typeof WebEditorState>

const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
const EDITOR_PATH = '/api/v1/orgs/:orgId/workspaces/:workspaceId/editor'

export const WEB_EDITOR_ROUTES = {
  /** How the person's own one is. It starts nothing and wakes nothing. */
  'webEditor.state': defineRoute({ id: 'webEditor.state', method: 'GET', path: EDITOR_PATH, params: WorkspaceParams, response: WebEditorState, auth: 'session_or_token', scope: 'org', scopes: ['workspaces:read'] }),
  /** Starts it when it does not run, and answers at once: ask again until it is `ready`. Its address is for this session of the person, so a token gets none. */
  'webEditor.open': defineRoute({ id: 'webEditor.open', method: 'POST', path: EDITOR_PATH, params: WorkspaceParams, body: WebEditorOpen, response: WebEditorOpened, auth: 'session', scope: 'org' }),
  /** Ends it, for every window of the person. Asked again, it answers the same. */
  'webEditor.close': defineRoute({ id: 'webEditor.close', method: 'DELETE', path: EDITOR_PATH, params: WorkspaceParams, response: WebEditorState, auth: 'session_or_token', scope: 'org', scopes: ['workspaces:write'], idempotency: 'supported' }),
  /** Forgets what is kept of the person's settings and extensions. A workspace where the editor was used has them until it is deleted. */
  'webEditor.forget': defineRoute({ id: 'webEditor.forget', method: 'DELETE', path: '/api/v1/orgs/:orgId/editor-settings', params: z.strictObject({ orgId: Id }), response: z.undefined(), status: 204, auth: 'session', scope: 'org' }),
}
