/**
 * A repository that everybody can read (BLD-7), as a place where skills stand: over Git, without a sign-in, and never at an address of the own network.
 * Whether the organisation allows the address is asked before (`rule.ts`); here a request leaves the network.
 */
import { safeFetch } from '../../../http/safe-fetch.ts'
import { ApiError } from '../../../http/errors.ts'
import type { FetchRules } from '../../../modules/git/gitlab.ts'
import { GitFetchError } from '../../../specs/repo-sync/git-fetch.ts'
import type { GitTreeEntry } from '../../../specs/repo-sync/git-host.ts'
import { commitPage } from '../../../specs/repo-sync/host-pages.ts'
import { AS_AZURE, AS_THE_LARGE_HOSTS, OpenGit, type GitAbilities, type LastChange, type OpenTree } from '../../../specs/repo-sync/open-git.ts'
import { FilesTooLarge, type Chosen, type ReadLimits, type SkillPlace } from '../place.ts'
import { namesNeeded, placeIn, readAddress, type Behind, type HostKind, type KnownRef, type SkillAddress } from './address.ts'

/** How requests to addresses outside leave the service. Tests, and a development machine with made-up hosts, give their own. */
export type OpenRules = FetchRules

const KNOWN_ABILITIES: Readonly<Record<string, GitAbilities>> = { 'github.com': AS_THE_LARGE_HOSTS, 'gitlab.com': AS_THE_LARGE_HOSTS, 'bitbucket.org': AS_THE_LARGE_HOSTS, 'dev.azure.com': AS_AZURE }
const PAGE_TIMEOUT_MS = 10_000
const WAIT_SECONDS = 60
const DAY_SECONDS = 86_400

/** Why an address outside gave nothing, for a person. `details.reason` says it to the page. */
export function openRefusal(err: unknown): unknown {
  if (!(err instanceof GitFetchError)) return err
  const of = (code: 'not_found' | 'conflict', reason: string, message: string) => new ApiError(code, message, { details: { reason } })
  const later = (reason: string, message: string, seconds: number) => new ApiError('unavailable', message, { headers: { 'Retry-After': String(seconds) }, details: { reason, retryAfterSeconds: seconds } })
  if (err.network === 'address_blocked' || err.network === 'host_not_allowed') return of('conflict', 'own_network', 'This address leads into a network of its own, and not to the internet. Nobody asks there.')
  switch (err.reason) {
    case 'refused': case 'not_found': return of('not_found', 'not_open', 'There is no repository at this address that everybody can read. A private one has to be connected first.')
    case 'busy': return later('address_busy', 'This Git host asks us to wait before it answers again.', secondsOf(err.headers) ?? WAIT_SECONDS)
    case 'unavailable': return later('address_away', 'This Git host does not answer now.', WAIT_SECONDS)
    case 'too_large': return of('conflict', 'repository_too_large', 'This repository has more files than can be read at once. Name the folder of the skill.')
    case 'no_object': return of('not_found', 'no_ref', 'This repository has no such branch, tag or commit.')
    default: return of('conflict', 'no_git', 'There is no Git repository at this address.')
  }
}

/** `Retry-After`: seconds, or a date. At most a day. */
export function secondsOf(headers: Headers | null): number | null {
  const said = headers?.get('retry-after')?.trim()
  if (!said) return null
  const seconds = /^\d+$/.test(said) ? Number(said) : Math.ceil((Date.parse(said) - Date.now()) / 1000)
  return Number.isFinite(seconds) ? Math.min(DAY_SECONDS, Math.max(1, seconds)) : null
}

export class OpenPlace implements SkillPlace {
  readonly isConnected = false
  readonly name: string
  readonly url: string
  readonly host: HostKind | null
  private git: OpenGit
  /** What the last question about names was answered with. */
  private refs: readonly KnownRef[] = []

  /** `known`: what the server can do, and where Git reads it, from the last time. */
  constructor(private readonly rules: OpenRules, private readonly address: SkillAddress, known: { cloneUrl: string; abilities: GitAbilities | null } | null = null) {
    this.name = address.name
    this.url = address.repository
    this.host = address.host
    this.git = this.gitAt(known?.cloneUrl ?? address.cloneUrls[0]!, known?.abilities ?? null)
  }

