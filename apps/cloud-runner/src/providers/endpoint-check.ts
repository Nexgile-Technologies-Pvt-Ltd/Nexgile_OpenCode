/**
 * The runner's check of an AI provider address (RUN-11 step 4), before any request with it leaves the runner.
 *
 * 1. The text, with the shared `checkCloudEndpointUrl` that WEB-06 hides with (so the two never disagree):
 *    not a usable URL (a user name or password, a query or fragment, over 2,048 characters) → `cloud.ai.url.invalid`;
 *    a local or private address or name → "This address is not reachable from the cloud."; `http:` to a public host
 *    → `cloud.ai.url.notHttps`.
 * 2. The hosts the runner reaches without its egress gateway (the platform, JWKS and telemetry hosts and every
 *    `NO_PROXY` entry, `url-guard.ts`) → not reachable: those connections would skip the gateway's checks.
 * 3. The name's DNS answers: any local or private address (`169.254.169.254` included) → not reachable. A name that
 *    does not resolve here (or not within 3 s) is left to the gateway, which resolves names itself and refuses
 *    private answers on every connection (so a name whose answer changes later is still refused there).
 * 4. The workspace's network allow-list, as RUN-09's gateway reads it (its starting list, the provider hosts of
 *    `provider-hosts.json` and `NEXGILE_EGRESS_ALLOWED_DOMAINS`) → "Ask an organisation admin to allow <host> in
 *    Settings > Network access." For another port than 80 and 443, or an IP address, which no admin can allow, it says that.
 *
 * `devHosts` (`NEXGILE_DEV_ENDPOINT_HOSTS`, development and test only) are exact `host:port` entries of the local
 * stack's fake model: an address on one of them skips steps 1's address and scheme refusals and steps 2 to 4.
 */
import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { checkCloudEndpointUrl, cloudAddressClass, cloudEndpointHost, cloudEndpointPort } from '@nexgile/shared/config/cloud-endpoint-url'
import { DEV_HOST, DEV_SERVICE_PORTS, hostRefusal, readEgressRules, type AllowEntry, type HostRefusal } from '../egress-allow-list.ts'
import { directHostEntries, matchesHostEntry } from '../url-guard.ts'

export type EndpointRefusalReason = 'invalid' | 'not_https' | 'local_address' | 'private_address' | 'direct_host' | 'not_allowed'

export interface EndpointRefusal {
  /** The log and metric code. */
  reason: EndpointRefusalReason
  /** The key WEB-06 words it with (`cloud.ai.url.*`). */
  reasonKey: string
  /** What the channel answers. */
  message: string
  /** The address's host, for the log line (null for an address that is not a URL). */
  host: string | null
}

export const NOT_REACHABLE_MESSAGE = 'This address is not reachable from the cloud.'
export const INVALID_ADDRESS_MESSAGE = 'Enter an https:// address without a user name, password, query or fragment, at most 2,048 characters long.'
export const NOT_HTTPS_MESSAGE = 'Use an https:// address: in the cloud, keys are sent only over https.'
export const CLOSED_PORT_MESSAGE = 'The cloud reaches ports 80 and 443 only. Use an address without another port.'
export const IP_ADDRESS_MESSAGE = 'The cloud reaches host names only, not IP addresses. Use the name of the server.'
export const askAdminMessage = (host: string) => `Ask an organisation admin to allow ${host} in Settings > Network access.`

/** How long a name may take to resolve before it is left to the gateway. */
export const ENDPOINT_LOOKUP_TIMEOUT_MS = 3_000

export interface EndpointCheckOptions {
  /** `NEXGILE_DEV_ENDPOINT_HOSTS` (config.ts checked them): exact `host:port` entries of the local stack. */
  devHosts?: readonly string[]
  /** The workspace's allow-list. Default: the gateway's, from this process's environment. */
  allowList?: () => readonly AllowEntry[]
  /** Every address a name resolves to. Default: `dns.lookup` with `all: true`. */
  lookup?: (host: string) => Promise<string[]>
  /** `NO_PROXY`-style entries the runner reaches directly. Default: `directHostEntries()`. */
  directHosts?: () => readonly string[]
  lookupTimeoutMs?: number
}

const defaultLookup = async (host: string): Promise<string[]> => (await dnsLookup(host, { all: true, verbatim: true })).map(a => a.address)

let cachedAllowList: { key: string; entries: readonly AllowEntry[] } | null = null

/**
 * The allow-list RUN-09's gateway applies to this workspace's runner: its starting list, the provider hosts and
 * `NEXGILE_EGRESS_ALLOWED_DOMAINS`, and in development what the local stack's gateway adds for a source or a cloud
 * (`developmentSourceHosts` in platform-api: the fake OAuth MCP server and the made-up clouds when the list names the bare development host).
 * Empty when the variables do not parse (config.ts refuses to start then), so an address is never let through by a
 * list that could not be read.
 */
