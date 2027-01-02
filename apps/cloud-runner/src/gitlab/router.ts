/**
 * RUN-19 step 4: the runner's Git host for threads (`setThreadGitHost`). A call for a folder reads its `origin`, a call
 * for a request reads the request's address; then:
 *
 * - the runner's GitHub (`GITHUB_WEB_URL`'s host): `ThreadGitHub` (`gh`, as before RUN-19);
 * - a GitLab connection of the workspace (its host, under its sub-path): `ThreadGitLab`;
 * - an Azure DevOps connection of the workspace (its organisation at `dev.azure.com`, RPO-3.3) or a Bitbucket connection
 *   (its workspace at `bitbucket.org` or its server, RPO-4): `ThreadPullRequests` with that host's client;
 * - RPO-17: a read-only copy of uploaded code (`readOnlyCopy`): no branch of it is anywhere else, and there is nothing to
 *   open, with `READ_ONLY_COPY_REASON`;
 * - any other host (a generic Git server, a host no connection serves): "Merge requests are not available for this Git
 *   host" (Git still works there).
 *
 * `gitLabProjectOf` reads a GitLab project's path from a clone URL (`https://…/group/sub/project.git`, an SSH remote
 * `git@host:group/project.git` or `ssh://git@host/…`) or a merge request's address (`…/project/-/merge_requests/12`);
 * `azureRepositoryOf` and `bitbucketRepositoryOf` a repository of those hosts from its clone URL or a pull request's address.
 */
import type { AnswerWritten, CodeToCheck, CommandRunner, PrAddress, PrToCreate, PullRequestBy, RequestAnswer, TemplateFor, ThreadGitHost } from '@nexgile/server-core/github-host-hooks'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import { azureAddressOf } from '@nexgile/shared/threads/azure-devops'
import { BITBUCKET_CLOUD_HOST, bitbucketAddressOf } from '@nexgile/shared/threads/bitbucket'
import type { CheckAt } from '@nexgile/shared/threads/check-at'
import type { HostJob, JobLog, LogLines, RequestJobs } from '@nexgile/shared/threads/failed-jobs'
import type { PrTemplate } from '@nexgile/shared/threads/pr-template'
import type { BaseFailures } from '@nexgile/shared/threads/pr-watch'
import { READ_ONLY_COPY_REASON, type RequestsBy } from '@nexgile/shared/threads/pull-requests'
import type { AzureRepoRef } from '../azure-devops/client.ts'
import type { BitbucketRepoRef } from '../bitbucket/client.ts'
import { HostRequestError } from '../host-rest.ts'
import type { GitLabProjectRef } from './client.ts'
import { pathSegments, type HostToken } from './host-tokens.ts'
import type { ThreadGitLab } from './thread-gitlab.ts'

export const NOT_AVAILABLE_MESSAGE = 'Merge requests are not available for this Git host.'

/** Host (`host[:port]`, lower-case) and path (no leading slash) of a remote or web address; null when unreadable. */
export function hostAndPath(url: string): { host: string; hostname: string; path: string; ssh: boolean } | null {
  const trimmed = url.trim()
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(\S+)$/.exec(trimmed)
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return { host: scp[1]!.toLowerCase(), hostname: scp[1]!.toLowerCase(), path: scp[2]!, ssh: true }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (!['https:', 'http:', 'ssh:', 'git+ssh:'].includes(parsed.protocol)) return null
  const ssh = parsed.protocol !== 'https:' && parsed.protocol !== 'http:'
  let path: string
  try {
    path = decodeURIComponent(parsed.pathname).replace(/^\/+/, '')
  } catch {
    return null
  }
  return { host: parsed.host.toLowerCase(), hostname: parsed.hostname.toLowerCase(), path, ssh }
}

/** An address of a server behind a relay (RPO-9), such as its page of a merge request, as the runner reaches it. */
function asReached(url: string, entries: readonly HostToken[]): string {
  const behind = entries.find(e => e.webUrl !== e.webBase && url.toLowerCase().startsWith(`${e.webUrl.toLowerCase()}/`))
  return behind ? `${behind.webBase}${url.slice(behind.webUrl.length)}` : url
}

const sameAddress = (a: { host: string; path: string }, b: { host: string; path: string } | null) => {
  const name = (path: string) => path.replace(/\/+$/, '').replace(/\.git$/, '')
  return b !== null && a.host === b.host && name(a.path) === name(b.path)
}

