/**
 * What `cloud-workspace:get-status`, `cloud-workspace:sync-repositories` and the push
 * `cloud-workspace:status-changed` carry (RUN-03): the state of each connected repository's checkout on
 * the cloud runner, and whether it is trusted (RUN-05). WEB-04 shows it and maps each error `code` to a
 * `cloud.*` string.
 *
 * `cloud-workspace:get-trust-summary` and `cloud-workspace:trust-repository` answer a `TrustSummary` (RUN-05):
 * what trusting a checkout would load, read from the repository and never run. Every value is plain text that
 * WEB-04 shows as text, never as HTML.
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
  /** Who trusted the checkout, when and at which commit (RUN-05); null while it is untrusted */
  trusted?: CloudRepositoryTrust | null
  /**
   * Files trusting loads that changed since the trusted commit, on the checkout's HEAD or on the fetched
   * default branch (RUN-05). Trust stays; every member sees the list. Empty when untrusted.
   */
  changedSinceTrust?: string[]
}

export interface CloudWorkspaceStatus {
  repositories: CloudRepositoryStatus[]
  /** When the current Git token expires (ISO), or null when the runner has none */
  tokenExpiresAt: string | null
  /**
   * The volume is full, so no chat or thread starts until files are deleted (RUN-09). In the answer of `get-status`;
   * when it changes, `status-changed` carries it alone.
   */
  diskFull?: boolean
}

/** A trusted checkout's record (RUN-05): `by` is the person's `sub`. */
export interface CloudRepositoryTrust {
  by: string
  /** ISO time */
  at: string
  commitSha: string
}

/** A hook file trusting would load: the events it runs on and its commands, cut at 2,000 characters each. */
export interface TrustSummaryHook {
  /** Relative to the checkout, with `/` separators */
  file: string
  events: string[]
  commands: string[]
}

/** `trust:refusal` where no repository is connected: nothing there is trusted, and nothing in it waits for that. */
export const TRUST_REFUSED_NO_REPOSITORY = 'Only a connected repository can be trusted in the cloud, and this workspace has none.'

/** `trust:refusal`, asked with `{ repository: true }`, of a folder in a connected repository: trusting that one trusts it. */
export interface TrustThroughRepository {
  /** `owner/repo` */
  nameWithOwner: string
  /** The checkout to trust */
  path: string
}

/** What trusting one checkout would load (RUN-05). Every file is relative to the checkout, with `/` separators. */
export interface TrustSummary {
  /** The checkout's folder on the runner */
  path: string
  /** `owner/repo` */
  nameWithOwner: string
  /** The commit checked out now: `cloud-workspace:trust-repository` needs it back */
  headSha: string
  trusted: CloudRepositoryTrust | null
  wouldLoad: {
    hooks: TrustSummaryHook[]
    agents: string[]
    steering: string[]
    skills: string[]
    /** AGENTS.md and CLAUDE.md files (any case), in the folder and below */
    contextFiles: string[]
    /** Other project files trust turns on: `.nexgile/browser.json`, mode files (`.nexgilemodes`, `.roomodes`, `.kilocodemodes`), mode rules (`.nexgile/rules*`) and command files */
    other: string[]
  }
  /** Files in the folders trust loads from that changed between `trusted.commitSha` and HEAD or the fetched default branch */
  changedSinceTrust: string[]
  /** Files in `wouldLoad` that are symbolic links resolving outside the checkout: such a checkout cannot be trusted */
  outsideLinks: string[]
  /** A list or a command was cut (500 entries a list, 2,000 characters a command, 256 KiB in all) */
  truncated: boolean
  /** The search for skills or context files stopped before every folder was visited: the lists may miss some deep inside */
  searchLimited?: boolean
}