  private gitAt(cloneUrl: string, abilities: GitAbilities | null): OpenGit {
    return new OpenGit(cloneUrl, this.rules, abilities ?? KNOWN_ABILITIES[new URL(this.address.repository).host] ?? null)
  }

  get cloneUrl(): string {
    return this.git.cloneUrl
  }
  get abilities(): GitAbilities | null {
    return this.git.abilities
  }

  readonly pageOf = (commit: string): string | null => commitPage({ provider: this.host, htmlUrl: this.url }, commit)

  /** Its branches and tags whose names begin like this. An address without a known shape can stand with or without ".git". */
  async names(prefixes: readonly string[]): Promise<readonly KnownRef[]> {
    const others = this.address.cloneUrls.filter((url) => url !== this.git.cloneUrl)
    try {
      this.refs = await this.git.refs(prefixes)
    } catch (err) {
      const [other] = others
      const isNone = err instanceof GitFetchError && err.network !== 'address_blocked' && ['refused', 'not_found', 'bad_answer'].includes(err.reason)
      if (!isNone || other === undefined) throw openRefusal(err)
      const second = this.gitAt(other, null)
      // what the first address said counts, when the second one is none either
      this.refs = await second.refs(prefixes).catch(() => { throw openRefusal(err) })
      this.git = second
    }
    return this.refs
  }

  async choose(behind: Behind): Promise<Chosen> {
    const refs = await this.names(namesNeeded(behind))
    if (refs.length === 0 && behind.is === 'nothing') throw new ApiError('conflict', 'This repository has no branch yet.', { details: { reason: 'no_branch' } })
    const place = placeIn(behind, refs)
    if (!place) throw new ApiError('not_found', 'This repository has no such branch, tag or commit.', { details: { reason: 'no_ref' } })
    return place
  }

  /** The commit of the default branch, as the last question said. */
  get head(): string | null {
    return this.refs.find(({ name }) => name === 'HEAD')?.sha ?? null
  }

  tree(commit: string, folder: string): Promise<OpenTree> {
    return this.asked(() => this.git.tree(commit, folder))
  }

  async files(commit: string, entries: readonly GitTreeEntry[], limits: ReadLimits): Promise<Map<string, Uint8Array | null>> {
    try {
      return await this.git.files(commit, entries.map(({ sha }) => sha), limits)
    } catch (err) {
      if (err instanceof GitFetchError && err.reason === 'too_large') throw new FilesTooLarge()
      throw openRefusal(err)
    }
  }

  /** Good to know and no more. */
  changes(commit: string, folders: readonly string[]): Promise<Map<string, LastChange>> {
    return this.git.lastChanges(commit, folders).catch(() => new Map<string, LastChange>())
  }

  isAbove(before: string, now: string): Promise<'yes' | 'gone' | null> {
    return this.asked(() => this.git.isAbove(before, now))
  }

  private async asked<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (err) {
      throw openRefusal(err)
    }
  }
}

/**
 * Where the page of a repository leads now: to another address of the same host when it was renamed or given to somebody else. Null: nowhere else. Undefined: nobody
 * can say now. The two large hosts go on to answer under the old name, so nothing else tells it.
 */
export async function nameNow(rules: OpenRules, address: SkillAddress): Promise<SkillAddress | null | undefined> {
  try {
    const answer = await safeFetch(address.repository, { out: 'git_host', ...rules, method: 'HEAD', answerRedirect: true, timeoutMs: PAGE_TIMEOUT_MS, readBody: false, headers: { accept: 'text/html', 'user-agent': 'nexgile-platform' } })
    if (answer.status === 429 || answer.status >= 500) return undefined
    const to = answer.status >= 300 && answer.status < 400 ? answer.headers.get('location') : null
    if (!to || !URL.canParse(to, address.repository)) return null
    const page = new URL(to, address.repository)
    // a page to sign in is no other name
    if (page.host !== new URL(address.repository).host || /^\/(?:users\/sign_in|login|account|user\/login)\b/.test(page.pathname)) return null
    const read = readAddress(page.href)
    return read.ok && read.address.behind.is === 'nothing' && read.address.repository.toLowerCase() !== address.repository.toLowerCase() ? read.address : null
  } catch {
    return undefined
  }
}
/** Whose repository it is: all but the last word of its name. */
export const ownerOf = (repository: string): string => repository.replace(/\/[^/]*$/, '').toLowerCase()
