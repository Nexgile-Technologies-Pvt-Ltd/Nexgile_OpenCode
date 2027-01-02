/**
 * OPS-16's switched-off features inside the runner (RUN-08 step 3). The gateway's channel gates do not see work
 * that starts inside the runner (scheduled tasks, automatic resumes, the agent's browser and dev-server tools), so
 * PLT-15's heartbeat answer carries `disabledFeatures`: the OPS-16 flag keys that are off for this workspace's
 * organisation. This module keeps the last list; `isFeatureDisabled(key)` is false until a first answer arrives,
 * when the answer has no list, and in `dev` mode without a platform (no heartbeat ever answers).
 *
 * `enabledFeatures` is the other way round, for a feature that is not for everybody yet and that begins inside the runner
 * (`RUNNER_ROLLOUT_FLAGS`): it is on only when an answer says so, so a runner newer than its platform keeps it off.
 *
 * Users: the status reporter pauses the scheduler while `cloud.tasks.start` is off (RUN-08), automatic resumes wait
 * for it (RUN-08), RUN-06 reads `cloud.browser_tool` and RUN-07 the terminal and dev-server keys.
 */
import { readFileSync } from 'node:fs'
import { saveFileSync } from '@nexgile/shared/utils/files'
import type { RunnerRolloutFlag } from '@nexgile/platform-client/internal'
import { logEvent } from './log.ts'

/** OPS-16's key that stops scheduled runs and automatic resumes from starting. */
export const TASKS_START_FEATURE = 'cloud.tasks.start'
/** Changes by hand on a page of the Browser panel (SHW-5). */
export const PAGE_EDITS_FEATURE = 'cloud.page_edits'
/** Suggestions while somebody types in the code editor (SHW-7). */
export const CODE_COMPLETION_FEATURE = 'cloud.code_completion'
/** The look through the notes of a memory (WIS-7). */
export const MEMORY_TIDY_FEATURE = 'cloud.memory_tidy'
/** Environments that are built ahead (MCH-3): where a folder can say what its workspace needs. */
export const ENVIRONMENTS_FEATURE = 'cloud.environments'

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

let enabled: ReadonlySet<string> = new Set()
let enabledFile: string | null = null
let hasHeard = false
const enabledListeners = new Set<() => void>()

/** Whether the platform said that `key` is on for this workspace. It says so only of `RUNNER_ROLLOUT_FLAGS`: any other key would stay off for ever. */
export function isFeatureEnabled(key: RunnerRolloutFlag): boolean {
  return enabled.has(key)
}

/**
 * Whether the platform said in this run of the runner what is on. Before that a feature that may not be missed (PRQ-6: a commit in
 * the wrong name stays wrong) asks the platform itself.
 */
export function haveFeaturesBeenHeard(): boolean {
  return hasHeard
}

/** Takes the heartbeat answer's `enabledFeatures` (absent: none is on). */
export function setEnabledFeatures(keys: readonly string[] | undefined): void {
  hasHeard = true
  const next = new Set(keys ?? [])
  if (next.size === enabled.size && [...next].every(k => enabled.has(k))) return
  enabled = next
  logEvent('runner.features', { enabled: [...enabled].sort() })
  if (enabledFile) {
    try {
      saveFileSync(enabledFile, JSON.stringify([...enabled]))
    } catch (error) {
      logEvent('runner.features', { result: 'not_kept', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
    }
  }
  for (const listener of enabledListeners) listener()
}

/**
 * Keeps what is on in `file`, and begins with what the last run of this workspace kept there: a terminal that opens
 * before the first heartbeat's answer is not one without the feature. The answer corrects it seconds later.
 */
export function keepEnabledFeaturesIn(file: string): void {
  enabledFile = file
  try {
    const kept: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(kept)) enabled = new Set(kept.filter((key): key is string => typeof key === 'string'))
  } catch { /* the first start */ }
}

/** Called after each change of what is on; returns a function that removes the listener. */
export function onEnabledFeaturesChanged(listener: () => void): () => void {
  enabledListeners.add(listener)
  return () => { enabledListeners.delete(listener) }
}

/** Tests only. */
export function resetDisabledFeatures(): void {
  disabled = new Set()
  enabled = new Set()
  listeners.clear()
  enabledListeners.clear()
  enabledFile = null
  hasHeard = false
}
