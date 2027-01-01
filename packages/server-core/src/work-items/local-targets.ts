/**
 * Where a work item can run on this computer (HND-03, issue #435, step 7): the workspace's projects whose folder is a
 * git checkout with an `origin` remote naming one of the item's repositories.
 *
 * `git remote get-url origin` runs with Node's `execFile` and an argument array (no shell), so it works in the desktop's
 * main process (Node) as in Bun. Remote URLs are read in their
 * usual forms (`https://host/owner/name(.git)`, `ssh://git@host:port/owner/name.git`, `git@host:owner/name.git`) and
 * compared with `get_work_item`'s `repositories[].fullName` on `owner/name`, case-insensitively and ignoring the host,
 * so a clone from OPS-01's fake GitHub on `127.0.0.1:4110` matches `acme/web` too.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { isFolderTrusted } from '@nexgile/shared/config'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { expandPath } from '@nexgile/shared/utils'
import type { WorkItemLocalTarget } from '@nexgile/shared/cloud/work-items'

/** How long `git remote get-url` may take. */
const GIT_TIMEOUT_MS = 5_000

/**
 * `owner/name` (lower case, without `.git`) of a remote URL, or null for a local path or an unknown form. GitLab's
 * subgroups keep their whole path (`group/sub/name`).
 */
export function repositoryOfRemote(remote: string): string | null {
  const text = remote.trim()
  if (!text) return null
  let path: string | null = null
  // scp-like: git@host:owner/name.git (no scheme, a colon before the first slash)
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(text)
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^[A-Za-z]:[\\/]/.test(text)) {
    path = scp[2]!
  } else {
    let url: URL
    try {
      url = new URL(text)
    } catch {
      return null
    }
    if (!['https:', 'http:', 'ssh:', 'git:', 'git+ssh:', 'ssh+git:'].includes(url.protocol) || !url.hostname) return null
    path = decodeURIComponent(url.pathname)
  }
  const parts = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/').filter(Boolean)
  if (parts.length < 2 || parts.some(part => part === '.' || part === '..')) return null
  return parts.join('/').toLowerCase()
}

/** True when `remote` names the repository `fullName` (`owner/name`), whatever the host. */
export function remoteNamesRepository(remote: string, fullName: string): boolean {
  const ofRemote = repositoryOfRemote(remote)
  const wanted = fullName.trim().replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '').toLowerCase()
  return !!ofRemote && !!wanted && ofRemote === wanted
}

/** The folder's `origin` URL, or null (not a git folder, no origin, git missing or too slow). */
export async function originUrlOf(folder: string): Promise<string | null> {
  if (!existsSync(folder)) return null
  return new Promise(resolve => {
    try {
      execFile(programOnPath('git'), ['remote', 'get-url', 'origin'], {
        cwd: folder,
        timeout: GIT_TIMEOUT_MS,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      }, (error, stdout) => resolve(error ? null : String(stdout).trim() || null))
    } catch {
      resolve(null)
    }
  })
}

export interface LocalProjectFolder {
  id: string
  name: string
  folder: string
}

/** The workspace's projects that have a folder. */
export function workspaceProjectFolders(workspaceRootPath: string): LocalProjectFolder[] {
  return loadWorkspaceProjects(workspaceRootPath)
    .filter(project => !project.config.archivedAt && project.config.workingDirectory?.trim())
    .map(project => ({ id: project.config.id, name: project.config.name, folder: expandPath(project.config.workingDirectory!.trim()) }))
}

/**
 * The projects whose folder's `origin` names one of `repositories` (`owner/name`), in the order of `projects`; each
 * project once, with the first repository it matches.
 */
export async function findLocalTargets(
  projects: readonly LocalProjectFolder[],
  repositories: readonly string[],
  deps: { originOf?: (folder: string) => Promise<string | null>; trusted?: (folder: string) => boolean } = {},
): Promise<WorkItemLocalTarget[]> {
  if (repositories.length === 0) return []
  const originOf = deps.originOf ?? originUrlOf
  const trusted = deps.trusted ?? isFolderTrusted
  const origins = await Promise.all(projects.map(project => originOf(project.folder)))
  const targets: WorkItemLocalTarget[] = []
  projects.forEach((project, index) => {
    const origin = origins[index]
    if (!origin) return
    const repository = repositories.find(name => remoteNamesRepository(origin, name))
    if (repository) targets.push({ projectId: project.id, projectName: project.name, folder: project.folder, repository, trusted: trusted(project.folder) })
  })
  return targets
}
