/**
 * The desktop app's Nexgile Cloud account (HND-03, issue #435, step 3): one sign-in of this computer to a cloud
 * address, separate from the licensing account (`account/account-service.ts`) and from each workspace's
 * `nexgile-specs` source.
 *
 * - **Sign in** runs the loopback flow with PKCE and the first-party client `nexgile-desktop-cloud`, asking for the
 *   resources `<address>/api`, `<address>/mcp` and `<address>/gateway` (HND-05) together, with `specs:read`,
 *   `specs:write`, `workspaces:connect`, `skills:read` and `skills:write` (SAG-03), so the person sees HND-06's
 *   consent page once; the
 *   source's own sign-in that follows is covered by the same grant and gets no page. The callback answer must carry
 *   this sign-in's `state` (constant time) and the discovered issuer as `iss` (RFC 9207); anything else ends the
 *   sign-in `cancelled` with "The sign-in answer did not match. Try again." and exchanges no code. The callback server
 *   closes after one answer or the 5-minute timeout.
 * - **Sign in with a code** (CLI-1, RFC 8628): for a computer without a browser. The person types a code at `<address>/oauth/device` on any
 *   computer; until they answer, this one asks every few seconds. It ends in the same account as the sign-in in the browser. A sign-in to another
 *   address ends only once the new one is there.
 * - **Tokens**: one refresh token (its own family) and the `/api` access token in the encrypted credential store
 *   (type `nexgile_cloud`); the `/mcp` access token only in memory. Refreshes run one at a time (the refresh token
 *   rotates). `getApiToken(address)` gives a token for `@nexgile/platform-client` calls (SAG-03);
 *   `getGatewayToken(address)` one for the runner gateway with its expiry (HND-05: the routed client asks on every
 *   connect, and opens the next connection a minute before it ends); `getProfile(address)` calls HND-01's `whoami`
 *   with a `/mcp` token from the same family, cached 10 minutes. `listWorkspaces(address)` lists, per organisation of
 *   the profile, the cloud workspaces the person may open (`workspaces.list` with the `/api` token).
 * - **Signed in before HND-05**: the grant lacks `/gateway` and `workspaces:connect`, so the first `getGatewayToken` or
 *   `listWorkspaces` marks the account Needs sign-in once (`gateway` in cloud-account.json says the grant has them).
 *   **Signed in before SAG-03** likewise lacks `skills:read` and `skills:write`: the first `getSkillsToken` (the
 *   Skills Library's sync, `cloud-library-skills.ts`) marks it Needs sign-in once (`skills` says the sign-in asked).
 *   **Threads (CLI-2)** and **questions to the company map (USE-2)** are asked for where the cloud offers them (`discoverCloudParts`). A sign-in from
 *   before stays as it is and only lacks them (`hasThreads`, `hasMap`): the next sign-in with a code asks the person once more, and gives back the
 *   older one when it is there.
 * - **Sign out** revokes its family (RFC 7009) and, through `onSignOut`, every workspace's `nexgile-specs` source
 *   family, then deletes its credential. `<CONFIG_DIR>/cloud-account.json` keeps the address and the last profile (no
 *   secrets) so Settings shows them offline.
 *
 * Logs (`[cloud-account]`) name the address, steps and HTTP statuses, never a token.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { dirname, join } from 'node:path'
import type { StoredCredential } from '@nexgile/shared/credentials'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { cloudApiResource, cloudGatewayResource, cloudMcpResource, NEXGILE_DESKTOP_CLOUD_CLIENT_ID } from '@nexgile/shared/cloud/config'
import type { CloudCodeSignIn, CloudProfile, CloudTunnel, CloudTunnelTarget, CloudWorkspaceItem, CloudWorkspaceList, CloudWorkspaceOrganisation } from '@nexgile/shared/cloud/types'
import type { Workspace as PlatformWorkspace } from '@nexgile/platform-client'
import {
  askForCloudDeviceTokens,
  buildCloudAuthorizationUrl,
  checkCloudCallback,
  cloudPartsIn,
  CloudOAuthError,
  discoverCloud,
  discoverCloudParts,
  exchangeCloudCode,
  refreshCloudToken,
  requestCloudDeviceCode,
  revokeCloudToken,
  type CloudAuthorizationServer,
  type CloudDeviceCode,
  type CloudPart,
  type CloudTokenResponse,
} from './cloud-oauth'

/** How long the browser has to come back. */
export const CLOUD_SIGN_IN_TIMEOUT_MS = 5 * 60_000
/** `getProfile` answers from its cache this long. */
export const CLOUD_PROFILE_TTL_MS = 10 * 60_000
/** A token with less than this left is renewed first. */
const EXPIRY_MARGIN_MS = 60_000
/**
 * A gateway token is handed out only with at least this long to live: the routed client opens its next connection 60 s
 * before the token's end, so the token it gets then must be a fresh one, not the one ending (HND-05).
 */
export const GATEWAY_TOKEN_MIN_VALIDITY_MS = 5 * 60_000
/** Workspaces read per organisation for the Add workspace step (one page of `workspaces.list`). */
export const CLOUD_WORKSPACES_PAGE = 100
/** So many pages of an organisation are read at most. */
const CLOUD_WORKSPACES_PAGES = 20

