/**
 * SAG-04's webhook action (step 5): the request a run sends, and how it is sent.
 *
 * - The address goes through `safeFetch` (the one helper for customer-given hosts): `https:` only, the host in the
 *   run's `webhookAllowedHosts` (its effective permissions: the restrictions its run-as person agreed to), and every
 *   address of the host, and of each redirect's host, outside the private, loopback and link-local ranges; at most 3
 *   redirects, each to an allowed host; 10 seconds. A refusal by these rules sends nothing (`refused`).
 * - The address is the action's, or the value of an organisation secret (`{ secretRef }`), for one that is itself a
 *   key, such as the address of a channel in Slack or Microsoft Teams.
 * - The body is the action's template with `{{event.<name>}}` replaced by the run's ids and trigger summary (ids and
 *   codes only) and by the words of `event-words.ts` (the project's key, a sentence and a link), each value escaped as inside a JSON string; an unknown name is replaced by nothing. It is sent as
 *   `application/json` when it parses as JSON, else as text, unless the action sets `Content-Type` itself.
 * - Headers: the action's, a `{ secretRef }` one with the value of that PLT-09 organisation secret (read when the run
 *   sends, never stored); `X-Nexgile-Automation` and `X-Nexgile-Run` carry the ids, so a receiver can tell a retry of a
 *   run from a new run; a Test run (AUTO-3) also sends `X-Nexgile-Test-Run: true`. Secret headers are dropped on a
 *   redirect to another origin, as `Authorization` is.
 * - Only the status code is kept: the answer's body is not read.
 * - Retries as on the desktop (`packages/shared/src/automations/retry-scheduler.ts`): after a 5xx, a timeout or no
 *   connection, 2 immediate retries (after 1 and 2 seconds); then deferred retries 5, 30 and 60 minutes after each
 *   failed send (the `automations.webhook_retry` job, one send each). A 4xx is not retried.
 */
import { BODY_TEMPLATE_PLACEHOLDER, SecretRef, type AutomationAction } from '@nexgile/platform-client'
import { safeFetch, SafeFetchError, type SafeFetchOptions, type SafeFetchReason } from '../../http/safe-fetch.ts'
import type { EventWords } from './event-words.ts'

export type WebhookAction = Extract<AutomationAction, { type: 'webhook' }>

export const WEBHOOK_TIMEOUT_MS = 10_000
export const WEBHOOK_MAX_REDIRECTS = 3
/** The waits before the immediate retries (the desktop's backoff of 1 s, then 2 s). */
export const WEBHOOK_IMMEDIATE_DELAYS_MS = [1_000, 2_000] as const
/** The deferred retries, each this long after the send before it failed. */
export const WEBHOOK_DEFERRED_DELAYS_MS = [5 * 60_000, 30 * 60_000, 60 * 60_000] as const
/** The longest a webhook run can go on: its sends with their waits, and the deferred retries. */
export const WEBHOOK_RUN_MAX_MS =
  (WEBHOOK_IMMEDIATE_DELAYS_MS.length + 1 + WEBHOOK_DEFERRED_DELAYS_MS.length) * WEBHOOK_TIMEOUT_MS +
  WEBHOOK_IMMEDIATE_DELAYS_MS.reduce((a, b) => a + b, 0) +
  WEBHOOK_DEFERRED_DELAYS_MS.reduce((a, b) => a + b, 0)

export const WEBHOOK_USER_AGENT = 'Nexgile-Automations/1'

/** The result of one send, as `automation_webhook_requests_total{result}` counts it. */
export type WebhookResult = '2xx' | '4xx' | '5xx' | 'timeout' | 'refused' | 'error'

export interface WebhookSend {
  result: WebhookResult
  /** The answer's status code (null when there was no answer). */
  status: number | null
  /** safeFetch's reason of a refusal, a timeout or a failed connection. */
  reason: SafeFetchReason | null
}

/** The guard's refusals: nothing was sent, and nothing is retried. */
const REFUSED: ReadonlySet<SafeFetchReason> = new Set(['scheme', 'userinfo', 'invalid_url', 'host_not_allowed', 'address_blocked', 'redirect'])

/** Whether a send is worth trying again (5xx, a timeout, no connection). */
export const retryable = (s: WebhookSend): boolean => s.result === '5xx' || s.result === 'timeout' || s.result === 'error'

/** The values a body template can name: the trigger summary, what `eventWords` says of the event and the run's ids (never content). */
export function eventValues(
  ids: { automationId: string; runId: string; projectId: string },
  summary: Record<string, string | number | boolean | null>,
  words: EventWords | null = null,
): Record<string, string | number | boolean | null> {
  return { ...summary, ...words, trigger: summary.type ?? null, automationId: ids.automationId, runId: ids.runId, projectId: ids.projectId }
}

