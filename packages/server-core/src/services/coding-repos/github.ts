/**
 * The signed-in user's GitHub repositories, from the GitHub CLI (`gh repo list`). No token handling
 * here: `gh` uses its own login. Cached briefly so reopening the picker is instant. A host can list its
 * own connected repositories instead (`setGitHubRepoLister`, the cloud runner).
 */

import { execFile } from 'node:child_process'
import type { GitHubRepo, RepoListing } from '@nexgile/shared/protocol'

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
 * `checkoutPaths`: the host's own checkout of a listed repository, keyed by its lower-case `owner/name`;
 * `createWorktree` adds the worktree to that checkout instead of cloning the repository again.
 */
export type GitHubRepoLister = () => Promise<{ repos: GitHubRepo[]; checkoutPaths?: Readonly<Record<string, string>> }>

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
      'gh',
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
