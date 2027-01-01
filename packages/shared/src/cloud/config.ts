/**
 * The Nexgile Cloud address the desktop app signs in to (HND-03, issue #435, step 2).
 *
 * - `NEXGILE_CLOUD_URL` (the environment) names it; the Settings field (config.json `cloud.address`) wins over it.
 * - There is no built-in default until OPS-02 names the production address: with neither set, Settings shows an empty
 *   Cloud address field and **Sign in** stays off until one is typed. `DEFAULT_CLOUD_ADDRESS` becomes that address.
 * - An address is `https://…`, or `http://localhost` / `http://127.0.0.1` (any port) for development; anything else
 *   is refused with a reason (`parseCloudAddress`). It is kept as its origin (no path, query, fragment, user or
 *   trailing slash), and the Specs MCP endpoint is `<address>/mcp`.
 *
 * Browser-safe: no Node imports (the Settings page checks what is typed with the same rule).
 */

/** The production address, once OPS-02 names it (none yet: the person types it or `NEXGILE_CLOUD_URL` names it). */
export const DEFAULT_CLOUD_ADDRESS: string | null = null

/** The Specs MCP endpoint's path on the cloud address (HND-01). */
export const CLOUD_MCP_PATH = '/mcp'
/** The REST API's resource path (HND-06's `/api` resource). */
export const CLOUD_API_PATH = '/api'
/** The runner gateway's resource path (HND-05: the desktop opening cloud workspaces). */
export const CLOUD_GATEWAY_PATH = '/gateway'

/** Why an address was refused. */
export type CloudAddressProblem = 'empty' | 'invalid' | 'not_https' | 'has_credentials'

export type ParsedCloudAddress = { ok: true; address: string } | { ok: false; problem: CloudAddressProblem; message: string }

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1'])

const PROBLEM_MESSAGES: Record<CloudAddressProblem, string> = {
  empty: 'Enter the address of Nexgile Cloud.',
  invalid: 'This is not a web address.',
  not_https: 'Use an https:// address (http:// only for localhost or 127.0.0.1).',
  has_credentials: 'The address must not contain a user name or password.',
}

/** The message shown for a refused address. */
export function cloudAddressProblemMessage(problem: CloudAddressProblem): string {
  return PROBLEM_MESSAGES[problem]
}

/**
 * Checks a typed or configured address and gives its canonical form: the origin (`https://cloud.example.com`,
 * `http://localhost:5180`). A path is dropped (people paste the web app's address), so `<address>/mcp` is always the
 * endpoint.
 */
