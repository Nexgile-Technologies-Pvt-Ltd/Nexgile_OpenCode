/**
 * Idle stop (PLT-07 step 8). Every minute (`runner.idle_check`) the reconciler stops a `running` workspace when all
 * of these hold: no open gateway connection, the runner reports `busy: false`, and nothing was seen active for
 * `idle_stop_minutes` (the later of `last_active_at` and the time it became `running`). The stop reason is `idle`.
 * A workspace whose scheduled wake (`next_wake_at`) is due within `IDLE_WAKE_GUARD_SECONDS` is not stopped either: it
 * would be started again at once, and the task it wakes for could come before it runs again.
 * One that woke up by itself, for its schedule or for news at the Git host, and that nobody has looked at since, waits for
 * `ALONE_STOP_MINUTES` only: the longer time is for a person who comes back, and at night there is none.
 *
 * The inputs come through `WorkspaceActivitySource`, so this issue does not wait for the issues that know them:
 * PLT-08 registers `openConnections` (its `gateway_connections`), PLT-15 registers `runnerBusy` (the runner's
 * heartbeat, where RUN-08 decides what busy means). Until one is registered its default applies: no connections (there
 * is no gateway yet) and busy unknown (`null`). Unknown counts as busy, so a runner is never stopped on missing
 * information; with the defaults no workspace is idle-stopped.
 *
 * A check that sees a connection or `busy: true` sets `last_active_at` to now. PLT-08 and PLT-15 may also call
 * `markWorkspaceActive` (store.ts) themselves, for example when a connection closes, so the idle time counts from the
 * last activity rather than from the last check that saw it.
 */
import type { OrgTx } from '@nexgile/db'
import type { StartReason } from './index.ts'

export interface WorkspaceActivitySource {
  /**
   * Open gateway connections to the workspace's runner, on every gateway instance (PLT-08, `gateway_connections`). `tx`: the organisation's transaction
   * of the caller, for one that holds a lock; it does not wait for a second connection to the database then, which others who wait for that lock may have.
   */
  openConnections(workspaceId: string, orgId: string, tx?: OrgTx): Promise<number>
  /**
   * Whether the runner is working (PLT-15's heartbeat, `runnerBusyFrom` in heartbeat.ts; RUN-08 decides what is
   * busy); null when unknown (no heartbeat of the active instance in the last 90 s).
   */
  runnerBusy(workspaceId: string, orgId: string, tx?: OrgTx): Promise<boolean | null>
}

/** How often the idle check runs (`runner.idle_check`). */
export const IDLE_CHECK_SECONDS = 60

/**
 * A stored wake that is due within this time holds the idle stop: two checks, so that neither the check just before
 * the wake nor the one between the wake and the runner's next heartbeat (every 30 s) stops the workspace. From its wake
 * time until its task starts the runner reports itself busy (`scheduled_run`).
 */
export const IDLE_WAKE_GUARD_SECONDS = 2 * IDLE_CHECK_SECONDS

/**
 * The idle time of an agent's workspace whose runner started before the organisation's list of allowed hosts changed
 * (resting-agents.ts): longer than the 30 seconds between two heartbeats, by which the runner says that it works.
 */
export const AGENT_NETWORK_REST_MINUTES = 0.75

/** The idle time of a workspace that woke up by itself and that nobody has used since. */
export const ALONE_STOP_MINUTES = 5

/** The reasons of a start that nobody asked for just then (`workspaces.desired_reason`). A heartbeat that tells of a person takes them away (heartbeat.ts). */
export const WAKES_BY_ITSELF = ['scheduled', 'github_event', 'gitlab_event', 'azure_devops_event', 'bitbucket_event'] as const satisfies readonly StartReason[]

/** How long a running workspace rests before the idle check stops it. */
export function idleMinutes(w: { idleStopMinutes: number; desiredReason: string | null; oldNetwork: boolean }): number {
  if (w.oldNetwork) return Math.min(AGENT_NETWORK_REST_MINUTES, w.idleStopMinutes)
  return (WAKES_BY_ITSELF as readonly (string | null)[]).includes(w.desiredReason) ? Math.min(ALONE_STOP_MINUTES, w.idleStopMinutes) : w.idleStopMinutes
}

const DEFAULTS: WorkspaceActivitySource = {
  openConnections: async () => 0,
  runnerBusy: async () => null,
}

const registered: Partial<WorkspaceActivitySource> = {}

/**
 * Register one or both halves of the activity source (PLT-08: `openConnections`, PLT-15: `runnerBusy`). A later
 * registration of a half replaces the earlier one. Returns a function that removes what this call registered (tests).
 */
export function registerWorkspaceActivitySource(part: Partial<WorkspaceActivitySource>): () => void {
  const mine: Partial<WorkspaceActivitySource> = {}
  if (part.openConnections) mine.openConnections = registered.openConnections = part.openConnections
  if (part.runnerBusy) mine.runnerBusy = registered.runnerBusy = part.runnerBusy
  return () => {
    if (mine.openConnections && registered.openConnections === mine.openConnections) delete registered.openConnections
    if (mine.runnerBusy && registered.runnerBusy === mine.runnerBusy) delete registered.runnerBusy
  }
}

/** The activity source as registered now, with the defaults for a half nobody registered. */
export function workspaceActivitySource(): WorkspaceActivitySource {
  return {
    openConnections: registered.openConnections ?? DEFAULTS.openConnections,
    runnerBusy: registered.runnerBusy ?? DEFAULTS.runnerBusy,
  }
}

/**
 * What the idle check does with one running workspace:
 * - `active`: a connection is open or the runner is busy; `last_active_at` becomes now;
 * - `unknown`: busy is not known (no heartbeat source, or no heartbeat for 90 s); it keeps running;
 * - `wait`: nothing is active, but the idle time has not passed yet, or a scheduled wake is due;
 * - `idle`: nothing is active and the idle time passed; it is stopped with reason `idle`.
 */
export type IdleVerdict = 'active' | 'unknown' | 'wait' | 'idle'

export interface IdleInputs {
  openConnections: number
  busy: boolean | null
  /** The last activity seen (null when none was ever seen). */
  lastActiveAt: Date | null
  /** When the workspace became `running` (its `state_changed_at`). */
  runningSince: Date
  idleStopMinutes: number
  /** The workspace's stored scheduled wake (`next_wake_at`), when it has one. */
  nextWakeAt?: Date | null
  now: Date
}

export function idleVerdict(i: IdleInputs): IdleVerdict {
  if (i.openConnections > 0 || i.busy === true) return 'active'
  if (i.busy === null) return 'unknown'
  if (i.nextWakeAt && i.nextWakeAt.getTime() - i.now.getTime() <= IDLE_WAKE_GUARD_SECONDS * 1000) return 'wait'
  const since = Math.max(i.lastActiveAt?.getTime() ?? 0, i.runningSince.getTime())
  return i.now.getTime() - since >= i.idleStopMinutes * 60_000 ? 'idle' : 'wait'
}