/** The message a refused callback answer (wrong state or issuer) ends the sign-in with. */
export const CLOUD_SIGN_IN_MISMATCH = 'The sign-in answer did not match. Try again.'

export type { CloudProfile }

export type CloudSignInResult =
  | { state: 'signed_in' }
  | { state: 'cancelled'; message?: string }
  | { state: 'unreachable'; message: string }

export interface CloudAccountStatus {
  /** The address this computer is signed in to, or null. */
  address: string | null
  signedIn: boolean
  /** The family was refused (revoked on the Connected apps page, expired): sign in again. */
  needsSignIn: boolean
  signInPending: boolean
  /** The last profile read, for Settings while offline. */
  profile?: CloudProfile
}

export interface CloudCredentialStore {
  get(): Promise<StoredCredential | null>
  set(credential: StoredCredential): Promise<void>
  delete(): Promise<void>
}

export interface CloudCallbackServer {
  url: string
  promise: Promise<{ query: Record<string, string> }>
  /** The state of the sign-in whose answer is awaited; anything else that arrives is not taken */
  expectState(state: string): void
  close(): void | Promise<void>
}

export interface CloudAccountOptions {
  configDir?: () => string
  credentials?: CloudCredentialStore
  fetch?: typeof fetch
  openUrl?: (url: string) => Promise<void>
  createCallbackServer?: () => Promise<CloudCallbackServer>
  /**
   * Calls `whoami` on `<address>/mcp` with a `/mcp` access token (default: an MCP client over HTTP). Throws
   * `CloudTokenRefusedError` when the cloud answers 401.
   */
  whoami?: (address: string, accessToken: string) => Promise<CloudProfile>
  /** Signing out of the account: revoke and remove every workspace's `nexgile-specs` source of `address`. */
  onSignOut?: (address: string) => Promise<void>
  /** The account's state changed: signed in, signed out, or its sign-in was refused (Settings and Work items reload). */
  onChanged?: () => void
  now?: () => number
  signInTimeoutMs?: number
  /** Tests: how long a second of the server's interval is */
  codeSecondMs?: number
  /** How this program names itself where a person allows it (default: its own name and version) */
  userAgent?: string
  log?: { info(message: string): void; warn(message: string): void }
}

interface SavedCloudAccount {
  version: 1
  address: string
  issuer: string
  signedInAt: string
  needsSignIn?: boolean
  /** The grant has `/gateway` and `workspaces:connect` (signed in since HND-05). */
  gateway?: boolean
  /** The sign-in asked for `skills:read` and `skills:write` (signed in since SAG-03). */
  skills?: boolean
  /** The sign-in asked for the scopes of threads (CLI-2). */
  threads?: boolean
  /**
   * It may ask the company map (USE-2). False: the sign-in asked for that and did not get it, because no organisation of the person had the map then.
   * Undefined: nobody asked yet, or a question to the map was tried since, so that the next sign-in asks again.
   */
  map?: boolean
  profile?: CloudProfile
  profileAt?: number
}

/** Thrown by `getApiToken` / `getProfile` when the account cannot give a token (none, or the family was refused). */
export class CloudNotSignedInError extends Error {
  constructor(message = 'Sign in to Nexgile Cloud first.') {
    super(message)
    this.name = 'CloudNotSignedInError'
  }
}

/**
 * The cloud answered 401 to an access token it gave: the grant was revoked (the web app's Connected apps page) or the
 * token is no longer valid. The token is renewed once; a refused renewal means the account needs a sign-in.
 */
export class CloudTokenRefusedError extends Error {
  constructor() {
    super('Nexgile Cloud refused the sign-in (HTTP 401).')
    this.name = 'CloudTokenRefusedError'
  }
}

/** A failure to reach the cloud (as opposed to an answer from it). */
export function isCloudUnreachable(error: unknown): boolean {
  return !(error instanceof CloudOAuthError) && !(error instanceof CloudNotSignedInError)
}

/** The cloud cannot answer now, or what stands before it says so: the sign-in is not in question, and the next try may go through. */
export function isCloudAway(error: unknown): boolean {
  return isCloudUnreachable(error) || (error instanceof CloudOAuthError && error.status !== undefined && (error.status >= 500 || error.status === 429))
}

function defaultCredentialStore(): CloudCredentialStore {
  const id = { type: 'nexgile_cloud' as const }
  const manager = async () => (await import('@nexgile/shared/credentials')).getCredentialManager()
  return {
    get: async () => (await manager()).get(id),
    set: async credential => { await (await manager()).set(id, credential) },
    delete: async () => { await (await manager()).delete(id) },
  }
}

async function defaultCallbackServer(): Promise<CloudCallbackServer> {
  const { createCallbackServer } = await import('@nexgile/shared/auth')
  return createCallbackServer({ appType: 'electron', callbackPaths: ['/callback'] })
}