export function parseCloudAddress(raw: string | null | undefined): ParsedCloudAddress {
  const text = (raw ?? '').trim()
  const refuse = (problem: CloudAddressProblem): ParsedCloudAddress => ({ ok: false, problem, message: PROBLEM_MESSAGES[problem] })
  if (!text) return refuse('empty')
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return refuse('invalid')
  }
  if (url.username || url.password) return refuse('has_credentials')
  const host = url.hostname.toLowerCase()
  if (url.protocol === 'https:') {
    if (!host) return refuse('invalid')
  } else if (url.protocol === 'http:') {
    // The host as typed: URL turns other spellings of loopback (`127.1`) into 127.0.0.1, which HND-06 refuses
    const typedHost = /^http:\/\/([^/?#:]*)/i.exec(text)?.[1]?.toLowerCase() ?? ''
    if (!LOOPBACK_HOSTS.has(host) || typedHost !== host) return refuse('not_https')
  } else {
    return refuse(url.protocol === 'javascript:' || url.protocol === 'data:' || url.protocol === 'file:' ? 'not_https' : 'invalid')
  }
  return { ok: true, address: url.origin }
}

/** Where the address in force comes from. */
export type CloudAddressSource = 'settings' | 'environment' | 'default' | 'none'

export interface ResolvedCloudAddress {
  /** The canonical address, or null when none is set (Sign in stays off). */
  address: string | null
  source: CloudAddressSource
  /** The environment's address, when it names one (shown under the field). */
  environment?: string
  /** A configured address that was refused, with why (the field shows it; nothing signs in to it). */
  problem?: { from: 'settings' | 'environment'; message: string }
}

/**
 * The address in force: the Settings field, else `NEXGILE_CLOUD_URL`, else `DEFAULT_CLOUD_ADDRESS`. A refused value
 * is skipped (and reported), so a bad Settings value falls back to the environment's.
 */
export function resolveCloudAddress(input: {
  settings?: string | null
  env?: Record<string, string | undefined>
}): ResolvedCloudAddress {
  const envRaw = input.env?.NEXGILE_CLOUD_URL?.trim() || undefined
  let problem: ResolvedCloudAddress['problem']
  const settingsRaw = input.settings?.trim()
  const env = envRaw ? parseCloudAddress(envRaw) : undefined
  const environment = env?.ok ? env.address : undefined
  if (settingsRaw) {
    const parsed = parseCloudAddress(settingsRaw)
    if (parsed.ok) return { address: parsed.address, source: 'settings', ...(environment ? { environment } : {}) }
    problem = { from: 'settings', message: parsed.message }
  }
  if (env) {
    if (env.ok) return { address: env.address, source: 'environment', environment: env.address, ...(problem ? { problem } : {}) }
    problem ??= { from: 'environment', message: env.message }
  }
  if (DEFAULT_CLOUD_ADDRESS) return { address: DEFAULT_CLOUD_ADDRESS, source: 'default', ...(problem ? { problem } : {}) }
  return { address: null, source: 'none', ...(problem ? { problem } : {}) }
}

/** The Specs MCP endpoint of a canonical address. */
export function cloudMcpUrl(address: string): string {
  return `${address.replace(/\/+$/, '')}${CLOUD_MCP_PATH}`
}

/** The REST API resource identifier of a canonical address (`<address>/api`). */
export function cloudApiResource(address: string): string {
  return `${address.replace(/\/+$/, '')}${CLOUD_API_PATH}`
}

/** The MCP resource identifier of a canonical address (`<address>/mcp`). */
export function cloudMcpResource(address: string): string {
  return cloudMcpUrl(address)
}

/** The runner gateway's resource identifier of a canonical address (`<address>/gateway`, HND-05). */
export function cloudGatewayResource(address: string): string {
  return `${address.replace(/\/+$/, '')}${CLOUD_GATEWAY_PATH}`
}

/**
 * The runner gateway's address of a cloud workspace for a token connection (HND-05): `ws(s)://<host>[/prefix]/api/v1/
 * orgs/<orgId>/workspaces/<workspaceId>/rpc?auth=token` (`wss://` for an `https://` address). The token itself never goes
 * in the address: it travels in the first message. Ids that are not UUIDs are refused before any connection.
 */
export function cloudWorkspaceRpcUrl(address: string, orgId: string, workspaceId: string): string {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!uuid.test(orgId) || !uuid.test(workspaceId)) throw new TypeError('cloudWorkspaceRpcUrl: the organisation and workspace must be ids')
  const url = new URL(address)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new TypeError('cloudWorkspaceRpcUrl: the address must be http(s)')
  const scheme = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const prefix = url.pathname.replace(/\/+$/, '')
  return `${scheme}//${url.host}${prefix}/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc?${CLOUD_GATEWAY_TOKEN_QUERY}`
}

/** What a token connection adds to the gateway's address (HND-05; platform-api's `wantsTokenConnection` reads it). */
export const CLOUD_GATEWAY_TOKEN_QUERY = 'auth=token'

/** The first-party OAuth client of the desktop app on Nexgile Cloud (HND-06, seeded by migration 0039). */
export const NEXGILE_DESKTOP_CLOUD_CLIENT_ID = 'nexgile-desktop-cloud'

/** The slug of the Specs MCP source signing in adds to a workspace. */
export const NEXGILE_SPECS_SOURCE_SLUG = 'nexgile-specs'

/**
 * The scopes the desktop asks for: HND-06's `specs:read` and `specs:write`, HND-05's `workspaces:connect` (open
 * cloud workspaces through the runner gateway; only Nexgile's own client may ask for it), and SAG-03's `skills:read`
 * and `skills:write` (load the organisation's Skills Library, publish a skill to it).
 */
export const NEXGILE_CLOUD_SCOPES = ['specs:read', 'specs:write', 'workspaces:connect', 'skills:read', 'skills:write'] as const
/**
 * CLI-2: threads in the cloud from the terminal: read them, start them and write to them, and say yes or no to what they ask. Asked for only where the
 * cloud names them for `<address>/api`, because an older one refuses a sign-in with a scope that it does not know.
 */
export const NEXGILE_CLOUD_THREAD_SCOPES = ['cowork:read', 'cowork:write', 'cowork:approve'] as const
/** USE-2: questions to the company map and to the sources that it names, which read and write nothing. Asked for only where the cloud names it, as well. */
export const NEXGILE_CLOUD_MAP_SCOPES = ['data:read'] as const
/** The scopes a workspace's `nexgile-specs` source asks for (its MCP sign-in; covered by the account's grant). */
export const NEXGILE_CLOUD_SPECS_SCOPES = ['specs:read', 'specs:write'] as const
/** The scope a gateway token needs (HND-05). */
export const NEXGILE_CLOUD_GATEWAY_SCOPE = 'workspaces:connect'
