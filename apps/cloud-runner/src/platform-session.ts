/**
 * The runner's session with platform-api (RUN-04 step 3, PLT-15 step 1 and 2): `register` once with
 * the single-use bootstrap token RUN-01 kept in memory, then every call with the session token it
 * returns, refreshed with `refresh` when less than 2 hours are left.
 *
 * `register` answers the workspace and its repositories (RUN-03 takes them over) and the token
 * settings RUN-01's verifier checks: the issuer, the JWKS URL and the audience. An answer for another
 * workspace, or settings that differ from the runner's configuration, is refused with exit 78 (one of
 * the two is wrong, and a runner must not serve the wrong workspace). A register that fails after
 * RUN-01's retries exits 75, so the provider starts the runner again with a new bootstrap token.
 *
 * The session token stays in memory and is never logged (log.ts redacts any `nrs_` text).
 */
import { RUNNER_PROTOCOL_VERSION, RunnerRefreshResponse, RunnerRegisterResponse } from '@nexgile/platform-client/internal'
import { EXIT_CONFIG, type RunnerConfig } from './config.ts'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'
import { EXIT_TEMPFAIL } from './volume.ts'

/** Refresh when less than this is left (PLT-15). */
export const REFRESH_BEFORE_MS = 2 * 60 * 60 * 1000
/** After a failed refresh, try again this much later. */
const REFRESH_RETRY_MS = 5 * 60 * 1000

export class PlatformSessionError extends Error {
  constructor(message: string, readonly exitCode: number) {
    super(message)
    this.name = 'PlatformSessionError'
  }
}

export interface PlatformSession {
  /** The current session token (`nrs_...`). */
  token(): string
  readonly registration: RunnerRegisterResponse
  expiresAt(): number
  /** Refreshes now (also done on its own before expiry). */
  refresh(): Promise<void>
  stop(): void
}

export interface RegisterOptions {
  runnerVersion: string
  imageDigest?: string
  now?: () => number
}

export async function registerRunner(api: PlatformApi, cfg: RunnerConfig, bootstrapToken: string | undefined, opts: RegisterOptions): Promise<PlatformSession> {
  const now = opts.now ?? Date.now
  if (!bootstrapToken) throw new PlatformSessionError('register: the runner has no bootstrap token (NEXGILE_RUNNER_CREDENTIAL_FILE)', EXIT_CONFIG)
  let registration: RunnerRegisterResponse
  try {
    registration = await api.call({
      method: 'POST',
      route: 'register',
      token: bootstrapToken,
      body: {
        runnerVersion: opts.runnerVersion.slice(0, 64) || '0.0.0',
        protocolVersion: RUNNER_PROTOCOL_VERSION,
        ...(opts.imageDigest ? { imageDigest: opts.imageDigest.slice(0, 100) } : {}),
      },
      schema: RunnerRegisterResponse,
    })
  } catch (error) {
    const status = error instanceof PlatformApiError ? error.status : null
    const code = error instanceof PlatformApiError ? error.code : undefined
    logEvent('runner.register', { result: 'failed', status, code: code ?? null }, 'error')
    throw new PlatformSessionError(`register failed (${status ?? code ?? 'error'}${status && code ? ` ${code}` : ''}); the runner will be started again`, EXIT_TEMPFAIL)
  }

  const mismatch = checkRegistration(cfg, registration)
  if (mismatch) {
    logEvent('runner.register', { result: 'refused', reason: mismatch }, 'error')
    throw new PlatformSessionError(`register answered ${mismatch}`, EXIT_CONFIG)
  }
  logEvent('runner.register', {
    result: 'ok',
    runnerInstanceId: registration.runnerInstanceId,
    workspaceId: registration.workspace.id,
    repositories: registration.workspace.repositories.length,
    heartbeatSeconds: registration.settings.heartbeatSeconds,
  })

  let token = registration.sessionToken
  let expires = Date.parse(registration.expiresAt)
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const schedule = (delayMs: number) => {
    if (stopped) return
    if (timer) clearTimeout(timer)
    // setTimeout holds at most about 24.8 days
    timer = setTimeout(() => { void refresh().catch(() => {}) }, Math.min(Math.max(0, delayMs), 2 ** 31 - 1))
    timer.unref?.()
  }

  async function refresh(): Promise<void> {
    try {
      const answer = await api.call({ method: 'POST', route: 'refresh', token, body: {}, schema: RunnerRefreshResponse })
      token = answer.sessionToken
      expires = Date.parse(answer.expiresAt)
      logEvent('runner.register', { result: 'refreshed', expiresInMinutes: Math.round((expires - now()) / 60_000) })
      schedule(expires - REFRESH_BEFORE_MS - now())
    } catch (error) {
      const status = error instanceof PlatformApiError ? error.status : null
      logEvent('runner.register', { result: 'refresh_failed', status, retryMinutes: REFRESH_RETRY_MS / 60_000 }, 'warn')
      // While the old token is valid, keep using it and try again later.
      schedule(Math.min(REFRESH_RETRY_MS, Math.max(0, expires - now() - 60_000)))
      throw error
    }
  }

  schedule(expires - REFRESH_BEFORE_MS - now())

  return {
    token: () => token,
    registration,
    expiresAt: () => expires,
    refresh,
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
    },
  }
}

/** What in the answer does not fit this runner, or null. */
export function checkRegistration(cfg: RunnerConfig, r: RunnerRegisterResponse): string | null {
  const workspaceId = r.workspace.id.toLowerCase()
  // Dev mode has no NEXGILE_WORKSPACE_ID (it is `dev`): the platform's workspace is the one it serves.
  if (cfg.mode === 'platform' && workspaceId !== cfg.workspaceId) return 'another workspace than NEXGILE_WORKSPACE_ID'
  if (r.platform.audience !== `nexgile-runner:${workspaceId}`) return 'a token audience for another workspace'
  if (cfg.tokenIssuer && trimSlash(r.platform.issuer) !== trimSlash(cfg.tokenIssuer)) return 'another token issuer than NEXGILE_RUNNER_TOKEN_ISSUER'
  return null
}

const trimSlash = (url: string) => url.replace(/\/+$/, '')
