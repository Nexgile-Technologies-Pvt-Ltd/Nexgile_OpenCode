/**
 * Every call to an organisation's identity provider (PLT-18 step 4): its discovery document, token endpoint, JWKS and
 * userinfo. The issuer is customer input that the server fetches, so outside `development` and `test` each call goes
 * through `safeFetch` (`https:` only, every resolved address public, no redirects, 10 s, a 1 MiB answer at most); the
 * token, JWKS and userinfo endpoints a discovery document names pass the same check, whatever their host. In
 * `development` and `test`, where the fake providers run on this machine (`http://127.0.0.1:<port>`), calls go out
 * with plain `fetch` under the same time and size caps and no redirects.
 *
 * The result is a `fetch`-shaped function for `@nexgile/server-core/account/oidc`. A refusal is `SafeFetchError`; the
 * provider turns it into "the provider cannot be reached" and the `…/test` route names the issuer. Each call's outcome
 * is counted in `sso_issuer_requests_total` (metrics.ts).
 */
import type { NexgileEnv } from '../../config.ts'
import { safeFetch, SafeFetchError, type SafeFetchOptions } from '../../http/safe-fetch.ts'
import type { IssuerRequestOutcome } from './metrics.ts'

export const PROVIDER_TIMEOUT_MS = 10_000
export const PROVIDER_MAX_BYTES = 1024 * 1024

export interface OutboundOptions {
  env: NexgileEnv
  /** The addresses of a host name (tests); `dns.promises.lookup` by default. */
  resolve?: SafeFetchOptions['resolve']
  /** The fetch under the checks (tests). */
  fetch?: (input: string, init: RequestInit) => Promise<Response>
  /** Told how each call ended (`sso_issuer_requests_total`). */
  onOutcome?: (outcome: IssuerRequestOutcome) => void
}

export type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** True where the local fake providers run: plain `http:` and this machine are allowed. */
export function localProvidersAllowed(env: NexgileEnv): boolean {
  return env === 'development' || env === 'test'
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  new Headers(init?.headers).forEach((value, name) => {
    out[name] = value
  })
  return out
}

function bodyOf(init: RequestInit | undefined): string | undefined {
  const body = init?.body
  if (body === undefined || body === null) return undefined
  if (typeof body === 'string') return body
  if (body instanceof URLSearchParams) return body.toString()
  throw new TypeError('provider calls send text bodies only')
}

/** The `fetch` for one provider's calls under the rules above. */
export function providerFetch(options: OutboundOptions): ProviderFetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'POST') throw new TypeError(`provider calls are GET or POST, not ${method}`)
    const body = bodyOf(init)
    const opts: SafeFetchOptions = {
      out: 'sign_in',
      method,
      headers: headersOf(init),
      ...(body !== undefined ? { body } : {}),
      timeoutMs: PROVIDER_TIMEOUT_MS,
      maxBytes: PROVIDER_MAX_BYTES,
      ...(init?.signal ? { signal: init.signal } : {}),
      ...(options.resolve ? { resolve: options.resolve } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
    }
    try {
      let res: Response
      if (localProvidersAllowed(options.env)) res = await localFetch(url, opts)
      else {
        const safe = await safeFetch(url, opts)
        res = new Response(safe.body.byteLength > 0 ? safe.body : null, { status: safe.status, headers: safe.headers })
      }
      options.onOutcome?.(res.status >= 500 ? 'http_error' : 'ok')
      return res
    } catch (err) {
      if (err instanceof SafeFetchError) options.onOutcome?.(err.reason)
      throw err
    }
  }
}

/** Development and test: a local fake provider (`http:` allowed), with the same caps and no redirects. */
async function localFetch(url: string, opts: SafeFetchOptions): Promise<Response> {
  const doFetch = opts.fetch ?? ((u: string, init: RequestInit) => fetch(u, init))
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? PROVIDER_TIMEOUT_MS)
  let res: Response
  try {
    res = await doFetch(url, {
      method: opts.method ?? 'GET',
      headers: opts.headers,
      ...(opts.body !== undefined ? { body: opts.body } : {}),
      redirect: 'manual',
      signal: opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout,
    })
  } catch {
    if (timeout.aborted) throw new SafeFetchError('timeout', 'the host did not answer in time')
    throw new SafeFetchError('network', 'the host could not be reached')
  }
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {})
    throw new SafeFetchError('redirect', 'the host answered with a redirect, which is not followed', String(res.status))
  }
  const body = new Uint8Array(await res.arrayBuffer())
  if (body.byteLength > (opts.maxBytes ?? PROVIDER_MAX_BYTES)) throw new SafeFetchError('too_large', 'the answer is too large')
  return new Response(body.byteLength > 0 ? body : null, { status: res.status, headers: res.headers })
}
