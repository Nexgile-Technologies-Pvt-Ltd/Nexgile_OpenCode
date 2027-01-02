/**
 * The errors of the runners module that other modules and the routes see (PLT-07): `WorkspaceUnavailableError` for
 * `ensureRunning`, 503 without a provider, 402 for the default limits, and the conflicts of the access routes.
 */
import { ApiError } from '../../http/errors.ts'

/**
 * `ensureRunning` could not give a running runner: unknown or deleted workspace, failed, over the organisation's limit
 * (`quota`) or the environment's (`capacity`, OPS-13), too slow, its owner left the organisation (it runs again once an
 * admin transfers it), OPS-16's `cloud.runner.wake` is off, or an operator suspended it or its organisation (`suspended`,
 * OPS-13), the machine of the organisation on which it lies is away, removed or full (`machine`, MCH-9; the message says which), or a person
 * stopped it and the caller leaves such a one alone (`not_running`).
 */
export class WorkspaceUnavailableError extends Error {
  readonly code = 'workspace_unavailable'
  constructor(
    readonly reason: 'not_found' | 'deleted' | 'failed' | 'quota' | 'capacity' | 'timeout' | 'no_provider' | 'owner_left' | 'feature_disabled' | 'suspended' | 'machine' | 'machine_away' | 'not_running',
    message = `workspace_unavailable: ${reason}`,
    /** `cause`: the refusal as a route answers it, where there is one. */
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'WorkspaceUnavailableError'
  }
}

export function runnerProviderNotConfigured(): ApiError {
  return new ApiError('unavailable', 'Workspaces cannot run on this service: no runner provider is configured.', { details: { reason: 'runner_provider_not_configured' } })
}

/** 402 `quota_exceeded` for the organisation's workspace or concurrent-runner limit (until PLT-11's plans). */
/** 409: MCH-10, the size `gpu` where our cloud has no card for the organisation. */
export function noCardInCloud(): ApiError {
  return new ApiError('conflict', 'Our cloud has no machine with a graphics card for this organisation. Choose another size, or a machine of your own that has one.', { details: { reason: 'no_machine', problem: 'no_card' } })
}

export function quotaExceeded(limit: 'workspaces' | 'running', max: number): ApiError {
  const message =
    limit === 'workspaces'
      ? `The organisation has ${max} workspaces, its limit. Delete one to create another.`
      : `${max} workspaces of the organisation are running, its limit. Stop one to start another.`
  // PLT-11's shape: the limit key of the plans, its value and what is used (the limit itself), no reset for these.
  return new ApiError('quota_exceeded', message, { details: { limitKey: limit === 'workspaces' ? 'workspaces.max' : 'runners.running.max', limit: max, used: max, resetsAt: null } })
}

/** The plan limit (`details.limitKey`) that refused a create or a start, looked for through the causes of `err`; null when it is something else. */
export function planLimitOf(err: unknown): string | null {
  for (let e = err, depth = 0; e instanceof Error && depth < 5; e = e.cause, depth++) {
    if (!(e instanceof ApiError) || e.code !== 'quota_exceeded') continue
    const key = (e.details as { limitKey?: unknown } | undefined)?.limitKey
    return typeof key === 'string' ? key : ''
  }
  return null
}

/** 409 for a workspace that is being deleted. */
export function workspaceDeletedConflict(): ApiError {
  return new ApiError('conflict', 'This workspace is being deleted.', { details: { reason: 'workspace_deleted' } })
}

/** 409 for a start of a workspace whose owner left the organisation. */
/** A service token whose creator left (PLT-14): the workspace it would create would be owned by a non-member. */
export function tokenCreatorLeftConflict(): ApiError {
  return new ApiError('conflict', "This service token's creator is no longer a member, and a new workspace is owned by the person who made the token. Create a new token.", {
    details: { reason: 'token_creator_left' },
  })
}

export function ownerLeftConflict(): ApiError {
  return new ApiError('conflict', 'The owner of this workspace left the organisation. An organisation admin must transfer it to a new owner first.', { details: { reason: 'owner_left' } })
}
