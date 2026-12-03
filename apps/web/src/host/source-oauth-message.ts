/**
 * What `/oauth/done` tells the workspace's tabs (WEB-16 step 5): a message on the `BroadcastChannel`
 * `nexgile-source-oauth` with how the provider's redirect ended, so a tab waiting on the sign-in checks at once instead
 * of at its next poll, and shows the reason when it did not end with `ok`. It never carries the code or the state.
 *
 * Kept apart from `source-oauth.ts` so the `/oauth/done` page loads none of the web host.
 */
import { OAUTH_DONE_RESULTS } from '@nexgile/platform-client'

export const SOURCE_OAUTH_CHANNEL = 'nexgile-source-oauth'
export const SOURCE_OAUTH_DONE = 'nexgile:source-oauth-done'

export type OAuthDoneResult = (typeof OAUTH_DONE_RESULTS)[number]

export interface SourceOAuthDoneMessage {
  type: typeof SOURCE_OAUTH_DONE
  result: OAuthDoneResult
  /** The source's slug, when the callback names it */
  source?: string
}

const SLUG = /^[a-z0-9][a-z0-9_-]{0,99}$/i

/** The page's `result`; anything else (a hand-made address) reads as `error`. */
export function oauthDoneResult(value: string | null | undefined): OAuthDoneResult {
  return (OAUTH_DONE_RESULTS as readonly string[]).includes(value ?? '') ? (value as OAuthDoneResult) : 'error'
}

/** The page's `source`, when it looks like a slug; otherwise none. */
export function oauthDoneSource(value: string | null | undefined): string | undefined {
  return value && SLUG.test(value) ? value : undefined
}

/** The message, when `data` is one (another tab or page may post anything on the channel). */
export function readSourceOAuthDone(data: unknown): SourceOAuthDoneMessage | null {
  if (!data || typeof data !== 'object') return null
  const message = data as Record<string, unknown>
  if (message.type !== SOURCE_OAUTH_DONE || typeof message.result !== 'string') return null
  if (!(OAUTH_DONE_RESULTS as readonly string[]).includes(message.result)) return null
  const source = typeof message.source === 'string' ? oauthDoneSource(message.source) : undefined
  return { type: SOURCE_OAUTH_DONE, result: message.result as OAuthDoneResult, ...(source ? { source } : {}) }
}

/** The i18n key of a result's sentence (the `/oauth/done` page, and the card when the sign-in did not end with ok). */
export const OAUTH_DONE_TEXT_KEYS: Readonly<Record<OAuthDoneResult, string>> = {
  ok: 'web.sourceOAuth.done.ok',
  denied: 'web.sourceOAuth.done.denied',
  error: 'web.sourceOAuth.done.error',
  expired: 'web.sourceOAuth.done.expired',
  wrong_account: 'web.sourceOAuth.done.wrong_account',
  forbidden: 'web.sourceOAuth.done.forbidden',
  signed_out: 'web.sourceOAuth.done.signed_out',
  workspace_unavailable: 'web.sourceOAuth.done.workspace_unavailable',
}

/** The i18n key of a result's heading on the `/oauth/done` page. */
export const OAUTH_DONE_TITLE_KEYS: Readonly<Record<OAuthDoneResult, string>> = {
  ok: 'web.sourceOAuth.doneTitle.ok',
  denied: 'web.sourceOAuth.doneTitle.denied',
  error: 'web.sourceOAuth.doneTitle.error',
  expired: 'web.sourceOAuth.doneTitle.expired',
  wrong_account: 'web.sourceOAuth.doneTitle.wrong_account',
  forbidden: 'web.sourceOAuth.doneTitle.forbidden',
  signed_out: 'web.sourceOAuth.doneTitle.signed_out',
  workspace_unavailable: 'web.sourceOAuth.doneTitle.workspace_unavailable',
}
