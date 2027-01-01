/**
 * RPO-4 (#973): calls to Bitbucket with one access token, for whatever reads or writes there (the connection here, the
 * files, comparisons and pull requests in `specs/repo-sync/bitbucket-*.ts`). Bitbucket Cloud answers at
 * `https://api.bitbucket.org/2.0`, Bitbucket Data Center below `/rest` of its server: their paths and their answers differ,
 * so each has a client of its own above this file. What they share is here: the token as `Authorization: Bearer`, the
 * waits, the pages of a list, and what an error says.
 *
 * App passwords are not used: Atlassian ended them on 9 June 2026. A Cloud token is an access token of a repository, a
 * project or a workspace, or a person's API token with scopes; one of Data Center is an HTTP access token. All of them go
 * as `Bearer`, and into Git as the password of `x-token-auth`
 * (https://support.atlassian.com/bitbucket-cloud/docs/using-access-tokens,
 * https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/, read 2026-12-23).
 *
 * Limits (https://support.atlassian.com/bitbucket-cloud/docs/api-request-limits/): Cloud counts the calls for repositories
 * of one token over the last hour, 1,000 of them and more with a large paid plan; requests of Git have a count of their
 * own, 60,000. It refuses with 429 and does not say for how long, and says beforehand when a fifth is left
 * (`X-RateLimit-NearLimit`): from then on the jobs call as seldom as the limit lasts, and a person's request goes on. Data
 * Center gives each account a bucket that fills again by some calls a second, and refuses with 429 when it is empty. A
 * wait longer than the caller's patience is `BitbucketBusyError` with the time, before anything is sent.
 */
import { safeFetch, type SafeFetchOptions, type SafeResponse } from '../../../http/safe-fetch.ts'
import { HostUnavailableError, type FetchRules } from '../gitlab.ts'
import { HostPace, retryAfterSecondsOf } from '../host-pace.ts'
import type { BitbucketProduct } from './place.ts'

export const BITBUCKET_API_HOST = 'api.bitbucket.org'
/** The user name of a token in Git, whoever the token belongs to. */
export const BITBUCKET_GIT_USERNAME = 'x-token-auth'

/**
 * The user name for Git with a token. Data Center takes a person's token with the name of that person only
 * (https://confluence.atlassian.com/bitbucketserver/http-access-tokens-939515499.html); a name that Git cannot send in
 * `<name>:<password>`, or that is longer than the column, is not kept.
 */
export const gitUsernameOf = (account: string | null | undefined): string => (account && account.length <= 100 && !/[:\p{Cc}]/u.test(account) ? account : BITBUCKET_GIT_USERNAME)

/** What a person's request waits for in all, and a job of the queue. */
const PATIENCE_MS = { request: 15_000, job: 120_000 } as const
export type BitbucketPatience = keyof typeof PATIENCE_MS
/** Tries of one call that Bitbucket asks to wait with. */
const TRIES = 3
/** Cloud frees calls one by one as an hour passes since each; Data Center fills its bucket within seconds. */
const DEFAULT_WAIT_SECONDS: Readonly<Record<BitbucketProduct, number>> = { cloud: 120, data_center: 10 }
const WAIT_MAX_SECONDS = 3_600
const HOUR_MS = 3_600_000

/** Bitbucket does not know the token: it is wrong, has ended or was revoked. */
export class BitbucketRefusedError extends Error {
  override readonly name = 'BitbucketRefusedError'
  constructor() {
    super('Bitbucket refused the token.')
  }
}

/** Bitbucket asks to wait: nothing was sent, or the call was refused. */
export class BitbucketBusyError extends HostUnavailableError {
  constructor(
    /** Epoch ms when it takes calls again. */
    readonly resetAt: number,
    now: number,
  ) {
    super(`Bitbucket asks us to wait ${Math.max(1, Math.ceil((resetAt - now) / 1000))} seconds.`, 'too_many_requests')
  }
}

/** What the connections of this process share. */
export interface BitbucketShared {
  pace: HostPace
  sleep(ms: number): Promise<void>
}
export const createBitbucketShared = (): BitbucketShared => ({ pace: new HostPace(), sleep: (ms) => Bun.sleep(ms) })

export interface BitbucketApiOptions {
  product: BitbucketProduct
  /** Data Center: the server's address. */
  baseUrl: string
  token: string
  shared: BitbucketShared
  rules: FetchRules
  now(): number
  patience?: BitbucketPatience
}