/** The GitLab project a remote or merge request address names, when one of `entries` serves it. */
export function gitLabProjectOf(url: string, entries: readonly HostToken[]): GitLabProjectRef | null {
  const at = hostAndPath(asReached(url, entries))
  if (!at) return null
  let path = at.path.replace(/\/+$/, '')
  const mr = path.indexOf('/-/')
  if (mr >= 0) path = path.slice(0, mr)
  path = path.replace(/\.git$/i, '')
  for (const e of entries) {
    if (e.provider !== 'gitlab' || !e.apiBase) continue
    // An SSH remote names the host without the HTTPS port (Git's insteadOf rewrites it to the entry's URL)
    const hostMatches = at.ssh ? at.hostname === new URL(e.webUrl).hostname : at.host === e.host
    if (!hostMatches) continue
    let rest = path
    if (e.pathPrefix && !at.ssh) {
      if (!rest.toLowerCase().startsWith(`${e.pathPrefix.toLowerCase()}/`)) continue
      rest = rest.slice(e.pathPrefix.length + 1)
    }
    const segments = pathSegments(rest)
    if (!segments || segments.length < 2) continue
    return { apiBase: e.apiBase, webBase: e.webUrl, projectPath: segments.join('/') }
  }
  return null
}

/** RUN-19 step 5: the GitLab project of the chat chip's coordinates (`host` without the port, `owner` the namespace). */
export function gitLabProjectOfCoords(coords: { host: string; owner: string; repo: string }, entries: readonly HostToken[]): GitLabProjectRef | null {
  const projectPath = `${coords.owner}/${coords.repo}`
  const segments = pathSegments(projectPath)
  if (!segments) return null
  for (const e of entries) {
    if (e.provider !== 'gitlab' || !e.apiBase) continue
    if (e.host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '') !== coords.host.toLowerCase()) continue
    if (!e.repositories.some(r => r.toLowerCase() === projectPath.toLowerCase())) continue
    return { apiBase: e.apiBase, webBase: e.webUrl, projectPath }
  }
  return null
}

/** RPO-3.3: the repository of Azure DevOps a clone URL or a pull request's address names, when a connection of the workspace serves it. */
export function azureRepositoryOf(url: string, entries: readonly HostToken[]): AzureRepoRef | null {
  const at = hostAndPath(url)
  if (!at || at.ssh) return null
  const named = azureAddressOf(at.path)
  return named && azureRefOf(at.host, named.fullName, entries)
}

/** RPO-3.3: the same of the chat chip's coordinates (`host` without the port, `owner` is `organisation/project`). */
export function azureRepositoryOfCoords(coords: { host: string; owner: string; repo: string }, entries: readonly HostToken[]): AzureRepoRef | null {
  return azureRefOf(coords.host.toLowerCase(), `${coords.owner}/${coords.repo}`, entries, true)
}

function azureRefOf(host: string, fullName: string, entries: readonly HostToken[], withoutPort = false): AzureRepoRef | null {
  for (const e of entries) {
    if (e.provider !== 'azure_devops' || (withoutPort ? e.host.replace(/:\d+$/, '') : e.host) !== host) continue
    // As the connection lists it, so every address of the repository makes the same calls
    const listed = e.repositories.find(r => r.toLowerCase() === fullName.toLowerCase())
    const [, project, repository] = listed?.split('/') ?? []
    if (listed && project && repository) return { webBase: e.webBase, project, repository, fullName: listed }
  }
  return null
}

/** RPO-4: the repository of Bitbucket a clone URL or a pull request's address names, when a connection of the workspace serves it. */
export function bitbucketRepositoryOf(url: string, entries: readonly HostToken[]): BitbucketRepoRef | null {
  const at = hostAndPath(asReached(url, entries))
  if (!at || at.ssh) return null
  const named = bitbucketAddressOf(at.host, at.path)
  return named && bitbucketRefOf(at.host, named.fullName, entries, { pathPrefix: named.pathPrefix })
}

/** RPO-4: the same of the chat chip's coordinates (`host` without the port, `owner` is the workspace or the project). */
export function bitbucketRepositoryOfCoords(coords: { host: string; owner: string; repo: string }, entries: readonly HostToken[]): BitbucketRepoRef | null {
  return bitbucketRefOf(coords.host.toLowerCase(), `${coords.owner}/${coords.repo}`, entries, { withoutPort: true })
}

