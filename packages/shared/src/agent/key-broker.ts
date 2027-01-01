/**
 * RUN-20: where an agent process's provider key comes from in the cloud runner. The runner sets a broker
 * (`apps/cloud-runner/src/key-proxy/`) at start; the agent backends ask it for a grant instead of putting the
 * connection's key in the agent process: the process gets a per-session token and the address of the runner's key
 * proxy, which puts the key in place of the token on the way to the provider. With no broker (the desktop), nothing
 * changes.
 *
 * - Pi: the token goes in the init message in place of the key, and `NEXGILE_KEY_PROXY_URL` and
 *   `NEXGILE_KEY_PROXY_HOSTS` in its environment, where its network interceptor sends every request to one of those
 *   hosts through the proxy (`keyProxyUrlFor`).
 * - Claude: `ANTHROPIC_BASE_URL` is the proxy's address for the connection's endpoint, and `ANTHROPIC_API_KEY` (or
 *   `ANTHROPIC_AUTH_TOKEN`) the token (`proxyClaudeConnectionEnv`). `buildClaudeSubprocessEnv` refuses to start the
 *   CLI with a provider credential while a broker is set (`assertNoClaudeProviderCredential`).
 * - Claude on Vertex AI (RUN-23): `ANTHROPIC_VERTEX_BASE_URL` is the proxy's address for the region's `/v1`, the CLI
 *   skips its own Google sign-in (`CLAUDE_CODE_SKIP_VERTEX_AUTH`) and sends the token as `Authorization: Bearer`
 *   (`ANTHROPIC_CUSTOM_HEADERS`); the proxy sends the access token the runner mints from the service account key.
 * - Claude on Microsoft Foundry (RUN-23): `ANTHROPIC_FOUNDRY_BASE_URL` is the proxy's address for the resource's
 *   endpoint. With the resource key, `ANTHROPIC_FOUNDRY_API_KEY` is the token. With a service principal, the CLI skips
 *   its own Entra ID sign-in (`CLAUDE_CODE_SKIP_FOUNDRY_AUTH`) and sends the token as `Authorization: Bearer`; the proxy
 *   sends the access token the runner gets for the principal.
 * - A Claude Pro or Max sign-in (RUN-23): `CLAUDE_CODE_OAUTH_TOKEN` is the token and `ANTHROPIC_BASE_URL` the proxy's
 *   address for Anthropic's API; the runner refreshes the sign-in and the proxy sends its current access token.
 * - A ChatGPT sign-in on Pi (RUN-23): Pi's ChatGPT client reads the account from its access token (a JWT), so its key is
 *   a stand-in JWT that names the account and whose last part is the token (`keyProxyChatGptKey`); the runner refreshes
 *   the sign-in and the proxy sends its current access token.
 * - A GitHub Copilot sign-in on Pi (RUN-23): Pi's Copilot client reads the API host from its Copilot token
 *   (`proxy-ep=`), so its access token is a stand-in naming the grant's host with the token after it
 *   (`keyProxyCopilotToken`), and it holds no GitHub token; the runner gets each Copilot token and the proxy sends it.
 */

import type { LlmConnection } from '../config/llm-connections.ts'
import { foundryEndpointUrl, parseFoundryEndpoint, vertexEndpoint } from '../config/provider-catalog.ts'

export type AgentKeyBackend = 'pi' | 'claude'

export interface AgentKeyGrantRequest {
  /** The session (or the one-off task, `pages:…`, `connection-test:…`) the grant is for. */
  sessionId: string
  connectionSlug: string
  backend: AgentKeyBackend
  /** Pi's provider id (`deepseek`, `anthropic`, …), for the hosts its models are called at. */
  piProvider?: string
  /** The connection's own base URL (a tenant or custom endpoint), whose host the grant adds. */
  baseUrl?: string
  /** The agent process, once it runs (looked at first by the proxy's process check). */
  pid?: () => number | undefined
}

