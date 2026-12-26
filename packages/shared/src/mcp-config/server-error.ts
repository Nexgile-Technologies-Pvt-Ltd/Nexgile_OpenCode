/**
 * Plain-language MCP server errors (MCP-06, #171), ported from the Coding Agent's
 * `serverErrorMessage.ts`. Browser-safe: Settings → MCP Servers uses it in the renderer.
 *
 * What the transport reports is written for whoever is debugging the server:
 * `Error POSTing to endpoint (HTTP 401): {"error":"invalid_token",...}` says nothing to
 * someone who just wants their tools back, and buries the one thing that matters: press
 * Authenticate. This maps a failure onto a plain sentence (an i18n key under
 * `mcpServers.serverError.`) and keeps the original text for the row's Show details toggle.
 */

import { refusedByNetworkRules, unreachableBehindProxy } from '../utils/network-refusal.ts'

/** i18n key under `mcpServers.serverError.`, with the raw text kept alongside. */
export interface ServerErrorSummary {
  /** Key of the sentence to show. */
  key: ServerErrorKey
  /** The transport's own message, for the details toggle. */
  detail: string
}

/** Added to the words of a server that answers 401 and publishes no sign-in: Authenticate cannot help there. */
export const NO_SIGN_IN_FOUND = 'No sign-in was found for this server. If it wants a key, add it under "headers" where the server is declared.'

/**
 * How the test of a local server (`mcp/validation.ts`) words what went wrong: Settings → Permissions and a source's own
 * page show these. What the program wrote to stderr follows in the same text, so only the start of it is looked at.
 */
const TEST_COMMAND_MISSING = /^(command not found: |permission denied running )/
const TEST_STOPPED = /^mcp initialize failed: /
const TEST_TIMED_OUT = /^(mcp initialize (not acknowledged|did not complete) within |mcp server (kept emitting startup output|hit the \d+ms connect ceiling)|tools\/list did not respond within |server did not respond within )/

/** A saved token with a character that no header can hold: entering another is the way out. */
const BAD_TOKEN = "header 'authorization' has invalid value"

export type ServerErrorKey =
  | 'keyNeeded'
  | 'unauthorized'
  | 'forbidden'
  | 'rateLimited'
  | 'notFound'
  | 'unreachable'
  | 'refused'
  | 'timedOut'
  | 'certificate'
  | 'commandMissing'
  | 'stopped'
  | 'blockedByPolicy'
  | 'notAllowed'
  | 'serverProblem'
  | 'unknown'

/**
 * Keys whose sentence points at "your MCP configuration": a plugin's server has the plugin's
 * config, so it gets the `plugin.` variant, which leaves that advice out.
 */
export const PLUGIN_SERVER_ERROR_KEYS: ReadonlySet<ServerErrorKey> = new Set(['notFound', 'unreachable'])

/**
 * Ordered because failures overlap: a 401 body often also carries the word "error", and a DNS
 * failure mentions the port. The first match wins, so the most specific and most actionable
 * causes are tested first.
 */
