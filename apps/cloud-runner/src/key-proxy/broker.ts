/**
 * RUN-20: the runner's key broker (`@nexgile/shared/agent/key-broker`): a grant on the key proxy for each session's
 * connection, with the hosts and paths its provider is called at, and the key read from the credential store for each
 * request. A connection whose credential the proxy cannot stand in for is refused: it is not used in the cloud.
 *
 * RUN-23: Amazon Bedrock's access keys stay in the runner too: the grant re-signs each request (`sigv4`), for the
 * connection's runtime endpoint (`bedrockRuntimeEndpoint`). Bedrock with an AWS profile or the machine's environment
 * has nothing on the runner to sign with and is still refused. Vertex AI with a pasted service account key: the runner
 * mints the access token (`token-sources.ts`, one per connection and key, checked when a session starts so a key
 * Google refuses fails the session with Google's reason) and the grant sends it as `Authorization: Bearer` to the
 * project's location on the region's host (`vertexEndpoint`). A key file on a computer or its gcloud sign-in is refused.
 * Microsoft Foundry: a grant on the resource's endpoint alone; its key is swapped like any other, and a pasted service
 * principal gets the access token the runner asks Microsoft Entra ID for (`entraClientCredentialsMint`, checked when a
 * session starts). The Entra ID sign-in of a computer is refused. Qwen Code: the runner reads the Qwen client's sign-in
 * file and refreshes its token (`qwenCodeSignInMint`, checked when a session starts); the grant sends it as
 * `Authorization: Bearer` to the connection's endpoint. The cloud's setup still offers no Qwen Code connection (there is
 * no such file there); this is what serves one once there is a way to bring the sign-in (#580). A subscription sign-in
 * (`sign-ins.ts`: Claude Pro or Max): the runner keeps and refreshes it, and the grant sends its current access token
 * as `Authorization: Bearer` to the provider's API alone, checked when a session starts. Whether the cloud offers the
 * sign-in is the sign-in policy's call: one it does not offer is refused here too, whatever the connection holds.
 *
 * A session's grants are revoked when it asks again for another connection (its token rotates with the connection),
 * when the agent process ends (the backends call `revoke()`), and with `revokeSession`.
 */
import { KeyBrokerRefusal, keyProxyUrlFor, temporaryConnection, type AgentKeyBroker, type AgentKeyGrant, type AgentKeyGrantRequest } from '@nexgile/shared/agent/key-broker'
import type { LlmConnection } from '@nexgile/shared/config'
import type { CloudSignInKind } from '@nexgile/shared/config/provider-availability'
import { foundryEndpointUrl, parseFoundryServicePrincipal, VERTEX_DEFAULT_REGION, vertexEndpoint } from '@nexgile/shared/config/provider-catalog'
import { bedrockRuntimeEndpoint } from '@nexgile/shared/config/provider-options'
import type { AwsCredentials, GrantCredential, KeyGrantTarget, KeyProxy } from './proxy.ts'
import { SIGNIN_NOT_OFFERED_MESSAGE } from '../providers/signin-policy.ts'
import { SIGN_IN_POLICY_KIND, signInEndpoint, signInKindOf, type KeptSignInKind, type SignInSource } from './sign-ins.ts'
import { NO_STAND_INS, withStandIns, type StandIns } from './stand-ins.ts'
import { cachedTokenSource, CredentialRefused, entraClientCredentialsMint, googleServiceAccountMint, keyDigest, parseGoogleServiceAccountKey, qwenCodeSignInMint, type MintedToken, type TokenSource } from './token-sources.ts'

export interface RunnerKeyBrokerOptions {
  proxy: KeyProxy
  connection: (slug: string) => LlmConnection | null
  /** The connection's key (its API key, or the bearer token of a `bearer_token` connection). */
  loadKey: (slug: string) => Promise<string | null>
  /** The provider refused the key of a connection: looks whether somebody has replaced it. */
  keyRefused?: (slug: string) => Promise<void>
  /** A Bedrock connection's AWS access keys and their region (RUN-23); without it such a connection is refused. */
  loadAwsCredentials?: (slug: string) => Promise<(AwsCredentials & { region?: string }) | null>
  /** The base URLs Pi calls a provider's models at (`@earendil-works/pi-ai` `getModels(provider)`). */
  piBaseUrls: (provider: string) => readonly string[]
  /** `host:port` entries reached over http (the local stack's model, `NEXGILE_DEV_ENDPOINT_HOSTS`; never in production). */
  httpHosts?: readonly string[]
  /**
   * A connection's pasted service account (RUN-23): Vertex AI's key, Foundry's service principal. Without it such a
   * connection is refused.
   */
  loadServiceAccount?: (slug: string) => Promise<string | null>
  /** The fetch the runner's own token requests use (tests). */
  fetch?: typeof fetch
  /** RUN-23 tests: provider hosts answered by local stand-ins (`NEXGILE_TEST_PROVIDER_STANDINS`). */
  standIns?: StandIns
  /**
   * Subscription sign-ins the runner keeps (RUN-23, `sign-ins.ts`): whether the cloud offers each (the sign-in policy),
   * and a connection's sign-in as a token source (null for a sign-in it cannot keep). Without it such a connection is
   * refused.
   */
  signIns?: {
    offered: (kind: CloudSignInKind) => boolean
    source: (slug: string, kind: KeptSignInKind) => SignInSource | null
  }
  /** Whether a connection without a key gets a grant as well: its requests are counted for budgets in money (CTL-1). */
  keyless?: () => boolean
}

