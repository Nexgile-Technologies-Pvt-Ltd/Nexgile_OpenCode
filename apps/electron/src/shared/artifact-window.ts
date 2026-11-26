/**
 * Open in browser: a creation in its own browser-view window, the way the Nexgile Coding Agent
 * opens an artifact in a browser tab. The window loads the app's renderer with these query
 * parameters; the renderer then shows only that creation (`ArtifactBrowserWindow`), with the
 * browser toolbar: Comment, Edit, Export and the ⋯ menu (View, Preview width, Versions, Reload).
 *
 * Shared by the main process (which builds the window's URL) and the renderer (which reads it).
 */

/** The creation the window shows */
export const ARTIFACT_WINDOW_PARAM = 'artifactWindow'
/** The version it opened at; absent follows the latest */
export const ARTIFACT_WINDOW_VERSION_PARAM = 'artifactVersion'

/** The window's first size: wide enough for Desktop (1280) without scrolling sideways */
export const ARTIFACT_WINDOW_SIZE = { width: 1280, height: 860 } as const

export interface ArtifactWindowTarget {
  artifactId: string
  /** A version the person opened; absent follows the latest */
  version?: number
}

/**
 * An artifact id as the store makes them (`@nexgile/shared/artifacts/validation`: lowercase words
 * and digits joined by '-'). That module needs Node's crypto, so the rule is repeated here for
 * the renderer.
 */
const ARTIFACT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isArtifactWindowId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 64 && ARTIFACT_ID.test(id)
}

function versionOf(value: unknown): number | undefined {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : typeof value === 'number' ? value : NaN
  return Number.isInteger(n) && n >= 1 ? n : undefined
}

/** The target an open request names, or null when its id is not an artifact id. */
export function artifactWindowTarget(artifactId: unknown, version?: unknown): ArtifactWindowTarget | null {
  if (!isArtifactWindowId(artifactId)) return null
  const n = versionOf(version)
  return n === undefined ? { artifactId } : { artifactId, version: n }
}

/** The renderer route the window's navigation starts on (and stays on). */
export function artifactWindowRoute(target: ArtifactWindowTarget): string {
  return target.version ? `artifacts/${target.artifactId}/v/${target.version}` : `artifacts/${target.artifactId}`
}

/** The query the window loads the renderer with. */
export function artifactWindowQuery(workspaceId: string, target: ArtifactWindowTarget): Record<string, string> {
  return {
    workspaceId,
    [ARTIFACT_WINDOW_PARAM]: target.artifactId,
    ...(target.version ? { [ARTIFACT_WINDOW_VERSION_PARAM]: String(target.version) } : {}),
    // The app's navigation restores this route, so it never wanders off to a chat in this window
    route: artifactWindowRoute(target),
  }
}

/** The creation a window's URL query names, or null for an ordinary app window. */
export function parseArtifactWindowTarget(search: string | URLSearchParams): ArtifactWindowTarget | null {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search
  return artifactWindowTarget(params.get(ARTIFACT_WINDOW_PARAM), params.get(ARTIFACT_WINDOW_VERSION_PARAM) ?? undefined)
}

/** The window's title: the creation's name, then the app's. */
export function artifactWindowTitle(name: string | undefined, appName: string): string {
  const trimmed = (name ?? '').trim()
  return trimmed ? `${trimmed} — ${appName}` : appName
}
