/**
 * The workspace state machine (PLT-07 step 6): which transitions exist, the crash-restart policy and the provider
 * error backoff. Pure functions; the reconciler (reconciler.ts) applies them under the workspace's advisory lock.
 *
 *   pending ──▶ provisioning ──▶ starting ──▶ running ──▶ stopping ──▶ stopped
 *      │              │              │  ▲         │                      │
 *      │              │              │  └─────────┘ crash_restart        │ wake
 *      │              │              ▼            ▼                      ▼
 *      │              └─────────▶ failed ◀── crash_loop            starting
 *      └──▶ stopped                 │
 *   (any but deleted) ──▶ deleting ──▶ deleted        failed ──▶ starting (Start pressed) | stopped
 *
 * The machine of a thread (MCH-1) has no disk before it is started for the first time: it goes stopped or failed ──▶ pending
 * ──▶ provisioning, where it waits for the copy of its workspace's disk, and from there to stopped when it is not wanted any more.
 * One that is killed before it is ready goes from starting to starting (crash_restart).
 *
 * The API sets `desired_state` and queues a never-provisioned Cowork reservation as pending on first start.
 * A workspace that ends `failed` gets `desired_state = stopped`, so it stays failed
 * until the owner presses Start (which resets `restart_count`); a connection does not wake it.
 */
import { isAgentWorkspace, type MachineKind, type WorkspaceDesiredState, type WorkspaceState } from '@nexgile/platform-client'

export const TRANSITIONS: Readonly<Record<WorkspaceState, readonly WorkspaceState[]>> = Object.freeze({
  pending: ['provisioning', 'stopped', 'failed', 'deleting'],
  provisioning: ['starting', 'stopped', 'failed', 'deleting'],
  starting: ['starting', 'running', 'stopping', 'failed', 'deleting'],
  running: ['stopping', 'starting', 'failed', 'deleting'],
  stopping: ['stopped', 'deleting'],
  stopped: ['pending', 'starting', 'deleting'],
  failed: ['pending', 'starting', 'stopped', 'deleting'],
  deleting: ['deleted'],
  deleted: [],
})

export function canTransition(from: WorkspaceState, to: WorkspaceState): boolean {
  return TRANSITIONS[from].includes(to)
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: WorkspaceState,
    readonly to: WorkspaceState,
  ) {
    super(`workspace state cannot go from ${from} to ${to}`)
    this.name = 'InvalidTransitionError'
  }
}

export function assertTransition(from: WorkspaceState, to: WorkspaceState): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to)
}

/** States in which a runner may exist and count towards the concurrent-runner limit. */
export const ACTIVE_STATES: readonly WorkspaceState[] = ['pending', 'provisioning', 'starting', 'running', 'stopping']

/** True when a workspace in this state with this desired state uses (or is about to use) a runner. */
export function countsAsRunning(state: WorkspaceState, desired: WorkspaceDesiredState): boolean {
  if (desired === 'deleted') return false
  if (state === 'stopping') return true
  return desired === 'running' && state !== 'failed' && state !== 'deleted' && state !== 'deleting'
}

/** What the reconciler must do with a workspace now (before looking at the provider). */
export type NextStep =
  | { kind: 'none' }
  | { kind: 'transition'; to: WorkspaceState }
  /** Drive the current state on: provisioning, starting, stopping, deleting, or check a running runner. */
  | { kind: 'drive' }

/** `needsDisk`: the machine of a thread whose disk is not made yet. */
export function nextStep(state: WorkspaceState, desired: WorkspaceDesiredState, needsDisk = false): NextStep {
  if (state === 'deleted') return { kind: 'none' }
  if (desired === 'deleted' && state !== 'deleting') return { kind: 'transition', to: 'deleting' }
  switch (state) {
    case 'pending':
      return { kind: 'transition', to: desired === 'running' ? 'provisioning' : 'stopped' }
    case 'provisioning':
      return needsDisk && desired === 'stopped' ? { kind: 'transition', to: 'stopped' } : { kind: 'drive' }
    case 'deleting':
      return { kind: 'drive' }
    case 'starting':
      return desired === 'stopped' ? { kind: 'transition', to: 'stopping' } : { kind: 'drive' }
    case 'running':
      return desired === 'stopped' ? { kind: 'transition', to: 'stopping' } : { kind: 'drive' }
    case 'stopping':
      return { kind: 'drive' }
    case 'stopped':
    case 'failed':
      return desired === 'running' ? { kind: 'transition', to: needsDisk ? 'pending' : 'starting' } : { kind: 'none' }
  }
}

/** The window of the crash-restart policy. */
export const CRASH_WINDOW_MS = 10 * 60_000

/**
 * After a crash: restart (as a new runner instance) while fewer than `maxRestarts` crash restarts happened in the
 * last 10 minutes, else the workspace ends `failed` with `crash_loop`. `restartsInWindow` counts earlier restarts.
 */
export function afterCrash(restartsInWindow: number, maxRestarts: number): 'restart' | 'crash_loop' {
  return restartsInWindow < maxRestarts ? 'restart' : 'crash_loop'
}

/** How long a project agent's workspace rests after it gave up, before the next question or job starts it again. */
export const AGENT_REST_AFTER_FAILURE_MS = 60_000

/**
 * Whether a workspace that gave up (`failed`) may be started again for this reason. A person's workspace waits for its
 * owner's Start (`api_start`). An agent's workspace is on nobody's screen, so nobody could press Start and one
 * bad start would end the agent for good: the next platform call after the rest starts it again. The machine of a thread
 * is started by the agent that began the thread, in the same way.
 */
export function mayStartAfterFailure(ws: { kind: MachineKind; stateChangedAt: Date }, reason: string, now: number): boolean {
  if (reason === 'api_start') return true
  return (isAgentWorkspace(ws.kind) || ws.kind === 'thread') && reason === 'platform_call' && now - ws.stateChangedAt.getTime() >= AGENT_REST_AFTER_FAILURE_MS
}

/** Seconds before the reconciler calls the provider again after `errors` failed calls in a row: 15, 30, 60, then 300. */
export function providerBackoffSeconds(errors: number): number {
  if (errors <= 1) return 15
  if (errors === 2) return 30
  if (errors === 3) return 60
  return 300
}

/** A stop that has not finished after this long is forced with `delete` (the volume stays). */
export const STOP_FORCE_MS = 5 * 60_000
