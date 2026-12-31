/**
 * The platform connector (WEB-05 step 1): how a cloud workspace page gets its runner connection.
 *
 * 1. `workspaces.get`. A 404, a 403 `forbidden` (a member of the organisation who was not added, or whose access the
 *    owner took away), a workspace being deleted, or `myAccess` that cannot connect (`manage`, an admin's "Other
 *    workspaces" row, PLT-07) is not found: the page shows the not-found page and opens no WebSocket.
 * 2. Stopped: `workspaces.start`, once per call (owners, editors and viewers may wake a workspace, D11; a refusal
 *    is reported and the connector keeps waiting, since the gateway also wakes a stopped runner on connect).
 *    While all workspaces are busy it waits in line for its start (TIM-4), and the start-up view shows its place.
 * 3. Every `pollMs` until `running`, telling the page each state (`starting`, or `failed` with its reason).
 * 4. Running: the gateway's URL for this page's origin, with no token. The gateway authenticates the cookie session
 *    on the upgrade (PLT-08), so the browser never holds a runner token. The connection also names the organisation
 *    and the workspace (`platform`), so files over one message's limit go through object storage (WEB-14).
 *
 * The page aborts it (`signal`) when it goes away.
 */
import { PlatformApiError, workspaceRpcUrl, type Workspace, type WorkspaceState } from '@nexgile/platform-client'
import { isInLine } from '../../cloud/agents/state-labels'
import type { AgentsClient } from '../../cloud/agents/workspaces-store'
import type { RunnerConnection } from '../create-web-host'
import { workspaceAccessOf } from '../shared-app-host'

export const CONNECT_POLL_MS = 2_000
/** A failed workspace is read less often: only the person's Try again (or another tab's) moves it on. */
export const CONNECT_FAILED_POLL_MS = 5_000

export type CloudConnectStatus =
  /** Shows WEB-04's start-up view. */
  | { kind: 'starting'; state: WorkspaceState }
  /** `refusedStart`: the platform refused to start the stopped workspace. It is told as long as the workspace stays stopped. */
  | { kind: 'failed'; code: string; message?: string; refusedStart?: PlatformApiError }
  | { kind: 'ready' }

/** The connection of a running cloud workspace, with the workspace as the platform last answered it. */
export interface CloudRunnerConnection extends RunnerConnection {
  kind: 'cloud-runner'
  workspace: Workspace
}

export class CloudConnectError extends Error {
  constructor(readonly code: 'not_found' | 'aborted', message: string = code) {
    super(message)
    this.name = 'CloudConnectError'
  }
}

/** Whether this access level may open the workspace page (PLT-07, D11: viewers read only). */
export function mayConnect(access: Workspace['myAccess']): boolean {
  return access === 'owner' || access === 'editor' || access === 'viewer'
}

/** The workspace is gone for this page: deleted or being deleted. */
export function isGone(ws: Pick<Workspace, 'state' | 'desiredState'>): boolean {
  return ws.state === 'deleting' || ws.state === 'deleted' || ws.desiredState === 'deleted'
}

export interface ConnectArgs {
  orgId: string
  workspaceId: string
  signal: AbortSignal
  onStatus(status: CloudConnectStatus): void
  /** The platform (the tab's client by default). */
  client?: AgentsClient
  /** The page's origin (`location.origin` by default). */
  origin?: string
  pollMs?: number
  failedPollMs?: number
  /** An explicit chat submission can retry an earlier failure. Merely opening a page cannot. */
  retryFailedOnEntry?: boolean
  /** Waits `ms` or until `signal` aborts (tests pass a fake clock). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  /** Called with each answer of `workspaces.get` (the page's workspace cache). */
  onWorkspace?: (ws: Workspace) => void
}

function abortSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function notFound(error: unknown): boolean {
  return error instanceof PlatformApiError && (error.status === 404 || error.code === 'not_found')
}

/**
 * `workspaces.get` refused because this person has no access: PLT-07 answers 403 `forbidden` to a member of the
 * organisation who was not added (another organisation's members get 404). Not found for them, as a 404 is. Other 403
 * codes (`feature_disabled`) are not.
 */
export function noWorkspaceAccess(error: unknown): boolean {
  return error instanceof PlatformApiError && error.status === 403 && error.code === 'forbidden'
}