export interface AgentKeyGrant {
  /** What the agent process holds instead of the key. */
  token: string
  /** The proxy's address for this grant: `<proxyUrl>/<host>/<path>` reaches `https://<host>/<path>`. */
  proxyUrl: string
  /** Hosts the grant reaches (the provider's). */
  hosts: string[]
  /** The proxy address standing for `url` (`https://api.anthropic.com/v1` → `<proxyUrl>/api.anthropic.com/v1`), or null for another host. */
  proxied(url: string): string | null
  /**
   * RUN-23: why the provider refused the connection's credential when the key proxy last answered `credential_refused`
   * for this grant (an expired client secret, a deleted service account key), or null. The Claude CLI shows its own
   * text for that answer, so the Claude backend names the reason from here.
   */
  refusal?(): string | null
  /** CTL-13: why the rules of the organisation for messages held this grant's last request back, or null when it went. */
  heldBack?(): string | null
  revoke(): void
}

export interface AgentKeyBroker {
  /**
   * A grant; null when the connection has no key to keep out (a keyless endpoint). Throws `KeyBrokerRefusal` when
   * the connection's credential cannot go through the proxy (a sign-in, cloud credentials the provider's SDK signs
   * requests with): such a connection is not used in the cloud.
   */
  grant(req: AgentKeyGrantRequest): Promise<AgentKeyGrant | null>
  /** Whether an endpoint without a key is asked for too: its requests are counted for budgets in money (CTL-1), and looked at for the rules for messages (CTL-13). */
  keyless?(): boolean
}

/** A connection the cloud does not use, because its credential would have to be in the agent process. */
export class KeyBrokerRefusal extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KeyBrokerRefusal'
  }
}

/** The variables the Pi subprocess's network interceptor reads to send provider requests through the key proxy. */
export const KEY_PROXY_URL_ENV = 'NEXGILE_KEY_PROXY_URL'
export const KEY_PROXY_HOSTS_ENV = 'NEXGILE_KEY_PROXY_HOSTS'
/**
 * RUN-23: the secret access key an agent's AWS SDK signs with when the runner holds the connection's access keys (its
 * access key id is the grant's token). Not a credential: the key proxy drops that signature and signs again.
 */
export const KEY_PROXY_PLACEHOLDER_AWS_SECRET = 'nexgile-key-proxy-placeholder'
/** Every token starts with this (so a check can tell a token from a key). */
export const KEY_PROXY_TOKEN_PREFIX = 'nxkp_'

/** Where a ChatGPT access token (a JWT) names its account (Pi's and Codex's `JWT_CLAIM_PATH`). */
const CHATGPT_AUTH_CLAIM = 'https://api.openai.com/auth'

/** The ChatGPT account a sign-in's access token is for, or null when it names none (not a JWT, no claim). */
export function chatGptAccountId(accessToken: string): string | null {
  const parts = accessToken.split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<string, unknown> | null
    const auth = payload?.[CHATGPT_AUTH_CLAIM] as { chatgpt_account_id?: unknown } | undefined
    return typeof auth?.chatgpt_account_id === 'string' && auth.chatgpt_account_id ? auth.chatgpt_account_id : null
  } catch {
    return null
  }
}

/**
 * RUN-23: the key Pi's ChatGPT client gets in the cloud. The client reads the account from its key, a JWT, and sends
 * it as `chatgpt-account-id` with the key as `Authorization: Bearer`: this one names the sign-in's account and its last
 * part is the grant's token, which the key proxy reads there and replaces with the sign-in's current access token. It
 * is not signed and holds nothing else (no expiry, no user, no scope); the parts are base64 without padding, which the
 * client's `atob` reads. Throws `KeyBrokerRefusal` when the sign-in names no account.
 */
export function keyProxyChatGptKey(accessToken: string, grantToken: string): string {
  const accountId = chatGptAccountId(accessToken)
  if (!accountId) throw new KeyBrokerRefusal('The connection\'s ChatGPT sign-in names no ChatGPT account: sign in to ChatGPT again.')
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64').replace(/=+$/, '')
  return `${part({ alg: 'none', typ: 'JWT' })}.${part({ [CHATGPT_AUTH_CLAIM]: { chatgpt_account_id: accountId } })}.${grantToken}`
}

