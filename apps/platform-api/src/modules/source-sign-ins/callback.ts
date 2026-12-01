/**
 * The hosted source callback's steps (WEB-16 step 4), apart from HTTP: `runSourceCallback` takes the signed-in person
 * and the provider's query, and answers the `/oauth/done` result (with the source's slug once the person is known to
 * be allowed to see it) and the fields of the log line. Its ports are the database, the authorizer, the runners and
 * the audit sink in the service (`callbackPorts`), and fakes in `__tests__/callback.test.ts`.
 *
 * 1. nobody signed in: `signed_out`;
 * 2. the row of `sha256(state)` is read and marked consumed in one statement (`consume`): none, expired or used
 *    already is `expired`, so a link works once;
 * 3. another person than the one who started it: `wrong_account`, and the code is never used. `authz.denied`
 *    (`not_sign_in_starter`) goes to the organisation's log when that person is a member, else to the platform's;
 * 4. `workspace.connect` on the workspace and the owner or editor role (D11), else `forbidden` (`authz.denied` with the
 *    reason: `not_member`, `resource`, `workspace_viewer`);
 * 5. the workspace running within the route's own limit (60 s), else `workspace_unavailable`;
 * 6. the runner's `oauth:completeHosted` with exactly one of the code and the provider's `error` (a redirect with
 *    neither ends the runner's flow as `invalid_request` and is `error`): `ok`, `denied`, `expired`,
 *    `wrong_account`, or `error` (the exchange failed, `state_mismatch`, an answer that does not parse, a runner that
 *    refused or did not answer);
 * 7. `source.signed_in` (slug, result, the provider's standard OAuth error code) for every result from step 5 on, with
 *    the person as the actor.
 *
 * Neither the code, the state nor the provider's `error_description` goes into an answer, a log field or an audit row.
 */
import type { OAuthDoneResult, SourceCallbackQuery, WorkspaceRole } from '@nexgile/platform-client'
import { CompleteHostedResult, type CompleteHostedArgs } from '@nexgile/platform-client/internal'
import type { AuditSink } from '../../audit/sink.ts'
import type { CallRunner } from '../runners/call-runner.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { stateHashOf, type SignInRow } from './store.ts'

/** The platform service of the runner calls (`PLATFORM_SERVICES`). */
export const SOURCE_OAUTH_SERVICE = 'source-oauth'
/** How long the callback waits for a stopped workspace to start (PLT-07's own limit may be longer). */
export const CALLBACK_START_TIMEOUT_MS = 60_000
/** How long the runner has to finish a sign-in (the token exchange included). */
export const COMPLETE_TIMEOUT_MS = 30_000

/** Who the request comes from, as far as the callback cares. */
export type CallbackCaller = { kind: 'user'; userId: string } | { kind: 'other' }

/** Where the request came from, for the audit rows. */
export interface CallbackRequest {
  ip: string
  userAgent: string | null
  requestId: string
}

/** `workspace.connect` on the row's workspace: the role when allowed, why not otherwise. */
export type CallbackAccess = { allowed: true; role: WorkspaceRole | null } | { allowed: false; reason: string; member: boolean }

export interface CallbackPorts {
  now(): Date
  /** The sign-in whose state hashes to `hash`, marked consumed in the same statement; null when none is usable. */
  consume(hash: Buffer, at: Date): Promise<SignInRow | null>
  /** Whether `userId` is a member of `orgId`. */
  isMember(orgId: string, userId: string): Promise<boolean>
  /** `authorize()` for `workspace.connect` on the row's workspace, with the person's workspace role. */
  access(row: SignInRow, userId: string): Promise<CallbackAccess>
  /** Starts the workspace when it is stopped and resolves once its runner runs (PLT-07's `ensureRunning`). */
  ensureRunning(row: SignInRow, userId: string): Promise<unknown>
  callRunner: CallRunner
  audit: AuditSink['record']
  /** The route's own start limit (default 60 s). */
  startTimeoutMs?: number
}

export interface CallbackOutcome {
  result: OAuthDoneResult
  /** The source's slug, for `&source=` (only from step 5 on). */
  source?: string
  /** Fields of the `source_sign_in_callback` log line: ids and reason codes only. */
  log: Record<string, string>
}

/** Rejects when `promise` has not settled within `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RunnerCallError('workspace_unavailable', 'The workspace did not start in time.', 'start_timeout')), ms)
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/** What the runner's answer means for the person. */
export function resultOf(answer: CompleteHostedResult): OAuthDoneResult {
  if (answer.ok) return 'ok'
  switch (answer.reason) {
    case 'denied':
      return 'denied'
    case 'expired':
      return 'expired'
    case 'wrong_account':
      return 'wrong_account'
    default:
      // token_exchange_failed, state_mismatch
      return 'error'
  }
}

