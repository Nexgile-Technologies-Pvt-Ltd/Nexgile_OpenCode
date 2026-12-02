/**
 * The first screen of a workspace page (WEB-05 step 2): when the address has no `route` (or `panels`) query of the
 * shared app, it is the project of the workspace's main repository, `projects/project/<slug>`. The main repository
 * is the workspace's first (PLT-07 keeps their order); its checkout's folder comes from RUN-03's
 * `cloud-workspace:get-status`, and the project is the one whose `workingDirectory` is that folder (RUN-03 creates it,
 * WEB-04 step 5). A `route` in the address wins (WEB-15's notification links open a project that way).
 */
import type { CloudRepositoryStatus } from '@nexgile/shared/protocol'
import type { Workspace } from '@nexgile/platform-client'

/** The shared app's project route (`routes.view.projects(slug)` in packages/app-ui/src/shared/routes.ts). */
export function projectRoute(slug: string): string {
  return `projects/project/${slug}`
}

/** The address already says which screen to show. */
export function hasAppRoute(search: string): boolean {
  const params = new URLSearchParams(search)
  return !!(params.get('route') || params.get('panels'))
}

function folderKey(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

/** The checkout of the workspace's main repository: the first one the platform lists, else the runner's first. */
export function mainCheckout(workspace: Pick<Workspace, 'repositories'> | null, repositories: readonly CloudRepositoryStatus[] | null): CloudRepositoryStatus | null {
  if (!repositories || repositories.length === 0) return null
  const main = workspace?.repositories.find(repo => !repo.removed)?.fullName.toLowerCase()
  return (main ? repositories.find(repo => repo.nameWithOwner.toLowerCase() === main) : undefined) ?? repositories[0] ?? null
}

export interface ProjectLike {
  config: { slug: string; workingDirectory?: string }
}

/** The route to put in the address before the shared app mounts, or null to leave the address as it is. */
export function firstScreenRoute(input: {
  search: string
  workspace: Pick<Workspace, 'repositories'> | null
  repositories: readonly CloudRepositoryStatus[] | null
  projects: readonly ProjectLike[]
}): string | null {
  if (hasAppRoute(input.search)) return null
  const checkout = mainCheckout(input.workspace, input.repositories)
  if (!checkout) return null
  const folder = folderKey(checkout.path)
  const project = input.projects.find(p => typeof p.config.workingDirectory === 'string' && folderKey(p.config.workingDirectory) === folder)
  return project ? projectRoute(project.config.slug) : null
}

/** `href` with the shared app's `route` query set (the other parts of the address kept). */
export function hrefWithRoute(href: string, route: string): string {
  const url = new URL(href)
  url.searchParams.set('route', route)
  return url.toString()
}

/** The projects `getProjects` answered (anything else is no project). */
export function projectsOf(answer: unknown): ProjectLike[] {
  if (!Array.isArray(answer)) return []
  return answer.filter((p): p is ProjectLike => !!p && typeof p === 'object' && typeof (p as ProjectLike).config?.slug === 'string')
}
