/**
 * Open in browser: a creation in the person's default browser (Chrome, Edge…), the way the
 * Nexgile Coding Agent opens an artifact (AR-17, its `WebUiController.openArtifact` and
 * `WebUiServer`'s "artifacts only" scope). The app serves the creation's browser view from
 * 127.0.0.1 (`main/artifact-web-server.ts`): the link signs in once with a token, an HttpOnly,
 * SameSite=Strict cookie carries it after that, and the page talks to the app over a WebSocket
 * that answers ONLY the channels below: the creation, its versions, comments, edits and exports,
 * never a chat, a command or a setting.
 *
 * Shared by the main process (the server and its link) and its tests. No Node or Electron imports.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { artifactWindowTarget, isArtifactWindowId, type ArtifactWindowTarget } from './artifact-window'

/** The page the browser opens (`artifact-web.html` in the renderer's build) */
export const ARTIFACT_WEB_PAGE = 'artifact-web.html'
/** Where the page lives on the server; its scripts and styles are under `/assets/` */
export const ARTIFACT_WEB_PATH = '/artifact'
/** Where the page's WebSocket connects */
export const ARTIFACT_WEB_SOCKET_PATH = '/ws'
/** Where a creation's frame loads the bundled kit (`kit:chart.js` → `/kit/chart.js`) */
export const ARTIFACT_WEB_KIT_PATH = '/kit/'

/**
 * What the browser tab may ask the app for: one creation's view and what its toolbar does
 * (versions, Comment, Edit, Export, Restore, Rename, Pin, Delete), a live page's own actions
 * (which still need the person's grant), and the theme it is drawn in.
 */
export const ARTIFACT_WEB_CHANNELS: readonly string[] = [
  RPC_CHANNELS.artifacts.LIST,
  RPC_CHANNELS.artifacts.GET,
  RPC_CHANNELS.artifacts.GET_VERSION,
  RPC_CHANNELS.artifacts.GET_PAGE,
  RPC_CHANNELS.artifacts.LIST_VERSIONS,
  RPC_CHANNELS.artifacts.THREAD_TITLES,
  RPC_CHANNELS.artifacts.UPDATE,
  RPC_CHANNELS.artifacts.RESTORE_VERSION,
  RPC_CHANNELS.artifacts.ASK_TO_CHANGE,
  RPC_CHANNELS.artifacts.ADD_COMMENT,
  RPC_CHANNELS.artifacts.SEND_COMMENTS,
  RPC_CHANNELS.artifacts.DELETE_COMMENT,
  RPC_CHANNELS.artifacts.SET_WATCHED,
  RPC_CHANNELS.artifacts.CAPABILITY_CALL,
  RPC_CHANNELS.artifacts.SET_CAPABILITY_GRANT,
  RPC_CHANNELS.artifacts.GET_POLICY,
  RPC_CHANNELS.artifacts.RENAME,
  RPC_CHANNELS.artifacts.PIN,
  RPC_CHANNELS.artifacts.DUPLICATE,
  RPC_CHANNELS.artifacts.DELETE,
  RPC_CHANNELS.artifacts.GET_DRAFT,
  RPC_CHANNELS.artifacts.SAVE_DRAFT,
  RPC_CHANNELS.artifacts.DISCARD_DRAFT,
  RPC_CHANNELS.artifacts.MERGE_DRAFT,
  RPC_CHANNELS.artifacts.EXPORT_XLSX,
  RPC_CHANNELS.artifacts.EXPORT,
  RPC_CHANNELS.artifacts.COPY,
  RPC_CHANNELS.artifacts.GET_THUMBNAIL,
  RPC_CHANNELS.artifacts.GET_DATA,
  // A live page's own actions and grants (ART-10): asked for by the page, granted by the person
  RPC_CHANNELS.pages.GET_DATA,
  RPC_CHANNELS.pages.LIST_GRANTS,
  RPC_CHANNELS.pages.ISSUE_GRANT,
  RPC_CHANNELS.pages.REVOKE_GRANT,
  RPC_CHANNELS.pages.CREATE_LEASE,
  RPC_CHANNELS.pages.RELEASE_LEASE,
  RPC_CHANNELS.pages.EXECUTE_ACTION,
  RPC_CHANNELS.pages.CANCEL_ACTION,
  // Drawn in the app's theme; read only
  RPC_CHANNELS.theme.GET_SYSTEM_PREFERENCE,
  RPC_CHANNELS.theme.GET_APP,
  RPC_CHANNELS.theme.GET_PRESETS,
  RPC_CHANNELS.theme.LOAD_PRESET,
  RPC_CHANNELS.theme.GET_COLOR_THEME,
  RPC_CHANNELS.theme.GET_WORKSPACE_COLOR_THEME,
  RPC_CHANNELS.theme.GET_ALL_WORKSPACE_THEMES,
  RPC_CHANNELS.workspaces.GET,
  RPC_CHANNELS.preferences.READ,
  // What leaves the creation (Open in chat, the gallery) shows in the app
  RPC_CHANNELS.window.SHOW_IN_MAIN_WINDOW,
]

