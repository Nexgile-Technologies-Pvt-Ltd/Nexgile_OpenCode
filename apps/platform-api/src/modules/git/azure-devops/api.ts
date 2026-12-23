/**
 * RPO-3.1 (#970): calls to Azure DevOps Services for one organisation of it, for whatever reads or writes there (the
 * connection here, RPO-3.2's files, commits and pull requests).
 *
 * Each call goes through `safeFetch` (https only, no private address, no redirect) to one of Azure DevOps' two hosts
 * (`dev.azure.com`, and `vsaex.dev.azure.com` for access levels), signed with the service principal's access token or
 * the personal access token. A refused access token is asked for once more, because it can end before its time.
 *
 * Azure DevOps limits what one identity uses (200 units in 5 minutes) and says so in two ways: an answer with status 200
 * that was held back and has `Retry-After`, and a refusal with 429 or 503. `AzurePace` remembers either for the
 * identity, whoever asked: the next call waits, and a wait longer than the caller's patience is `AzureBusyError` with the
 * time, before anything is sent. When `X-RateLimit-Remaining` runs low, calls are spread over the time to
 * `X-RateLimit-Reset` (https://learn.microsoft.com/en-us/azure/devops/integrate/concepts/rate-limits).
 *
 * An expired or unknown sign-in is not always a 401: Azure DevOps also answers with a redirect to its sign-in page, or
 * with that page itself (203). All three are `AzureRefusedError`.
 */
import { safeFetch, SafeFetchError, type SafeFetchOptions, type SafeResponse } from '../../../http/safe-fetch.ts'
import { HostUnavailableError, type FetchRules } from '../gitlab.ts'
import { AzureSignInUnavailableError, isPrincipal, retryAfterSecondsOf, type AzureCredential, type EntraTokens } from './entra.ts'

export const AZURE_DEVOPS_HOST = 'dev.azure.com'
/** Users and their access levels ("Member Entitlement Management"). */
export const AZURE_DEVOPS_ENTITLEMENTS_HOST = 'vsaex.dev.azure.com'
export const AZURE_API_VERSION = '7.1'

/** What a person's request waits for in all, and a job of the queue. */
export const PATIENCE_REQUEST_MS = 15_000
export const PATIENCE_JOB_MS = 120_000
/** When less than this share of the limit is left, calls are spread out. */
const LOW_SHARE = 0.1
const SPREAD_MAX_MS = 5_000
/** Tries of one call that is refused with 429 or 503. */
const TRIES = 3
const DEFAULT_WAIT_SECONDS = 30
const WAIT_MAX_SECONDS = 3_600

/** Azure DevOps does not know the credential: a wrong or expired token, or an identity that is no user of the organisation. */
export class AzureRefusedError extends Error {
  override readonly name = 'AzureRefusedError'
  constructor(
    readonly status: number,
    /** Azure DevOps' own number (`TF400813`), when it gave one. */
    readonly code: string | null,
  ) {
    super('Azure DevOps refused the sign-in.')
  }
}

/** Azure DevOps asks to wait: nothing was sent, or the call was refused. */
export class AzureBusyError extends HostUnavailableError {
  constructor(
    /** Epoch ms when it takes calls again. */
    readonly resetAt: number,
    now: number,
  ) {
    super(`Azure DevOps asks us to wait ${Math.max(1, Math.ceil((resetAt - now) / 1000))} seconds.`, 'too_many_requests')
  }
}

/** The waits that identities were asked for, in this process. */
export class AzurePace {
  readonly #until = new Map<string, number>()

  /** Reads the limits of an answer, whatever its status. */
  note(key: string, res: Pick<SafeResponse, 'status' | 'headers'>, now: number): void {
    const asked = retryAfterSecondsOf(res.headers.get('retry-after'), now)
    const refused = res.status === 429 || res.status === 503
    if (asked !== null || refused) return this.#hold(key, now + Math.min(asked ?? DEFAULT_WAIT_SECONDS, WAIT_MAX_SECONDS) * 1000, now)
    const number = (name: string) => {
      const value = res.headers.get(name)
      return value !== null && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null
    }
    const remaining = number('x-ratelimit-remaining')
    const limit = number('x-ratelimit-limit')
    const reset = number('x-ratelimit-reset')
    if (remaining === null || reset === null) return
    const left = Math.min(reset * 1000 - now, WAIT_MAX_SECONDS * 1000)
    if (left <= 0) return
    if (remaining === 0) this.#hold(key, now + left, now)
    else if (limit !== null && remaining < limit * LOW_SHARE) this.#hold(key, now + Math.min(left / remaining, SPREAD_MAX_MS), now)
  }

  #hold(key: string, until: number, now: number): void {
    for (const [k, t] of this.#until) if (t <= now) this.#until.delete(k)
    this.#until.set(key, Math.max(until, this.#until.get(key) ?? 0))
  }

  /** Epoch ms before which the identity must not call, or null. */
  until(key: string, now: number): number | null {
    const at = this.#until.get(key)
    return at !== undefined && at > now ? at : null
  }