function bitbucketRefOf(host: string, fullName: string, entries: readonly HostToken[], where: { pathPrefix?: string; withoutPort?: boolean }): BitbucketRepoRef | null {
  for (const e of entries) {
    if (e.provider !== 'bitbucket' || !e.apiBase || (where.withoutPort ? e.host.replace(/:\d+$/, '') : e.host) !== host) continue
    const product = host === BITBUCKET_CLOUD_HOST ? 'cloud' : 'data_center'
    if (product === 'data_center' && where.pathPrefix !== undefined && where.pathPrefix !== e.pathPrefix) continue
    // As the connection lists it, so every address of the repository makes the same calls
    const listed = e.repositories.find(r => r.toLowerCase() === fullName.toLowerCase())
    if (listed) return { product, apiBase: e.apiBase, webBase: e.webUrl, fullName: listed }
  }
  return null
}

export interface RunnerThreadGitHostOptions {
  github: ThreadGitHost
  gitlab: ThreadGitLab
  azure_devops: ThreadGitHost
  bitbucket: ThreadGitHost
  /** The runner's GitHub web host (`github.com`, a GitHub Enterprise host or the fake's), lower-case, with its port. */
  githubHost: () => string
  /** The workspace's connections to GitLab, Azure DevOps, Bitbucket and generic servers now. */
  entries: () => readonly HostToken[]
  /** The clone addresses of the workspace's read-only copies now. */
  copies: () => readonly string[]
  run: CommandRunner
  /** PRQ-6: opens a pull request in the name of who asked, at the repository of a clone address; null: as without this. */
  openAsPerson?: (by: PullRequestBy, cloneUrl: string, pull: { title: string; body: string; head: string; base: string; draft: boolean }) => Promise<{ number: number; url: string } | null>
  /** CTL-5: before our bot writes to the repository of a clone address for these people (none: nobody known asked); it throws in words when one of them may not. */
  mayWrite?: (people: readonly string[], cloneUrl: string) => Promise<void>
  /** SCN-7: compares the new lines of a change with public code. */
  codeCheck?: ThreadGitHost['codeCheck']
}

type Kind = 'github' | 'gitlab' | 'azure_devops' | 'bitbucket' | 'copy' | 'other'

export class RunnerThreadGitHost implements ThreadGitHost {
  constructor(private readonly o: RunnerThreadGitHostOptions) {}

  /** Which host serves an address. */
  kindOf(url: string): Kind {
    const at = hostAndPath(url)
    if (!at) return 'other'
    if (this.o.copies().some(copy => sameAddress(at, hostAndPath(copy)))) return 'copy'
    if (gitLabProjectOf(url, this.o.entries())) return 'gitlab'
    if (azureRepositoryOf(url, this.o.entries())) return 'azure_devops'
    if (bitbucketRepositoryOf(url, this.o.entries())) return 'bitbucket'
    const gh = this.o.githubHost().toLowerCase()
    if (at.host === gh || at.hostname === gh.replace(/:\d+$/, '')) return 'github'
    return 'other'
  }

  private async kindAt(cwd: string): Promise<Kind> {
    const r = await this.o.run('git', ['remote', 'get-url', 'origin'], { cwd, timeoutMs: 10_000 })
    // no answer in time says nothing about the host: whoever asked asks again
    if (r.code === null) throw new HostRequestError(`Git did not say where origin is. ${r.stderr.trim()}`.trim())
    return r.code === 0 ? this.kindOf(r.stdout.trim()) : 'other'
  }

  private async at(cwd: string): Promise<ThreadGitHost> {
    return this.hostOf(await this.kindAt(cwd))
  }

  private hostOf(kind: Kind): ThreadGitHost {
    if (kind === 'copy') throw new HostRequestError(READ_ONLY_COPY_REASON)
    if (kind === 'other') throw new HostRequestError(NOT_AVAILABLE_MESSAGE)
    return this.o[kind]
  }

  private of(pr: PrAddress): ThreadGitHost {
    return this.hostOf(this.kindOf(pr.url))
  }