/** GitHub Copilot's API hosts (`api.githubcopilot.com`, `api.individual.githubcopilot.com`, …). */
const COPILOT_API_HOST = /^api\.(?:[a-z0-9-]+\.)*githubcopilot\.com$/

/**
 * The Copilot API base URL a Copilot token names (`proxy-ep=proxy.<tier>.githubcopilot.com` → `https://api.<tier>…`),
 * as Pi's Copilot client reads it, or null when it names none or a host that is not GitHub Copilot's.
 */
export function copilotApiBaseUrl(copilotToken: string): string | null {
  const proxyHost = /(?:^|;)proxy-ep=([^;]+)/.exec(copilotToken)?.[1]?.trim().toLowerCase()
  if (!proxyHost) return null
  const apiHost = proxyHost.replace(/^proxy\./, 'api.')
  return COPILOT_API_HOST.test(apiHost) ? `https://${apiHost}` : null
}

/**
 * RUN-23: the Copilot token Pi's Copilot client gets in the cloud: `proxy-ep=` names the grant's Copilot API host (the
 * client sends its requests there, and the interceptor to the proxy) and the grant's token follows it, which the key
 * proxy reads and replaces with the sign-in's current Copilot token. Nothing else of a Copilot token is in it.
 */
export function keyProxyCopilotToken(apiHost: string, grantToken: string): string {
  const host = apiHost.toLowerCase()
  if (!COPILOT_API_HOST.test(host)) throw new KeyBrokerRefusal('The cloud could not route this GitHub Copilot connection through the runner\'s key proxy.')
  return `proxy-ep=${host.replace(/^api\./, 'proxy.')};${grantToken}`
}

let broker: AgentKeyBroker | null = null

export function setAgentKeyBroker(next: AgentKeyBroker | null): void {
  broker = next
}

export function getAgentKeyBroker(): AgentKeyBroker | null {
  return broker
}

const temporaryConnections = new Map<string, LlmConnection>()

/**
 * Runs `fn` with `connection`, which is not saved (a connection test's), known to the broker by its slug: its key is
 * in the credential store under that slug while the test runs. A saved connection with the same slug wins.
 */
export async function withTemporaryConnection<T>(connection: LlmConnection, fn: () => Promise<T>): Promise<T> {
  temporaryConnections.set(connection.slug, connection)
  try {
    return await fn()
  } finally {
    if (temporaryConnections.get(connection.slug) === connection) temporaryConnections.delete(connection.slug)
  }
}

/** The unsaved connection a running connection test named `slug`, or null. */
export function temporaryConnection(slug: string): LlmConnection | null {
  return temporaryConnections.get(slug) ?? null
}

