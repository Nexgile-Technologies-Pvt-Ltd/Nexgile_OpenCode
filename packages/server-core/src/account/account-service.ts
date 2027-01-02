/**
 * Optional Nexgile account sign-in, used for licensing only (#82, Kiro KR-04).
 *
 * - Signing in is optional. Nothing in the app requires it, and model access never goes
 *   through it: agents keep using the user's own providers (API keys or OAuth).
 * - Tokens live in the encrypted credential store (type `nexgile_account`). The profile and
 *   the last license check are kept in `<config dir>/account.json` (no secrets) so the
 *   Settings page shows them offline.
 * - The license is checked when the app starts, every 12 hours, and on "Check license".
 *   When the account server is unreachable the saved license stays and the status says so.
 */

import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import { dirname, join } from 'node:path'
import type { JWTPayload } from 'jose'
import type {
  NexgileAccountProfile,
  NexgileAccountStatus,
  NexgileLicense,
  NexgileSignInResult,
} from '@nexgile/shared/account/types'
import type { StoredCredential } from '@nexgile/shared/credentials'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import {
  buildAuthorizationUrl,
  discover,
  exchangeCode,
  fetchLicense,
  fetchUserInfo,
  OidcError,
  parseLicense,
  profileFromClaims,
  refreshTokens,
  resolveAccountServer,
  revokeToken,
  verifyIdToken,
  type AccountServerConfig,
  type OidcDiscovery,
  type TokenResponse,
} from './oidc'

const SIGN_IN_TIMEOUT_MS = 10 * 60_000
const LICENSE_CHECK_INTERVAL_MS = 12 * 60 * 60_000
/** Refresh the access token when it has less than this left. */
const EXPIRY_MARGIN_MS = 60_000

export interface AccountCredentialStore {
  get(): Promise<StoredCredential | null>
  set(credential: StoredCredential): Promise<void>
  delete(): Promise<void>
}

export interface CallbackServerLike {
  url: string
  promise: Promise<{ query: Record<string, string> }>
  /** The state of the sign-in whose answer is awaited; anything else that arrives is not taken */
  expectState(state: string): void
  close(): void | Promise<void>
}

export interface AccountServiceOptions {
  /** Directory holding account.json (default: the app's config directory). */
  configDir?: () => string
  credentials?: AccountCredentialStore
  fetch?: typeof fetch
  /** Opens the sign-in page in the system browser. */
  openUrl?: (url: string) => Promise<void>
  createCallbackServer?: () => Promise<CallbackServerLike>
  env?: Record<string, string | undefined>
  now?: () => number
  signInTimeoutMs?: number
  /** Called with the new status after every change (identity for telemetry, UI refresh). */
  onChange?: (status: NexgileAccountStatus) => void
}

interface SavedAccount {
  version: 1
  issuer: string
  clientId: string
  profile: NexgileAccountProfile
  license?: NexgileLicense
  licenseCheckedAt?: string
  needsSignIn?: boolean
}

class SignInCanceled extends Error {
  constructor() {
    super('Sign-in canceled')
  }
}