  async prForBranch(cwd: string, branch: string) {
    const kind = await this.kindAt(cwd)
    return kind === 'copy' ? undefined : this.hostOf(kind).prForBranch(cwd, branch)
  }
  async prCreate(cwd: string, options: PrToCreate): Promise<ThreadPr> {
    const host = await this.at(cwd)
    const { by, head, title, body } = options
    if (!by || !this.o.openAsPerson) return host.prCreate(cwd, options)
    const existing = await host.prForBranch(cwd, head)
    if (existing && (existing.state === 'open' || existing.state === 'draft')) return existing
    const git = async (...args: string[]) => (await this.o.run('git', args, { cwd, timeoutMs: 10_000 })).stdout.trim()
    const base = options.base ?? (await git('rev-parse', '--abbrev-ref', 'origin/HEAD')).replace(/^origin\//, '')
    const opened = await this.o.openAsPerson(by, await git('remote', 'get-url', 'origin'), { title, body, head, base, draft: false })
    if (!opened) return host.prCreate(cwd, options)
    return (await host.prForBranch(cwd, head)) ?? { number: opened.number, url: opened.url, repo: '', title, state: 'open', checks: 'none', review: 'none', at: new Date().toISOString() }
  }
  async codeCheck(cwd: string, change: CodeToCheck) {
    return this.o.codeCheck?.(cwd, change)
  }
  async branchOnRemote(cwd: string, branch: string) {
    const kind = await this.kindAt(cwd)
    return kind === 'copy' ? false : this.hostOf(kind).branchOnRemote(cwd, branch)
  }
  // Each is async so a refusal is a rejected promise, as every host's call is
  async prBody(cwd: string, pr: PrAddress) {
    return this.of(pr).prBody(cwd, pr)
  }
  async prEditBody(cwd: string, pr: PrAddress, body: string) {
    return this.of(pr).prEditBody(cwd, pr, body)
  }
  async prSetBase(cwd: string, pr: PrAddress, base: string) {
    const host = this.of(pr)
    if (!host.prSetBase) throw new HostRequestError(NOT_AVAILABLE_MESSAGE)
    return host.prSetBase(cwd, pr, base)
  }
  async prReopen(cwd: string, pr: PrAddress) {
    const host = this.of(pr)
    if (!host.prReopen) throw new HostRequestError(NOT_AVAILABLE_MESSAGE)
    return host.prReopen(cwd, pr)
  }
  /** PRQ-10: whether our bot may write there for these people (CTL-5). */
  async mayWrite(cwd: string, people: readonly string[]) {
    await this.o.mayWrite?.(people, (await this.o.run('git', ['remote', 'get-url', 'origin'], { cwd, timeoutMs: 10_000 })).stdout.trim())
  }
  async prView(cwd: string, pr: PrAddress) {
    return this.of(pr).prView(cwd, pr)
  }
  async prInlineComments(cwd: string, pr: PrAddress) {
    return this.of(pr).prInlineComments(cwd, pr)
  }
  async prAnswer(cwd: string, pr: PrAddress, answers: readonly RequestAnswer[]): Promise<AnswerWritten[]> {
    const host = this.of(pr)
    if (!host.prAnswer) throw new HostRequestError(NOT_AVAILABLE_MESSAGE)
    return host.prAnswer(cwd, pr, answers)
  }
  async viewerLogin(cwd: string, pr: PrAddress) {
    return this.of(pr).viewerLogin(cwd, pr)
  }
  async mergeMethod(cwd: string, pr: PrAddress) {
    return this.of(pr).mergeMethod(cwd, pr)
  }
  async prMerge(cwd: string, pr: PrAddress, options: Parameters<ThreadGitHost['prMerge']>[2]) {
    // CTL-5: our bot merges it, for people who may do no more than they may at the Git host
    await this.mayWrite(cwd, options.for ?? [])
    return this.of(pr).prMerge(cwd, pr, options)
  }
  async prJobs(cwd: string, pr: PrAddress): Promise<RequestJobs> {
    const host = this.of(pr)
    if (!host.prJobs) throw new HostRequestError(NOT_AVAILABLE_MESSAGE)
    return host.prJobs(cwd, pr)
  }
  async prJobLog(cwd: string, pr: PrAddress, job: HostJob, lines?: LogLines): Promise<JobLog> {
    const host = this.of(pr)
    if (!host.prJobLog) throw new HostRequestError(NOT_AVAILABLE_MESSAGE)
    return host.prJobLog(cwd, pr, job, lines)
  }
  async checkAt(cwd: string, sha: string, name: string, branch?: string): Promise<CheckAt> {
    const host = await this.at(cwd)
    if (!host.checkAt) throw new HostRequestError(NOT_AVAILABLE_MESSAGE)
    return host.checkAt(cwd, sha, name, branch)
  }
  async prTemplate(cwd: string, change: TemplateFor): Promise<PrTemplate | undefined> {
    const kind = await this.kindAt(cwd)
    return kind === 'copy' || kind === 'other' ? undefined : this.o[kind].prTemplate?.(cwd, change)
  }
  async baseFailingChecks(cwd: string, pr: PrAddress, branch: string): Promise<BaseFailures> {
    const host = this.of(pr)
    if (!host.baseFailingChecks) return { branch, sha: '', names: [] }
    return host.baseFailingChecks(cwd, pr, branch)
  }
  async requestsBy(cwd: string): Promise<RequestsBy> {
    const kind = await this.kindAt(cwd)
    if (kind === 'copy') return 'none'
    return kind === 'github' || kind === 'other' ? 'agent' : kind
  }
}
