/**
 * CTL-7 (#2387): what is Slack's own way in signing in (https://docs.slack.dev/authentication/installing-with-oauth): a person's tokens
 * stand under `authed_user`, a refusal comes with the status 200 and `ok: false`, and an access is given back with a method of the API
 * (https://docs.slack.dev/reference/methods/auth.revoke). Here an answer is written as OAuth's own document says it (RFC 6749), so that
 * the rest is one way for every service.
 */
import { guarded, type OAuthRules } from '../../knowledge/systems/oauth.ts'
import type { FetchRules } from '../../knowledge/connections/session.ts'

const TOKENS = 'https://slack.com/api/oauth.v2.access'
const REVOKE = 'https://slack.com/api/auth.revoke'
/** What is wrong with how Nexgile is known there, and not with a person's sign-in. */
const CLIENT = new Set(['invalid_client_id', 'bad_client_secret', 'client_id_missing', 'bad_redirect_uri', 'oauth_authorization_url_mismatch'])
const LATER = new Set(['ratelimited', 'service_unavailable', 'internal_error', 'fatal_error', 'request_timeout'])

export function slackRules(rules: OAuthRules['rules']): (url: URL) => FetchRules | undefined {
  return (url) => {
    const ours = typeof rules === 'function' ? rules(url) : rules
    if (url.origin + url.pathname !== TOKENS) return ours
    const call = ours?.fetch ?? ((input: string, init: RequestInit) => fetch(input, init))
    return { ...ours, fetch: async (input: string, init: RequestInit) => asTokens(await call(input, init)) }
  }
}

async function asTokens(res: Response): Promise<Response> {
  if (!res.ok) return res
  const said = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!said) return Response.json({ error: 'server_error' }, { status: 502 })
  if (said.ok !== true) {
    const why = String(said.error)
    return Response.json({ error: CLIENT.has(why) ? 'invalid_client' : LATER.has(why) ? 'temporarily_unavailable' : 'invalid_grant' }, { status: 400 })
  }
  // a renewal has them at the top (https://docs.slack.dev/authentication/using-token-rotation)
  const tokens = said.authed_user && typeof said.authed_user === 'object' && 'access_token' in said.authed_user ? (said.authed_user as Record<string, unknown>) : said
  return Response.json({ access_token: tokens.access_token, token_type: 'Bearer', refresh_token: tokens.refresh_token, expires_in: tokens.expires_in, scope: tokens.scope })
}

export async function slackGivesBack(access: string, options: OAuthRules, signal: AbortSignal): Promise<void> {
  await guarded(options, signal)(REVOKE, { method: 'POST', headers: { authorization: `Bearer ${access}` } })
}
