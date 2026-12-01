/**
 * The built-in OAuth clients' ids and secrets (Google, Microsoft, Slack) given by the host instead of the environment.
 *
 * The desktop build bakes them into `google-oauth.ts`, `microsoft-oauth.ts` and `slack-oauth.ts` from its own
 * environment at compile time (`--define:process.env.<NAME>`), and those modules read the environment when they load.
 * A cloud runner (WEB-16) receives the platform's own cloud clients in PLT-15's `secrets` answer (`platformEnv`), after
 * the engine has loaded, and must never put them in `process.env`, which every agent command and MCP server inherits.
 * It hands them here with `setBuiltInOAuthClients`; a value set here wins over the environment's.
 */

export const BUILT_IN_OAUTH_CLIENT_NAMES = [
  'GOOGLE_OAUTH_CLIENT_ID',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'MICROSOFT_OAUTH_CLIENT_ID',
  'SLACK_OAUTH_CLIENT_ID',
  'SLACK_OAUTH_CLIENT_SECRET',
] as const

export type BuiltInOAuthClientName = (typeof BUILT_IN_OAUTH_CLIENT_NAMES)[number]

let values: Partial<Record<BuiltInOAuthClientName, string>> = {}

/**
 * Replaces the host's values with the non-empty ones of `next` among `BUILT_IN_OAUTH_CLIENT_NAMES` (other names are
 * ignored). An empty object clears them.
 */
export function setBuiltInOAuthClients(next: Readonly<Record<string, string | undefined>>): void {
  const kept: Partial<Record<BuiltInOAuthClientName, string>> = {}
  for (const name of BUILT_IN_OAUTH_CLIENT_NAMES) {
    const value = next[name]
    if (typeof value === 'string' && value) kept[name] = value
  }
  values = kept
}

/** The value the host set for `name`, or '' (the caller then uses its own environment's). */
export function builtInOAuthClient(name: BuiltInOAuthClientName): string {
  return values[name] ?? ''
}
