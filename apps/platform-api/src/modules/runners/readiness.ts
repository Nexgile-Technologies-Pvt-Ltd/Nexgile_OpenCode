/**
 * Readiness checks of a starting runner (PLT-07 step 6): a workspace goes from `starting` to `running` when the
 * provider reports the runner running and every registered check passes, within RUNNER_START_TIMEOUT_SECONDS.
 *
 * PLT-07 registers `health` (the runner's health URL answers 200). PLT-15 registers `registered`: the runner spent
 * its bootstrap token in a successful `register` (credentials.ts). Providers whose runners do not register
 * (`registers: false`, `FakeRunnerProvider` by default) pass it at once.
 *
 * A check answers quickly (it is asked again on the next pass, about once a second while starting) and never throws
 * for "not yet": it returns false. A check that throws counts as not ready and is logged.
 */
import type { OrgTx } from '@nexgile/db'
import { isRegistered } from './credentials.ts'
import { proxyTo, type RunnerStatus } from './provider.ts'

export interface ReadinessInput {
  orgId: string
  workspaceId: string
  runnerInstanceId: string
  providerRef: string
  status: RunnerStatus
  /** The reconciler's transaction of the workspace (read only: a check changes nothing). */
  tx: OrgTx
  /** The provider's runners register with the control channel (`RunnerProvider.registers`, true when not set). */
  registers: boolean
}

export type RunnerReadinessCheck = (input: ReadinessInput) => Promise<boolean>

export class ReadinessChecks {
  private readonly checks = new Map<string, RunnerReadinessCheck>()

  register(name: string, check: RunnerReadinessCheck): () => void {
    if (!/^[a-z][a-z0-9_]{0,40}$/.test(name)) throw new TypeError(`readiness check names are lower snake case: ${JSON.stringify(name)}`)
    if (this.checks.has(name)) throw new Error(`a runner readiness check named "${name}" is already registered`)
    this.checks.set(name, check)
    return () => {
      if (this.checks.get(name) === check) this.checks.delete(name)
    }
  }

  entries(): Array<[string, RunnerReadinessCheck]> {
    return [...this.checks.entries()]
  }
}

/** How long one health request may take. */
export const HEALTH_TIMEOUT_MS = 2000

/**
 * The `health` check: the runner's health URL answers 200 (RUN-01's `/health`, which answers 503 until it is ok).
 * `proxy` is RUNNER_DIAL_PROXY (a developer's machine reaches its runners through it); null asks directly.
 */
export const healthCheckThrough = (proxy: string | null): RunnerReadinessCheck => async ({ status }) => {
  const url = status.endpoint?.healthUrl
  if (!url) return false
  try {
    // (`proxy` is Bun's own option of fetch, not in the DOM type)
    const res = await fetch(url, { signal: AbortSignal.timeout(proxy ? HEALTH_TIMEOUT_MS * 3 : HEALTH_TIMEOUT_MS), redirect: 'manual', ...proxyTo(url, proxy) } as RequestInit)
    await res.body?.cancel().catch(() => {})
    return res.status === 200
  } catch {
    return false
  }
}

/** The `registered` check (PLT-15): the instance's `register` call succeeded. */
export const registeredCheck: RunnerReadinessCheck = async ({ tx, runnerInstanceId, registers }) => !registers || (await isRegistered(tx, runnerInstanceId))

export const healthCheck: RunnerReadinessCheck = healthCheckThrough(null)

/** The checks of a process whose runners are reached through RUNNER_DIAL_PROXY: the same two. */
export function readinessChecksThrough(proxy: string): ReadinessChecks {
  const checks = new ReadinessChecks()
  checks.register('health', healthCheckThrough(proxy))
  checks.register('registered', registeredCheck)
  return checks
}

/** The process's checks: `health` and `registered`. */
export const defaultReadinessChecks = new ReadinessChecks()
defaultReadinessChecks.register('health', healthCheck)
defaultReadinessChecks.register('registered', registeredCheck)

/** Register a readiness check in the process's list. Returns its remover (tests). */
export function registerRunnerReadinessCheck(name: string, check: RunnerReadinessCheck): () => void {
  return defaultReadinessChecks.register(name, check)
}