export function gatewayAllowList(env: Record<string, string | undefined> = process.env): readonly AllowEntry[] {
  const key = `${env.NEXGILE_ENV ?? ''}\u0000${env.NEXGILE_EGRESS_ALLOWED_DOMAINS ?? ''}`
  if (cachedAllowList?.key === key) return cachedAllowList.entries
  const { rules } = readEgressRules({ NEXGILE_ENV: env.NEXGILE_ENV, NEXGILE_EGRESS_ALLOWED_DOMAINS: env.NEXGILE_EGRESS_ALLOWED_DOMAINS }, 'gateway')
  const entries = [...(rules?.allow ?? [])]
  if (rules?.environment === 'development' && entries.some(entry => entry.name === DEV_HOST && entry.port === null)) {
    entries.push(...DEV_SERVICE_PORTS.map((port) => ({ text: `${DEV_HOST}:${port}`, name: DEV_HOST, wildcard: false, port })))
  }
  cachedAllowList = { key, entries }
  return cachedAllowList.entries
}

function refusal(reason: EndpointRefusalReason, host: string | null, why: HostRefusal = 'host'): EndpointRefusal {
  switch (reason) {
    case 'invalid':
      return { reason, reasonKey: 'cloud.ai.url.invalid', message: INVALID_ADDRESS_MESSAGE, host }
    case 'not_https':
      return { reason, reasonKey: 'cloud.ai.url.notHttps', message: NOT_HTTPS_MESSAGE, host }
    case 'local_address':
      return { reason, reasonKey: 'cloud.ai.url.localAddress', message: NOT_REACHABLE_MESSAGE, host }
    case 'private_address':
    case 'direct_host':
      return { reason, reasonKey: 'cloud.ai.url.privateAddress', message: NOT_REACHABLE_MESSAGE, host }
    case 'not_allowed':
      if (why === 'port') return { reason, reasonKey: 'cloud.ai.url.closedPort', message: CLOSED_PORT_MESSAGE, host }
      if (why === 'address') return { reason, reasonKey: 'cloud.ai.url.ipAddress', message: IP_ADDRESS_MESSAGE, host }
      return { reason, reasonKey: 'cloud.ai.url.notAllowed', message: askAdminMessage(host ?? ''), host }
  }
}

/** `host:port` of an address as `NEXGILE_DEV_ENDPOINT_HOSTS` writes it (IPv6 in brackets), or null. */
function allowKeyOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    const port = parsed.port || (parsed.protocol === 'https:' ? '443' : parsed.protocol === 'http:' ? '80' : '')
    return port ? `${parsed.hostname.toLowerCase()}:${port}` : null
  } catch {
    return null
  }
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), ms) })])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Why the runner may not use `url` as a provider address, or null when it may. */
export async function endpointRefusal(url: string, options: EndpointCheckOptions = {}): Promise<EndpointRefusal | null> {
  const devHosts = options.devHosts ?? []
  const text = checkCloudEndpointUrl(url, { allowHosts: devHosts })
  const host = cloudEndpointHost(url)
  // A port and an IP address are step 4's: the list of a deployment may name `host:port`
  if (!text.ok && text.reasonKey !== 'cloud.ai.url.closedPort' && text.reasonKey !== 'cloud.ai.url.ipAddress') {
    const reason: EndpointRefusalReason = text.reasonKey === 'cloud.ai.url.invalid' ? 'invalid'
      : text.reasonKey === 'cloud.ai.url.notHttps' ? 'not_https'
        : text.reasonKey === 'cloud.ai.url.localAddress' ? 'local_address' : 'private_address'
    return refusal(reason, host)
  }
  const key = allowKeyOf(url)
  if (key && devHosts.includes(key)) return null
  const port = cloudEndpointPort(url)
  if (!host || !port) return refusal('invalid', host)

  if ((options.directHosts ?? directHostEntries)().some(entry => matchesHostEntry(host, entry))) return refusal('direct_host', host)

  if (cloudAddressClass(host) === null) {
    let addresses: string[] = []
    try {
      const answer = await withTimeout((options.lookup ?? defaultLookup)(host), options.lookupTimeoutMs ?? ENDPOINT_LOOKUP_TIMEOUT_MS)
      addresses = answer === 'timeout' ? [] : answer
    } catch {
      addresses = []
    }
    if (addresses.some(address => cloudAddressClass(address) !== 'public')) return refusal('private_address', host)
  }

  const allow = (options.allowList ?? (() => gatewayAllowList()))()
  const why = isIP(host.replace(/^\[|\]$/g, '')) ? 'address' : hostRefusal(allow, host, port)
  return why ? refusal('not_allowed', host, why) : null
}