const KEY_AUTH_TYPES = new Set(['api_key', 'api_key_with_endpoint', 'bearer_token'])

const BEDROCK = 'amazon-bedrock'

/** Qwen Code's sign-in file (PRV-01), whose token the runner reads and refreshes (RUN-23). */
const qwenSignInFile = (connection: LlmConnection): string | null =>
  connection.providerPreset === 'qwen-code' && connection.credentialsPath ? connection.credentialsPath : null

/** Why a connection's credential cannot go through the proxy, or null when it can. */
export function credentialRefusal(connection: LlmConnection): string | null {
  const name = connection.name || connection.slug
  // Vertex AI's access tokens are minted by the runner from a pasted service account key, never a file or a sign-in
  if (connection.vertex) {
    return connection.authType === 'service_account_file' ? null : `${name} uses a Google key file or the Google sign-in of the computer it runs on, which the cloud does not have`
  }
  // Foundry's key is swapped; a pasted service principal's access tokens are got by the runner
  if (connection.foundry) {
    if (connection.foundry.auth === 'service_principal' || connection.authType === 'api_key') return null
    return `${name} signs in to Microsoft Foundry with the Microsoft Entra ID sign-in of the computer it runs on, which the cloud does not have`
  }
  // Bedrock's access keys are signed with by the runner; an API key is swapped like any other
  if (connection.piAuthProvider === BEDROCK) {
    if (connection.authType === 'iam_credentials' || connection.authType === 'api_key') return null
    return `${name} uses the AWS profile or environment of the computer it runs on, which the cloud does not have`
  }
  if (connection.piAuthProvider === 'github-copilot' && !signInKindOf(connection)) return `${name} uses a GitHub Copilot token`
  if (connection.credentialsPath && !qwenSignInFile(connection)) return `${name} reads its token from another client's sign-in file`
  if (connection.authType === 'none') return null
  // A subscription sign-in the runner keeps and refreshes; whether the cloud offers it is decided at the grant
  if (signInKindOf(connection)) return null
  if (!KEY_AUTH_TYPES.has(connection.authType)) return `${name} uses a ${connection.authType.replace(/_/g, ' ')} sign-in`
  return null
}

/** The base path a URL's requests stay under: its path without a trailing slash, `/` for none. */
function basePath(url: URL): string {
  const path = url.pathname.replace(/\/+$/, '')
  return path || '/'
}

