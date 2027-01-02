/**
 * RPO-4 (#973): the runner's calls to Bitbucket for the pull requests of threads, with the token of the repository's
 * connection from `GitHostTokens` (the runner's memory; never asked of the credential socket).
 *
 * Bitbucket Cloud (`cloud-client.ts`) and Bitbucket Data Center (`server-client.ts`) answer under other paths and in other forms:
 * `BitbucketClient` is what a thread needs of either, `BitbucketRest` what their calls have in common.
 *
 * - Every token is sent as `Bearer`.
 * - Timeouts, tries after 429 and 5xx, and at most 4 calls in flight: `host-rest.ts`. Bitbucket counts the calls of a token
 *   (Cloud 1,000 an hour for repositories), and Cloud refuses with a 429 that doesn't say for how long: no call goes out
 *   with that token for a minute then, and one that is asked for fails with the time. What reads again by itself
 *   (the watchers of pull requests) goes on afterwards.
 * - A refused sign-in is 401: the entries are read again at the next call.
 * - Errors are `BitbucketApiError` with Bitbucket's status and words; a missing permission is named.
 * - Each try is one `bitbucket.request` line, counted in `runner_bitbucket_requests_total{op,result}`.
 */
import type { FailedTest, HostJob } from '@nexgile/shared/threads/failed-jobs'
import type { CheckAt } from '@nexgile/shared/threads/check-at'
import type { BitbucketBuild, BitbucketMergeChecks } from '@nexgile/shared/threads/host-checks'
import { HostRest, HostWaits, retryAfterMs, type HostAnswer, type HostMethod, type HostRestOptions, type HostRules, type HostStreamed, type HostTextReader } from '../host-rest.ts'

/** What Bitbucket takes at most. */
export const BITBUCKET_TITLE_MAX = 255
export const BITBUCKET_DESCRIPTION_MAX = 32_000
export const BITBUCKET_DESCRIPTION_CUT = '_This text is cut: it is too long for a pull request of Bitbucket._'
/** Reads of a pull request whose merge Bitbucket has begun, a second apart. */
export const BITBUCKET_MERGE_READS = 20
/** No call for this long after a 429 that names no time. */
export const BITBUCKET_PAUSE_MS = 60_000

/** A repository as the clients address it. */
/** The user name for Git with a token of a repository, a project or a workspace; a person's token on a server has their own. */
export const BITBUCKET_GIT_USERNAME = 'x-token-auth'

export interface BitbucketRepoRef {
  product: 'cloud' | 'data_center'
  /** `https://api.bitbucket.org/2.0`, or a server's `<address>/rest`. */
  apiBase: string
  /** `https://bitbucket.org/<workspace>`, or the server's address. */
  webBase: string
  /** `workspace/repository` or `PROJECT/repository`, as the connection's entry lists it. */
  fullName: string
}

export interface BitbucketPerson {
  id: string
  login: string
  /** The account of an access token or an app. */
  program: boolean
}

export interface BitbucketPr {
  number: number
  title: string
  description: string
  state: 'open' | 'merged' | 'closed'
  draft: boolean
  url: string
  sourceBranch: string
  targetBranch: string
  /** Whole; null when the repository does not have it. */
  headSha: string | null
  /** As Bitbucket writes it, which may be its first characters: it only tells one from another. */
  baseSha: string | null
  /** How it may be merged, by the product's own names; empty when Bitbucket does not say. */
  strategies: string[]
  /** The one of them that Bitbucket offers first. */
  defaultStrategy: string | null
  /** Those who approved it or asked for changes. */
  verdicts: Array<{ person: BitbucketPerson; approved: boolean }>
  /** The ids of those who were asked to review it. */
  reviewers: string[]
  /** Another value whenever its comments may be others. */
  commentsAt: string
  /** Data Center: what a change of it names, another one after each change of the pull request or its branches. */
  version?: number
}

export type { BitbucketBuild, BitbucketMergeChecks }

