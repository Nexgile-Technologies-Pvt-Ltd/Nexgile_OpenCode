/**
 * This window's creation when it is a creation's browser view (Open in browser), else null.
 * Read once from the URL the main process loaded the window with (`shared/artifact-window.ts`):
 * the app's navigation keeps that query as it rewrites the URL, and a reload reads it again.
 */

import { parseArtifactWindowTarget, artifactWindowRoute, type ArtifactWindowTarget } from '../../shared/artifact-window'

export const ARTIFACT_WINDOW: ArtifactWindowTarget | null =
  typeof window !== 'undefined' && window.location ? parseArtifactWindowTarget(window.location.search) : null

/**
 * Whether `route` stays in a creation's browser view: only its own creation (any version) does.
 * Every other route (a chat, the gallery, another creation, an action) goes to an app window.
 */
export function staysInArtifactWindow(target: ArtifactWindowTarget, route: string): boolean {
  const own = artifactWindowRoute({ artifactId: target.artifactId })
  const path = route.split('?')[0] ?? ''
  return path === own || path.startsWith(`${own}/v/`)
}