export type BitbucketRequest = Pick<SafeFetchOptions, 'maxBytes' | 'timeoutMs' | 'readBody' | 'signal' | 'maxRedirects'> & {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** Sent as JSON. */
  json?: unknown
  /** Sent as it is, with its content type. */
  body?: { type: string; bytes: Uint8Array }
  accept?: string
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** The JSON object of an answer; empty when it is none. */
export function objectOf(res: SafeResponse): Record<string, unknown> {
  try {
    return obj(res.json())
  } catch {
    return {}
  }
}

/** Bitbucket's own words for an error, at most 300 characters. */
export function messageOf(res: SafeResponse): string {
  const body = objectOf(res)
  const { message, detail } = obj(body.error)
  const first = obj(Array.isArray(body.errors) ? body.errors[0] : null).message
  const said = typeof first === 'string' ? first : [message, detail].filter((t) => typeof t === 'string' && t).join(' ')
  return (said || `Bitbucket answered ${res.status}.`).slice(0, 300)
}

/**
 * The permission that a refusal says is missing: Cloud names the scopes, Data Center says only that the token's account
 * may not. Null for an answer that is no such refusal.
 */
export function missingPermissionOf(res: SafeResponse): { scopes: string[] } | null {
  if (res.status !== 401 && res.status !== 403) return null
  const body = objectOf(res)
  const { required, granted } = obj(obj(body.error).detail)
  if (Array.isArray(required)) {
    const has = new Set(Array.isArray(granted) ? granted : [])
    const names = required.filter((s): s is string => typeof s === 'string' && s.length <= 64)
    return { scopes: names.filter((s) => !has.has(s)) }
  }
  // Data Center answers 401 for this too
  const denied = Array.isArray(body.errors) && body.errors.some((e) => String(obj(e).exceptionName).endsWith('AuthorisationException'))
  return denied || res.status === 403 ? { scopes: [] } : null
}

/**
 * The scopes of a token as Cloud tells them with every answer, by the names that its access tokens have; those of an API
 * token are other words for the same (`write:repository:bitbucket`). Null when it does not tell.
 */
export function scopesOf(res: Pick<SafeResponse, 'headers'>): string[] | null {
  const told = res.headers.get('x-oauth-scopes')
  if (told === null) return null
  const names = told.split(/[\s,]+/).filter(Boolean)
  return [
    ...new Set(
      names.flatMap((name) => {
        const m = /^(read|write|admin|delete):([a-z]+):bitbucket$/.exec(name)
        return m ? [m[1] === 'read' ? m[2]! : `${m[2]}:${m[1]}`] : [name, ...(IMPLIED[name] ?? [])]
      }),
    ),
  ].filter((name) => SCOPE_NAME.test(name)).slice(0, 50)
}

/** As they are kept with a connection. */
const SCOPE_NAME = /^[a-z_][a-z_:-]{0,63}$/

/** What a scope of an access token brings along; the scopes of an API token stand for themselves. */
const IMPLIED: Readonly<Record<string, readonly string[] | undefined>> = {
  'repository:write': ['repository'],
  pullrequest: ['repository'],
  'pullrequest:write': ['pullrequest', 'repository:write', 'repository'],
  'pipeline:write': ['pipeline'],
  'pipeline:variable': ['pipeline:write', 'pipeline'],
}

export class BitbucketApi {
  readonly #o: BitbucketApiOptions
  readonly #key: string
  #patience: number

  constructor(o: BitbucketApiOptions) {
    this.#o = o
    this.#patience = PATIENCE_MS[o.patience ?? 'request']
    // the limits are of a token; it is not kept here, only a number made of it
    this.#key = `${new URL(o.baseUrl).host}:${Bun.hash(o.token)}`
  }

  get product(): BitbucketProduct {
    return this.#o.product
  }

  /** What Git asks with. */
  get authorization(): string {
    return `Bearer ${this.#o.token}`
  }

  get rules(): FetchRules {
    return this.#o.rules
  }

  /** Where the paths of `request` begin. */
  get root(): string {
    return this.#o.product === 'cloud' ? `https://${BITBUCKET_API_HOST}/2.0` : `${this.#o.baseUrl}/rest`
  }

  /** Cloud counts the requests of Git apart from the others. */
  #keyOf(git: boolean): string {
    return git && this.#o.product === 'cloud' ? `${this.#key}:git` : this.#key
  }

  async #wait(until: number, git: boolean): Promise<void> {
    const { shared, now } = this.#o
    const ms = until - now()
    if (ms > this.#patience) throw new BitbucketBusyError(until, now())
    this.#patience -= ms
    await shared.sleep(ms)
    shared.pace.waited(this.#keyOf(git), until)
  }

  /** Waits when Bitbucket asked to: also before a request of Git, which it limits as well. */
  async ready(git = false): Promise<void> {
    const held = this.#o.shared.pace.until(this.#keyOf(git), this.#o.now())
    if (held !== null) await this.#wait(held, git)
  }

  /** Notes what an answer says about the limits, whatever its status, also one of Git's; when it refuses, until when. */
  note(status: number, headers: Headers, git = false): number | null {
    const { shared, now, product, patience } = this.#o
    const at = now()
    const named = retryAfterSecondsOf(headers.get('retry-after'), at)
    // a 503 that names no time is an error of the server like any other
    if (status === 429 || (status === 503 && named !== null)) {
      const asked = named ?? DEFAULT_WAIT_SECONDS[product]
      const until = at + Math.min(Math.max(1, asked), WAIT_MAX_SECONDS) * 1000
      shared.pace.hold(this.#keyOf(git), until, at)
      return until
    }
    const limit = Number(headers.get('x-ratelimit-limit'))
    if (patience === 'job' && product === 'cloud' && headers.get('x-ratelimit-nearlimit')?.toLowerCase() === 'true' && limit > 0) shared.pace.hold(this.#key, at + Math.ceil(HOUR_MS / limit), at)
    return null
  }

  /**
   * One call; `path` starts with `/` and has its own query. A refused token, a wait that is too long, an error of the
   * server and an unreachable host are thrown; any other status is the caller's to read.
   */
  async request(path: string, init: BitbucketRequest = {}): Promise<SafeResponse> {
    const { rules, now } = this.#o
    const { json, body, accept, method = 'GET', ...rest } = init
    const type = body?.type ?? (json === undefined ? null : 'application/json')
    for (let attempt = 1; ; attempt++) {
      await this.ready()
      const res = await safeFetch(`${this.root}${path}`, {
        out: 'git_host',
        ...rules,
        ...rest,
        method,
        headers: {
          authorization: this.authorization,
          accept: accept ?? 'application/json',
          'user-agent': 'nexgile-platform',
          ...(type ? { 'content-type': type } : {}),
          // Data Center refuses a form without it, as if a page of another site had sent it
          ...(body ? { 'x-atlassian-token': 'no-check' } : {}),
        },
        ...(body ? { body: body.bytes } : json === undefined ? {} : { body: JSON.stringify(json) }),
      })
      const until = this.note(res.status, res.headers)
      if (res.status === 401 && !missingPermissionOf(res)) throw new BitbucketRefusedError()
      if (until !== null) {
        // a call that writes may have been done all the same: its caller decides
        if (attempt >= TRIES || method !== 'GET') throw new BitbucketBusyError(until, now())
        await this.#wait(until, false)
        continue
      }
      if (res.status >= 500) throw new HostUnavailableError(`Bitbucket answered with an error (${res.status}).`, `http_${res.status}`)
      return res
    }
  }

  /**
   * The next page's path after the answer of `path`, or null after the last one: Cloud gives its whole address, Data Center
   * the number of its first item.
   */
  nextOf(path: string, page: Record<string, unknown>): string | null {
    if (this.#o.product === 'cloud') return typeof page.next === 'string' && page.next.startsWith(`${this.root}/`) ? page.next.slice(this.root.length) : null
    if (page.isLastPage !== false || typeof page.nextPageStart !== 'number') return null
    const url = new URL(path, 'https://server.invalid')
    url.searchParams.set('start', String(page.nextPageStart))
    return `${url.pathname}${url.search}`
  }

  /**
   * The items of a list, page by page, at most `max`; `more` when there are more. An answer that is no page is given back
   * as it is (`refused`), with nothing read.
   */
  async list(path: string, max: number, init: BitbucketRequest = {}): Promise<{ items: Array<Record<string, unknown>>; more: boolean; first: SafeResponse; refused: boolean }> {
    const items: Array<Record<string, unknown>> = []
    let first: SafeResponse | null = null
    for (let next: string | null = path; next !== null; ) {
      const res = await this.request(next, init)
      const page = objectOf(res)
      first ??= res
      if (res.status !== 200 || !Array.isArray(page.values)) return { items, more: true, first: res, refused: true }
      items.push(...page.values.map(obj))
      const after = this.nextOf(next, page)
      if (items.length > max || (items.length === max && after !== null)) return { items: items.slice(0, max), more: true, first, refused: false }
      // a page that leads to itself
      next = after === next ? null : after
    }
    return { items, more: false, first: first!, refused: false }
  }
}
