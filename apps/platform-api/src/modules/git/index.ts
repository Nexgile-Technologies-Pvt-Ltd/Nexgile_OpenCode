/**
 * Git hosting (PLT-05): what other modules use, built once per process from the configuration (`deps.git`).
 * docs/cloud/github-app.md has the App registration, the install flow, webhooks and tokens.
 *
 * For later issues:
 * - `tokens.installationToken` with the named sets of github/permission-sets.ts (PLT-15 `runner`, SAG-06
 *   `drift_check`, SPC-13 `spec_export`, SPC-12 `spec_pr_sync`, SPC-09 `spec_link_check`);
 * - `botLogin` and `botIdentity(token)` (PLT-15, RUN-03): the App's bot login, user id and commit identity;
 * - `bus` (event-bus.ts): every routed webhook as a `GitEvent` (SPC-12, SAG-04, SAG-06, HND-02, RUN-08, PLT-15, PLT-06);
 * - `registerRepositoriesRemovedHook` (hooks.ts, PLT-07).
 *
 * Without the App settings (`config.github.app` null) `tokens` and `signer` are null and `requireApp()` answers
 * 503 `unavailable` with `details.reason: 'github_app_not_configured'`; the rest of the service runs.
 */
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { GitHubAppConfig, GitHubConfig, PlatformConfig } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import type { RepositoryRights } from '../repository-rights/service.ts'
import { gitEventBus, type GitEventBus } from './event-bus.ts'
import { AppJwtSigner } from './github/app-jwt.ts'
import { botLoginOf, createBotIdentity, type BotIdentity } from './github/bot.ts'
import { GitHubClient } from './github/client.ts'
import { dbTokenStore, InstallationTokenService, type TokenStore } from './github/tokens.ts'

export interface GitServicesOptions {
  config: PlatformConfig
  db: Db
  logger: Logger
  metrics: HttpMetrics
  auditSink: AuditSink
  /** The clock of install attempts (a fake one in tests). */
  now?: () => number
  /**
   * The clock of what GitHub checks: the App JWT's `iat` and `exp`, token expiry and rate-limit resets. Always the
   * wall clock outside unit tests, so a test's fake clock never signs a JWT GitHub refuses.
   */
  githubNow?: () => number
  /** The process's bus by default. */
  bus?: GitEventBus
  /** Tests: GitHub's answers without a network. */
  fetch?: typeof fetch
  /** Tests: the token service's reads and audit rows. */
  tokenStore?: TokenStore
}

export interface ConfiguredGitHub {
  app: GitHubAppConfig
  signer: AppJwtSigner
  tokens: InstallationTokenService
}

export interface GitServices {
  github: GitHubConfig
  client: GitHubClient
  /** Null when the App is not configured. */
  app: GitHubAppConfig | null
  signer: AppJwtSigner | null
  tokens: InstallationTokenService | null
  /** The App's bot login, which its slug says; null when the App is not configured. */
  botLogin: string | null
  /**
   * Asked with a token of one of its installations: a GitHub Enterprise Server in private mode tells nobody else.
   * Throws `github_app_not_configured` (503) when the App is not configured.
   */
  botIdentity(token: string): Promise<BotIdentity>
  bus: GitEventBus
  queue: JobQueue
  db: Db
  auditSink: AuditSink
  logger: Logger
  metrics: HttpMetrics
  now(): number
  /** The App, its JWT signer and the token service, or 503 `github_app_not_configured`. */
  requireApp(): ConfiguredGitHub
  /** CTL-5: what each person may read at the Git hosts; set once the services around it are there (http/deps.ts). */
  rights?: RepositoryRights
  /** Branch lists read from GitHub, by repository id, kept 60 s. */
  branchCache: Map<string, { at: number; branches: Array<{ name: string; sha: string; protected: boolean }> }>
}

export function githubNotConfigured(): ApiError {
  return new ApiError('unavailable', 'The GitHub App is not configured on this service.', { details: { reason: 'github_app_not_configured' } })
}

export function createGitServices(options: GitServicesOptions): GitServices {
  const { config, db, logger, metrics, auditSink } = options
  const now = options.now ?? Date.now
  const githubNow = options.githubNow ?? Date.now
  const client = new GitHubClient({ apiUrl: config.github.apiUrl, webUrl: config.github.webUrl, metrics, now: githubNow, ...(options.fetch ? { fetch: options.fetch } : {}) })
  const app = config.github.app
  const signer = app ? new AppJwtSigner(app.privateKeyPem, app.clientId, githubNow) : null
  const tokens =
    app && signer ? new InstallationTokenService({ client, signer, store: options.tokenStore ?? dbTokenStore(db, auditSink), metrics, now: githubNow }) : null
  const bot = app ? createBotIdentity(client, app.slug) : null
  return {
    github: config.github,
    client,
    app,
    signer,
    tokens,
    botLogin: app ? botLoginOf(app.slug) : null,
    botIdentity: (token) => (bot ? bot(token) : Promise.reject(githubNotConfigured())),
    bus: options.bus ?? gitEventBus,
    queue: createJobQueue(db),
    db,
    auditSink,
    logger,
    metrics,
    now,
    requireApp() {
      if (!app || !signer || !tokens) throw githubNotConfigured()
      return { app, signer, tokens }
    },
    branchCache: new Map(),
  }
}