export interface BitbucketComment {
  id: number
  author: BitbucketPerson
  body: string
  /** The comment that its thread starts with; its own id for the first. */
  threadId: number
  /** The thread is done with. */
  resolved: boolean
  path: string | null
  line: number | null
  url: string | null
}

export interface BitbucketClient {
  /** The open pull request of a branch of this repository, else the newest; undefined for none. */
  pullRequestForBranch(r: BitbucketRepoRef, branch: string): Promise<BitbucketPr | undefined>
  /** Into the default branch without `target`. */
  createPullRequest(r: BitbucketRepoRef, o: { source: string; target?: string; title: string; description: string }): Promise<BitbucketPr>
  pullRequest(r: BitbucketRepoRef, number: number): Promise<BitbucketPr>
  updateDescription(r: BitbucketRepoRef, number: number, description: string): Promise<void>
  /** PRQ-10: lets an open pull request go into another branch. */
  setTargetBranch(r: BitbucketRepoRef, number: number, branch: string): Promise<void>
  /** PRQ-10: opens a declined pull request again, which only Data Center can. */
  reopen(r: BitbucketRepoRef, number: number): Promise<void>
  builds(r: BitbucketRepoRef, sha: string): Promise<BitbucketBuild[]>
  /** AUT-7: the build status of this name or key at a commit. */
  statusAt(r: BitbucketRepoRef, sha: string, name: string): Promise<CheckAt>
  /** Null when Bitbucket does not tell. */
  mergeChecks(r: BitbucketRepoRef, number: number): Promise<BitbucketMergeChecks | null>
  /** The oldest first; not those that are deleted or still being written. */
  comments(r: BitbucketRepoRef, number: number): Promise<BitbucketComment[]>
  /** #2305: writes a comment below the pull request, or as an answer to the comment `to`; answers its address when Bitbucket says it. */
  addComment(r: BitbucketRepoRef, number: number, body: string, to?: number): Promise<string | undefined>
  /** Merges a pull request that was read just now; the source branch stays. */
  merge(r: BitbucketRepoRef, pr: BitbucketPr, strategy: string): Promise<void>
  isPrivate(r: BitbucketRepoRef): Promise<boolean>
  /** Whose token it is; null when Bitbucket does not tell. */
  viewer(r: BitbucketRepoRef): Promise<BitbucketPerson | null>
  /** PRQ-8: Bitbucket Pipelines. Data Center has none: its builds run elsewhere, and only their address is known. */
  pipelines?: {
    /** The steps of the newest pipelines of a commit. */
    jobs(r: BitbucketRepoRef, sha: string): Promise<HostJob[]>
    /** AUT-7: the step of this name in the newest pipeline that has it. */
    stepAt(r: BitbucketRepoRef, sha: string, name: string): Promise<CheckAt>
    log<T extends HostTextReader>(r: BitbucketRepoRef, job: HostJob, open: () => T): Promise<HostStreamed<T>>
    failedTests(r: BitbucketRepoRef, job: HostJob): Promise<FailedTest[]>
  }
}

export class BitbucketApiError extends Error {
  constructor(
    readonly op: string,
    /** Bitbucket's status; null when it was not asked or never answered. */
    readonly status: number | null,
    message: string,
    /** `sign_in`, `scope`, `moved`, `busy`, `timeout`, `unreachable` or `no_token`. */
    readonly code?: string,
  ) {
    super(message)
    this.name = 'BitbucketApiError'
  }
}

export const obj = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
export const valuesOf = (json: unknown): Array<Record<string, unknown>> => {
  const { values } = obj(json)
  return Array.isArray(values) ? values.map(obj) : []
}

const SIGN_IN_REFUSED = "Bitbucket refused the connection's token: an owner or admin must check the connection in Settings."

