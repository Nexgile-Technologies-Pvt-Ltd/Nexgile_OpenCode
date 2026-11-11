/**
 * Provider usage (PRV-06): Codex rate limits for a ChatGPT sign-in, and the remaining
 * balance of an OpenRouter or Requesty profile, as in the Coding Agent's provider settings
 * (`openAiCodexRateLimits.*`, the OpenRouter and Requesty balance lines).
 *
 * Renderer-safe: no Node imports. The main process does the requests (`fetchProviderUsage`
 * with the profile's credential); the renderer only words the result (`codexWindowKind`).
 *
 * - Codex: `GET <chatgpt backend>/wham/usage` with the access token and the
 *   `ChatGPT-Account-Id` header, as the Codex CLI does. `rate_limit.primary_window` and
 *   `secondary_window` each carry `used_percent`, `limit_window_seconds` and the reset time
 *   (`reset_at` in Unix seconds, or `reset_after_seconds`).
 * - OpenRouter: `GET <base>/credits` → `{ data: { total_credits, total_usage } }`; the
 *   remaining balance is their difference.
 * - Requesty: `GET <api host>/x/apikey` → `{ org_balance }`. The API host is the router's
 *   with `router.` replaced by `api.` (https://router.requesty.ai/v1 → https://api.requesty.ai).
 */

export const CHATGPT_BACKEND_URL = 'https://chatgpt.com/backend-api'
export const OPENROUTER_DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1'
export const REQUESTY_DEFAULT_BASE_URL = 'https://router.requesty.ai/v1'

/** JWT claim that carries the ChatGPT account of an OpenAI access token. */
const CHATGPT_AUTH_CLAIM = 'https://api.openai.com/auth'

/** Request deadline for one usage request. */
export const PROVIDER_USAGE_TIMEOUT_MS = 15_000

export type ProviderUsageKind = 'codex' | 'openrouter' | 'requesty'

/** The named windows of the Coding Agent; any other length shows as a duration. */
export type CodexWindowKind = 'fiveHour' | 'hourly' | 'daily' | 'weekly' | 'other'

export interface CodexRateLimitWindow {
  /** `primary` or `secondary`, as the API names them. */
  id: 'primary' | 'secondary'
  kind: CodexWindowKind
  /** Window length in seconds, when the API says. */
  windowSeconds?: number
  /** 0–100 (a value over 100 is kept: a window can be overdrawn). */
  usedPercent: number
  /** When the window resets (Unix ms), when the API says. */
  resetsAt?: number
}

export interface CodexRateLimits {
  kind: 'codex'
  /** `plus`, `pro`, `team`, … as the API names it. */
  plan?: string
  windows: CodexRateLimitWindow[]
  /** True when a window is used up. */
  limitReached?: boolean
}

export interface ProviderBalance {
  kind: 'openrouter' | 'requesty'
  /** Remaining balance in US dollars. */
  remainingUsd: number
  /** OpenRouter: credits bought and spent, in US dollars. */
  totalUsd?: number
  usedUsd?: number
}

export type ProviderUsage = CodexRateLimits | ProviderBalance

/** Why a usage request failed, for the renderer to word. */
export type ProviderUsageErrorCode = 'not_signed_in' | 'auth' | 'http' | 'network' | 'invalid_response' | 'unsupported'

export type ProviderUsageResult =
  | { ok: true; usage: ProviderUsage; fetchedAt: number }
  | { ok: false; code: ProviderUsageErrorCode; message?: string; status?: number }

/** The fields of a profile that decide which usage it shows. */
export interface ProviderUsageConnection {
  providerType?: string
  authType?: string
  piAuthProvider?: string
  providerPreset?: string
  baseUrl?: string
  customEndpoint?: { baseUrl?: string } | unknown
}

/** Which usage a profile shows, or null for none. */
export function providerUsageKind(connection: ProviderUsageConnection): ProviderUsageKind | null {
  if (connection.piAuthProvider === 'openai-codex' && connection.authType === 'oauth') return 'codex'
  if (connection.providerPreset === 'requesty') return 'requesty'
  if (connection.piAuthProvider === 'openrouter' && connection.authType !== 'oauth') return 'openrouter'
  return null
}

/** The window's name by its length (5 hours, 1 hour, a day, a week). */
export function codexWindowKind(windowSeconds: number | undefined): CodexWindowKind {
  switch (windowSeconds) {
    case 18_000: return 'fiveHour'
    case 3_600: return 'hourly'
    case 86_400: return 'daily'
    case 604_800: return 'weekly'
    default: return 'other'
  }
}

