/**
 * Readiness checks of a starting runner (PLT-07 step 6): a workspace goes from `starting` to `running` when the
 * provider reports the runner running and every registered check passes, within RUNNER_START_TIMEOUT_SECONDS.
 *
 * This issue registers `health` (the runner's health URL answers 200). PLT-15 registers `registered` (the runner
 * spent its bootstrap token and registered), so PLT-07 works before PLT-15 is merged:
 *
 *   registerRunnerReadinessCheck('registered', async ({ runnerInstanceId }) => isRegistered(runnerInstanceId))
 *
 * A check answers quickly (it is asked again on the next pass, about once a second while starting) and never throws
 * for "not yet": it returns false. A check that throws counts as not ready and is logged.
 */
import type { RunnerStatus } from './provider.ts'

export interface ReadinessInput {
  orgId: string
  workspaceId: string
  runnerInstanceId: string
  providerRef: string
  status: RunnerStatus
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

/** The `health` check: the runner's health URL answers 200 (RUN-01's `/health`, which answers 503 until it is ok). */
export const healthCheck: RunnerReadinessCheck = async ({ status }) => {
  const url = status.endpoint?.healthUrl
  if (!url) return false
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS), redirect: 'manual' })
    await res.body?.cancel().catch(() => {})
    return res.status === 200
  } catch {
    return false
  }
}

/** The process's checks, with `health`; PLT-15 adds `registered` at startup. */
export const defaultReadinessChecks = new ReadinessChecks()
defaultReadinessChecks.register('health', healthCheck)

/** Register a readiness check in the process's list. Returns its remover (tests). */
export function registerRunnerReadinessCheck(name: string, check: RunnerReadinessCheck): () => void {
  return defaultReadinessChecks.register(name, check)
}
