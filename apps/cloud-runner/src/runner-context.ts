/**
 * What the running runner holds for later runner issues (RUN-03, RUN-04, RUN-05, RUN-08, RUN-12):
 * the configuration, the platform-api helper and PLT-15's bootstrap token, kept in memory only
 * (step 6). RUN-04 exchanges the bootstrap token at `register` for the session token: `session` then
 * gives the token for every later call and the `register` answer (the workspace and its repositories
 * for RUN-03).
 */
import type { RunnerConfig } from './config.ts'
import type { PlatformApi } from './platform-api.ts'
import type { PlatformSession } from './platform-session.ts'

export interface RunnerContext {
  cfg: RunnerConfig
  /** Null in dev mode without NEXGILE_PLATFORM_URL: every platform call is skipped. */
  platformApi: PlatformApi | null
  /** PLT-15's single-use bootstrap token (`nrb_...`), until RUN-04's `register` uses it. */
  takeBootstrapToken(): string | undefined
  /** After `register` (RUN-04); null without a platform. */
  session: PlatformSession | null
}

let current: RunnerContext | null = null

export function setRunnerContext(ctx: RunnerContext): void {
  current = ctx
}

export function runnerContext(): RunnerContext {
  if (!current) throw new Error('the runner has not started')
  return current
}