/** `whoami` over the Specs MCP endpoint, parsed with HND-01's schema; a field of a newer cloud is left out. */
export async function defaultWhoami(address: string, accessToken: string): Promise<CloudProfile> {
  const [{ CraftMcpClient }, { SPECS_MCP_TOOLS }, { parseAnswer }] = await Promise.all([
    import('@nexgile/shared/mcp'),
    import('@nexgile/platform-client/mcp-tools'),
    import('@nexgile/platform-client/newer-answers'),
  ])
  // The SDK words a refused token its own way: the status is read where the answer arrives
  let refused = false
  const watch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const res = await fetch(input, init)
    if (res.status === 401) refused = true
    return res
  }) as typeof fetch
  const client = new CraftMcpClient({ transport: 'http', url: cloudMcpResource(address), headers: { Authorization: `Bearer ${accessToken}` }, fetch: watch }, { logSource: 'nexgile-cloud', serverName: 'Nexgile Cloud' })
  try {
    const result = await client.callTool('whoami', {}, { timeoutMs: 15_000 }) as { structuredContent?: unknown; isError?: boolean }
    if (result.isError) throw new CloudOAuthError('Nexgile Cloud refused to say who is signed in')
    const parsed = parseAnswer(SPECS_MCP_TOOLS.whoami.output, result.structuredContent)
    if (!parsed.success) throw parsed.error
    const { user, organisations } = parsed.data
    return { email: user.email, name: user.name, organisations: organisations.map(o => ({ id: o.id, slug: o.slug, name: o.name })) }
  } catch (error) {
    if (refused) throw new CloudTokenRefusedError()
    throw error
  } finally {
    await client.close().catch(() => {})
  }
}

class SignInCancelled extends Error {
  constructor(message?: string) {
    super(message ?? 'Sign-in cancelled')
  }
}

export class NexgileCloudAccount {
  private readonly opts: CloudAccountOptions
  private saved: SavedCloudAccount | null | undefined
  private metadata: { address: string; doc: CloudAuthorizationServer } | null = null
  /** Access tokens by resource, in memory (the `/api` one is also in the credential). */
  private readonly tokens = new Map<string, { token: string; expiresAt: number }>()
  /** One refresh at a time: each waits for the one before (the refresh token rotates). */
  private refreshChain: Promise<unknown> = Promise.resolve()
  /** An access token that the cloud refused (`forgetApiToken`) */
  private refused: string | null = null
  private pending: { cancel: () => void } | null = null
  private _credentials: CloudCredentialStore | undefined
  /** The sign-in with a code that is on its way, or how the last one ended */
  private code: { now: CloudCodeSignIn; done: Promise<void> } | null = null

  constructor(options: CloudAccountOptions = {}) {
    this.opts = options
  }

  private get credentials(): CloudCredentialStore {
    return this.opts.credentials ?? (this._credentials ??= defaultCredentialStore())
  }