/** The body: each `{{event.<name>}}` replaced by its value escaped as inside a JSON string (nothing when unknown). */
export function renderBody(template: string, values: Record<string, string | number | boolean | null>): string {
  return template.replace(BODY_TEMPLATE_PLACEHOLDER, (_m, name: string) => {
    const key = name.replace(/^event\./, '')
    const v = Object.hasOwn(values, key) ? values[key] : null
    return v === null || v === undefined ? '' : JSON.stringify(String(v)).slice(1, -1)
  })
}

/** The names of the organisation secrets an action reads: its address's and its headers'. */
export function secretNames(action: WebhookAction): string[] {
  const out: string[] = []
  for (const v of [action.url, ...Object.values(action.headers)]) {
    const ref = SecretRef.safeParse(v)
    if (ref.success && !out.includes(ref.data.secretRef)) out.push(ref.data.secretRef)
  }
  return out
}

/**
 * Where an action is sent: its address, or the one its secret holds; null when the organisation does not have the
 * secret. It is never written to a log or a run: whoever has the address of a channel may post there. An address in a
 * secret is checked when it is sent, as any other (`safeFetch`: `https:` and a host the restrictions allow).
 */
export const webhookAddress = (action: WebhookAction, secrets: Readonly<Record<string, string>>): string | null =>
  typeof action.url === 'string' ? action.url : (secrets[action.url.secretRef]?.trim() ?? null)

export interface WebhookRequest {
  method: 'POST' | 'PUT'
  headers: Record<string, string>
  body: string
  /** The headers whose values are secrets (dropped on a redirect to another origin). */
  sensitive: string[]
}

/** The request of a run, or the name of a secret the organisation does not have. Pure. */
export function webhookRequest(
  action: WebhookAction,
  ids: { automationId: string; runId: string; projectId: string },
  summary: Record<string, string | number | boolean | null>,
  secrets: Readonly<Record<string, string>>,
  words: EventWords | null = null,
): WebhookRequest | { missingSecret: string } {
  const headers: Record<string, string> = {}
  const sensitive: string[] = []
  for (const [name, v] of Object.entries(action.headers)) {
    if (typeof v === 'string') {
      headers[name] = v
      continue
    }
    const value = secrets[v.secretRef]
    if (value === undefined || /[\r\n\0]/.test(value)) return { missingSecret: v.secretRef }
    headers[name] = value
    sensitive.push(name)
  }
  const body = renderBody(action.bodyTemplate, eventValues(ids, summary, words))
  if (!Object.keys(headers).some((n) => n.toLowerCase() === 'content-type')) headers['Content-Type'] = isJson(body) ? 'application/json' : 'text/plain; charset=utf-8'
  headers['User-Agent'] = WEBHOOK_USER_AGENT
  headers['X-Nexgile-Automation'] = ids.automationId
  headers['X-Nexgile-Run'] = ids.runId
  if (summary.test === true) headers['X-Nexgile-Test-Run'] = 'true'
  return { method: action.method, headers, body, sensitive }
}

function isJson(text: string): boolean {
  if (!text.trim()) return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** What the sends may be given in tests: a fake resolver and fetch, a shorter timeout, and no real waits. */
export interface WebhookTransport {
  resolve?: SafeFetchOptions['resolve']
  fetch?: SafeFetchOptions['fetch']
  timeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

/** One send through the guard; never throws. */
export async function sendWebhookOnce(url: string, req: WebhookRequest, allowedHosts: readonly string[], t: WebhookTransport = {}): Promise<WebhookSend> {
  try {
    const res = await safeFetch(url, {
      out: 'addresses',
      method: req.method,
      headers: req.headers,
      body: req.body,
      sensitiveHeaders: req.sensitive,
      timeoutMs: t.timeoutMs ?? WEBHOOK_TIMEOUT_MS,
      maxRedirects: WEBHOOK_MAX_REDIRECTS,
      readBody: false,
      allowHost: (host) => allowedHosts.includes(host),
      ...(t.resolve ? { resolve: t.resolve } : {}),
      ...(t.fetch ? { fetch: t.fetch } : {}),
    })
    const result: WebhookResult = res.status >= 500 ? '5xx' : res.status >= 400 ? '4xx' : '2xx'
    return { result, status: res.status, reason: null }
  } catch (err) {
    if (err instanceof SafeFetchError) {
      if (REFUSED.has(err.reason)) return { result: 'refused', status: null, reason: err.reason }
      return { result: err.reason === 'timeout' ? 'timeout' : 'error', status: null, reason: err.reason }
    }
    return { result: 'error', status: null, reason: 'network' }
  }
}

/** A send with the immediate retries; `onSend` sees each one (the metric). */
export async function sendWebhook(url: string, req: WebhookRequest, allowedHosts: readonly string[], t: WebhookTransport, onSend: (s: WebhookSend) => void): Promise<WebhookSend> {
  const sleep = t.sleep ?? ((ms: number) => Bun.sleep(ms))
  for (let i = 0; ; i++) {
    const sent = await sendWebhookOnce(url, req, allowedHosts, t)
    onSend(sent)
    const wait = WEBHOOK_IMMEDIATE_DELAYS_MS[i]
    if (!retryable(sent) || wait === undefined) return sent
    await sleep(wait)
  }
}
