/**
 * The signed-in user's GitHub repositories, from the GitHub CLI (`gh repo list`). No token handling
 * here: `gh` uses its own login. Cached briefly so reopening the picker is instant. A host can list its
 * own connected repositories instead (`setGitHubRepoLister`, the cloud runner).
 */

import { execFile } from 'node:child_process'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import type { GitHubRepo, RepoListing } from '@nexgile/shared/protocol'
import { isAzureFullName } from '@nexgile/shared/threads/azure-devops'
import { isBitbucketFullName } from '@nexgile/shared/threads/bitbucket'

const LIST_LIMIT = 100
const CACHE_MS = 60_000

let cache: { at: number; value: { repos: GitHubRepo[]; unavailable?: RepoListing['githubUnavailable'] } } | null = null

interface GhRepo {
  nameWithOwner: string
  description?: string | null
  isPrivate: boolean
  updatedAt?: string
}

export function parseGhRepoList(stdout: string): GitHubRepo[] {
  const parsed = JSON.parse(stdout) as GhRepo[]
  return parsed.map(repo => ({
    kind: 'github',
    nameWithOwner: repo.nameWithOwner,
    description: repo.description || undefined,
    isPrivate: repo.isPrivate,
    updatedAt: repo.updatedAt ? Date.parse(repo.updatedAt) : undefined,
  }))
}

/**
 * `checkoutPaths`: the host's own checkout of a listed repository, keyed by `listedRepoKey`;
 * `createWorktree` adds the worktree to that checkout instead of cloning the repository again.
 * `cloneUrls` (RUN-19): the clone address of a listed repository of another host, by the same key, for `git clone` when the host has
 * no checkout of it yet (the host's credential helper answers; never `gh`).
 */
export type GitHubRepoLister = () => Promise<{
  repos: GitHubRepo[]
  checkoutPaths?: Readonly<Record<string, string>>
  cloneUrls?: Readonly<Record<string, string>>
}>

/** How a lister keys a listed repository: GitHub's by its lower-case `owner/name`, one of another host by `<host>/<path>`. */
export function listedRepoKey(repo: { nameWithOwner: string; provider?: GitHubRepo['provider']; host?: string }): string {
  return (repo.provider ? `${repo.host ?? ''}/${repo.nameWithOwner}` : repo.nameWithOwner).toLowerCase()
}

let repoLister: GitHubRepoLister | null = null

/**
 * Lists the repositories a host connected instead of `gh repo list` (the cloud runner's connected
 * repositories, RUN-03); null goes back to `gh`. With a lister set, `createWorktree` clones only the
 * repositories it lists. The desktop never sets one.
 */
export function setGitHubRepoLister(fn: GitHubRepoLister | null): void {
  repoLister = fn
  cache = null
}

/** The host's lister, when one is set. */
export function gitHubRepoLister(): GitHubRepoLister | null {
  return repoLister
}

export function listGitHubRepos({ fresh = false }: { fresh?: boolean } = {}): Promise<{ repos: GitHubRepo[]; unavailable?: RepoListing['githubUnavailable'] }> {
  const lister = repoLister
  if (lister) return lister().then(({ repos }) => ({ repos }), () => ({ repos: [], unavailable: 'not-signed-in' as const }))
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.value)
  return new Promise((done) => {
    execFile(
      programOnPath('gh'),
      ['repo', 'list', '--limit', String(LIST_LIMIT), '--json', 'nameWithOwner,description,isPrivate,updatedAt'],
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        let value: { repos: GitHubRepo[]; unavailable?: RepoListing['githubUnavailable'] }
        if (error) {
          value = { repos: [], unavailable: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not-installed' : 'not-signed-in' }
        } else {
          try {
            value = { repos: parseGhRepoList(stdout) }
          } catch {
            value = { repos: [], unavailable: 'not-signed-in' }
          }
        }
        cache = { at: Date.now(), value }
        done(value)
      },
    )
  })
}

/** `owner/repo` with GitHub's allowed characters only (it ends up in a `gh` argument and a path). */
export function isValidNameWithOwner(value: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value) && !value.split('/').some(part => part === '.' || part === '..')
}

/** RUN-19: a GitLab project's path (`group/sub/project`, two or more plain segments; it ends up in a path). */
export function isValidProjectPath(value: string): boolean {
  return /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(value) && !value.split('/').some(part => part === '.' || part === '..')
}

/** RUN-19, RPO-3.3, RPO-4: the path of a repository on another host: GitLab's, Azure DevOps' three names (with spaces and umlauts), or Bitbucket's, whose owner may start with `~`. */
export function isValidListedPath(value: string): boolean {
  return isValidProjectPath(value) || isAzureFullName(value) || isBitbucketFullName(value)
}

/** RUN-19: a Git host as a lister names it (`gitlab.com`, `git.example.com:8443`, `127.0.0.1:9000`). */
export function isValidGitHost(value: string): boolean {
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i.test(value)
}
