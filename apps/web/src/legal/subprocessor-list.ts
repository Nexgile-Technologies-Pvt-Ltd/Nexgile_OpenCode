/**
 * The email list of subprocessor changes (OPS-14, #475), apart from React so the steps are tested alone.
 *
 * - The form under `/legal/subprocessors` posts `{ email }` to `legal.subprocessors.subscribe`, which answers 202
 *   `received` for every address (new, waiting for its confirmation, or listed already), so the form says the same
 *   thing for each. The address is checked against the route's schema first, so a bad one is named without a request.
 * - The emails' links open `/legal/subprocessors/confirm#t=<token>` and `/legal/subprocessors/unsubscribe#t=<token>`.
 *   The page takes the token out of the address bar and the history at once, and sends it (as JSON in a POST body)
 *   only when the person presses the button: link scanners open pages. A 400 is the expired message.
 */
import { SubprocessorSubscribeBody, type PlatformClient } from '@nexgile/platform-client'
import { readUnsubscribeToken } from '../notifications/unsubscribe'
import { codeOf, requestIdOf, retryAfterOf } from '../shell/errors'

/** Days of notice the emails give (the owner's decision on #475; apps/platform-api/src/legal/subprocessor-list.ts). */
export const SUBPROCESSOR_NOTICE_DAYS = 30
export const EMAIL_MAX_LENGTH = 254

export type SubscribeOutcome = { kind: 'received' } | { kind: 'invalid' } | { kind: 'rateLimited'; seconds: number } | { kind: 'unexpected'; requestId?: string }

/** Sends the form once (a bad address is refused here, without a request). */
export async function subscribeToList(client: Pick<PlatformClient, 'call'>, email: string): Promise<SubscribeOutcome> {
  const body = { email: email.trim() }
  if (!SubprocessorSubscribeBody.safeParse(body).success) return { kind: 'invalid' }
  try {
    await client.call('legal.subprocessors.subscribe', { body })
    return { kind: 'received' }
  } catch (error) {
    const code = codeOf(error)
    if (code === 'validation_failed') return { kind: 'invalid' }
    if (code === 'rate_limited') return { kind: 'rateLimited', seconds: retryAfterOf(error, 3600) }
    const requestId = requestIdOf(error)
    return requestId ? { kind: 'unexpected', requestId } : { kind: 'unexpected' }
  }
}

/** The two pages an email links to. */
export const LIST_ACTIONS = ['confirm', 'unsubscribe'] as const
export type ListAction = (typeof LIST_ACTIONS)[number]

export function isListAction(value: string | undefined): value is ListAction {
  return (LIST_ACTIONS as readonly string[]).includes(value ?? '')
}

export interface ListLocation {
  hash: string
  /** `history.replaceState` to the page's path (no query, no fragment). */
  replace(path: string): void
}

/** Reads `#t=<token>` and takes the fragment out of the address bar and the history; null when there is no token. */
export function takeListToken(action: ListAction, location: ListLocation): string | null {
  const token = readUnsubscribeToken(location.hash)
  if (location.hash) location.replace(`/legal/subprocessors/${action}`)
  return token
}

export type ListPageState = { step: 'ask' } | { step: 'sending' } | { step: 'done' } | { step: 'expired' } | { step: 'failed' }

function statusOf(error: unknown): number {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : 0
}

/** The button: one POST with `{ t }` as JSON. */
export async function sendListToken(client: Pick<PlatformClient, 'call'>, action: ListAction, token: string): Promise<ListPageState> {
  try {
    if (action === 'confirm') await client.call('legal.subprocessors.confirm', { body: { t: token } })
    else await client.call('legal.subprocessors.unsubscribe', {}, { rawBody: { contentType: 'application/json', text: JSON.stringify({ t: token }) } })
    return { step: 'done' }
  } catch (error) {
    return statusOf(error) === 400 ? { step: 'expired' } : { step: 'failed' }
  }
}
