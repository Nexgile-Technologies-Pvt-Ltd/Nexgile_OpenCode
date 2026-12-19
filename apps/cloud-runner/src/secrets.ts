/**
 * Secrets out of reach (RUN-01 step 6). The runner credential file (PLT-15's single-use bootstrap
 * token, `nrb_...`) and the dev token file are read once and kept in memory:
 * - platform mode deletes the credential file right after reading it; on a read-only mount (the
 *   provider mounts it read-only, or a Kubernetes Secret volume) it logs
 *   `credential file is read-only; left in place` once and goes on: the token is single use and the
 *   provider removes the file;
 * - dev mode leaves both files in place (the developer, the CLI and OPS-01's stack read the token
 *   file again, and the fake platform writes a fresh credential file for each start).
 * Then every token and credential variable leaves `process.env` before any agent subprocess starts.
 * Making the process non-dumpable and hiding it from agent commands is RUN-16.
 */
import { readFileSync, statSync, unlinkSync } from 'node:fs'
import type { RunnerConfig } from './config.ts'
import { logEvent } from './log.ts'

export const MIN_DEV_TOKEN_LENGTH = 32
/** PLT-15's bootstrap token: `nrb_` and 43 base64url characters. */
const BOOTSTRAP_TOKEN = /^nrb_[A-Za-z0-9_-]{20,200}$/

export interface RunnerSecrets {
  devToken?: string
  bootstrapToken?: string
  /** RUN-06: the gateway's `browse` listener secret (`NEXGILE_EGRESS_BROWSE_SECRET`, public mode or AGT-8's web reader only). */
  browseSecret?: string
}

export class RunnerSecretError extends Error {
  constructor(readonly variable: string, message: string) {
    super(message)
    this.name = 'RunnerSecretError'
  }
}

/**
 * Reads the token files the configuration names, and the browse secret from the environment (which
 * `scrubSecretEnv` then removes); throws `RunnerSecretError` (exit 78) naming the variable.
 */
export function readRunnerSecrets(cfg: RunnerConfig, env: Record<string, string | undefined> = process.env): RunnerSecrets {
  const out: RunnerSecrets = {}
  const browseSecret = env.NEXGILE_EGRESS_BROWSE_SECRET?.trim()
  if (browseSecret && (cfg.browser?.mode === 'public' || cfg.browser?.specsWeb === true)) out.browseSecret = browseSecret
  if (cfg.mode === 'dev' && cfg.devTokenFile) {
    const token = readSecretFile('NEXGILE_RUNNER_DEV_TOKEN_FILE', cfg.devTokenFile)
    if (token.length < MIN_DEV_TOKEN_LENGTH) {
      throw new RunnerSecretError('NEXGILE_RUNNER_DEV_TOKEN_FILE', `NEXGILE_RUNNER_DEV_TOKEN_FILE must hold a token of at least ${MIN_DEV_TOKEN_LENGTH} characters`)
    }
    if (new Set(token).size < 8) {
      throw new RunnerSecretError('NEXGILE_RUNNER_DEV_TOKEN_FILE', 'NEXGILE_RUNNER_DEV_TOKEN_FILE holds a token with too few different characters; use a random value (openssl rand -hex 24)')
    }
    out.devToken = token
  }
  if (cfg.credentialFile && (cfg.mode === 'platform' || cfg.platformUrl)) {
    const token = readSecretFile('NEXGILE_RUNNER_CREDENTIAL_FILE', cfg.credentialFile)
    if (!BOOTSTRAP_TOKEN.test(token)) {
      throw new RunnerSecretError('NEXGILE_RUNNER_CREDENTIAL_FILE', 'NEXGILE_RUNNER_CREDENTIAL_FILE does not hold a runner bootstrap token (nrb_...)')
    }
    out.bootstrapToken = token
    if (cfg.mode === 'platform') removeCredentialFile(cfg.credentialFile)
  }
  return out
}

function readSecretFile(variable: string, file: string): string {
  let raw: string
  try {
    if (!statSync(file).isFile()) throw new Error('not a file')
    raw = readFileSync(file, 'utf8')
  } catch {
    throw new RunnerSecretError(variable, `${variable} names a file the runner cannot read`)
  }
  const value = raw.trim()
  if (!value) throw new RunnerSecretError(variable, `${variable} names an empty file`)
  if (/\s/.test(value)) throw new RunnerSecretError(variable, `${variable} must hold one token on one line`)
  return value
}

/** Codes of a delete that fails because the file or its mount is read-only. */
const READ_ONLY_CODES = new Set(['EROFS', 'EACCES', 'EPERM', 'EBUSY'])

function removeCredentialFile(file: string): void {
  try {
    unlinkSync(file)
    logEvent('runner.credential', { result: 'deleted' })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (READ_ONLY_CODES.has(code)) {
      logEvent('runner.credential', { result: 'left_in_place', code, message: 'credential file is read-only; left in place' }, 'warn')
      return
    }
    if (code === 'ENOENT') return
    throw new RunnerSecretError('NEXGILE_RUNNER_CREDENTIAL_FILE', `NEXGILE_RUNNER_CREDENTIAL_FILE could not be deleted after reading (${code || 'error'})`)
  }
}

/**
 * Removes every token and credential variable from the environment, so no agent subprocess inherits
 * one: `NEXGILE_RUNNER_*` names containing TOKEN or CREDENTIAL, the stand-in's `NEXGILE_SERVER_TOKEN`, and
 * RUN-06's `NEXGILE_EGRESS_BROWSE_SECRET` (an agent command must not reach the browse listener).
 * Returns the names removed.
 */
export function scrubSecretEnv(env: Record<string, string | undefined> = process.env): string[] {
  const removed: string[] = []
  for (const name of Object.keys(env)) {
    if ((/^NEXGILE_RUNNER_/.test(name) && /TOKEN|CREDENTIAL/.test(name)) || name === 'NEXGILE_SERVER_TOKEN' || name === 'NEXGILE_EGRESS_BROWSE_SECRET') {
      delete env[name]
      removed.push(name)
    }
  }
  return removed.sort()
}
