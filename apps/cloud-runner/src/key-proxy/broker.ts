/**
 * RUN-20: the runner's key broker (`@nexgile/shared/agent/key-broker`): a grant on the key proxy for each session's
 * connection, with the hosts and paths its provider is called at, and the key read from the credential store for each
 * request. A connection whose credential the proxy cannot stand in for is refused: it is not used in the cloud.
 *
 * RUN-23: Amazon Bedrock's access keys stay in the runner too: the grant re-signs each request (`sigv4`), for the
 * connection's runtime endpoint (`bedrockRuntimeEndpoint`). Bedrock with an AWS profile or the machine's environment
 * has nothing on the runner to sign with and is still refused.
 *
 * A session's grants are revoked when it asks again for another connection (its token rotates with the connection),
 * when the agent process ends (the backends call `revoke()`), and with `revokeSession`.
 */
import { KeyBrokerRefusal, keyProxyUrlFor, temporaryConnection, type AgentKeyBroker, type AgentKeyGrant, type AgentKeyGrantRequest } from '@nexgile/shared/agent/key-broker'
import type { LlmConnection } from '@nexgile/shared/config'
import { bedrockRuntimeEndpoint } from '@nexgile/shared/config/provider-options'
import type { AwsCredentials, GrantCredential, KeyGrantTarget, KeyProxy } from './proxy.ts'

export interface RunnerKeyBrokerOptions {
  proxy: KeyProxy
  connection: (slug: string) => LlmConnection | null
  /** The connection's key (its API key, or the bearer token of a `bearer_token` connection). */
  loadKey: (slug: string) => Promise<string | null>
  /** A Bedrock connection's AWS access keys and their region (RUN-23); without it such a connection is refused. */
  loadAwsCredentials?: (slug: string) => Promise<(AwsCredentials & { region?: string }) | null>
  /** The base URLs Pi calls a provider's models at (`@earendil-works/pi-ai` `getModels(provider)`). */
  piBaseUrls: (provider: string) => readonly string[]
  /** `host:port` entries reached over http (the local stack's model, `NEXGILE_DEV_ENDPOINT_HOSTS`; never in production). */
  httpHosts?: readonly string[]
}

const KEY_AUTH_TYPES = new Set(['api_key', 'api_key_with_endpoint', 'bearer_token'])

const BEDROCK = 'amazon-bedrock'

/** Why a connection's credential cannot go through the proxy, or null when it can. */
export function credentialRefusal(connection: LlmConnection): string | null {
  const name = connection.name || connection.slug
  if (connection.vertex) return `${name} uses Vertex AI, whose service account signs its own requests`
  if (connection.foundry && connection.authType !== 'api_key') return `${name} signs in to Microsoft Foundry with Entra ID`
  // Bedrock's access keys are signed with by the runner; an API key is swapped like any other
  if (connection.piAuthProvider === BEDROCK) {
    if (connection.authType === 'iam_credentials' || connection.authType === 'api_key') return null
    return `${name} uses the AWS profile or environment of the computer it runs on, which the cloud does not have`
  }
  if (connection.piAuthProvider === 'github-copilot') return `${name} uses a GitHub Copilot sign-in`
  if (connection.credentialsPath) return `${name} reads its token from another client's sign-in file`
  if (connection.authType === 'none') return null
  if (!KEY_AUTH_TYPES.has(connection.authType)) return `${name} uses a ${connection.authType.replace(/_/g, ' ')} sign-in`
  return null
}

/** The base path a URL's requests stay under: its path without a trailing slash, `/` for none. */
function basePath(url: URL): string {
  const path = url.pathname.replace(/\/+$/, '')
  return path || '/'
}

/** Adds `raw`'s host to `targets` (https, or http for a listed local host); templated URLs (`{location}`) are skipped. */
function addTarget(targets: Map<string, { origin: string; paths: Set<string> }>, raw: string | undefined, httpHosts: ReadonlySet<string>): void {
  if (!raw || /[{}]/.test(raw)) return
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return
  }
  if (url.username || url.password || url.search || url.hash) return
  const host = url.host.toLowerCase()
  if (url.protocol === 'http:' && !httpHosts.has(host)) return
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return
  const target = targets.get(host) ?? { origin: `${url.protocol}//${host}`, paths: new Set<string>() }
  target.paths.add(basePath(url))
  targets.set(host, target)
}

/** The hosts and paths a grant reaches. A `/` prefix covers the host's every path. */
export function grantTargets(urls: readonly (string | undefined)[], httpHosts: readonly string[] = []): Map<string, KeyGrantTarget> {
  const collected = new Map<string, { origin: string; paths: Set<string> }>()
  const http = new Set(httpHosts.map(h => h.toLowerCase()))
  for (const raw of urls) addTarget(collected, raw, http)
  const out = new Map<string, KeyGrantTarget>()
  for (const [host, { origin, paths }] of collected) out.set(host, { origin, paths: paths.has('/') ? ['/'] : [...paths].sort() })
  return out
}