/** A short reason code of an error (its class or code), never its message. */
const codeOf = (err: unknown): string => {
  if (err instanceof RunnerCallError) return err.detail ? `${err.reason}:${err.detail}`.slice(0, 64) : err.reason
  const code = (err as { code?: unknown; reason?: unknown } | null)?.reason ?? (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[a-z0-9_.:-]{1,64}$/.test(code) ? code : 'failed'
}

export async function runSourceCallback(caller: CallbackCaller, query: SourceCallbackQuery, request: CallbackRequest, ports: CallbackPorts): Promise<CallbackOutcome> {
  // 1. Who is signed in.
  if (caller.kind !== 'user') return { result: 'signed_out', log: {} }
  const userId = caller.userId

  // 2. The recorded sign-in, consumed in the same statement.
  const state = query.state
  const row = state ? await ports.consume(stateHashOf(state), ports.now()) : null
  if (!state || !row) return { result: 'expired', log: { user_id: userId, reason: state ? 'not_found' : 'no_state' } }
  const ids = { org_id: row.orgId, workspace_id: row.workspaceId, flow_id: row.flowId, user_id: userId }

  const denied = (reason: string, member: boolean) =>
    ports.audit({
      action: 'authz.denied',
      orgId: member ? row.orgId : null,
      actor: { type: 'user', id: userId },
      target: member ? { type: 'workspace', id: row.workspaceId } : { type: 'organization', id: row.orgId },
      outcome: 'denied',
      details: { action: 'workspace.connect', reason },
      ...request,
    })

  // 3. The person who started it, and only them.
  if (row.userId !== userId) {
    await denied('not_sign_in_starter', await ports.isMember(row.orgId, userId))
    return { result: 'wrong_account', log: { ...ids, reason: 'not_sign_in_starter' } }
  }

  // 4. Still allowed to change the workspace's sources.
  const access = await ports.access(row, userId)
  if (!access.allowed || (access.role !== 'owner' && access.role !== 'editor')) {
    const reason = !access.allowed ? access.reason : access.role === 'viewer' ? 'workspace_viewer' : 'not_workspace_member'
    await denied(reason, access.allowed || access.member)
    return { result: 'forbidden', log: { ...ids, reason } }
  }

  let result: OAuthDoneResult = 'error'
  let reason: string | undefined
  let providerError: string | undefined
  try {
    // 5. A running workspace, within this route's own limit.
    await within(ports.ensureRunning(row, userId), ports.startTimeoutMs ?? CALLBACK_START_TIMEOUT_MS)
  } catch (err) {
    result = 'workspace_unavailable'
    reason = codeOf(err)
  }
  if (!reason) {
    // 6. The runner finishes the sign-in with exactly one of the code and the provider's error.
    const malformed = query.error === undefined && query.code === undefined
    const args: CompleteHostedArgs = { flowId: row.flowId, state }
    if (query.error !== undefined || malformed) args.error = (query.error || 'invalid_request').slice(0, 200)
    else args.code = query.code
    try {
      const raw = await ports.callRunner({ orgId: row.orgId, workspaceId: row.workspaceId }, 'oauth:completeHosted', [args], {
        service: SOURCE_OAUTH_SERVICE,
        actingFor: { userId },
        timeoutMs: COMPLETE_TIMEOUT_MS,
        wake: false,
      })
      const answer = CompleteHostedResult.safeParse(raw)
      if (!answer.success) {
        result = 'error'
        reason = 'runner_answer_invalid'
      } else if (malformed) {
        result = 'error'
        reason = 'no_code'
      } else {
        result = resultOf(answer.data)
        if (!answer.data.ok) {
          reason = answer.data.reason
          providerError = answer.data.providerError
        }
      }
    } catch (err) {
      if (!(err instanceof RunnerCallError)) throw err
      result = err.reason === 'workspace_unavailable' ? 'workspace_unavailable' : 'error'
      reason = codeOf(err)
    }
  }

  // 7. The audit row, with the person as the actor.
  await ports.audit({
    action: 'source.signed_in',
    orgId: row.orgId,
    actor: { type: 'user', id: userId },
    target: { type: 'workspace', id: row.workspaceId },
    outcome: result === 'ok' ? 'success' : 'failure',
    details: { source_slug: row.sourceSlug, result, ...(providerError ? { provider_error: providerError } : {}) },
    ...request,
  })
  return { result, source: row.sourceSlug, log: { ...ids, ...(reason ? { reason } : {}), ...(providerError ? { provider_error: providerError } : {}) } }
}
