/**
 * The words for a workspace's state and for a repository's checkout (WEB-04 step 11: later issues keep these names).
 *
 * - `cloud.workspace.state.<state>`: every PLT-07 state, shown as a badge with text (never colour only).
 * - `cloud.workspace.error.<reason>`: why a workspace is `failed` (PLT-07's `WORKSPACE_FAILURE_REASONS`), with a
 *   generic text for a reason this build does not know.
 * - `cloud.workspace.reason.<reason>`: a note under a stopped workspace when the platform stopped it for a reason
 *   worth saying (idle, a removed repository, the owner left); ordinary reasons (started, stopped by a person) have
 *   none.
 * - `cloud.workspace.repository.state.<state>` and `cloud.workspace.repository.error.<code>`: RUN-03's checkout states and error codes.
 *
 * Every key is written out here, so the i18n lints see each one (no key is built from a value).
 */
import { WORKSPACE_FAILURE_REASONS, type PlaceProblem, type Workspace, type WorkspaceFailureReason, type WorkspaceState } from '@nexgile/platform-client'
import type { CloudRepositoryErrorCode, CloudRepositoryState, CloudRepositoryStatus } from '@nexgile/shared/protocol'

export const WORKSPACE_STATE_KEYS: Readonly<Record<WorkspaceState, string>> = {
  pending: 'cloud.workspace.state.pending',
  provisioning: 'cloud.workspace.state.provisioning',
  starting: 'cloud.workspace.state.starting',
  running: 'cloud.workspace.state.running',
  stopping: 'cloud.workspace.state.stopping',
  stopped: 'cloud.workspace.state.stopped',
  failed: 'cloud.workspace.state.failed',
  deleting: 'cloud.workspace.state.deleting',
  deleted: 'cloud.workspace.state.deleted',
}

/** TIM-4: all workspaces are busy, and this one starts by itself when its turn has come. Until then nobody has to press Start. */
export function isInLine(ws: Pick<Workspace, 'desiredState' | 'line'>): boolean {
  return ws.line !== undefined && ws.desiredState === 'stopped'
}

/** Its machine was removed from the organisation (MCH-9), or the pool that it waited for was (MCH-10): it can only be deleted. */
export const hasLostItsPlace = (ws: Pick<Workspace, 'runsOn'>): boolean => ws.runsOn?.state === 'removed' || ws.runsOn?.state === 'no_pool'

/** The words for a workspace's badge: that it waits in line, or its state. */
export function stateKeyOf(ws: Pick<Workspace, 'state' | 'desiredState' | 'line'>): string {
  return isInLine(ws) ? 'cloud.workspace.state.inLine' : WORKSPACE_STATE_KEYS[shownState(ws)]
}

/** States a workspace passes through on its way to another: the lists poll every 2 s while one is shown. */
export const PASSING_STATES: ReadonlySet<WorkspaceState> = new Set<WorkspaceState>(['pending', 'provisioning', 'starting', 'stopping', 'deleting'])

export function isPassingState(state: WorkspaceState): boolean {
  return PASSING_STATES.has(state)
}

/** Whether the workspace will be in another state soon, without a press: the lists read it often until then. */
export function isPassing(ws: Pick<Workspace, 'state' | 'desiredState' | 'line'>): boolean {
  return isInLine(ws) || isPassingState(shownState(ws))
}

/**
 * The state to show. An answer to Stop, Start or Delete still has the state from before, with what was asked for in
 * `desiredState`: until the platform acts, the workspace is on its way there, not as it was.
 */
export function shownState(ws: Pick<Workspace, 'state' | 'desiredState'>): WorkspaceState {
  if (ws.desiredState === 'deleted') return ws.state === 'deleted' ? 'deleted' : 'deleting'
  if (ws.desiredState === 'running') return ws.state === 'stopped' || ws.state === 'failed' ? 'starting' : ws.state
  return ws.state === 'pending' || ws.state === 'provisioning' || ws.state === 'starting' || ws.state === 'running' ? 'stopping' : ws.state
}

