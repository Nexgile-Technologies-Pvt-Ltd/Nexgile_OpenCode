/**
 * RPO-3.2: the errors of a Git host that is reached with a connection's credential (GitLab, Azure DevOps, Bitbucket), whichever it is.
 * Each host's client throws its own names of these (`GitLabAccessError`, `AzureHostAccessError`, `BitbucketHostAccessError`); who catches them reads
 * these, and `provider` where the host's name matters. GitHub's come from its App's client (`modules/git/github/client.ts`);
 * `hostFailureOf` (host-errors.ts) brings all of them together.
 */

/** The hosts whose errors these are. */
export type ConnectedHost = 'gitlab' | 'azure_devops' | 'bitbucket'

export const isConnectedHost = (provider: string): provider is ConnectedHost => provider === 'gitlab' || provider === 'azure_devops' || provider === 'bitbucket'

/** What people call a host. */
export const HOST_NAMES: Readonly<Record<'github' | ConnectedHost, string>> = { github: 'GitHub', gitlab: 'GitLab', azure_devops: 'Azure DevOps', bitbucket: 'Bitbucket' }

/** `turned_off`: the kill switch of the host's connections is off for the organisation. */
export type HostAccessReason = 'no_credential' | 'credential_invalid' | 'credential_expired' | 'token_refused' | 'turned_off'

/** The connection cannot be used: no credential, one that the daily check marked invalid or expired, or the host refused it. */
export class HostAccessError extends Error {
  override readonly name: string = 'HostAccessError'
  constructor(
    readonly provider: ConnectedHost,
    readonly reason: HostAccessReason,
    message: string,
  ) {
    super(message)
  }
}

/** The credential is good and lacks a right: a scope of a GitLab or Bitbucket token, a permission of an Azure DevOps identity. */
export class HostScopeError extends Error {
  override readonly name: string = 'HostScopeError'
  constructor(
    readonly provider: ConnectedHost,
    readonly op: string,
    /** As the host calls it. */
    readonly scope: string,
    /** Whether the refused call writes. */
    readonly writes: boolean,
    message: string,
  ) {
    super(message)
  }
}

export class HostRateLimitError extends Error {
  override readonly name: string = 'HostRateLimitError'
  constructor(
    readonly provider: ConnectedHost,
    readonly op: string,
    readonly status: number,
    /** Epoch ms when the host takes calls again. */
    readonly resetAt: number,
  ) {
    super(`${HOST_NAMES[provider]} is limiting calls (${op}).`)
  }
}

export class HostRequestError extends Error {
  override readonly name: string = 'HostRequestError'
  constructor(
    readonly provider: ConnectedHost,
    readonly op: string,
    /** The host's status; null when it never answered. */
    readonly status: number | null,
    message: string,
    /** 5xx, a timeout or an unreachable host: another attempt may work. */
    readonly retryable: boolean,
    /** Epoch ms before which the host asked not to be called again (a 5xx with `Retry-After`). */
    readonly retryAt: number | null = null,
  ) {
    super(message)
  }
}

/** Azure DevOps' number of the error for a repository that is turned off in its project (**Disable repository**), with 403. */
const AZURE_REPOSITORY_OFF = 'VS403403'
/** The repository is there and nobody can read it until somebody turns it on again. */
export const isRepositoryOff = (err: HostRequestError): boolean => err.provider === 'azure_devops' && 'code' in err && err.code === AZURE_REPOSITORY_OFF

/** The host is down, slow or limiting calls: worth another attempt of a job. */
export const isHostUnavailable = (err: unknown): err is HostRequestError | HostRateLimitError => err instanceof HostRateLimitError || (err instanceof HostRequestError && err.retryable)

export const isHostError = (err: unknown): boolean => err instanceof HostAccessError || err instanceof HostScopeError || err instanceof HostRateLimitError || err instanceof HostRequestError