const PATTERNS: { key: ServerErrorKey; matches: (text: string) => boolean }[] = [
  {
    // The organisation's list of allowed servers (`managed-settings/match.ts`): nothing was started or asked, and
    // Retry cannot help. First, because a server's name may hold any word below.
    key: 'notAllowed',
    matches: (text) => text.includes('does not allow the mcp server'),
  },
  {
    // A proxy refused to pass the request on (a cloud workspace's network rules, a company's proxy): the server never
    // saw it, so its 403 says nothing about the account. The agent's source test looks before it asks, and says so in
    // words of its own (`source-test.ts` of session-tools-core).
    key: 'blockedByPolicy',
    matches: (text) => refusedByNetworkRules(text) || text.startsWith("the organisation's network does not allow "),
  },
  {
    // The proxy found nobody at the address: its 502 is not the server's
    key: 'unreachable',
    matches: unreachableBehindProxy,
  },
  {
    // The sandbox's own words when the server's program is not there (`sandbox/bridge-script.ts`).
    key: 'commandMissing',
    matches: (text) => /\[nexgile sandbox\] spawn .* enoent/.test(text) || TEST_COMMAND_MISSING.test(text),
  },
  {
    // A local server that ended before it answered. What it wrote to stderr follows and names codes of its own.
    key: 'stopped',
    matches: (text) =>
      TEST_STOPPED.test(text) ||
      (text.startsWith('mcp error -32000: connection closed') && !/\((executable not found|spawn |enoent)/.test(text)),
  },
  {
    key: 'timedOut',
    matches: (text) => TEST_TIMED_OUT.test(text),
  },
  {
    key: 'keyNeeded',
    matches: (text) => text.includes(NO_SIGN_IN_FOUND.toLowerCase()),
  },
  {
    // The one with a button attached, so it is worth naming precisely.
    key: 'unauthorized',
    matches: (text) =>
      text.includes('401') ||
      text.includes('invalid_token') ||
      text.includes('unauthorized') ||
      text.includes('unauthenticated') ||
      text.includes('authentication required') ||
      text.includes('missing authorization') ||
      text.includes(BAD_TOKEN),
  },
  {
    key: 'forbidden',
    matches: (text) => text.includes('403') || text.includes('forbidden'),
  },
  {
    key: 'rateLimited',
    matches: (text) => text.includes('429') || text.includes('rate limit') || text.includes('too many requests'),
  },
  {
    // OpenCode: Bun words a missing command "Executable not found in $PATH", which would
    // otherwise read as an address that could not be found.
    key: 'commandMissing',
    matches: (text) => text.includes('executable not found'),
  },
  {
    key: 'notFound',
    matches: (text) => text.includes('404') || text.includes('not found'),
  },
  {
    key: 'unreachable',
    matches: (text) =>
      text.includes('enotfound') ||
      text.includes('eai_again') ||
      text.includes('getaddrinfo') ||
      text.includes('dns') ||
      // No route to the host or its network (Node codes, and the OS wording)
      text.includes('ehostunreach') ||
      text.includes('enetunreach') ||
      text.includes('no route to host') ||
      text.includes('network is unreachable'),
  },
  {
    key: 'refused',
    matches: (text) =>
      text.includes('econnrefused') ||
      text.includes('connection refused') ||
      // OpenCode: Bun's fetch words a refused connection this way (code ConnectionRefused)
      text.includes('connectionrefused') ||
      text.includes('unable to connect. is the computer able to access the url'),
  },
  {
    key: 'timedOut',
    matches: (text) => text.includes('etimedout') || text.includes('timed out') || text.includes('timeout'),
  },
  {
    key: 'certificate',
    matches: (text) =>
      text.includes('self signed') ||
      text.includes('self-signed') ||
      text.includes('unable to verify') ||
      text.includes('cert_') ||
      text.includes('certificate'),
  },
  {
    // stdio servers: the command itself could not be started.
    key: 'commandMissing',
    matches: (text) =>
      text.includes('enoent') ||
      text.includes('is not recognized') ||
      text.includes('command not found') ||
      text.includes('spawn'),
  },
  {
    key: 'serverProblem',
    matches: (text) =>
      text.includes('500') ||
      text.includes('502') ||
      text.includes('503') ||
      text.includes('504') ||
      text.includes('internal server error') ||
      text.includes('bad gateway'),
  },
]

/**
 * Summarise a connection failure.
 *
 * Returns undefined for an empty message rather than inventing a cause: a server can be
 * disconnected without having reported anything, and claiming to know why would be worse
 * than saying nothing.
 */
export function summariseServerError(error: string | undefined): ServerErrorSummary | undefined {
  const detail = error?.trim()
  if (!detail) return undefined
  const text = detail.toLowerCase()
  const matched = PATTERNS.find((pattern) => pattern.matches(text))
  // An unrecognised failure still gets a plain sentence; the transport's own words stay one
  // click away for whoever needs them.
  return { key: matched?.key ?? 'unknown', detail }
}

/**
 * Only a 401-shaped failure (or a token that cannot be sent) is something signing in can fix; offering Authenticate on every
 * error would send people to a browser that cannot help them.
 */
const SIGN_IN_MARKERS = ['401', 'unauthorized', 'unauthenticated', 'invalid_token', 'authentication required', BAD_TOKEN]

export function isSignInError(error: string | undefined): boolean {
  const text = (error ?? '').toLowerCase()
  if (text.includes(NO_SIGN_IN_FOUND.toLowerCase())) return false
  return SIGN_IN_MARKERS.some((marker) => text.includes(marker))
}