export function createRunnerKeyBroker(opts: RunnerKeyBrokerOptions): AgentKeyBroker & { revokeSession(sessionId: string): void } {
  /** Each session's grants, with the connection they are for. */
  const sessions = new Map<string, { slug: string; revokes: Set<() => void> }>()

  const revokeSession = (sessionId: string) => {
    const entry = sessions.get(sessionId)
    if (!entry) return
    for (const revoke of entry.revokes) revoke()
    sessions.delete(sessionId)
    opts.proxy.revokeSession(sessionId)
  }

  return {
    revokeSession,
    async grant(req: AgentKeyGrantRequest): Promise<AgentKeyGrant | null> {
      // A saved connection, or the unsaved one a connection test runs with
      const connection = opts.connection(req.connectionSlug) ?? temporaryConnection(req.connectionSlug)
      if (!connection) throw new KeyBrokerRefusal(`The AI connection ${req.connectionSlug} does not exist any more.`)
      const refusal = credentialRefusal(connection)
      if (refusal) {
        throw new KeyBrokerRefusal(`${refusal}, so the cloud cannot keep its credential out of the agent: use an API key connection in the cloud.`)
      }
      if (connection.authType === 'none') return null
      const slug = req.connectionSlug
      let credential: GrantCredential = { kind: 'key', load: () => opts.loadKey(slug) }
      let urls: (string | undefined)[]
      if (connection.piAuthProvider === BEDROCK && req.backend === 'pi') {
        // Its runtime endpoint alone (the region's, or its VPC endpoint), in the region its access keys are for
        let keyRegion: string | undefined
        if (connection.authType === 'iam_credentials') {
          const loadAws = opts.loadAwsCredentials
          if (!loadAws) throw new KeyBrokerRefusal(`${connection.name || connection.slug} uses Amazon Bedrock access keys, which this runner cannot read.`)
          const keys = await loadAws(slug)
          if (!keys) throw new KeyBrokerRefusal(`${connection.name || connection.slug} has no AWS access keys saved.`)
          keyRegion = keys.region
          const endpoint = bedrockRuntimeEndpoint(connection.providerOptions?.bedrock, keyRegion)
          credential = {
            kind: 'sigv4',
            service: 'bedrock',
            region: endpoint.region,
            load: async () => {
              const current = await loadAws(slug)
              return current ? { accessKeyId: current.accessKeyId, secretAccessKey: current.secretAccessKey, ...(current.sessionToken ? { sessionToken: current.sessionToken } : {}) } : null
            },
          }
        }
        urls = [bedrockRuntimeEndpoint(connection.providerOptions?.bedrock, keyRegion).url]
      } else {
        // A custom endpoint's key goes to that endpoint only, never to the hosts of the provider its API looks like
        const customEndpoint = !!connection.customEndpoint || connection.providerType === 'pi_compat'
        urls = req.backend === 'claude'
          ? [req.baseUrl || 'https://api.anthropic.com']
          : [...(req.piProvider && !customEndpoint ? opts.piBaseUrls(req.piProvider) : []), req.baseUrl, connection.baseUrl]
      }
      const targets = grantTargets(urls, opts.httpHosts)
      if (targets.size === 0) throw new KeyBrokerRefusal(`The cloud does not know which address ${connection.name || connection.slug} calls, so its key cannot be used.`)

      // The token rotates with the connection: a session asking for another one loses the grants it had
      const previous = sessions.get(req.sessionId)
      if (previous && previous.slug !== req.connectionSlug) revokeSession(req.sessionId)
      const grant = opts.proxy.grant({
        sessionId: req.sessionId,
        targets,
        credential,
        ...(req.pid ? { pid: req.pid } : {}),
      })
      const entry = sessions.get(req.sessionId) ?? { slug, revokes: new Set<() => void>() }
      sessions.set(req.sessionId, entry)
      const hosts = new Set(grant.hosts)
      let revoked = false
      const revoke = () => {
        if (revoked) return
        revoked = true
        grant.revoke()
        entry.revokes.delete(revoke)
        if (entry.revokes.size === 0 && sessions.get(req.sessionId) === entry) sessions.delete(req.sessionId)
      }
      entry.revokes.add(revoke)
      return {
        token: grant.token,
        proxyUrl: grant.baseUrl,
        hosts: [...grant.hosts],
        proxied: url => keyProxyUrlFor(url, grant.baseUrl, hosts),
        revoke,
      }
    },
  }
}