  /** Every request says which program asks: the person reads it where they allow it, and later under Connected apps. */
  private readonly fetchFn = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const headers = new Headers(init?.headers)
    if (!headers.has('user-agent')) headers.set('user-agent', this.opts.userAgent ?? `nexgile (${process.platform})`)
    return (this.opts.fetch ?? fetch)(input, { ...init, headers })
  }) as typeof fetch

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  private filePath(): string {
    return join(this.opts.configDir ? this.opts.configDir() : CONFIG_DIR, 'cloud-account.json')
  }

  private readSaved(): SavedCloudAccount | null {
    if (this.saved !== undefined) return this.saved
    try {
      const path = this.filePath()
      const data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) as SavedCloudAccount : null
      this.saved = data?.version === 1 && typeof data.address === 'string' ? data : null
    } catch {
      this.saved = null
    }
    return this.saved
  }

  private writeSaved(next: SavedCloudAccount | null): void {
    this.saved = next
    const path = this.filePath()
    if (!next) {
      rmSync(path, { force: true })
      return
    }
    mkdirSync(dirname(path), { recursive: true })
    saveFileSync(path, JSON.stringify(next, null, 2), 0o600)
  }

  status(): CloudAccountStatus {
    const saved = this.readSaved()
    return {
      address: saved?.address ?? null,
      signedIn: !!saved && !saved.needsSignIn,
      needsSignIn: !!saved?.needsSignIn,
      signInPending: !!this.pending,
      ...(saved?.profile ? { profile: saved.profile } : {}),
    }
  }

  /** Signed in to `address` with a family the server still takes (as far as this computer knows). */
  isSignedInTo(address: string): boolean {
    const saved = this.readSaved()
    return !!saved && saved.address === address && !saved.needsSignIn
  }

  private async discovery(address: string): Promise<CloudAuthorizationServer> {
    if (this.metadata?.address === address) return this.metadata.doc
    const doc = await discoverCloud(address, this.fetchFn)
    this.metadata = { address, doc }
    return doc
  }

  private log(level: 'info' | 'warn', message: string): void {
    this.opts.log?.[level](`[cloud-account] ${message}`)
  }

  // ---------------------------------------------------------------- sign in

  /**
   * Signs this computer in to `address`. Already signed in there: nothing to do. Signed in to another address: that
   * sign-in ends first. `again`: once more, for what the cloud offers now and the sign-in of before did not ask for (USE-2). That one ends only when the new one is there.
   */
  async signIn(address: string, { again = false }: { again?: boolean } = {}): Promise<CloudSignInResult> {
    if (!again && this.isSignedInTo(address)) return { state: 'signed_in' }
    const current = this.readSaved()
    if (current && current.address !== address) await this.signOut()
    this.pending?.cancel()
    let cancel!: (message?: string) => void
    const cancelled = new Promise<never>((_, reject) => { cancel = (message?: string) => reject(new SignInCancelled(message)) })
    cancelled.catch(() => {})
    const mine = { cancel }
    this.pending = mine

    let callback: CloudCallbackServer | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const metadata = await this.discovery(address)
      const parts = await this.offered(address)
      const { generatePKCE, generateState } = await import('@nexgile/shared/auth')
      callback = await (this.opts.createCallbackServer ?? defaultCallbackServer)()
      const redirectUri = `${callback.url}/callback`
      const pkce = generatePKCE()
      const state = generateState()
      callback.expectState(state)
      const open = this.opts.openUrl ?? (async (url: string) => (await import('@nexgile/shared/utils')).openUrl(url))
      this.log('info', `sign-in to ${address} opened in the browser`)
      await open(buildCloudAuthorizationUrl({ metadata, address, redirectUri, state, codeChallenge: pkce.codeChallenge, parts }))
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new SignInCancelled('The sign-in timed out. Try again.')), this.opts.signInTimeoutMs ?? CLOUD_SIGN_IN_TIMEOUT_MS)
      })
      const { query } = await Promise.race([callback.promise, cancelled, timedOut])
      const checked = checkCloudCallback(query, { state, issuer: metadata.issuer, issRequired: metadata.authorization_response_iss_parameter_supported === true })
      if (!checked.ok) {
        this.log('warn', `sign-in answer refused: ${checked.problem}`)
        if (checked.problem === 'state' || checked.problem === 'issuer') throw new SignInCancelled(CLOUD_SIGN_IN_MISMATCH)
        if (checked.problem === 'denied') throw new SignInCancelled()
        throw new CloudOAuthError(checked.detail ? `Sign-in failed: ${checked.detail}` : 'Nexgile Cloud sent no sign-in code.')
      }
      const tokens = await Promise.race([
        exchangeCloudCode({ metadata, address, code: checked.code, redirectUri, codeVerifier: pkce.codeVerifier }, this.fetchFn),
        cancelled,
      ])
      if (this.pending !== mine) throw new SignInCancelled()
      if (!tokens.refresh_token) throw new CloudOAuthError('Nexgile Cloud sent no refresh token.')
      await this.takeOver(address, metadata, parts, tokens)
      this.log('info', `signed in to ${address}`)
      this.changed()
      return { state: 'signed_in' }
    } catch (error) {
      if (error instanceof SignInCancelled) return { state: 'cancelled', ...(error.message !== 'Sign-in cancelled' ? { message: error.message } : {}) }
      const message = error instanceof Error ? error.message : String(error)
      if (isCloudUnreachable(error)) {
        this.log('warn', `sign-in to ${address}: cloud not reached`)
        return { state: 'unreachable', message: `Could not reach Nexgile Cloud at ${address}: ${message}` }
      }
      this.log('warn', `sign-in to ${address} failed${error instanceof CloudOAuthError && error.status ? ` (HTTP ${error.status})` : ''}`)
      return { state: 'cancelled', message }
    } finally {
      if (this.pending === mine) this.pending = null
      if (timer) clearTimeout(timer)
      await callback?.close()
    }
  }

  /**
   * Begins a sign-in with a code and answers at once with what the person has to type; `codeSignIn` says how it goes on. Signed in there already:
   * nothing to do, unless that sign-in lacks something that the cloud offers now and nobody was asked about: threads (CLI-2), the company map (USE-2).
   */
  async signInWithCode(address: string): Promise<CloudCodeSignIn> {
    if (this.isSignedInTo(address)) {
      // It may have been signed out under Connected apps meanwhile, which only the next request tells
      await this.getProfile(address, { fresh: true }).catch(() => null)
      const saved = this.readSaved()
      if (this.isSignedInTo(address) && saved && (await this.offered(address)).every((part) => saved[part] !== undefined)) return { state: 'signed_in', address }
    }
    this.cancelSignIn()
    let codes: CloudDeviceCode
    let metadata: CloudAuthorizationServer
    let parts: CloudPart[]
    try {
      // What was read before may be older than the switch of the address
      this.metadata = null
      metadata = await this.discovery(address)
      if (!metadata.device_authorization_endpoint) return { state: 'not_offered', address }
      parts = await this.offered(address)
      codes = await requestCloudDeviceCode({ metadata, address, parts }, this.fetchFn)
    } catch (error) {
      return this.codeProblem(address, error)
    }
    this.log('info', `sign-in to ${address} with a code begun`)
    const stop = new AbortController()
    const mine = { cancel: () => stop.abort() }
    this.pending = mine
    const expiresAt = this.now() + codes.expiresInSeconds * 1000
    const code: NonNullable<typeof this.code> = {
      now: { state: 'waiting', address, userCode: codes.userCode, page: codes.page, pageWithCode: codes.pageWithCode, expiresAt },
      done: Promise.resolve(),
    }
    this.code = code
    code.done = this.untilAnswered({ metadata, address, codes, expiresAt, parts, signal: stop.signal })
      .catch(error => this.codeProblem(address, error))
      .then(result => {
        code.now = result
        if (this.pending === mine) this.pending = null
        this.log('info', `sign-in to ${address} with a code ended ${result.state}`)
      })
    return code.now
  }

  /** How the sign-in with a code stands: at once when it has ended, else after `waitMs` or when it ends. */
  async codeSignIn(waitMs = 0): Promise<CloudCodeSignIn> {
    const { code } = this
    if (!code) return { state: 'cancelled', address: null }
    if (code.now.state === 'waiting' && waitMs > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([code.done, new Promise<void>(resolve => { timer = setTimeout(resolve, waitMs) })])
      clearTimeout(timer)
    }
    return code.now
  }

  private async untilAnswered(x: { metadata: CloudAuthorizationServer; address: string; codes: CloudDeviceCode; expiresAt: number; parts: CloudPart[]; signal: AbortSignal }): Promise<CloudCodeSignIn> {
    const { address, metadata, codes, signal } = x
    let interval = codes.intervalSeconds
    for (;;) {
      await new Promise<void>(resolve => {
        const end = () => { clearTimeout(timer); signal.removeEventListener('abort', end); resolve() }
        const timer = setTimeout(end, interval * (this.opts.codeSecondMs ?? 1000))
        signal.addEventListener('abort', end)
        if (signal.aborted) end()
      })
      if (signal.aborted) return { state: 'cancelled', address }
      let answer: Awaited<ReturnType<typeof askForCloudDeviceTokens>>
      try {
        answer = await askForCloudDeviceTokens({ metadata, address, deviceCode: codes.deviceCode }, this.fetchFn)
      } catch (error) {
        if (error instanceof CloudOAuthError) throw error
        // The network is away for a moment: the code still counts
        answer = { wait: 'longer' }
      }
      if ('tokens' in answer) {
        if (signal.aborted) {
          await this.forget(metadata, answer.tokens)
          return { state: 'cancelled', address }
        }
        if (!answer.tokens.refresh_token) throw new CloudOAuthError('Nexgile Cloud sent no refresh token.')
        const before = this.readSaved()
        if (before && before.address !== address) {
          this.pending = null
          await this.signOut()
        }
        await this.takeOver(address, metadata, x.parts, answer.tokens)
        this.changed()
        return { state: 'signed_in', address }
      }
      if (this.now() >= x.expiresAt) return { state: 'expired', address }
      if (answer.wait === 'longer') interval = Math.min(interval + 5, 30)
    }
  }

  /** A new sign-in takes the place of the one at the same address, which is given back only now: one that nobody finishes takes nothing away. */
  private async takeOver(address: string, metadata: CloudAuthorizationServer, parts: readonly CloudPart[], tokens: CloudTokenResponse): Promise<void> {
    const before = this.readSaved()
    const older = before?.address === address && !before.needsSignIn ? (await this.credentials.get())?.refreshToken : undefined
    this.tokens.clear()
    await this.store(address, tokens, cloudApiResource(address))
    this.writeSaved(this.signedInNow(address, metadata, parts, tokens))
    if (older && older !== tokens.refresh_token) await revokeCloudToken({ metadata, token: older, tokenTypeHint: 'refresh_token' }, this.fetchFn).catch(() => false)
  }

  /** Tokens that nobody waits for any more are given back. */
  private async forget(metadata: CloudAuthorizationServer, tokens: CloudTokenResponse): Promise<void> {
    if (tokens.refresh_token) await revokeCloudToken({ metadata, token: tokens.refresh_token, tokenTypeHint: 'refresh_token' }, this.fetchFn).catch(() => false)
  }

  private codeProblem(address: string, error: unknown): CloudCodeSignIn {
    const message = error instanceof Error ? error.message : String(error)
    if (!(error instanceof CloudOAuthError)) return { state: 'unreachable', address, message: `Could not reach Nexgile Cloud at ${address}: ${message}` }
    const state = error.code === 'access_denied' ? 'refused' : error.code === 'expired_token' ? 'expired' : error.code === 'unauthorized_client' ? 'not_offered' : 'failed'
    return { state, address, message }
  }

  cancelSignIn(): void {
    const pending = this.pending
    this.pending = null
    pending?.cancel()
  }

  // ---------------------------------------------------------------- tokens

  private async store(address: string, tokens: CloudTokenResponse, resource: string, previous?: StoredCredential | null): Promise<void> {
    const expiresAt = this.now() + (tokens.expires_in ?? 3600) * 1000
    this.tokens.set(resource, { token: tokens.access_token, expiresAt })
    const refreshToken = tokens.refresh_token ?? previous?.refreshToken
    const api = resource === cloudApiResource(address) ? { value: tokens.access_token, expiresAt } : previous ? { value: previous.value, expiresAt: previous.expiresAt } : { value: '', expiresAt: 0 }
    await this.credentials.set({
      value: api.value,
      ...(api.expiresAt ? { expiresAt: api.expiresAt } : {}),
      ...(refreshToken ? { refreshToken } : {}),
      clientId: NEXGILE_DESKTOP_CLOUD_CLIENT_ID,
      tokenType: 'Bearer',
    })
  }

  /**
   * An access token for `resource` of the signed-in address, refreshed (one at a time) when it has less than
   * `minValidityMs` left.
   */
  private async accessToken(address: string, resource: string, minValidityMs = EXPIRY_MARGIN_MS): Promise<string> {
    if (!this.isSignedInTo(address)) throw new CloudNotSignedInError()
    const live = (entry: { token: string; expiresAt: number } | undefined) => entry && entry.token && entry.expiresAt - minValidityMs > this.now() ? entry.token : null
    const known = live(this.tokens.get(resource))
    if (known) return known
    const run = this.refreshChain.then(async () => {
      const again = live(this.tokens.get(resource))
      if (again) return again
      const credential = await this.credentials.get()
      if (!credential?.refreshToken) {
        this.markNeedsSignIn()
        throw new CloudNotSignedInError()
      }
      if (resource === cloudApiResource(address)) {
        const stored = live(credential.value && credential.value !== this.refused ? { token: credential.value, expiresAt: credential.expiresAt ?? 0 } : undefined)
        if (stored) {
          this.tokens.set(resource, { token: stored, expiresAt: credential.expiresAt ?? 0 })
          return stored
        }
      }
      const metadata = await this.discovery(address)
      let tokens: CloudTokenResponse
      try {
        tokens = await refreshCloudToken({ metadata, refreshToken: credential.refreshToken, resource }, this.fetchFn)
      } catch (error) {
        if (error instanceof CloudOAuthError && error.status !== undefined && error.status < 500) {
          this.log('warn', `renewing the sign-in to ${address} refused (HTTP ${error.status}${error.code ? ` ${error.code}` : ''})`)
          this.markNeedsSignIn()
          throw new CloudNotSignedInError('Your Nexgile Cloud sign-in has ended. Sign in again.')
        }
        throw error
      }
      await this.store(address, tokens, resource, credential)
      return tokens.access_token
    })
    this.refreshChain = run.catch(() => {})
    return run
  }

  private markNeedsSignIn(): void {
    const saved = this.readSaved()
    this.tokens.clear()
    if (saved && !saved.needsSignIn) {
      this.writeSaved({ ...saved, needsSignIn: true })
      this.changed()
    }
  }

  private changed(): void {
    try {
      this.opts.onChanged?.()
    } catch {
      // a listener's failure is not the account's
    }
  }

  /** A token HND-06 verifies for `<address>/api` (platform-client calls from the desktop). */
  async getApiToken(address: string): Promise<string> {
    return this.accessToken(address, cloudApiResource(address))
  }

  /** What the cloud lets our programs work with. One that does not say has nothing of it. */
  private offered(address: string): Promise<CloudPart[]> {
    return discoverCloudParts(address, this.fetchFn).catch(() => [])
  }

  /** What is written down of a sign-in that just ended well. */
  private signedInNow(address: string, metadata: CloudAuthorizationServer, parts: readonly CloudPart[], tokens: CloudTokenResponse): SavedCloudAccount {
    return {
      version: 1, address, issuer: metadata.issuer, signedInAt: new Date(this.now()).toISOString(), gateway: true, skills: true,
      ...(parts.includes('threads') ? { threads: true } : {}),
      // An answer that names no scopes gave what was asked for (RFC 6749 §5.1)
      ...(parts.includes('map') ? { map: tokens.scope === undefined || cloudPartsIn(tokens.scope.split(' ')).includes('map') } : {}),
    }
  }

  /** The cloud lets our programs work with threads now (CLI-2). Throws when it does not answer. */
  async offersThreads(address: string): Promise<boolean> {
    return (await discoverCloudParts(address, this.fetchFn)).includes('threads')
  }

  /** The cloud lets our programs ask the company map now (USE-2). Throws when it does not answer. */
  async offersMap(address: string): Promise<boolean> {
    return (await discoverCloudParts(address, this.fetchFn)).includes('map')
  }

  /** This computer's sign-in may ask the company map. In which organisations, the platform says with each call. */
  hasMap(address: string): boolean {
    return this.isSignedInTo(address) && this.readSaved()?.map === true
  }

  /** Somebody wants to ask the map, and the sign-in did not get that: the next one asks for it again, for it may have been switched on since. */
  wantsMap(address: string): void {
    const saved = this.readSaved()
    if (saved?.address !== address || saved.map !== false) return
    const { map: _map, ...rest } = saved
    this.writeSaved(rest)
  }

  /** A `/api` token of a sign-in that may ask the company map (USE-2). */
  async getMapToken(address: string): Promise<string> {
    if (!this.hasMap(address)) throw new CloudNotSignedInError('Sign in to Nexgile Cloud again to ask the company map.')
    return this.getApiToken(address)
  }

  /** This computer's sign-in asked for them. What the person then allowed, the platform says with each call. */
  hasThreads(address: string): boolean {
    return this.isSignedInTo(address) && this.readSaved()?.threads === true
  }

  /** A `/api` token of a sign-in that asked for threads (CLI-2). */
  async getThreadsToken(address: string): Promise<string> {
    if (!this.hasThreads(address)) throw new CloudNotSignedInError('Sign in to Nexgile Cloud again to work with threads there.')
    return this.getApiToken(address)
  }

  /** The cloud refused the token before its time: the next call renews it, which says whether the sign-in still counts. */
  forgetApiToken(address: string): void {
    const resource = cloudApiResource(address)
    this.refused = this.tokens.get(resource)?.token ?? null
    this.tokens.delete(resource)
  }

  /** Signed in before HND-05: the grant cannot open cloud workspaces, so the person signs in again (once). */
  private requireGatewayGrant(address: string): void {
    const saved = this.readSaved()
    if (!saved || saved.address !== address || saved.needsSignIn || saved.gateway) return
    this.log('info', `the sign-in to ${address} predates cloud workspaces: asking to sign in again`)
    this.markNeedsSignIn()
    throw new CloudNotSignedInError('Sign in to Nexgile Cloud again to open cloud workspaces.')
  }

  /** Signed in before SAG-03: the grant has no Skills Library scopes, so the person signs in again (once). */
  private requireSkillsGrant(address: string): void {
    const saved = this.readSaved()
    if (!saved || saved.address !== address || saved.needsSignIn || saved.skills) return
    this.log('info', `the sign-in to ${address} predates the Skills Library: asking to sign in again`)
    this.markNeedsSignIn()
    throw new CloudNotSignedInError('Sign in to Nexgile Cloud again to load your organisation\'s Skills Library.')
  }

  /** A `/api` token whose grant asked for `skills:read` and `skills:write` (the Skills Library's routes, SAG-03). */
  async getSkillsToken(address: string): Promise<string> {
    this.requireSkillsGrant(address)
    return this.getApiToken(address)
  }

  /**
   * A token HND-05's gateway accepts (`<address>/gateway`, `workspaces:connect`) with at least
   * GATEWAY_TOKEN_MIN_VALIDITY_MS to live, and when it ends (epoch milliseconds). The routed client asks on every
   * connect and reconnect, and never keeps it. `fresh` drops the token held in memory first (the gateway refused it:
   * a revoked grant then shows as Needs sign-in instead of another refused connection).
   */
  async getGatewayToken(address: string, options: { fresh?: boolean } = {}): Promise<{ token: string; expiresAt: number }> {
    this.requireGatewayGrant(address)
    const resource = cloudGatewayResource(address)
    if (options.fresh) this.tokens.delete(resource)
    const token = await this.accessToken(address, resource, GATEWAY_TOKEN_MIN_VALIDITY_MS)
    return { token, expiresAt: this.tokens.get(resource)?.expiresAt ?? this.now() }
  }

  /**
   * The organisations of the signed-in person (from the profile) and, in each, the cloud workspaces they may open
   * (`myAccess` owner, editor or viewer; an administrator who may only manage one cannot open it).
   */
  async listWorkspaces(address: string): Promise<CloudWorkspaceList> {
    try {
      this.requireGatewayGrant(address)
      const profile = await this.getProfile(address, { fresh: true })
      if (!profile) return { state: 'needs_sign_in', address }
      const { createPlatformClient, PlatformApiError } = await import('@nexgile/platform-client')
      const client = createPlatformClient({ baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.getApiToken(address) }, fetch: this.fetchFn, clientName: 'desktop-cloud-workspaces' })
      const organisations: CloudWorkspaceOrganisation[] = []
      for (const org of profile.organisations) {
        try {
          const workspaces: CloudWorkspaceItem[] = []
          let cursor: string | null = null
          for (let pages = 0; pages < CLOUD_WORKSPACES_PAGES && (pages === 0 || cursor); pages++) {
            const page: { items: PlatformWorkspace[]; nextCursor: string | null } = await client.call('workspaces.list', { params: { orgId: org.id }, query: { kind: 'interactive', limit: CLOUD_WORKSPACES_PAGE, ...(cursor ? { cursor } : {}) } })
            for (const { id, name, state, myAccess, repositories } of page.items) {
              if (myAccess === 'manage') continue
              const names = repositories.flatMap((one) => (one.removed ? [] : [one.fullName]))
              workspaces.push({ id, name, state, role: myAccess, ...(names.length > 0 && { repositories: names }) })
            }
            cursor = page.nextCursor
          }
          organisations.push({ ...org, workspaces })
        } catch (error) {
          if (error instanceof PlatformApiError && error.status === 401) {
            this.markNeedsSignIn()
            return { state: 'needs_sign_in', address }
          }
          if (!(error instanceof PlatformApiError) || error.code === 'network' || error.code === 'timeout') throw error
          this.log('warn', `listing the workspaces of an organisation at ${address} refused (HTTP ${error.status} ${error.code})`)
          organisations.push({ ...org, workspaces: [], error: error.message })
        }
      }
      return { state: 'ok', address, organisations }
    } catch (error) {
      if (error instanceof CloudNotSignedInError) return { state: 'needs_sign_in', address, message: error.message }
      if (isCloudUnreachable(error)) return { state: 'unreachable', address, message: `Could not reach Nexgile Cloud at ${address}.` }
      throw error
    }
  }

  /** A ticket for SSH into a workspace, or for one of its ports, as the person who is signed in (CLI-4, `cloudAccount:openTunnel`). */
  async openTunnel(address: string, at: { orgId: string; workspaceId: string }, to: CloudTunnelTarget): Promise<CloudTunnel> {
    try {
      this.requireGatewayGrant(address)
      const { createPlatformClient, PlatformApiError } = await import('@nexgile/platform-client')
      const client = createPlatformClient({ baseUrl: address.replace(/\/+$/, ''), auth: { type: 'token', token: () => this.getApiToken(address) }, fetch: this.fetchFn, clientName: 'nexgile-tunnels' })
      try {
        return { state: 'open', address, ...(await client.call('tunnels.open', { params: at, body: { to } })) }
      } catch (error) {
        if (!(error instanceof PlatformApiError) || error.code === 'network' || error.code === 'timeout') throw error
        if (error.status === 401) {
          this.markNeedsSignIn()
          return { state: 'needs_sign_in', address }
        }
        this.log('warn', `a way into a workspace at ${address} was refused (HTTP ${error.status} ${error.code})`)
        const reason = (error.details as { reason?: unknown } | undefined)?.reason
        return { state: 'refused', address, code: error.code, message: error.sentence, ...(typeof reason === 'string' && { reason }) }
      }
    } catch (error) {
      if (error instanceof CloudNotSignedInError) return { state: 'needs_sign_in', address, message: error.message }
      if (isCloudUnreachable(error)) return { state: 'unreachable', address, message: `Could not reach Nexgile Cloud at ${address}.` }
      throw error
    }
  }

  /** A token for `<address>/mcp` from the account's family (its own `whoami`). */
  async getMcpToken(address: string): Promise<string> {
    return this.accessToken(address, cloudMcpResource(address))
  }

  /** The platform refused this `/mcp` token (CWK-1): the next `getMcpToken` renews it, or finds that the sign-in ended. */
  mcpTokenRefused(token: string): void {
    for (const [resource, kept] of this.tokens) if (kept.token === token) this.tokens.delete(resource)
  }

  /**
   * The signed-in person and organisations, from `whoami` (cached 10 minutes; `fresh` reads again). Null when not
   * signed in to `address`. Throws when the cloud cannot be reached.
   */
  async getProfile(address: string, options: { fresh?: boolean } = {}): Promise<CloudProfile | null> {
    const saved = this.readSaved()
    if (!saved || saved.address !== address || saved.needsSignIn) return null
    if (!options.fresh && saved.profile && saved.profileAt && this.now() - saved.profileAt < CLOUD_PROFILE_TTL_MS) return saved.profile
    const whoami = this.opts.whoami ?? defaultWhoami
    let profile: CloudProfile
    try {
      try {
        profile = await whoami(address, await this.getMcpToken(address))
      } catch (error) {
        if (!(error instanceof CloudTokenRefusedError)) throw error
        // Revoked on the Connected apps page (the refresh is refused too), or this token alone ended: renew it once
        this.log('warn', `whoami at ${address} refused the account's token (HTTP 401): renewing it`)
        this.tokens.delete(cloudMcpResource(address))
        profile = await whoami(address, await this.getMcpToken(address))
      }
    } catch (error) {
      if (error instanceof CloudNotSignedInError) return null
      if (error instanceof CloudTokenRefusedError) {
        this.log('warn', `whoami at ${address} refused a renewed token (HTTP 401): sign in again`)
        this.markNeedsSignIn()
        return null
      }
      throw error
    }
    const latest = this.readSaved()
    if (latest && latest.address === address) this.writeSaved({ ...latest, profile, profileAt: this.now() })
    return profile
  }

  // ---------------------------------------------------------------- sign out

  /**
   * Signs this computer out of Nexgile Cloud: revokes the account's family and every workspace source's family
   * (`onSignOut`), then deletes the tokens. Offline, the tokens are still deleted here (the grant stays until the
   * person revokes it on the Connected apps page).
   */
  async signOut(): Promise<CloudAccountStatus> {
    this.cancelSignIn()
    const saved = this.readSaved()
    const credential = await this.credentials.get().catch(() => null)
    if (saved && credential?.refreshToken) {
      try {
        const metadata = await this.discovery(saved.address)
        await revokeCloudToken({ metadata, token: credential.refreshToken, tokenTypeHint: 'refresh_token' }, this.fetchFn)
        this.log('info', `signed out of ${saved.address}: the account's sign-in was revoked`)
      } catch (error) {
        this.log('warn', `signing out of ${saved.address}: revocation not sent (${error instanceof CloudOAuthError ? `HTTP ${error.status ?? '?'}` : 'cloud not reached'})`)
      }
    }
    if (saved) {
      try {
        await this.opts.onSignOut?.(saved.address)
      } catch (error) {
        this.log('warn', `signing the workspaces out of ${saved.address} failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    await this.credentials.delete().catch(() => {})
    this.tokens.clear()
    this.metadata = null
    const had = !!saved
    this.writeSaved(null)
    if (had) this.changed()
    return this.status()
  }
}

let instance: NexgileCloudAccount | null = null

/** The process's cloud account (options apply when it is first made). */
export function nexgileCloudAccount(options?: CloudAccountOptions): NexgileCloudAccount {
  instance ??= new NexgileCloudAccount(options)
  return instance
}

/** Tests: replace the instance. */
export function setNexgileCloudAccountForTests(next: NexgileCloudAccount | null): void {
  instance = next
}
