/**
 * What an urgent fix reads of its pull request at the repository's host (IMP-5): its state, labels and author, and after
 * the merge the changed files with their differences. GitHub with an installation token of the `spec_pr_sync` set (pull
 * requests read), GitLab, Azure DevOps and Bitbucket with the connection's credential, whatever it may write. Titles,
 * descriptions and differences go into the agent's prompt and are never stored or logged.
 */
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { URGENT_FIX_PROMPT, wholeFilesOf, type UrgentFixFile } from '@nexgile/spec-model/urgent-fix'
import type { AppDeps } from '../../http/deps.ts'
import { RetryJobAt } from '../../jobs/registry.ts'
import { GitHubAuthError, GitHubNotFoundError, GitHubRateLimitError, type GitHubClient } from '../../modules/git/github/client.ts'
import { GitHubInstallationUnavailableError, GitHubTokenRefusedError, type InstallationTokenService } from '../../modules/git/github/tokens.ts'
import type { AzureDevOpsHostClient } from '../repo-sync/azure-host-client.ts'
import type { BitbucketHostClient } from '../repo-sync/bitbucket-host-client.ts'
import type { GitLabHostClient } from '../repo-sync/gitlab-host-client.ts'
import { HOST_NAMES, HostAccessError, HostRateLimitError, HostRequestError, HostScopeError } from '../repo-sync/host-error-types.ts'
import type { HostProvider } from '../repo-sync/host-errors.ts'
import type { GitHostClient } from '../repo-sync/git-host.ts'
import { azureHost, bitbucketHost, gitlabHost, repoSyncHost, type RepositoryPlace } from '../repo-sync/hosts.ts'
import type { PullRequestState } from './store.ts'

/** Files read of one pull request: three pages of 100, as the drift check reads. */
export const URGENT_FIX_MAX_FILES = 300

export interface UrgentFixHost {
  github: { client: GitHubClient; tokens: Pick<InstallationTokenService, 'installationToken'> | null }
  gitlab: ((orgId: string, repo: { installationId: string; gitRepositoryId: string }) => Pick<GitLabHostClient, 'driftMergeRequest' | 'listMergeRequestFiles'>) | null
  azure?: ((orgId: string, repo: { installationId: string; gitRepositoryId: string }) => Pick<AzureDevOpsHostClient, 'pullRequest' | 'listPullRequestFiles'>) | null
  bitbucket?: ((orgId: string, repo: { installationId: string; gitRepositoryId: string }) => Pick<BitbucketHostClient, 'pullRequest' | 'headOf' | 'listPullRequestFiles'>) | null
  /** Reads a changed file whole; without it the draft has the difference only. */
  files?: (orgId: string, repo: RepositoryPlace) => Pick<GitHostClient, 'readFileAt'>
}

export const urgentFixHost = (deps: AppDeps): UrgentFixHost => ({ github: { client: deps.git.client, tokens: deps.git.tokens }, gitlab: gitlabHost(deps), azure: azureHost(deps), bitbucket: bitbucketHost(deps), files: repoSyncHost(deps, 'repository_read') })

/** The repository as a read needs it (`repositories`). */
export interface HostRepository {
  id: string
  installationId: string
  fullName: string
  provider: HostProvider
}

export interface HostPullRequest {
  number: number
  state: PullRequestState
  mergedAt: Date | null
  headSha: string
  title: string
  body: string
  labels: string[]
  author: { id: string; login: string } | null
}

/** Why a pull request cannot be read: it is not there, or the host does not let Nexgile read it. */
export type HostRefusal = 'pull_request_gone' | 'access_lost'

const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const dateOf = (v: unknown): Date | null => {
  const at = typeof v === 'string' ? new Date(v) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}
const labelsOf = (v: unknown): string[] => (Array.isArray(v) ? v : []).map((l) => (typeof l === 'string' ? l : text((l as { name?: unknown } | null)?.name))).filter(Boolean)