export const RULES: HostRules<BitbucketApiError> = {
  name: 'Bitbucket',
  event: 'bitbucket.request',
  failed: (op, status, message, code) => new BitbucketApiError(op, status, message, code),
  refusal(status, json) {
    if (status >= 200 && status < 300) return null
    const { error, errors } = obj(json)
    const cloud = obj(error)
    const first = obj(Array.isArray(errors) ? errors[0] : null)
    const { required, granted } = obj(cloud.detail)
    if (Array.isArray(required) && (status === 401 || status === 403)) {
      const missing = required.find(s => !(Array.isArray(granted) && granted.includes(s))) ?? required[0]
      return { message: `The connection's token lacks the permission "${String(missing).slice(0, 64)}".`, code: 'scope' }
    }
    // Data Center answers 401 too for what an account may not do
    if ((status === 401 && !String(first.exceptionName).endsWith('AuthorisationException')) || (status >= 300 && status < 400)) return { message: SIGN_IN_REFUSED, code: 'sign_in' }
    const vetoes = Array.isArray(first.vetoes) ? first.vetoes.flatMap(v => text(obj(v).summaryMessage) ?? []) : []
    const said = [text(first.message) ?? ([cloud.message, cloud.detail].filter(t => text(t) !== null).join(' ') || `Bitbucket answered ${status}`), ...vetoes].join(' ')
    // a server says with the same status that a merge check is in the way, or that there is such a pull request
    const moved = status === 409 && (first.exceptionName === undefined || String(first.exceptionName).endsWith('OutOfDateException'))
    return { message: said.slice(0, 500), ...(moved ? { code: 'moved' } : {}) }
  },
}

export interface BitbucketRestOptions extends HostRestOptions {
  /** Bitbucket refused a token: the entries are read again at the next lookup. */
  onRefused?: () => void
}

export class BitbucketRest {
  readonly rest: HostRest<BitbucketApiError>
  /** By the token that Bitbucket counts the calls of. */
  private readonly waits: HostWaits<BitbucketApiError>

  /** `getToken`: the connection's token for a repository, or null when there is none. */
  constructor(
    private readonly getToken: (r: BitbucketRepoRef) => Promise<string | null>,
    private readonly opts: BitbucketRestOptions = {},
  ) {
    this.rest = new HostRest(RULES, opts)
    this.waits = new HostWaits(RULES.name, this.rest, RULES.failed)
  }

  /** One call; `path` is below the API's address. `limit`: of a call that Bitbucket counts apart from the others. */
  request(op: string, r: BitbucketRepoRef, method: HostMethod, path: string, body?: unknown, limit = ''): Promise<HostAnswer> {
    return this.signedIn(op, r, limit, (headers, hooks) => this.rest.request(op, method, `${r.apiBase}${path}`, headers, body, hooks))
  }

  /** A text of any length; Bitbucket keeps an older one in a store at another address. */
  stream<T extends HostTextReader>(op: string, r: BitbucketRepoRef, path: string, open: () => T): Promise<HostStreamed<T>> {
    return this.signedIn(op, r, '', (headers, hooks) => this.rest.stream(op, `${r.apiBase}${path}`, headers, open, { ...hooks, hasStore: true }))
  }

  private async signedIn<A>(op: string, r: BitbucketRepoRef, limit: string, call: (headers: Record<string, string>, hooks: { before: () => Promise<void>; answered: (status: number, headers: Headers) => boolean }) => Promise<A>): Promise<A> {
    const token = await this.getToken(r)
    if (!token) throw new BitbucketApiError(op, null, 'Bitbucket access is not available for this repository.', 'no_token')
    const key = `${Bun.hash(token)}:${limit}`
    try {
      return await call({ authorization: `Bearer ${token}`, 'user-agent': 'nexgile-runner' }, {
        before: () => this.waits.waited(op, key),
        answered: (status, headers) => this.waits.hold(key, retryAfterMs(headers.get('retry-after'), this.rest.now(), Number.MAX_SAFE_INTEGER) ?? (status === 429 ? BITBUCKET_PAUSE_MS : null)),
      })
    } catch (error) {
      if (error instanceof BitbucketApiError && error.code === 'sign_in') this.opts.onRefused?.()
      throw error
    }
  }
}
