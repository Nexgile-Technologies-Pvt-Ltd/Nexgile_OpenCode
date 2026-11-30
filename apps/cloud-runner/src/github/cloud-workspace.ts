/**
 * The `cloudWorkspace` channels (RUN-03 step 9), registered only by the runner (`registerRunnerOwnHandlers`):
 * - `cloud-workspace:get-status` (viewer): each connected repository's checkout state and when the token expires;
 * - `cloud-workspace:sync-repositories` (editor, RUN-10's table): gets the connected list again, clones what is new
 *   and fetches the rest; one sync at a time, and a call while one runs gets its result;
 * - the push `cloud-workspace:status-changed`, with the status, after each change.
 *
 * Without GitHub access (dev mode without a platform) both answer an empty status.
 */
import type { RpcServer } from '@nexgile/server-core/transport'
import { RPC_CHANNELS, type CloudWorkspaceStatus } from '@nexgile/shared/protocol'

export interface CloudWorkspaceService {
  status(): CloudWorkspaceStatus
  sync(): Promise<CloudWorkspaceStatus>
}

const EMPTY: CloudWorkspaceStatus = { repositories: [], tokenExpiresAt: null }

let service: CloudWorkspaceService | null = null
let pushTo: RpcServer | null = null

export function setCloudWorkspaceService(next: CloudWorkspaceService | null): void {
  service = next
}

export function registerCloudWorkspaceHandlers(server: RpcServer): void {
  pushTo = server
  server.handle(RPC_CHANNELS.cloudWorkspace.GET_STATUS, () => service?.status() ?? EMPTY)
  server.handle(RPC_CHANNELS.cloudWorkspace.SYNC_REPOSITORIES, () => service?.sync() ?? EMPTY)
}

/** Sends the status to every client (the channel guard keeps it to members of the workspace). */
export function pushCloudWorkspaceStatus(status: CloudWorkspaceStatus): void {
  pushTo?.push(RPC_CHANNELS.cloudWorkspace.STATUS_CHANGED, { to: 'all' }, status)
}