/** GitHub's `GET /repos/{owner}/{repo}/pulls/{n}`, the fields read here; null when it is not one. */
export function pullRequestOfGitHub(raw: unknown): HostPullRequest | null {
  const p = raw as Record<string, any> | null
  if (!p || typeof p !== 'object' || typeof p.number !== 'number' || typeof p.head?.sha !== 'string') return null
  const mergedAt = dateOf(p.merged_at)
  return {
    number: p.number,
    state: p.merged === true || mergedAt ? 'merged' : p.state === 'closed' ? 'closed' : 'open',
    mergedAt,
    headSha: p.head.sha.toLowerCase(),
    title: text(p.title),
    body: text(p.body),
    labels: labelsOf(p.labels),
    author: p.user && (typeof p.user.id === 'number' || typeof p.user.id === 'string') && typeof p.user.login === 'string' ? { id: String(p.user.id), login: p.user.login } : null,
  }
}

/** Runs one read; a rate limit waits for its reset, a refusal is a value, anything else (the host is down) is tried again by the job. */
export async function reading<T>(read: () => Promise<T>): Promise<T | HostRefusal> {
  try {
    return await read()
  } catch (err) {
    if (err instanceof GitHubNotFoundError || (err instanceof HostRequestError && err.status === 404)) return 'pull_request_gone'
    if (err instanceof GitHubAuthError || err instanceof GitHubInstallationUnavailableError || err instanceof GitHubTokenRefusedError || err instanceof HostAccessError || err instanceof HostScopeError) return 'access_lost'
    if (err instanceof HostRequestError && err.status === 403) return 'access_lost'
    if (err instanceof GitHubRateLimitError) throw new RetryJobAt(new Date(err.resetAt), 'GitHub rate limit')
    if (err instanceof HostRateLimitError) throw new RetryJobAt(new Date(err.resetAt), `${HOST_NAMES[err.provider]} rate limit`)
    throw err
  }
}