/** A key proxy address: `http://127.0.0.1:<port>/k/<32 hex>`, then `/<host>/<path>`. */
const PROXY_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/k\/[0-9a-f]{32}\/([a-z0-9.-]+(?::\d{1,5})?)(\/[^?#]*)?$/

/** The URL a request to `url` goes to through the key proxy (shared with the network interceptor). */
export { keyProxyUrlFor } from '../interceptor-request-utils.ts'

/**
 * The provider address a key proxy address stands for (`http://127.0.0.1:<port>/k/<route>/api.anthropic.com/v1` →
 * `https://api.anthropic.com/v1`), or null when `url` is not one: what the Claude options judge an endpoint by.
 */
export function upstreamOfKeyProxyUrl(url: string | undefined): string | null {
  const match = url ? PROXY_URL.exec(url.trim().replace(/\/+$/, '')) : null
  return match ? `https://${match[1]}${match[2] ?? ''}` : null
}

/**
 * `NO_PROXY` with the key proxy's own address in it. The key proxy listens inside the runner, and the runner's
 * `HTTP_PROXY` is its network gateway, which refuses loopback: an agent that followed it would never reach its model.
 */
export function directToKeyProxy(env: NodeJS.ProcessEnv): { NO_PROXY: string; no_proxy: string } {
  const list = (value: string | undefined) => [...new Set([...(value ?? '').split(',').map(s => s.trim()).filter(Boolean), '127.0.0.1', 'localhost'])].join(',')
  return { NO_PROXY: list(env.NO_PROXY), no_proxy: list(env.no_proxy ?? env.NO_PROXY) }
}

/** Claude variables that carry a provider credential (the key's, a sign-in's, a cloud route's). */
const CLAUDE_CREDENTIAL_KEYS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_REFRESH_TOKEN',
  'CLAUDE_CODE_SESSION_ACCESS_TOKEN',
  'ANTHROPIC_FOUNDRY_API_KEY',
  'AWS_BEARER_TOKEN_BEDROCK',
  'GOOGLE_APPLICATION_CREDENTIALS',
] as const

/** Values that are no credential: a keyless endpoint's placeholder, or a key proxy token. */
function isNoCredential(value: string): boolean {
  return value === '' || value === 'not-needed' || value.startsWith(KEY_PROXY_TOKEN_PREFIX)
}

/** A Claude grant and what it was given for, kept by its holder so the next resolve can keep it (`proxyClaudeConnectionEnv`). */
export interface HeldClaudeGrant {
  grant: AgentKeyGrant
  connectionSlug: string
  /** The endpoint the grant stands for (`https://api.anthropic.com`, a gateway's base URL). */
  upstream: string
}

/**
 * Puts the key proxy in a Claude connection's variables (`resolveAuthEnvVars`' output): the endpoint becomes the
 * proxy's address for it and the key the grant's token. Returns the grant it holds now (null when nothing needed one:
 * no broker, a keyless endpoint), or throws `KeyBrokerRefusal` for a credential the proxy cannot stand in for.
 *
 * `held` is the grant the caller had: it is kept when the connection and the endpoint are the same, since a live CLI
 * started with its token (the proxy reads the key for each request, so a changed key needs no new token), and revoked
 * otherwise.
 */
export async function proxyClaudeConnectionEnv(
  env: Record<string, string>,
  req: Omit<AgentKeyGrantRequest, 'backend' | 'baseUrl'>,
  keyBroker: AgentKeyBroker | null = broker,
  held: HeldClaudeGrant | null = null,
): Promise<HeldClaudeGrant | null> {
  if (!keyBroker) {
    held?.grant.revoke()
    return null
  }
  if (env.CLAUDE_CODE_USE_VERTEX === '1') return proxyClaudeVertexEnv(env, req, keyBroker, held)
  if (env.CLAUDE_CODE_USE_FOUNDRY === '1') return proxyClaudeFoundryEnv(env, req, keyBroker, held)
  if (env.CLAUDE_CODE_USE_BEDROCK === '1') {
    held?.grant.revoke()
    throw new KeyBrokerRefusal(
      'This connection cannot be used in the cloud yet: the cloud keeps provider keys out of the agent, and an Amazon '
      + 'Bedrock credential cannot be swapped in by the runner for Claude. Use an Anthropic API key connection.',
    )
  }
  if (env.CLAUDE_CODE_OAUTH_TOKEN) return proxyClaudeSignInEnv(env, req, keyBroker, held)
  const carrier = env.ANTHROPIC_AUTH_TOKEN ? 'ANTHROPIC_AUTH_TOKEN' : 'ANTHROPIC_API_KEY'
  if (isNoCredential(env[carrier] ?? '') && !keyBroker.keyless?.()) {
    held?.grant.revoke()
    return null
  }
  const upstream = env.ANTHROPIC_BASE_URL?.trim() || 'https://api.anthropic.com'
  let next = held && held.connectionSlug === req.connectionSlug && held.upstream === upstream ? held : null
  if (!next) {
    held?.grant.revoke()
    const grant = await keyBroker.grant({ ...req, backend: 'claude', baseUrl: upstream })
    if (!grant) return null
    next = { grant, connectionSlug: req.connectionSlug, upstream }
  }
  const proxied = next.grant.proxied(upstream)
  if (!proxied) {
    next.grant.revoke()
    throw new KeyBrokerRefusal('The cloud could not route this connection\'s endpoint through the runner\'s key proxy.')
  }
  // The CLI adds `/v1/messages`: a trailing slash would double it
  env.ANTHROPIC_BASE_URL = proxied.replace(/\/+$/, '')
  env[carrier] = next.grant.token
  return next
}

/** `ANTHROPIC_CUSTOM_HEADERS` (one `Name: value` per line) with `name` set to `value`, any earlier `name` line dropped. */
function withCustomHeader(headers: string | undefined, name: string, value: string): string {
  const lines = (headers ?? '').split('\n').filter(line => line.trim() && line.split(':')[0]!.trim().toLowerCase() !== name.toLowerCase())
  return [...lines, `${name}: ${value}`].join('\n')
}

/**
 * RUN-23: a Claude Pro or Max sign-in through the key proxy (`proxyClaudeConnectionEnv`). The runner keeps the sign-in
 * and refreshes it; the CLI gets the grant's token as its OAuth token (sent as `Authorization: Bearer`) and the proxy's
 * address for the connection's endpoint. With a sign-in the CLI also calls Anthropic's own address for its account
 * (profile, feature flags, telemetry), not the endpoint: `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` keeps it to the
 * model requests, which go through the proxy.
 */
async function proxyClaudeSignInEnv(
  env: Record<string, string>,
  req: Omit<AgentKeyGrantRequest, 'backend' | 'baseUrl'>,
  keyBroker: AgentKeyBroker,
  held: HeldClaudeGrant | null,
): Promise<HeldClaudeGrant | null> {
  const upstream = env.ANTHROPIC_BASE_URL?.trim() || 'https://api.anthropic.com'
  let next = held && held.connectionSlug === req.connectionSlug && held.upstream === upstream ? held : null
  if (!next) {
    held?.grant.revoke()
    const grant = await keyBroker.grant({ ...req, backend: 'claude', baseUrl: upstream })
    if (!grant) throw new KeyBrokerRefusal('The cloud runs a Claude sign-in only through the runner\'s key proxy.')
    next = { grant, connectionSlug: req.connectionSlug, upstream }
  }
  const proxied = next.grant.proxied(upstream)
  if (!proxied) {
    next.grant.revoke()
    throw new KeyBrokerRefusal('The cloud could not route this connection\'s endpoint through the runner\'s key proxy.')
  }
  env.ANTHROPIC_BASE_URL = proxied.replace(/\/+$/, '')
  env.CLAUDE_CODE_OAUTH_TOKEN = next.grant.token
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
  delete env.CLAUDE_CODE_OAUTH_REFRESH_TOKEN
  delete env.CLAUDE_CODE_SESSION_ACCESS_TOKEN
  return next
}

/** RUN-23: Claude on Vertex AI through the key proxy (`proxyClaudeConnectionEnv`). */
async function proxyClaudeVertexEnv(
  env: Record<string, string>,
  req: Omit<AgentKeyGrantRequest, 'backend' | 'baseUrl'>,
  keyBroker: AgentKeyBroker,
  held: HeldClaudeGrant | null,
): Promise<HeldClaudeGrant | null> {
  const endpoint = vertexEndpoint(env.ANTHROPIC_VERTEX_PROJECT_ID, env.CLOUD_ML_REGION)
  if (!endpoint) {
    held?.grant.revoke()
    throw new KeyBrokerRefusal('The cloud could not route this Vertex AI connection through the runner\'s key proxy: its project or region is not one Vertex AI has.')
  }
  const upstream = endpoint.locationBase
  let next = held && held.connectionSlug === req.connectionSlug && held.upstream === upstream ? held : null
  if (!next) {
    held?.grant.revoke()
    const grant = await keyBroker.grant({ ...req, backend: 'claude', baseUrl: upstream })
    if (!grant) throw new KeyBrokerRefusal('The cloud runs Vertex AI only with a service account key the runner holds.')
    next = { grant, connectionSlug: req.connectionSlug, upstream }
  }
  const proxied = next.grant.proxied(endpoint.apiBase)
  if (!proxied) {
    next.grant.revoke()
    throw new KeyBrokerRefusal('The cloud could not route this connection\'s endpoint through the runner\'s key proxy.')
  }
  env.ANTHROPIC_VERTEX_BASE_URL = proxied.replace(/\/+$/, '')
  env.CLAUDE_CODE_SKIP_VERTEX_AUTH = '1'
  env.ANTHROPIC_CUSTOM_HEADERS = withCustomHeader(env.ANTHROPIC_CUSTOM_HEADERS, 'Authorization', `Bearer ${next.grant.token}`)
  delete env.GOOGLE_APPLICATION_CREDENTIALS
  return next
}

/**
 * RUN-23: Claude on Microsoft Foundry through the key proxy (`proxyClaudeConnectionEnv`): the resource key as a token,
 * or a service principal's access token as `Authorization: Bearer`.
 */
async function proxyClaudeFoundryEnv(
  env: Record<string, string>,
  req: Omit<AgentKeyGrantRequest, 'backend' | 'baseUrl'>,
  keyBroker: AgentKeyBroker,
  held: HeldClaudeGrant | null,
): Promise<HeldClaudeGrant | null> {
  const endpoint = parseFoundryEndpoint(env.ANTHROPIC_FOUNDRY_BASE_URL?.trim() || env.ANTHROPIC_FOUNDRY_RESOURCE?.trim())
  const upstream = endpoint ? foundryEndpointUrl(endpoint) : ''
  if (!upstream) {
    held?.grant.revoke()
    throw new KeyBrokerRefusal('The cloud could not route this Microsoft Foundry connection through the runner\'s key proxy: its resource or endpoint is not one Foundry has.')
  }
  const key = env.ANTHROPIC_FOUNDRY_API_KEY
  let next = held && held.connectionSlug === req.connectionSlug && held.upstream === upstream ? held : null
  if (!next) {
    held?.grant.revoke()
    const grant = await keyBroker.grant({ ...req, backend: 'claude', baseUrl: upstream })
    if (!grant) throw new KeyBrokerRefusal('The cloud runs Microsoft Foundry only with a resource key or a service principal the runner holds.')
    next = { grant, connectionSlug: req.connectionSlug, upstream }
  }
  const proxied = next.grant.proxied(upstream)
  if (!proxied) {
    next.grant.revoke()
    throw new KeyBrokerRefusal('The cloud could not route this connection\'s endpoint through the runner\'s key proxy.')
  }
  // The CLI adds `/v1/messages`: a trailing slash would double it
  env.ANTHROPIC_FOUNDRY_BASE_URL = proxied.replace(/\/+$/, '')
  delete env.ANTHROPIC_FOUNDRY_RESOURCE
  if (key && !isNoCredential(key)) {
    env.ANTHROPIC_FOUNDRY_API_KEY = next.grant.token
  } else {
    // A service principal: no Entra ID sign-in in the CLI, the token as its bearer token
    delete env.ANTHROPIC_FOUNDRY_API_KEY
    env.CLAUDE_CODE_SKIP_FOUNDRY_AUTH = '1'
    env.ANTHROPIC_CUSTOM_HEADERS = withCustomHeader(env.ANTHROPIC_CUSTOM_HEADERS, 'Authorization', `Bearer ${next.grant.token}`)
  }
  return next
}

/**
 * A one-off Claude task's grant (a page publish, a connection test): `env` gets the proxy, and the returned function
 * revokes the grant when the task ends. Without a broker it changes nothing.
 */
export async function proxyOneOffClaudeEnv(env: Record<string, string>, task: string, connectionSlug: string): Promise<() => void> {
  if (!broker) return () => {}
  const held = await proxyClaudeConnectionEnv(env, { sessionId: `${task}:${crypto.randomUUID()}`, connectionSlug })
  return () => held?.grant.revoke()
}

/**
 * Throws when a broker is set and `env` would start the Claude CLI with a provider credential: the last check before
 * the CLI starts, so no path (a session, a page, a connection test) puts a key in the agent process.
 */
export function assertNoClaudeProviderCredential(env: NodeJS.ProcessEnv, keyBroker: AgentKeyBroker | null = broker): void {
  if (!keyBroker) return
  for (const name of CLAUDE_CREDENTIAL_KEYS) {
    const value = env[name]
    if (value !== undefined && !isNoCredential(value)) {
      throw new KeyBrokerRefusal(`The cloud does not start Claude with a provider credential in its environment (${name}): its connection must go through the runner's key proxy.`)
    }
  }
}