async function defaultClient(): Promise<AgentsClient> {
  return (await import('../../shell/platform')).platform
}

export async function connectToCloudWorkspace(args: ConnectArgs): Promise<CloudRunnerConnection> {
  const { orgId, workspaceId, signal } = args
  const client = args.client ?? (await defaultClient())
  const sleep = args.sleep ?? abortSleep
  const pollMs = args.pollMs ?? CONNECT_POLL_MS
  const failedPollMs = args.failedPollMs ?? CONNECT_FAILED_POLL_MS
  const aborted = () => new CloudConnectError('aborted')
  const params = { orgId, workspaceId }
  let started = false
  let canRetry = args.retryFailedOnEntry === true
  let refused: CloudConnectStatus | null = null
  let lastStatus = ''
  const tell = (status: CloudConnectStatus) => {
    const key = JSON.stringify(status)
    if (key === lastStatus) return
    lastStatus = key
    args.onStatus(status)
  }

  for (;;) {
    if (signal.aborted) throw aborted()
    let ws: Workspace | null = null
    try {
      ws = (await client.call('workspaces.get', { params }, { signal })).workspace
    } catch (error) {
      if (signal.aborted) throw aborted()
      if (notFound(error)) throw new CloudConnectError('not_found', 'workspaces.get answered 404')
      if (noWorkspaceAccess(error)) throw new CloudConnectError('not_found', 'workspaces.get answered 403: no access')
      // Any other refusal or a network failure: say so and read again
      const code = error instanceof PlatformApiError ? error.code : 'network'
      tell({ kind: 'failed', code, message: error instanceof Error ? error.message : String(error) })
    }
    if (signal.aborted) throw aborted()

    if (ws) {
      // Checked before the page hears of it, so a page it may not open never shows the name (title, start-up view)
      if (!mayConnect(ws.myAccess) || isGone(ws)) throw new CloudConnectError('not_found', `access ${ws.myAccess}, state ${ws.state}`)
      args.onWorkspace?.(ws)
      if (ws.state === 'running') {
        tell({ kind: 'ready' })
        return { url: workspaceRpcUrl(args.origin ?? window.location.origin, orgId, workspaceId), label: ws.name, kind: 'cloud-runner', workspace: ws, platform: { orgId, workspaceId }, role: workspaceAccessOf(ws.myAccess), ...(ws.myRights && { rights: ws.myRights }) }
      }
      if (isInLine(ws)) {
        // It is started already, and waits for a free workspace (TIM-4). Whoever takes it out of the line does not want it started again
        started = true
        canRetry = false
        refused = null
        tell({ kind: 'starting', state: 'stopped' })
        await sleep(pollMs, signal)
        continue
      }
      // A successful Start first changes desiredState. The worker may still
      // report the previous failure until it picks up that request.
      const waking = ws.desiredState === 'running' && (ws.state === 'failed' || ws.state === 'stopped')
      const retry = canRetry && ws.state === 'failed'
      canRetry = false
      if (ws.state === 'failed' && !waking && !retry) {
        tell({ kind: 'failed', code: ws.stateReason ?? 'failed' })
        await sleep(failedPollMs, signal)
        continue
      }
      // a refused start stays told while the workspace is stopped: the next read does not take the reason away
      if (ws.state !== 'stopped') refused = null
      tell(refused ?? { kind: 'starting', state: waking || retry ? 'starting' : ws.state })
      if ((ws.state === 'stopped' || retry) && !waking && !started) {
        started = true
        try {
          const answer = await client.call('workspaces.start', { params }, { signal })
          args.onWorkspace?.(answer.workspace)
          tell({ kind: 'starting', state: answer.workspace.state === 'failed' ? 'starting' : answer.workspace.state })
        } catch (error) {
          if (signal.aborted) throw aborted()
          if (notFound(error)) throw new CloudConnectError('not_found', 'workspaces.start answered 404')
          // feature_disabled (OPS-16's cloud.runner.wake), a quota or a viewer the platform refuses: the page says so
          if (error instanceof PlatformApiError) {
            refused = { kind: 'failed', code: error.code, message: error.message, refusedStart: error }
            tell(refused)
          } else {
            tell({ kind: 'failed', code: 'network' })
          }
        }
      }
    }
    await sleep(pollMs, signal)
  }
}