function defaultCredentialStore(): AccountCredentialStore {
  const id = { type: 'nexgile_account' as const }
  const manager = async () => (await import('@nexgile/shared/credentials')).getCredentialManager()
  return {
    get: async () => (await manager()).get(id),
    set: async credential => { await (await manager()).set(id, credential) },
    delete: async () => { await (await manager()).delete(id) },
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A failure to reach the account server, as opposed to an answer from it. */
function isNetworkError(error: unknown): boolean {
  return !(error instanceof OidcError)
}

export class NexgileAccountService {
  private readonly opts: AccountServiceOptions
  private loaded = false
  private saved: SavedAccount | null = null
  private offline = false
  private lastError: string | undefined
  private pending: { cancel: () => void } | null = null
  private discoveryCache: { issuer: string; doc: OidcDiscovery } | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private refreshing: Promise<NexgileAccountStatus> | null = null

  constructor(options: AccountServiceOptions = {}) {
    this.opts = options
  }

  private get server(): AccountServerConfig {
    return resolveAccountServer(this.opts.env ?? process.env)
  }

  private get fetchFn(): typeof fetch {
    return this.opts.fetch ?? fetch
  }

  private get credentials(): AccountCredentialStore {
    return this.opts.credentials ?? (this._defaultCredentials ??= defaultCredentialStore())
  }
  private _defaultCredentials: AccountCredentialStore | undefined

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  private filePath(): string {
    return join(this.opts.configDir ? this.opts.configDir() : CONFIG_DIR, 'account.json')
  }

  // ---------------------------------------------------------------- persistence

  private readSaved(): SavedAccount | null {
    try {
      const path = this.filePath()
      if (!existsSync(path)) return null
      const data = JSON.parse(readFileSync(path, 'utf-8')) as SavedAccount
      if (data?.version !== 1 || !data.profile?.id) return null
      return data
    } catch {
      return null
    }
  }

  private writeSaved(): void {
    const path = this.filePath()
    if (!this.saved) {
      rmSync(path, { force: true })
      return
    }
    mkdirSync(dirname(path), { recursive: true })
    saveFileSync(path, JSON.stringify(this.saved, null, 2), 0o600)
  }

  /** Reads the saved sign-in. A sign-in made with another account server does not count. */
  async load(): Promise<NexgileAccountStatus> {
    const saved = this.readSaved()
    const server = this.server
    if (saved && saved.issuer === server.issuer && saved.clientId === server.clientId && await this.credentials.get().catch(() => null)) {
      this.saved = saved
    } else {
      this.saved = null
    }
    this.loaded = true
    this.notify()
    return this.status()
  }

  private async ensureLoaded(): Promise<void> {
    if (!this.loaded) await this.load()
  }

  /** Starts the startup and periodic license checks. */
  startBackgroundChecks(): void {
    if (this.timer) return
    // Load at once (identity for telemetry and audit); check with the server a moment after startup
    void this.ensureLoaded().catch(() => {})
    const first = setTimeout(() => {
      if (this.saved) void this.refresh().catch(() => {})
    }, 5_000)
    first.unref?.()
    this.timer = setInterval(() => {
      if (this.saved) void this.refresh().catch(() => {})
    }, LICENSE_CHECK_INTERVAL_MS)
    this.timer.unref?.()
  }

  stopBackgroundChecks(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  // ---------------------------------------------------------------- status

  status(): NexgileAccountStatus {
    const server = this.server
    const saved = this.saved
    return {
      issuer: server.issuer,
      issuerFromEnvironment: server.issuerFromEnvironment,
      signedIn: !!saved,
      signInPending: !!this.pending,
      ...(saved ? { account: saved.profile } : {}),
      ...(saved?.license ? { license: saved.license } : {}),
      ...(saved?.licenseCheckedAt ? { licenseCheckedAt: saved.licenseCheckedAt } : {}),
      ...(saved && this.offline ? { offline: true } : {}),
      ...(saved?.needsSignIn ? { needsSignIn: true } : {}),
      ...(this.lastError ? { error: this.lastError } : {}),
    }
  }

  async getStatus(): Promise<NexgileAccountStatus> {
    await this.ensureLoaded()
    return this.status()
  }

  /** The signed-in account, for audit records and telemetry (no network). */
  signedInAccount(): { id: string; email?: string } | undefined {
    const profile = this.saved?.profile
    return profile ? { id: profile.id, ...(profile.email ? { email: profile.email } : {}) } : undefined
  }

  private notify(): void {
    this.opts.onChange?.(this.status())
  }

  // ---------------------------------------------------------------- server

  private async discovery(): Promise<OidcDiscovery> {
    const issuer = this.server.issuer
    if (this.discoveryCache?.issuer === issuer) return this.discoveryCache.doc
    const doc = await discover(issuer, this.fetchFn)
    this.discoveryCache = { issuer, doc }
    return doc
  }

  private async readLicense(discovery: OidcDiscovery, accessToken: string, claims?: JWTPayload): Promise<NexgileLicense> {
    const fromEndpoint = await fetchLicense(discovery, accessToken, this.fetchFn)
    if (fromEndpoint) return fromEndpoint
    const fromClaims = claims ? parseLicense(claims.nexgile_license, 'id_token', this.now()) : undefined
    return fromClaims ?? this.saved?.license ?? { status: 'none', source: 'id_token' }
  }

  private credentialFrom(tokens: TokenResponse, previous?: StoredCredential | null): StoredCredential {
    return {
      value: tokens.access_token,
      tokenType: tokens.token_type ?? 'Bearer',
      clientId: this.server.clientId,
      ...(tokens.refresh_token ?? previous?.refreshToken ? { refreshToken: tokens.refresh_token ?? previous?.refreshToken } : {}),
      ...(tokens.expires_in ? { expiresAt: this.now() + tokens.expires_in * 1000 } : {}),
      ...(tokens.id_token ?? previous?.idToken ? { idToken: tokens.id_token ?? previous?.idToken } : {}),
    }
  }

  // ---------------------------------------------------------------- sign in

  /**
   * Starts a sign-in and returns once the browser is open (or the start failed). The sign-in
   * then finishes in the background: `status().signInPending` turns false when it is done.
   */
  async startSignIn(): Promise<NexgileSignInResult> {
    let opened!: () => void
    const browserOpened = new Promise<null>(resolve => { opened = () => resolve(null) })
    const done = this.signIn({ onBrowserOpened: opened })
    const finishedFirst = await Promise.race([browserOpened, done])
    return finishedFirst ?? { ok: true, status: this.status() }
  }

  /** Opens the account server's sign-in page in the browser and waits for it to come back. */
  async signIn(options: { onBrowserOpened?: () => void } = {}): Promise<NexgileSignInResult> {
    await this.ensureLoaded()
    this.pending?.cancel()

    let cancel!: () => void
    const canceled = new Promise<never>((_, reject) => { cancel = () => reject(new SignInCanceled()) })
    canceled.catch(() => {})
    const mine = { cancel }
    this.pending = mine
    this.notify()

    let callback: CallbackServerLike | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const server = this.server
      const discovery = await this.discovery()
      const { generatePKCE, generateState } = await import('@nexgile/shared/auth')
      callback = await (this.opts.createCallbackServer ?? defaultCallbackServer)()
      const redirectUri = `${callback.url}/callback`
      const pkce = generatePKCE()
      const state = generateState()
      const nonce = generateState()
      callback.expectState(state)
      const open = this.opts.openUrl ?? (async (url: string) => (await import('@nexgile/shared/utils')).openUrl(url))
      await open(buildAuthorizationUrl({ discovery, clientId: server.clientId, redirectUri, state, nonce, codeChallenge: pkce.codeChallenge }))
      options.onBrowserOpened?.()

      const timedOut = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new OidcError('Sign-in timed out. Try again.')), this.opts.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS)
      })
      const { query } = await Promise.race([callback.promise, canceled, timedOut])
      if (query.state !== state) throw new OidcError('The sign-in response does not match this sign-in (state). Try again.')
      if (query.error) {
        if (query.error === 'access_denied') throw new SignInCanceled()
        throw new OidcError(`Sign-in failed: ${query.error_description || query.error}`, query.error)
      }
      if (!query.code) throw new OidcError('The account server did not return an authorization code')

      const tokens = await Promise.race([
        exchangeCode({ discovery, clientId: server.clientId, code: query.code, redirectUri, codeVerifier: pkce.codeVerifier }, this.fetchFn),
        canceled,
      ])
      if (!tokens.id_token) throw new OidcError('The account server did not return an ID token')
      const claims = await verifyIdToken(tokens.id_token, { discovery, clientId: server.clientId, nonce })
      const userInfo = await fetchUserInfo(discovery, tokens.access_token, this.fetchFn).catch(() => undefined)
      const license = await this.readLicense(discovery, tokens.access_token, claims)
      if (this.pending !== mine) throw new SignInCanceled()

      await this.credentials.set(this.credentialFrom(tokens))
      this.saved = {
        version: 1,
        issuer: server.issuer,
        clientId: server.clientId,
        profile: profileFromClaims(claims as Record<string, unknown>, userInfo),
        license,
        licenseCheckedAt: new Date(this.now()).toISOString(),
      }
      this.writeSaved()
      this.offline = false
      this.lastError = undefined
      this.pending = null
      this.notify()
      return { ok: true, status: this.status() }
    } catch (error) {
      if (this.pending === mine) this.pending = null
      const wasCanceled = error instanceof SignInCanceled
      this.lastError = wasCanceled ? undefined : errorMessage(error)
      this.notify()
      return wasCanceled
        ? { ok: false, canceled: true, status: this.status() }
        : { ok: false, error: errorMessage(error), status: this.status() }
    } finally {
      if (timeout) clearTimeout(timeout)
      await callback?.close()
    }
  }

  cancelSignIn(): NexgileAccountStatus {
    const pending = this.pending
    this.pending = null
    pending?.cancel()
    this.notify()
    return this.status()
  }

  // ---------------------------------------------------------------- license check

  /** Checks the license (and the account details) with the account server now. */
  async refresh(): Promise<NexgileAccountStatus> {
    await this.ensureLoaded()
    if (!this.saved) return this.status()
    this.refreshing ??= this.doRefresh().finally(() => { this.refreshing = null })
    return this.refreshing
  }

  private async doRefresh(): Promise<NexgileAccountStatus> {
    const saved = this.saved!
    try {
      let credential = await this.credentials.get()
      if (!credential) {
        // The token was removed from the credential store: the user is signed out
        this.saved = null
        this.writeSaved()
        this.notify()
        return this.status()
      }
      const discovery = await this.discovery()

      const renew = async (): Promise<boolean> => {
        if (!credential!.refreshToken) {
          saved.needsSignIn = true
          return false
        }
        let tokens: TokenResponse
        try {
          tokens = await refreshTokens({ discovery, clientId: this.server.clientId, refreshToken: credential!.refreshToken }, this.fetchFn)
        } catch (error) {
          if (error instanceof OidcError && error.status !== undefined && error.status < 500) {
            saved.needsSignIn = true
            return false
          }
          throw error
        }
        if (tokens.id_token) {
          const claims = await verifyIdToken(tokens.id_token, { discovery, clientId: this.server.clientId })
          if (claims.sub !== saved.profile.id) throw new OidcError('The account server returned a different account')
          saved.profile = profileFromClaims(claims as Record<string, unknown>)
        }
        credential = this.credentialFrom(tokens, credential)
        await this.credentials.set(credential)
        saved.needsSignIn = false
        return true
      }

      if (credential.expiresAt && credential.expiresAt - EXPIRY_MARGIN_MS < this.now()) {
        if (!await renew()) return this.finishRefresh('Your Nexgile sign-in has expired. Sign in again.')
      }

      let license: NexgileLicense
      try {
        license = await this.readLicense(discovery, credential.value)
      } catch (error) {
        // An access token the server no longer accepts: renew once and try again
        if (!(error instanceof OidcError && error.status === 401)) throw error
        if (!await renew()) return this.finishRefresh('Your Nexgile sign-in has expired. Sign in again.')
        license = await this.readLicense(discovery, credential.value)
      }
      const userInfo = await fetchUserInfo(discovery, credential.value, this.fetchFn).catch(() => undefined)
      if (userInfo && userInfo.sub === saved.profile.id) {
        saved.profile = profileFromClaims({ ...claimsFromProfile(saved.profile), ...userInfo }, userInfo)
      }
      saved.license = license
      saved.licenseCheckedAt = new Date(this.now()).toISOString()
      saved.needsSignIn = false
      this.offline = false
      return this.finishRefresh(undefined)
    } catch (error) {
      this.offline = isNetworkError(error)
      return this.finishRefresh(this.offline ? `Could not reach the Nexgile account server: ${errorMessage(error)}` : errorMessage(error))
    }
  }

  private finishRefresh(error: string | undefined): NexgileAccountStatus {
    this.lastError = error
    if (this.saved) this.writeSaved()
    this.notify()
    return this.status()
  }

  // ---------------------------------------------------------------- sign out

  /** Signs out on this device: revokes the tokens (best effort) and deletes them. */
  async signOut(): Promise<NexgileAccountStatus> {
    await this.ensureLoaded()
    this.cancelSignIn()
    const credential = await this.credentials.get().catch(() => null)
    if (credential) {
      try {
        const discovery = await this.discovery()
        const clientId = this.server.clientId
        if (credential.refreshToken) {
          await revokeToken({ discovery, clientId, token: credential.refreshToken, tokenTypeHint: 'refresh_token' }, this.fetchFn)
        }
        await revokeToken({ discovery, clientId, token: credential.value, tokenTypeHint: 'access_token' }, this.fetchFn)
      } catch {
        // Offline: the tokens are still deleted from this device
      }
    }
    await this.credentials.delete()
    this.saved = null
    this.writeSaved()
    this.offline = false
    this.lastError = undefined
    this.notify()
    return this.status()
  }
}