/** The ChatGPT account id of an OpenAI access (or id) token, or null. */
export function chatGptAccountIdFromToken(token: string | undefined): string | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const json = base64UrlDecode(parts[1]!)
    const payload = JSON.parse(json) as Record<string, unknown>
    const auth = payload?.[CHATGPT_AUTH_CLAIM] as { chatgpt_account_id?: unknown } | undefined
    const id = auth?.chatgpt_account_id
    return typeof id === 'string' && id.length > 0 ? id : null
  } catch {
    return null
  }
}

function base64UrlDecode(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

/** Reads one `*_window` object of `/wham/usage`, or null when it has no used percent. */
function parseCodexWindow(id: 'primary' | 'secondary', raw: unknown, now: number): CodexRateLimitWindow | null {
  if (!raw || typeof raw !== 'object') return null
  const w = raw as Record<string, unknown>
  const usedPercent = finiteNumber(w.used_percent)
  if (usedPercent === undefined) return null
  const windowSeconds = finiteNumber(w.limit_window_seconds)
    ?? (finiteNumber(w.window_minutes) !== undefined ? finiteNumber(w.window_minutes)! * 60 : undefined)
  const resetAt = finiteNumber(w.reset_at)
  const resetAfter = finiteNumber(w.reset_after_seconds)
  const resetsAt = resetAt !== undefined
    // Unix seconds; a value already in ms is kept as is
    ? (resetAt < 1e12 ? resetAt * 1000 : resetAt)
    : resetAfter !== undefined ? now + resetAfter * 1000 : undefined
  return { id, kind: codexWindowKind(windowSeconds), windowSeconds, usedPercent, resetsAt }
}

/** Reads the body of `GET /wham/usage`. Returns null when it is not that shape. */
export function parseCodexUsage(body: unknown, now = Date.now()): CodexRateLimits | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  const rateLimit = (b.rate_limit ?? b.rate_limits) as Record<string, unknown> | null | undefined
  const hasRateLimit = !!rateLimit && typeof rateLimit === 'object'
  if (!hasRateLimit && !('plan_type' in b)) return null
  const windows: CodexRateLimitWindow[] = []
  if (hasRateLimit) {
    const primary = parseCodexWindow('primary', rateLimit.primary_window ?? rateLimit.primary, now)
    const secondary = parseCodexWindow('secondary', rateLimit.secondary_window ?? rateLimit.secondary, now)
    if (primary) windows.push(primary)
    if (secondary) windows.push(secondary)
  }
  const plan = typeof b.plan_type === 'string' && b.plan_type ? b.plan_type : undefined
  const limitReached = rateLimit && typeof rateLimit === 'object' && typeof rateLimit.limit_reached === 'boolean'
    ? rateLimit.limit_reached as boolean
    : undefined
  return { kind: 'codex', plan, windows, ...(limitReached !== undefined ? { limitReached } : {}) }
}

/** Reads the body of OpenRouter's `GET /credits`. */
export function parseOpenRouterCredits(body: unknown): ProviderBalance | null {
  const data = (body as { data?: Record<string, unknown> } | null)?.data
  if (!data || typeof data !== 'object') return null
  const total = finiteNumber(data.total_credits)
  const used = finiteNumber(data.total_usage)
  if (total === undefined || used === undefined) return null
  return { kind: 'openrouter', remainingUsd: total - used, totalUsd: total, usedUsd: used }
}

