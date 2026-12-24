/**
 * The `cloudWorkspace` channels (RUN-03 step 9), registered only by the runner (`registerRunnerOwnHandlers`):
 * - `cloud-workspace:get-status` (viewer): each connected repository's checkout state, when the token expires and whether
 *   the volume is full (RUN-09's watcher);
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
let diskFull = () => false

export function setCloudWorkspaceService(next: CloudWorkspaceService | null): void {
  service = next
}

/** RUN-09's watcher: whether the volume is full now. */
export function setDiskFullSource(next: () => boolean): void {
  diskFull = next
}

export function registerCloudWorkspaceHandlers(server: RpcServer): void {
  pushTo = server
  server.handle(RPC_CHANNELS.cloudWorkspace.GET_STATUS, () => ({ ...(service?.status() ?? EMPTY), diskFull: diskFull() }))
  server.handle(RPC_CHANNELS.cloudWorkspace.SYNC_REPOSITORIES, () => service?.sync() ?? EMPTY)
}

/**
 * Sends the status to every client (the channel guard keeps it to members of the workspace). A folder's trust follows
 * from it, the checkouts' own and that of the folder above them, so the pages ask for it again.
 */
export function pushCloudWorkspaceStatus(status: CloudWorkspaceStatus): void {
  pushTo?.push(RPC_CHANNELS.cloudWorkspace.STATUS_CHANGED, { to: 'all' }, status)
  pushTo?.push(RPC_CHANNELS.trust.CHANGED, { to: 'all' })
}