export const WORKSPACE_ERROR_KEYS: Readonly<Record<WorkspaceFailureReason, string>> = {
  start_timeout: 'cloud.workspace.error.start_timeout',
  crash_loop: 'cloud.workspace.error.crash_loop',
  provider_error: 'cloud.workspace.error.provider_error',
  quota: 'cloud.workspace.error.quota',
  machine_away: 'cloud.workspace.error.machine_away',
  machine_removed: 'cloud.workspace.error.machine_removed',
}
export const WORKSPACE_ERROR_UNKNOWN_KEY = 'cloud.workspace.error.unknown'

/** The words for a `failed` workspace's `stateReason`; generic for a reason this build does not know (or none). */
export function workspaceErrorKey(reason: string | null): string {
  return reason !== null && (WORKSPACE_FAILURE_REASONS as readonly string[]).includes(reason) ? WORKSPACE_ERROR_KEYS[reason as WorkspaceFailureReason] : WORKSPACE_ERROR_UNKNOWN_KEY
}

/** Why the organisation's own machines take no new workspace now (MCH-9). */
export const PLACE_PROBLEM_KEYS: Readonly<Record<PlaceProblem, string>> = {
  none: 'cloud.newWorkspace.place.problem.none',
  away: 'cloud.newWorkspace.place.problem.away',
  paused: 'cloud.newWorkspace.place.problem.paused',
  full: 'cloud.newWorkspace.place.problem.full',
  disk: 'cloud.newWorkspace.place.problem.disk',
  too_small: 'cloud.newWorkspace.place.problem.tooSmall',
  no_card: 'cloud.newWorkspace.place.problem.noCard',
  other_system: 'cloud.newWorkspace.place.problem.otherSystem',
  not_trusted: 'cloud.newWorkspace.place.problem.notTrusted',
  clock: 'cloud.newWorkspace.place.problem.clock',
  outdated: 'cloud.newWorkspace.place.problem.outdated',
  not_ready: 'cloud.newWorkspace.place.problem.notReady',
}
/** The same as `PLACE_PROBLEM_KEYS` for the machines of one pool. */
export const POOL_PROBLEM_KEYS: Readonly<Record<PlaceProblem, string>> = {
  none: 'cloud.newWorkspace.place.poolProblem.none',
  away: 'cloud.newWorkspace.place.poolProblem.away',
  paused: 'cloud.newWorkspace.place.poolProblem.paused',
  full: 'cloud.newWorkspace.place.poolProblem.full',
  disk: 'cloud.newWorkspace.place.poolProblem.disk',
  too_small: 'cloud.newWorkspace.place.poolProblem.tooSmall',
  no_card: 'cloud.newWorkspace.place.poolProblem.noCard',
  other_system: 'cloud.newWorkspace.place.poolProblem.otherSystem',
  not_trusted: 'cloud.newWorkspace.place.poolProblem.notTrusted',
  clock: 'cloud.newWorkspace.place.poolProblem.clock',
  outdated: 'cloud.newWorkspace.place.poolProblem.outdated',
  not_ready: 'cloud.newWorkspace.place.poolProblem.notReady',
}

/** Reasons a workspace was stopped that the person should be told (PLT-07's `StopReason`s other than a person's stop). */
export const WORKSPACE_REASON_KEYS = {
  idle: 'cloud.workspace.reason.idle',
  quota: 'cloud.workspace.reason.quota',
  repository_removed: 'cloud.workspace.reason.repository_removed',
  owner_left: 'cloud.workspace.reason.owner_left',
  owner_changed: 'cloud.workspace.reason.owner_changed',
  // OPS-13: an operator suspended the workspace or its organisation
  suspended: 'cloud.workspace.reason.suspended',
  // MCH-10: an admin emptied its machine, or a pool keeps it out of our cloud
  machine_emptied: 'cloud.workspace.reason.machine_emptied',
  only_on_machines: 'cloud.workspace.reason.only_on_machines',
} as const