  /** A wait that is over (a test's clock does not move while it waits). */
  waited(key: string, until: number): void {
    if (this.#until.get(key) === until) this.#until.delete(key)
  }
}

/** What every caller in this process shares. */
export interface AzureShared {
  tokens: EntraTokens
  pace: AzurePace
  sleep(ms: number): Promise<void>
}

export interface AzureApiOptions {
  organisation: string
  credential: AzureCredential
  shared: AzureShared
  rules: FetchRules
  now(): number
  patienceMs?: number
}

export type AzureRequest = Pick<SafeFetchOptions, 'maxBytes' | 'timeoutMs' | 'readBody' | 'signal'> & {
  method?: 'GET' | 'POST' | 'PATCH'
  /** Sent as JSON. */
  json?: unknown
  accept?: string
  /** `dev.azure.com` by default. */
  host?: typeof AZURE_DEVOPS_HOST | typeof AZURE_DEVOPS_ENTITLEMENTS_HOST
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

/** The items of a list's answer (`{ count, value: [...] }`). */
export function itemsOf(res: SafeResponse): Array<Record<string, unknown>> {
  const { value } = objectOf(res)
  return Array.isArray(value) ? value.map(obj) : []
}

/** Azure DevOps' own number of an error (`TF401019`, `VS800075`, `VS403403`), never its text, which can hold names. */
export function errorCodeOf(res: SafeResponse): string | null {
  const { message } = objectOf(res)
  return typeof message === 'string' ? (/^\s*((?:TF|VS|AADSTS)\d{4,9})\b/.exec(message)?.[1] ?? null) : null
}

export class AzureDevOpsApi {
  readonly #o: AzureApiOptions
  readonly #key: string
  #patience: number

  constructor(o: AzureApiOptions) {
    this.#o = o
    this.#patience = o.patienceMs ?? PATIENCE_REQUEST_MS
    // the limits are of an identity in an organisation; a personal token's owner is not known here, so its own hash stands in
    this.#key = `${o.organisation.toLowerCase()}:${isPrincipal(o.credential) ? o.credential.clientId.toLowerCase() : Bun.hash(o.credential.token)}`
  }

  get organisation(): string {
    return this.#o.organisation
  }

  /** Whether a person's own token signs the calls, which has scopes besides the person's permissions. */
  get personal(): boolean {
    return !isPrincipal(this.#o.credential)
  }

  /** Signs in; the errors of `entra.ts`. A personal access token needs no call. */
  async signIn(fresh = false): Promise<{ authorization: string; endsAt: number | null }> {
    const { credential, shared, rules } = this.#o
    if (!isPrincipal(credential)) return { authorization: `Basic ${Buffer.from(`:${credential.token}`).toString('base64')}`, endsAt: null }
    try {
      const token = await shared.tokens.token(credential, rules, { fresh })
      return { authorization: `Bearer ${token.value}`, endsAt: token.endsAt }
    } catch (err) {
      if (!(err instanceof AzureSignInUnavailableError)) throw err
      if (err.retryAfterSeconds !== null) throw new AzureBusyError(this.#o.now() + err.retryAfterSeconds * 1000, this.#o.now())
      throw new HostUnavailableError(err.message, 'unreachable')
    }
  }

  async #wait(until: number): Promise<void> {
    const { shared, now } = this.#o
    const ms = until - now()
    if (ms > this.#patience) throw new AzureBusyError(until, now())
    this.#patience -= ms
    await shared.sleep(ms)
    shared.pace.waited(this.#key, until)
  }

  /**
   * One call to `/{organisation}<path>`; `path` starts with `/` and has its own query, without the version. A refused
   * sign-in, a wait that is too long, an error of the server and an unreachable host are thrown; any other status is the
   * caller's to read.
   */
  async request(path: string, init: AzureRequest = {}): Promise<SafeResponse> {
    const { shared, rules, now, organisation } = this.#o
    const { host = AZURE_DEVOPS_HOST, json, accept, method = 'GET', ...rest } = init
    const address = `https://${host}/${encodeURIComponent(organisation)}${path}${path.includes('?') ? '&' : '?'}${path.includes('api-version=') ? '' : `api-version=${AZURE_API_VERSION}`}`
    let fresh = false
    for (let attempt = 1; ; attempt++) {
      const held = shared.pace.until(this.#key, now())
      if (held !== null) await this.#wait(held)
      const { authorization } = await this.signIn(fresh)
      let res: SafeResponse
      try {
        res = await safeFetch(address, {
          ...rules,
          ...rest,
          method,
          headers: { authorization, accept: accept ?? 'application/json', 'user-agent': 'nexgile-platform', 'x-tfs-fedauthredirect': 'Suppress', ...(json === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(json === undefined ? {} : { body: JSON.stringify(json) }),
          allowHost: (h) => h === host,
        })
      } catch (err) {
        // the way to the sign-in page
        if (err instanceof SafeFetchError && err.reason === 'redirect') throw new AzureRefusedError(302, null)
        throw err
      }
      shared.pace.note(this.#key, res, now())
      if (res.status === 401 || res.status === 203) {
        if (isPrincipal(this.#o.credential) && !fresh) {
          fresh = true
          continue
        }
        throw new AzureRefusedError(res.status, errorCodeOf(res))
      }
      if (res.status === 429 || res.status === 503) {
        const until = shared.pace.until(this.#key, now()) ?? now() + DEFAULT_WAIT_SECONDS * 1000
        // a call that writes may have been done all the same: its caller decides
        if (attempt >= TRIES || method !== 'GET') throw new AzureBusyError(until, now())
        await this.#wait(until)
        continue
      }
      if (res.status >= 500) throw new HostUnavailableError(`Azure DevOps answered with an error (${res.status}).`, `http_${res.status}`)
      return res
    }
  }
}