async function githubGet(host: UrgentFixHost, orgId: string, repo: HostRepository, endpoint: string, rest: string, query?: Record<string, number>): Promise<unknown> {
  const tokens = host.github.tokens
  if (!tokens) throw new GitHubInstallationUnavailableError('removed')
  const { token } = await tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [repo.id], permissionSet: 'spec_pr_sync', purpose: 'platform' })
  const [owner, name] = repo.fullName.split('/') as [string, string]
  const res = await host.github.client.request<unknown>({ endpoint, path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls/${rest}`, ...(query ? { query } : {}), auth: { kind: 'token', token } })
  return res.data
}

export function readPullRequest(host: UrgentFixHost, orgId: string, repo: HostRepository, number: number): Promise<HostPullRequest | HostRefusal> {
  return reading(async () => {
    if (repo.provider === 'github') return pullRequestOfGitHub(await githubGet(host, orgId, repo, 'urgent_fixes.pull_request', String(number))) ?? 'pull_request_gone'
    if (repo.provider === 'azure_devops') {
      if (!host.azure) return 'access_lost'
      const pr = await host.azure(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id }).pullRequest(number, { labels: true })
      if (!pr) return 'pull_request_gone'
      // a new one that Azure DevOps has not looked at has no head yet: a moment later it has
      if (!pr.sha) throw new HostRequestError('azure_devops', 'pull_requests.get', 200, 'Azure DevOps has not looked at the pull request yet.', true)
      return { number: pr.number, state: pr.state, mergedAt: pr.mergedAt, headSha: pr.sha, title: pr.title, body: pr.description, labels: pr.labels, author: pr.author }
    }
    if (repo.provider === 'bitbucket') {
      if (!host.bitbucket) return 'access_lost'
      const client = host.bitbucket(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id })
      const pr = await client.pullRequest(number)
      if (!pr) return 'pull_request_gone'
      // Bitbucket has no labels; the commits of a fork are known by the beginning of their ids
      return { number: pr.number, state: pr.state, mergedAt: pr.mergedAt, headSha: (await client.headOf(pr)) ?? pr.head ?? '', title: pr.title, body: pr.description, labels: [], author: pr.author }
    }
    if (!host.gitlab) return 'access_lost'
    const mr = await host.gitlab(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id }).driftMergeRequest(number)
    if (!mr) return 'pull_request_gone'
    // `locked` is an open merge request in the middle of a merge
    return { number: mr.iid, state: mr.state === 'opened' || mr.state === 'locked' ? 'open' : mr.state, mergedAt: mr.mergedAt, headSha: mr.sha, title: mr.title, body: mr.description, labels: mr.labels, author: mr.author }
  })
}

/** The changed files, at most `URGENT_FIX_MAX_FILES`, each with its difference when the host gives one. */
export function readChangedFiles(host: UrgentFixHost, orgId: string, repo: HostRepository, number: number): Promise<{ files: UrgentFixFile[]; more: boolean } | HostRefusal> {
  return reading(async () => {
    if (repo.provider === 'azure_devops') {
      if (!host.azure) return 'access_lost'
      const { files, truncated } = await host.azure(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id }).listPullRequestFiles(number, URGENT_FIX_MAX_FILES)
      return { files: files.map((f) => ({ path: f.path, removed: f.status === 'removed', patch: f.patch })), more: truncated }
    }
    if (repo.provider === 'bitbucket') {
      if (!host.bitbucket) return 'access_lost'
      const { files, truncated } = await host.bitbucket(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id }).listPullRequestFiles(number, URGENT_FIX_MAX_FILES)
      return { files: files.map((f) => ({ path: f.path, removed: f.status === 'removed', patch: f.patch })), more: truncated }
    }
    if (repo.provider === 'gitlab') {
      if (!host.gitlab) return 'access_lost'
      const { files, truncated } = await host.gitlab(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id }).listMergeRequestFiles(number, URGENT_FIX_MAX_FILES)
      return { files, more: truncated }
    }
    const files: UrgentFixFile[] = []
    for (let page = 1; files.length < URGENT_FIX_MAX_FILES; page++) {
      const data = await githubGet(host, orgId, repo, 'urgent_fixes.pull_request_files', `${number}/files`, { per_page: 100, page })
      const list = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : []
      for (const f of list) if (typeof f.filename === 'string') files.push({ path: f.filename, removed: f.status === 'removed', patch: typeof f.patch === 'string' ? f.patch : null })
      if (list.length < 100) return { files, more: false }
    }
    return { files, more: true }
  })
}

/** UTF-8 takes at most four bytes for a character. */
const WHOLE_FILE_BYTES = URGENT_FIX_PROMPT.wholeFileChars * 4

/**
 * `files` with the text of those worth reading whole (`wholeFilesOf`) as they are at `commitSha`, the pull request's head.
 * One that cannot be read goes on without it: the draft then has its difference.
 */
export async function withWholeFiles(host: UrgentFixHost, orgId: string, repo: HostRepository, commitSha: string, files: UrgentFixFile[], failed: (err: unknown) => void): Promise<UrgentFixFile[]> {
  if (!host.files || !commitSha) return files
  const slash = repo.fullName.lastIndexOf('/')
  const ref = { orgId, repositoryId: repo.id, owner: repo.fullName.slice(0, slash), name: repo.fullName.slice(slash + 1) }
  const after = new Map<string, string>()
  try {
    const client = host.files(orgId, { installationId: repo.installationId, gitRepositoryId: repo.id, provider: repo.provider })
    for (const f of wholeFilesOf(files, isTestPath)) {
      const read = await client.readFileAt(ref, commitSha, f.path, WHOLE_FILE_BYTES)
      if (read?.bytes && !read.bytes.includes(0)) after.set(f.path, new TextDecoder().decode(read.bytes))
    }
  } catch (err) {
    failed(err)
  }
  return files.map((f) => (after.has(f.path) ? { ...f, after: after.get(f.path)! } : f))
}