/**
 * A workspace stopped for one of these waits for a person to start it: somebody pressed Stop, or the platform may not run
 * it. An open page starts one that only fell asleep, and must not undo these: a forgotten tab used to start a workspace
 * again the moment its owner stopped it.
 */
const WAITS_FOR_A_START: ReadonlySet<string> = new Set(['api_stop', 'quota', 'repository_removed', 'owner_left', 'owner_changed', 'suspended', 'abuse', 'machine_emptied', 'only_on_machines'])

export function waitsForAStart(ws: { state: WorkspaceState; stateReason: string | null }): boolean {
  return (ws.state === 'stopped' || ws.state === 'stopping') && ws.stateReason !== null && WAITS_FOR_A_START.has(ws.stateReason)
}

/** `stateReason` values that need no note: a start, a person's stop, the platform's own steps. */
export const SILENT_REASONS: ReadonlySet<string> = new Set([
  'created', 'provisioned', 'api_start', 'api_stop', 'api_delete', 'connect', 'scheduled', 'github_event', 'platform_call', 'crash_restart',
])

/**
 * The note for a stopped workspace's reason, or null (no reason, an ordinary one, or one this build does not know). That
 * its owner left is over once an admin passed it on: the new owner only has to start it.
 */
export function workspaceReasonKey(state: WorkspaceState, reason: string | null, owner?: { left: boolean }): string | null {
  if (state !== 'stopped' || reason === null || (reason === 'owner_left' && owner?.left === false)) return null
  return Object.hasOwn(WORKSPACE_REASON_KEYS, reason) ? WORKSPACE_REASON_KEYS[reason as keyof typeof WORKSPACE_REASON_KEYS] : null
}

export const REPOSITORY_STATE_KEYS: Readonly<Record<CloudRepositoryState, string>> = {
  cloning: 'cloud.workspace.repository.state.cloning',
  ready: 'cloud.workspace.repository.state.ready',
  failed: 'cloud.workspace.repository.state.failed',
  disconnected: 'cloud.workspace.repository.state.disconnected',
}

export const REPOSITORY_ERROR_KEYS: Readonly<Record<CloudRepositoryErrorCode, string>> = {
  not_connected: 'cloud.workspace.repository.error.not_connected',
  invalid_repository: 'cloud.workspace.repository.error.invalid_repository',
  auth_failed: 'cloud.workspace.repository.error.auth_failed',
  clone_timeout: 'cloud.workspace.repository.error.clone_timeout',
  disk_full: 'cloud.workspace.repository.error.disk_full',
  platform_unavailable: 'cloud.workspace.repository.error.platform_unavailable',
  git_error: 'cloud.workspace.repository.error.git_error',
}
export const REPOSITORY_ERROR_UNKNOWN_KEY = 'cloud.workspace.repository.error.unknown'

/**
 * What went wrong with a repository, in the order to read it. A failed fetch leaves the checkout as it was (#1225): it
 * says so first, and then only a reason that is as true of a fetch as of a checkout.
 */
export function repositoryProblemKeys(repo: Pick<CloudRepositoryStatus, 'state' | 'error'>): string[] {
  if (!repo.error) return []
  const reason = repositoryErrorKey(repo.error.code)
  if (repo.state !== 'ready') return [reason]
  return ['cloud.workspace.repository.fetchFailed', ...(FETCH_REASONS.has(repo.error.code) ? [reason] : [])]
}
const FETCH_REASONS: ReadonlySet<string> = new Set<CloudRepositoryErrorCode>(['not_connected', 'auth_failed', 'platform_unavailable'])

export function repositoryErrorKey(code: string | undefined): string {
  return code !== undefined && Object.hasOwn(REPOSITORY_ERROR_KEYS, code) ? REPOSITORY_ERROR_KEYS[code as CloudRepositoryErrorCode] : REPOSITORY_ERROR_UNKNOWN_KEY
}