/** What the app tells the browser tab: the creation changed, and the theme. Never a chat's events. */
export const ARTIFACT_WEB_EVENTS: readonly string[] = [
  RPC_CHANNELS.artifacts.CHANGED,
  RPC_CHANNELS.artifacts.THUMBNAIL_CHANGED,
  RPC_CHANNELS.pages.CHANGED,
  RPC_CHANNELS.theme.SYSTEM_CHANGED,
  RPC_CHANNELS.theme.APP_CHANGED,
  RPC_CHANNELS.theme.PREFERENCES_CHANGED,
  RPC_CHANNELS.theme.WORKSPACE_THEME_CHANGED,
]

/** A token as the link carries it */
const TOKEN = '[A-Za-z0-9_-]{16,512}'
/** A workspace id as the app makes them (a UUID or a slug) */
const WORKSPACE = '[A-Za-z0-9][A-Za-z0-9_-]{0,127}'

/** The sign-in link, read back: `/t/<token>/w/<workspace>/artifact/<id>[/<version>]` */
export const ARTIFACT_WEB_SIGN_IN = new RegExp(`^/t/(${TOKEN})/w/(${WORKSPACE})/artifact/([a-z0-9]+(?:-[a-z0-9]+)*)(?:/([1-9]\\d{0,8}))?/?$`)

export function isArtifactWebWorkspaceId(id: unknown): id is string {
  return typeof id === 'string' && new RegExp(`^${WORKSPACE}$`).test(id)
}

/** The path that signs a browser in and opens the creation. */
export function artifactWebSignInPath(token: string, workspaceId: string, target: ArtifactWindowTarget): string {
  if (!isArtifactWebWorkspaceId(workspaceId) || !isArtifactWindowId(target.artifactId)) throw new Error('Not a creation of a workspace')
  return `/t/${token}/w/${workspaceId}/artifact/${target.artifactId}${target.version ? `/${target.version}` : ''}`
}

/** A sign-in path's token, workspace and creation, or null when it is not one. */
export function parseArtifactWebSignIn(pathname: string): { token: string; workspaceId: string; target: ArtifactWindowTarget } | null {
  const match = ARTIFACT_WEB_SIGN_IN.exec(pathname)
  if (!match) return null
  const target = artifactWindowTarget(match[3], match[4])
  return target ? { token: match[1]!, workspaceId: match[2]!, target } : null
}

/** Where the sign-in goes on to: the page, with the creation in its query (`artifactWindowQuery`). */
export function artifactWebPagePath(query: Record<string, string>): string {
  return `${ARTIFACT_WEB_PATH}?${new URLSearchParams(query).toString()}`
}

/** The cookie that carries the token: named after the port, so two servers on one host never mix. */
export function artifactWebCookieName(port: number): string {
  return `nexgile_artifacts_${port}`
}
