/**
 * Repositories that are open to everybody, on any Git host (BLD-7): real bare repositories behind `git http-backend`, and the page of each, of which
 * only its status and where it leads count. Each host refuses what the real one refuses (tried with the real ones on 30 December 2026):
 *
 * - GitHub, GitLab and Bitbucket Cloud speak version 2 of the protocol, and answer 401 for a repository that is private or is not there, so nobody
 *   learns which of the two it is. Under its old name a renamed repository is still served, and only its page leads to the new one (301).
 * - Azure DevOps speaks version 0 whatever is asked for, serves only programs that call themselves `git/…`, and refuses the filter `blob:limit`.
 * - `leavesOut: false` makes a server that gives all of a commit or nothing.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitHttpBackend } from '../../../../infra/dev/fake-github/git-http.ts'
import { FakeGitRepository, type FileContent } from './git-repository.ts'
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

export const OPEN_HOSTS = ['github.com', 'gitlab.com', 'bitbucket.org', 'dev.azure.com'] as const

export interface OpenRepository {
  host: string
  /** As it stands in the address: `acme/skills`, on Azure DevOps `acme/tools/_git/skills`. */
  name: string
  git: FakeGitRepository
  /** Only for people of the company: everybody else is told nothing about it. */
  isPrivate: boolean
}

export class OpenRepositories implements SourceFake {
  private readonly root = mkdtempSync(join(tmpdir(), 'open-repositories-'))
  private readonly made = new Map<string, OpenRepository>()
  /** An old name, and the one it has now. */
  private readonly moved = new Map<string, string>()
  private number = 0

  constructor(private readonly hosts: readonly string[] = OPEN_HOSTS, private readonly how: { leavesOut?: boolean } = {}) {}

  answersFor(host: string): boolean {
    return this.hosts.includes(host)
  }

  /** A repository at `https://<host>/<name>`, with these files in its first commit. */
  add(host: string, name: string, files: Record<string, FileContent> = {}, more: { isPrivate?: boolean; at?: Date; branch?: string } = {}): OpenRepository {
    const git = new FakeGitRepository(join(this.root, `r${++this.number}.git`))
    if (more.branch) git.pointHeadAt(more.branch)
    if (this.how.leavesOut === false) git.allows(false)
    if (Object.keys(files).length > 0) git.write(more.branch ?? 'main', files, { message: 'The first files', ...(more.at && { at: more.at }) })
    const one = { host, name, git, isPrivate: more.isPrivate ?? false }
    this.made.set(keyOf(host, name), one)
    this.moved.delete(keyOf(host, name))
    return one
  }

  find(host: string, name: string): OpenRepository | null {
    const key = keyOf(host, name)
    return this.made.get(this.moved.get(key) ?? key) ?? null
  }

  /** The host keeps the old name for those who have it, until another repository takes it. */
  rename(one: OpenRepository, name: string): void {
    const [old, key] = [keyOf(one.host, one.name), keyOf(one.host, name)]
    this.made.delete(old)
    for (const [from, to] of this.moved) if (to === old) this.moved.set(from, key)
    this.moved.set(old, key)
    one.name = name
    this.made.set(key, one)
  }

  remove(one: OpenRepository): void {
    this.made.delete(keyOf(one.host, one.name))
  }

  clean(): void {
    this.made.clear()
    this.moved.clear()
    rmSync(this.root, { recursive: true, force: true })
  }

  failure(status: number): SourceAnswer {
    return { status, headers: { 'content-type': 'text/plain' }, body: status === 429 ? 'Too many requests. Try again later.' : `Error ${status}` }
  }

  async handle(request: SourceRequest): Promise<SourceAnswer> {
    const { host, url } = request
    const isAzure = host === 'dev.azure.com'
    const path = decodeURIComponent(url.pathname)
    const [, name, git] = /^\/(.+?)(\/(?:info\/refs|git-upload-pack|git-receive-pack))?$/.exec(path) ?? []
    if (name === undefined) return { status: 200, headers: { 'content-type': 'text/html' }, body: '<h1>A made-up Git host</h1>' }
    // Bitbucket Data Center has other addresses for Git than for people
    const own = name.replace(/\.git$/, '').replace(/^scm\/([^/]+)\/([^/]+)$/, (_, key: string, repo: string) => `projects/${key}/repos/${repo}`)
    const one = this.find(host, own)
    if (git === undefined) return this.page(request, own, one)
    if (git.endsWith('receive-pack') || url.searchParams.get('service') === 'git-receive-pack') return { status: 403, body: 'Nobody can push here.' }
    if (isAzure && !(request.headers['user-agent'] ?? '').startsWith('git/')) return { status: 203, headers: { 'content-type': 'text/html' }, body: '<html>Sign in to your account</html>' }
    if (!one || one.isPrivate) return isAzure && !one ? this.failure(404) : { status: 401, headers: { 'www-authenticate': `Basic realm="${host}"` }, body: 'Authentication failed.' }
    if (isAzure && Buffer.from(request.body).includes('filter blob:limit')) return { status: 200, headers: { 'content-type': 'application/x-git-upload-pack-result' }, body: '0044ERR TF401035: The object filter "blob:limit" is not supported.\n' }
    const headers = new Headers(request.headers)
    if (isAzure) headers.delete('git-protocol')
    const answer = await gitHttpBackend(new Request(url.href, { method: request.method, headers, ...(request.method === 'POST' && { body: Uint8Array.from(request.body) }) }), {
      gitRoot: this.root, pathInfo: `/${one.git.dir.slice(this.root.length + 1)}${git}`, remoteUser: '',
    })
    return { status: answer.status, headers: Object.fromEntries(answer.headers), body: new Uint8Array(await answer.arrayBuffer()) }
  }

  private page({ host }: SourceRequest, name: string, one: OpenRepository | null): SourceAnswer {
    const html = { 'content-type': 'text/html' }
    if (one?.isPrivate || !one) {
      if (host === 'gitlab.com') return { status: 302, headers: { ...html, location: 'https://gitlab.com/users/sign_in' }, body: '' }
      if (host === 'dev.azure.com') return { status: 302, headers: { ...html, location: 'https://login.microsoftonline.com/common/oauth2/authorize' }, body: '' }
      return { status: 404, headers: html, body: '<h1>Not found</h1>' }
    }
    if (one.name.toLowerCase() !== name.toLowerCase()) return { status: 301, headers: { ...html, location: `https://${host}/${one.name}` }, body: '' }
    return { status: 200, headers: html, body: '<h1>A repository</h1>' }
  }
}

const keyOf = (host: string, name: string): string => `${host}/${name}`.toLowerCase()