/** The saved profile as claims, so userinfo can update it and keep what it does not repeat. */
function claimsFromProfile(profile: NexgileAccountProfile): Record<string, unknown> {
  return {
    sub: profile.id,
    ...(profile.email ? { email: profile.email } : {}),
    ...(profile.emailVerified !== undefined ? { email_verified: profile.emailVerified } : {}),
    ...(profile.name ? { name: profile.name } : {}),
    ...(profile.organization ? { nexgile_org: profile.organization } : {}),
  }
}

async function defaultCallbackServer(): Promise<CallbackServerLike> {
  const { createCallbackServer } = await import('@nexgile/shared/auth')
  return createCallbackServer({ appType: 'electron', callbackPaths: ['/callback'] })
}

// ============================================================================
// Process-wide instance
// ============================================================================

let instance: NexgileAccountService | null = null

export function nexgileAccount(): NexgileAccountService {
  if (!instance) {
    instance = new NexgileAccountService({ onChange: applyIdentity })
  }
  return instance
}

/** The signed-in Nexgile account, if any (no network). */
export function getSignedInNexgileAccount(): { id: string; email?: string } | undefined {
  return instance?.signedInAccount()
}

/** Tests: replace the instance. */
export function setNexgileAccountForTests(next: NexgileAccountService | null): void {
  instance?.stopBackgroundChecks()
  instance = next
}

/** OpenTelemetry events carry the account id and plan (never the email). */
function applyIdentity(status: NexgileAccountStatus): void {
  void import('../telemetry').then(({ setAgentTelemetryIdentity }) => {
    setAgentTelemetryIdentity(status.account
      ? {
          'enduser.id': status.account.id,
          ...(status.license?.plan ? { 'nexgile.license.plan': status.license.plan } : {}),
          ...(status.license ? { 'nexgile.license.status': status.license.status } : {}),
        }
      : {})
  }).catch(() => {})
}
