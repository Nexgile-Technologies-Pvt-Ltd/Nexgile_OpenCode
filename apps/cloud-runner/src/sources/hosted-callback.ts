/**
 * WEB-16 step 3: the hosted callback the runner's source sign-ins use.
 *
 * PLT-07 passes `NEXGILE_SOURCE_OAUTH_CALLBACK_URL` (`<PLATFORM_PUBLIC_URL>/api/v1/oauth/source-callback`, the address
 * the web app sends from its own origin), and `oauth:start` accepts no other callback (`oauth-start-guard.ts`).
 * `NEXGILE_OAUTH_DIRECT_CALLBACK_URL` tells shared `prepareOAuth` to send that address to the provider as it is,
 * without the relay page's envelope: when it is not defined at all the runner sets it to the hosted callback at
 * start; an operator who needs the relay fallback sets it to an empty string, which never equals an address.
 */

export const SOURCE_OAUTH_CALLBACK_ENV = 'NEXGILE_SOURCE_OAUTH_CALLBACK_URL'
export const DIRECT_CALLBACK_ENV = 'NEXGILE_OAUTH_DIRECT_CALLBACK_URL'

/** The hosted callback: an absolute http(s) address with no query or fragment, or null when there is none. */
export function hostedCallbackUrl(env: Record<string, string | undefined> = process.env): string | null {
  const value = env[SOURCE_OAUTH_CALLBACK_ENV]?.trim()
  if (!value) return null
  try {
    const url = new URL(value)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.search || url.hash || url.username || url.password) return null
    return value
  } catch {
    return null
  }
}

/**
 * Sets `NEXGILE_OAUTH_DIRECT_CALLBACK_URL` to the hosted callback when it is not defined at all; a value given,
 * even an empty one, stays. Answers what the runner does: `direct`, `relay` (the variable was given and differs) or
 * `none` (no hosted callback).
 */
export function defaultDirectCallback(env: Record<string, string | undefined> = process.env): 'direct' | 'relay' | 'none' {
  const hosted = hostedCallbackUrl(env)
  if (!hosted) return 'none'
  if (env[DIRECT_CALLBACK_ENV] === undefined) env[DIRECT_CALLBACK_ENV] = hosted
  return env[DIRECT_CALLBACK_ENV] === hosted ? 'direct' : 'relay'
}
