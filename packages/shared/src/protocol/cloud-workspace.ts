/**
 * What `cloud-workspace:get-status`, `cloud-workspace:sync-repositories` and the push
 * `cloud-workspace:status-changed` carry (RUN-03): the state of each connected repository's checkout on
 * the cloud runner. WEB-04 shows it and maps each error `code` to a `cloud.*` string.
 */

export type CloudRepositoryState = 'cloning' | 'ready' | 'failed' | 'disconnected'

export type CloudRepositoryErrorCode =
  | 'not_connected'
  | 'invalid_repository'
  | 'auth_failed'
  | 'clone_timeout'
  | 'disk_full'
  | 'platform_unavailable'
  | 'git_error'

export interface CloudRepositoryStatus {
  /** `owner/repo` */
  nameWithOwner: string
  /** The checkout's folder on the runner */
  path: string
  state: CloudRepositoryState
  /** When the last clone or fetch finished (ISO), or null before the first */
  lastFetchedAt: string | null
  /**
   * Set when `state` is `failed`, or on a `ready` checkout whose last fetch failed (it still works, with the
   * commits it has): `message` is Git's last error line, with any token removed
   */
  error?: { code: CloudRepositoryErrorCode; message: string }
}

export interface CloudWorkspaceStatus {
  repositories: CloudRepositoryStatus[]
  /** When the current Git token expires (ISO), or null when the runner has none */
  tokenExpiresAt: string | null
}
