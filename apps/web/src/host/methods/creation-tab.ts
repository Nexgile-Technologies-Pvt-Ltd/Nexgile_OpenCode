/**
 * The creation tab (WEB-09 step 9): **Open in browser** on a creation opens it in a tab of its own,
 * the page `<workspace page>/creation` with the creation in its query, as the desktop opens one in
 * the person's browser (`artifact-web.tsx`). In the cloud the workspace page is
 * `/o/<org>/agents/w/<cloud workspace>`, so the creation page is `/o/<org>/agents/w/<cloud
 * workspace>/creation`; on the development server it is `/__dev/runner/creation`.
 *
 * The query is the desktop window's (`artifactWindowQuery`): the runner's own workspace id as
 * `workspaceId`, the creation, its version when one was chosen, and its route.
 */
import { artifactWindowQuery, artifactWindowTarget } from '@nexgile/app-ui/shared/artifact-window'
import { isArtifactWebWorkspaceId } from '@nexgile/app-ui/shared/artifact-web'

/** What the creation page's path ends with. */
export const CREATION_PATH_SUFFIX = '/creation'

function pathWithoutSlash(pathname: string): string {
  return pathname.replace(/\/+$/, '') || ''
}

/** Whether `href` is a creation page. */
export function isCreationPage(href: string): boolean {
  return pathWithoutSlash(new URL(href).pathname).endsWith(CREATION_PATH_SUFFIX)
}

/** The workspace page's path for the page at `href` (itself, or the one a creation page belongs to). */
function workspacePath(href: string): string {
  const path = pathWithoutSlash(new URL(href).pathname)
  return path.endsWith(CREATION_PATH_SUFFIX) ? path.slice(0, -CREATION_PATH_SUFFIX.length) : path
}

/**
 * The address of a creation's tab, from the page at `href`; null when the workspace or the creation
 * is not one (nothing is opened then).
 */
export function creationPageUrl(href: string, workspaceId: string, artifactId: string, version?: number): string | null {
  const target = artifactWindowTarget(artifactId, version)
  if (!target || !isArtifactWebWorkspaceId(workspaceId)) return null
  const url = new URL(href)
  url.pathname = `${workspacePath(href)}${CREATION_PATH_SUFFIX}`
  url.search = new URLSearchParams(artifactWindowQuery(workspaceId, target)).toString()
  url.hash = ''
  return url.toString()
}

/** From a creation page: its workspace page, showing `route` in `workspaceId`. */
export function workspacePageOfCreation(href: string, workspaceId: string | null, route: string): string {
  const url = new URL(href)
  url.pathname = workspacePath(href) || '/'
  url.search = ''
  url.hash = ''
  if (workspaceId) url.searchParams.set('ws', workspaceId)
  if (route) url.searchParams.set('route', route)
  return url.toString()
}