/** A URL as an endpoint (`https://host` and its base path, no trailing slash), or null for one that does not parse. */
function endpointOf(raw: string): string | null {
  try {
    const url = new URL(raw.trim())
    const path = basePath(url)
    return path === '/' ? url.origin : `${url.origin}${path}`
  } catch {
    return null
  }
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
export function grantTargets(urls: readonly (string | undefined)[], httpHosts: readonly string[] = [], standIns: StandIns = NO_STAND_INS): Map<string, KeyGrantTarget> {
  const collected = new Map<string, { origin: string; paths: Set<string> }>()
  const http = new Set(httpHosts.map(h => h.toLowerCase()))
  for (const raw of urls) addTarget(collected, raw, http)
  const out = new Map<string, KeyGrantTarget>()
  for (const [host, { origin, paths }] of collected) {
    const standIn = origin.startsWith('https:') ? standIns.get(host) : undefined
    out.set(host, { origin: standIn ?? origin, paths: paths.has('/') ? ['/'] : [...paths].sort() })
  }
  return out
}

const hostsOf = (urls: readonly (string | undefined)[]): string[] =>
  urls.flatMap(raw => {
    try {
      return raw ? [new URL(raw.trim()).host.toLowerCase()] : []
    } catch {
      return []
    }
  })

export function createRunnerKeyBroker(opts: RunnerKeyBrokerOptions): AgentKeyBroker & { revokeSession(sessionId: string): void } {
  /** Each session's grants, with the connection they are for. */
  const sessions = new Map<string, { slug: string; revokes: Set<() => void> }>()
  const mintFetch = withStandIns(opts.fetch ?? fetch, opts.standIns ?? NO_STAND_INS)
  /** Each connection's token source, for the credential it was made from (a new key or secret gets a new source). */
  const tokenSources = new Map<string, { digest: string; source: TokenSource }>()
  const tokenSource = (slug: string, json: string, mint: (json: string) => (refused?: string) => Promise<MintedToken>): TokenSource => {
    const digest = keyDigest(json)
    const had = tokenSources.get(slug)
    if (had?.digest === digest) return had.source
    const source = cachedTokenSource(mint(json))
    tokenSources.set(slug, { digest, source })
    return source
  }
  const googleMint = (json: string) => googleServiceAccountMint(parseGoogleServiceAccountKey(json), { fetch: mintFetch })
  const entraMint = (json: string) => {
    const parsed = parseFoundryServicePrincipal(json)
    if ('error' in parsed) throw new CredentialRefused(`The connection's service principal cannot be used: ${parsed.error}`)
    return entraClientCredentialsMint(parsed.principal, { fetch: mintFetch })
  }
  /**
   * A `bearer` credential minted from the connection's pasted service account, checked now: a credential the provider
   * refuses fails the session with its reason; the provider not reachable now leaves it to each request.
   */
  const mintedCredential = async (slug: string, name: string, what: string, mint: (json: string) => (refused?: string) => Promise<MintedToken>): Promise<GrantCredential> => {
    const load = opts.loadServiceAccount
    if (!load) throw new KeyBrokerRefusal(`${name} uses a ${what}, which this runner cannot read.`)
    const json = await load(slug)
    if (!json) throw new KeyBrokerRefusal(`${name} has no ${what} saved: paste it in the connection.`)
    try {
      await tokenSource(slug, json, mint).token()
    } catch (error) {
      if (error instanceof CredentialRefused) throw new KeyBrokerRefusal(error.message)
    }
    return {
      kind: 'bearer',
      load: async () => {
        const current = await load(slug)
        return current ? tokenSource(slug, current, mint).token() : null
      },
      rejected: token => tokenSources.get(slug)?.source.invalidate(token),
    }
  }

  /**
   * Qwen Code's sign-in, read from its file by the runner (one source per connection and file), checked now: a sign-in
   * Qwen refuses fails the session with Qwen's reason; Qwen not reachable now leaves it to each request.
   */
  const qwenCredential = async (slug: string, file: string): Promise<GrantCredential> => {
    const mint = () => qwenCodeSignInMint(file, { fetch: mintFetch })
    try {
      await tokenSource(slug, `qwen-code:${file}`, mint).token()
    } catch (error) {
      if (error instanceof CredentialRefused) throw new KeyBrokerRefusal(error.message)
    }
    return {
      kind: 'bearer',
      load: () => tokenSource(slug, `qwen-code:${file}`, mint).token(),
      rejected: token => tokenSources.get(slug)?.source.invalidate(token),
    }
  }

  /**
   * A subscription sign-in the runner keeps (one source per connection), checked now: a sign-in the provider refuses
   * fails the session with the reason; the provider not reachable now leaves it to each request. With the endpoint
   * its access token goes to (a Copilot sign-in's names it: the current token, else the one saved).
   */
  const signInGrant = async (slug: string, name: string, kind: KeptSignInKind): Promise<{ credential: GrantCredential; endpoint: string }> => {
    const signIns = opts.signIns
    if (!signIns) throw new KeyBrokerRefusal(`${name} uses a sign-in this runner cannot keep.`)
    if (!signIns.offered(SIGN_IN_POLICY_KIND[kind])) throw new KeyBrokerRefusal(SIGNIN_NOT_OFFERED_MESSAGE)
    const source = signIns.source(slug, kind)
    if (!source) throw new KeyBrokerRefusal(`${name} uses a sign-in this runner cannot keep.`)
    let current: string | null = null
    try {
      current = await source.token()
    } catch (error) {
      if (error instanceof CredentialRefused) throw new KeyBrokerRefusal(error.message)
    }
    const endpoint = signInEndpoint(kind, current ?? await source.saved())
    if (!endpoint) throw new KeyBrokerRefusal(`${name}'s sign-in names no address of its provider's: sign in again.`)
    return { credential: { kind: 'bearer', load: () => source.token(), rejected: token => source.invalidate(token) }, endpoint }
  }

  const revokeSession = (sessionId: string) => {
    const entry = sessions.get(sessionId)
    if (!entry) return
    for (const revoke of entry.revokes) revoke()
    sessions.delete(sessionId)
    opts.proxy.revokeSession(sessionId)
  }

  return {
    revokeSession,
    keyless: () => opts.keyless?.() ?? false,
    async grant(req: AgentKeyGrantRequest): Promise<AgentKeyGrant | null> {
      // A saved connection, or the unsaved one a connection test runs with
      const connection = opts.connection(req.connectionSlug) ?? temporaryConnection(req.connectionSlug)
      if (!connection) throw new KeyBrokerRefusal(`The AI connection ${req.connectionSlug} does not exist any more.`)
      const refusal = credentialRefusal(connection)
      if (refusal) {
        throw new KeyBrokerRefusal(`${refusal}, so the cloud cannot keep its credential out of the agent: use an API key connection in the cloud.`)
      }
      const qwenFile = qwenSignInFile(connection)
      const signIn = signInKindOf(connection)
      // Keyless, unless its token is a sign-in the runner keeps (Qwen Code's connections have no stored key)
      const isKeyless = connection.authType === 'none' && !qwenFile
      if (isKeyless && !opts.keyless?.()) return null
      const slug = req.connectionSlug
      let credential: GrantCredential = isKeyless ? { kind: 'none' } : { kind: 'key', load: () => opts.loadKey(slug), refused: async () => opts.keyRefused?.(slug) }
      let urls: (string | undefined)[]
      if (connection.vertex) {
        // The project's location on the region's host; the runner's access token in place of the agent's token
        const name = connection.name || connection.slug
        const endpoint = vertexEndpoint(connection.vertex.projectId, connection.vertex.region || VERTEX_DEFAULT_REGION)
        if (!endpoint) throw new KeyBrokerRefusal(`${name} names a Google Cloud project or region Vertex AI does not have.`)
        // A key Google refuses (deleted, disabled) fails the session now, with Google's reason
        credential = await mintedCredential(slug, name, 'Vertex AI service account key', googleMint)
        urls = [endpoint.locationBase]
      } else if (connection.foundry) {
        // The resource's endpoint alone; a service principal's access token in place of the agent's token
        const name = connection.name || connection.slug
        const upstream = foundryEndpointUrl(connection.foundry)
        if (!upstream) throw new KeyBrokerRefusal(`${name} names no Microsoft Foundry resource or endpoint.`)
        if (connection.foundry.auth === 'service_principal') {
          // A secret Entra ID refuses (expired, deleted) fails the session now, with Entra ID's reason
          credential = await mintedCredential(slug, name, 'Microsoft Foundry service principal', entraMint)
        }
        urls = [upstream]
      } else if (qwenFile) {
        // The endpoint the sign-in is for (the file's `resource_url`, saved as the connection's base URL) alone
        credential = await qwenCredential(slug, qwenFile)
        urls = [req.baseUrl, connection.baseUrl]
      } else if (signIn) {
        // The provider's API alone: a subscription's access token goes nowhere else, whatever address the agent was given
        const name = connection.name || connection.slug
        const refuseOther = (endpoint: string) => {
          if (req.baseUrl && endpointOf(req.baseUrl) !== endpoint) {
            throw new KeyBrokerRefusal(`${name} sends its sign-in to ${endpoint} only, not to the address the connection names.`)
          }
        }
        // A fixed endpoint is checked before the provider is asked; a Copilot sign-in's comes with its token
        const fixed = signIn === 'copilot' ? null : signInEndpoint(signIn, null)
        if (fixed) refuseOther(fixed)
        const granted = await signInGrant(slug, name, signIn)
        if (!fixed) refuseOther(granted.endpoint)
        credential = granted.credential
        urls = [granted.endpoint]
      } else if (connection.piAuthProvider === BEDROCK && req.backend === 'pi') {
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
      // Without a key nothing is lost on a line that others can read: the organisation's own server may speak http
      const targets = grantTargets(urls, [...(opts.httpHosts ?? []), ...(isKeyless ? hostsOf(urls) : [])], opts.standIns)
      // A connection without a key works also where its address is one that the proxy does not know
      if (targets.size === 0 && isKeyless) return null
      if (targets.size === 0) throw new KeyBrokerRefusal(`The cloud does not know which address ${connection.name || connection.slug} calls, so its key cannot be used.`)

      // The token rotates with the connection: a session asking for another one loses the grants it had
      const previous = sessions.get(req.sessionId)
      if (previous && previous.slug !== req.connectionSlug) revokeSession(req.sessionId)
      const grant = opts.proxy.grant({
        sessionId: req.sessionId,
        connectionSlug: slug,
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
        refusal: () => grant.refusal(),
        heldBack: () => grant.heldBack(),
        revoke,
      }
    },
  }
}
