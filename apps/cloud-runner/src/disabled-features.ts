/**
 * OPS-16's switched-off features inside the runner (RUN-08 step 3). The gateway's channel gates do not see work
 * that starts inside the runner (scheduled tasks, automatic resumes, the agent's browser and dev-server tools), so
 * PLT-15's heartbeat answer carries `disabledFeatures`: the OPS-16 flag keys that are off for this workspace's
 * organisation. This module keeps the last list; `isFeatureDisabled(key)` is false until a first answer arrives,
 * when the answer has no list, and in `dev` mode without a platform (no heartbeat ever answers).
 *
 * Users: the status reporter pauses the scheduler while `cloud.tasks.start` is off (RUN-08), automatic resumes wait
 * for it (RUN-08), RUN-06 reads `cloud.browser_tool` and RUN-07 the terminal and dev-server keys.
 */
import { logEvent } from './log.ts'

/** OPS-16's key that stops scheduled runs and automatic resumes from starting. */
export const TASKS_START_FEATURE = 'cloud.tasks.start'

let disabled: ReadonlySet<string> = new Set()
const listeners = new Set<(disabled: ReadonlySet<string>) => void>()

/** Whether OPS-16 switched `key` off for this workspace (false until the platform says otherwise). */
export function isFeatureDisabled(key: string): boolean {
  return disabled.has(key)
}

/** The keys switched off now, sorted. */
export function disabledFeatures(): string[] {
  return [...disabled].sort()
}

/**
 * Takes the heartbeat answer's `disabledFeatures` (absent: nothing is switched off). Listeners hear of a change
 * only; each change is one `runner.features` line with the keys.
 */
export function setDisabledFeatures(keys: readonly string[] | undefined): void {
  const next = new Set((keys ?? []).filter(k => typeof k === 'string' && k.length > 0 && k.length <= 100))
  if (next.size === disabled.size && [...next].every(k => disabled.has(k))) return
  const before = disabledFeatures()
  disabled = next
  logEvent('runner.features', { disabled: disabledFeatures(), before }, next.size > 0 ? 'warn' : 'info')
  for (const listener of listeners) {
    try {
      listener(disabled)
    } catch (error) {
      logEvent('runner.features', { result: 'listener_failed', error: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
}

/** Called after each change of the list; returns a function that removes the listener. */
export function onDisabledFeaturesChanged(listener: (disabled: ReadonlySet<string>) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Tests only. */
export function resetDisabledFeatures(): void {
  disabled = new Set()
  listeners.clear()
}