/** Reads the body of Requesty's `GET /x/apikey`. */
export function parseRequestyKeyInfo(body: unknown): ProviderBalance | null {
  if (!body || typeof body !== 'object') return null
  const balance = finiteNumber((body as Record<string, unknown>).org_balance)
  if (balance === undefined) return null
  return { kind: 'requesty', remainingUsd: balance }
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

/** OpenRouter's credits URL for a profile's base URL. */
export function openRouterCreditsUrl(baseUrl?: string): string {
  return `${trimSlash(baseUrl?.trim() || OPENROUTER_DEFAULT_BASE_URL)}/credits`
}

/**
 * Requesty's key info URL for a profile's base URL: the router's host with `router.` replaced
 * by `api.`, at the root. A base URL of another host (a proxy) keeps its host.
 */
export function requestyKeyInfoUrl(baseUrl?: string): string {
  const raw = baseUrl?.trim() || REQUESTY_DEFAULT_BASE_URL
  try {
    const url = new URL(raw)
    if (url.hostname.startsWith('router.')) url.hostname = `api.${url.hostname.slice('router.'.length)}`
    return `${url.origin}/x/apikey`
  } catch {
    return 'https://api.requesty.ai/x/apikey'
  }
}

/**
 * The provider page a balance links to, as in the Coding Agent: OpenRouter's API keys page,
 * Requesty's app settings (the router's host with `router.` replaced by `app.`; a base URL of
 * another host, such as a proxy, links to Requesty's own app).
 */
export function providerBalancePageUrl(kind: ProviderBalance['kind'], baseUrl?: string): string {
  if (kind === 'openrouter') return 'https://openrouter.ai/settings/keys'
  try {
    const url = new URL(baseUrl?.trim() || REQUESTY_DEFAULT_BASE_URL)
    if (url.hostname.startsWith('router.')) return `${url.protocol}//app.${url.hostname.slice('router.'.length)}${url.port ? `:${url.port}` : ''}/settings`
  } catch {
    // fall through
  }
  return 'https://app.requesty.ai/settings'
}

/** Codex's usage URL; `override` replaces the ChatGPT backend (tests). */
export function codexUsageUrl(override?: string): string {
  return `${trimSlash(override?.trim() || CHATGPT_BACKEND_URL)}/wham/usage`
}

export type UsageFetch = (url: string, init: { method: string; headers: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
  text(): Promise<string>
}>

interface UsageRequest {
  url: string
  headers: Record<string, string>
  parse: (body: unknown) => ProviderUsage | null
}

async function requestUsage(request: UsageRequest, fetchImpl: UsageFetch, timeoutMs: number): Promise<ProviderUsageResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(request.url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...request.headers },
      signal: controller.signal,
    })
    if (response.status === 401 || response.status === 403) {
      return { ok: false, code: 'auth', status: response.status }
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      return { ok: false, code: 'http', status: response.status, message: text.slice(0, 300) || undefined }
    }
    const body = await response.json().catch(() => undefined)
    const usage = request.parse(body)
    if (!usage) return { ok: false, code: 'invalid_response' }
    return { ok: true, usage, fetchedAt: Date.now() }
  } catch (error) {
    const message = controller.signal.aborted
      ? `No answer in ${Math.round(timeoutMs / 1000)} seconds`
      : error instanceof Error ? error.message : String(error)
    return { ok: false, code: 'network', message }
  } finally {
    clearTimeout(timer)
  }
}

export interface FetchProviderUsageOptions {
  kind: ProviderUsageKind
  /** Codex: the OAuth access token. OpenRouter, Requesty: the API key. */
  credential: string | null | undefined
  /** Codex: the id token, read for the account id when the access token has none. */
  idToken?: string
  /** OpenRouter, Requesty: the profile's base URL. */
  baseUrl?: string
  /** Codex: replaces the ChatGPT backend URL (tests). */
  chatGptBackendUrl?: string
  fetch?: UsageFetch
  timeoutMs?: number
}

/** Asks the provider for a profile's usage. Never throws. */
export async function fetchProviderUsage(options: FetchProviderUsageOptions): Promise<ProviderUsageResult> {
  const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as UsageFetch)
  const timeoutMs = options.timeoutMs ?? PROVIDER_USAGE_TIMEOUT_MS
  const credential = options.credential?.trim()
  if (!credential) return { ok: false, code: 'not_signed_in' }

  switch (options.kind) {
    case 'codex': {
      const accountId = chatGptAccountIdFromToken(credential) ?? chatGptAccountIdFromToken(options.idToken)
      const headers: Record<string, string> = { Authorization: `Bearer ${credential}` }
      if (accountId) headers['ChatGPT-Account-Id'] = accountId
      return requestUsage({ url: codexUsageUrl(options.chatGptBackendUrl), headers, parse: body => parseCodexUsage(body) }, fetchImpl, timeoutMs)
    }
    case 'openrouter':
      return requestUsage({
        url: openRouterCreditsUrl(options.baseUrl),
        headers: { Authorization: `Bearer ${credential}` },
        parse: parseOpenRouterCredits,
      }, fetchImpl, timeoutMs)
    case 'requesty':
      return requestUsage({
        url: requestyKeyInfoUrl(options.baseUrl),
        headers: { Authorization: `Bearer ${credential}` },
        parse: parseRequestyKeyInfo,
      }, fetchImpl, timeoutMs)
    default:
      return { ok: false, code: 'unsupported' }
  }
}
