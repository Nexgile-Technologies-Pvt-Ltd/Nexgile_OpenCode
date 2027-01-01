/**
 * The runner's HTTP helper for PLT-15's internal API (RUN-01 step 1, "Internal API"): every call the
 * runner makes to platform-api goes through `createPlatformApi`, under `/internal/v1/runner/`.
 *
 * - 10 s timeout per attempt; 3 retries with jittered exponential backoff on 5xx answers and network
 *   errors, never on 4xx (a 4xx is the platform's answer and retrying cannot change it).
 * - The token (PLT-15's bootstrap `nrb_` token for `register`, the session `nrs_` token after it) goes
 *   in the Authorization header and is never logged; each attempt writes one `runner.platform_call`
 *   line with the route, status and attempt.
 *
 * PLT-15 owns every route and field; RUN-04 makes the first call (`register`) and owns the session
 * token refresh.
 */
import type { z } from 'zod'
import { logEvent } from './log.ts'
import { ownPaths } from './own-system.ts'

export const INTERNAL_RUNNER_PREFIX = '/internal/v1/runner/'

export interface PlatformApiOptions {
  baseUrl: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** Per attempt (default 10 s). */
  timeoutMs?: number
  /** Retries after the first attempt (default 3). */
  retries?: number
  /** First backoff (default 500 ms), doubled per retry, with ±50% jitter. */
  backoffMs?: number
  sleep?: (ms: number) => Promise<void>
  random?: () => number
  /** `failures`: a call that went well writes no line (MCH-2: a thread tells its workspace several times in a second). */
  logs?: 'all' | 'failures'
}

export class PlatformApiError extends Error {
  constructor(
    readonly route: string,
    readonly status: number | null,
    /** The code of a JSON error answer (`error.details.reason`, `error.code`, `error` or `code`), when there is one. */
    readonly code: string | undefined,
    message: string,
    /** The platform's own words for a person (`error.message`), of a 4xx. */
    readonly said?: string,
    /** `error.details.code`: the code of whoever the platform asked (MCH-2). */
    readonly detail?: string,
  ) {
    super(message)
    this.name = 'PlatformApiError'
  }
}

export interface PlatformRequest<T> {
  method: 'GET' | 'POST'
  /** The part after `/internal/v1/runner/`, for example `events`. */
  route: string
  token: string
  body?: unknown
  /** Checks the answer (PLT-15's response schema from `@nexgile/platform-client/internal`). */
  schema?: z.ZodType<T>
  /** Nobody waits for it any more: the call ends, and is not tried again. */
  signal?: AbortSignal
}

export interface PlatformApi {
  readonly baseUrl: string
  call<T = unknown>(request: PlatformRequest<T>): Promise<T>
}

export function createPlatformApi(opts: PlatformApiOptions): PlatformApi {
  const baseUrl = opts.baseUrl.replace(/\/+$/, '')
  const doFetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const timeoutMs = opts.timeoutMs ?? 10_000
  const retries = opts.retries ?? 3
  const backoffMs = opts.backoffMs ?? 500
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const random = opts.random ?? Math.random

  async function call<T>(req: PlatformRequest<T>): Promise<T> {
    if (!/^[a-z][a-z0-9/_-]*$/.test(req.route)) throw new Error(`invalid internal route ${JSON.stringify(req.route)}`)
    const path = `${INTERNAL_RUNNER_PREFIX}${req.route}`
    const route = `${req.method} ${path}`
    let lastError: PlatformApiError | null = null
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      const started = performance.now()
      let response: Response
      try {
        response = await doFetch(`${baseUrl}${path}`, {
          method: req.method,
          headers: {
            authorization: `Bearer ${req.token}`,
            accept: 'application/json',
            ...(req.body !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          ...(req.body !== undefined ? { body: JSON.stringify(req.body) } : {}),
          signal: req.signal ? AbortSignal.any([req.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        req.signal?.throwIfAborted()
        const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network'
        logEvent('runner.platform_call', { route, status: reason, attempt, ms: Math.round(performance.now() - started) }, 'warn')
        lastError = new PlatformApiError(route, null, reason, `${route}: ${reason}`)
        if (attempt <= retries) { await sleep(backoff(attempt)); continue }
        throw lastError
      }
      if (!response.ok || opts.logs !== 'failures') logEvent('runner.platform_call', { route, status: response.status, attempt, ms: Math.round(performance.now() - started) }, response.ok ? 'info' : 'warn')
      if (response.ok) {
        const text = await response.text()
        let data: unknown
        try {
          data = text === '' ? undefined : ownPaths(JSON.parse(text) as unknown)
        } catch {
          throw new PlatformApiError(route, response.status, 'invalid_json', `${route}: the answer is not JSON`)
        }
        if (!req.schema) return data as T
        const parsed = req.schema.safeParse(data)
        if (!parsed.success) throw new PlatformApiError(route, response.status, 'invalid_answer', `${route}: the answer does not match the schema`)
        return parsed.data
      }
      const { code, words, detail } = await problemIn(response)
      lastError = new PlatformApiError(route, response.status, code, `${route} answered ${response.status}${code ? ` ${code}` : ''}`, response.status < 500 ? words : undefined, detail)
      if (response.status >= 500 && attempt <= retries) { await sleep(backoff(attempt)); continue }
      throw lastError
    }
    throw lastError ?? new PlatformApiError(route, null, undefined, `${route}: no attempt made`)
  }

  function backoff(attempt: number): number {
    const base = backoffMs * 2 ** (attempt - 1)
    return Math.round(base * (0.5 + random()))
  }

  return { baseUrl, call }
}

/**
 * The code of an error answer. platform-api answers `{ error: { code, message, details? } }` (PLT-01); a refused
 * runner credential is 401 `unauthenticated` with `details.reason` (`token_used`, `token_expired`, …, PLT-15), which
 * is the more useful code. The flat `{ error: '<code>' }` and `{ code }` forms are kept for the fake platform.
 */
export const errorCode = async (response: Response): Promise<string | undefined> => (await problemIn(response)).code

/** The code, and `error.message` for a person. */
async function problemIn(response: Response): Promise<{ code?: string; words?: string; detail?: string }> {
  try {
    const body = await response.json() as { error?: unknown; code?: unknown }
    const err = typeof body.error === 'object' && body.error !== null ? body.error as { code?: unknown; message?: unknown; details?: unknown } : null
    const { reason, code: detail } = err && typeof err.details === 'object' && err.details !== null ? err.details as { reason?: unknown; code?: unknown } : {}
    const code = typeof body.error === 'string' ? body.error
      : typeof reason === 'string' ? reason
      : typeof err?.code === 'string' ? err.code
      : typeof body.code === 'string' ? body.code : undefined
    return {
      ...(code && /^[a-z0-9_.-]{1,64}$/i.test(code) ? { code } : {}),
      ...(typeof err?.message === 'string' && err.message ? { words: err.message.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 1_500) } : {}),
      ...(typeof detail === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(detail) ? { detail } : {}),
    }
  } catch {
    return {}
  }
}
