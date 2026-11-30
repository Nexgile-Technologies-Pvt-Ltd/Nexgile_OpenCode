/**
 * The runner routes of the internal listener (PLT-15 step 2), with the schemas of runner-control.ts. They are part
 * of `ROUTES` (the binder binds them on the internal listener only, `auth: 'runner'`); a runner reaches them at
 * `NEXGILE_PLATFORM_URL`.
 *
 * POST /internal/v1/runner/register    runner.register    the bootstrap token (`nrb_…`), once
 * GET  /internal/v1/runner/workspace   runner.workspace   the session token (`nrs_…`)
 * POST /internal/v1/runner/refresh     runner.refresh     the session token
 * POST /internal/v1/runner/heartbeat   runner.heartbeat   the session token
 * POST /internal/v1/runner/git-credentials  runner.gitCredentials  the session token
 * GET  /internal/v1/runner/protector-key    runner.protectorKey    the session token
 * GET  /internal/v1/runner/secrets          runner.secrets         the session token
 * POST /internal/v1/runner/events           runner.events          the session token
 *
 * The credential names the runner instance, its workspace and organisation: no path, query or body field does. A
 * refused credential answers 401 `unauthenticated` with `details.reason`, one of `RUNNER_AUTH_REFUSALS`.
 * Bodies are at most 1 MiB. Routes that other issues add under `/internal/v1/runner/` follow the same rules.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import {
  GitCredentialsRequest,
  GitCredentialsResponse,
  ProtectorKeyResponse,
  RunnerHeartbeat,
  RunnerHeartbeatResponse,
  RunnerRefreshRequest,
  RunnerRefreshResponse,
  RunnerRegisterRequest,
  RunnerRegisterResponse,
  WorkspaceInfo,
  WorkspaceSecretsResponse,
} from './runner-control.ts'
import { RunnerEventsBody, RunnerEventsResponse } from './runner-events.ts'

/** Why a runner credential was refused (`details.reason` of the 401, and the audit and metrics reason). */
export const RUNNER_AUTH_REFUSALS = ['token_invalid', 'token_used', 'token_expired', 'token_revoked', 'instance_stopped'] as const
export type RunnerAuthRefusal = (typeof RUNNER_AUTH_REFUSALS)[number]

/** Bodies of the runner routes are at most this many bytes (PLT-15 step 10). */
export const RUNNER_MAX_BODY_BYTES = 1024 * 1024

/** The details of a refused runner credential. */
export const RunnerAuthRefusalDetails = z.object({ reason: z.enum(RUNNER_AUTH_REFUSALS) })

export const RUNNER_ROUTES = {
  'runner.register': defineRoute({
    id: 'runner.register',
    method: 'POST',
    path: '/internal/v1/runner/register',
    body: RunnerRegisterRequest,
    response: RunnerRegisterResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.workspace': defineRoute({
    id: 'runner.workspace',
    method: 'GET',
    path: '/internal/v1/runner/workspace',
    response: WorkspaceInfo,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.refresh': defineRoute({
    id: 'runner.refresh',
    method: 'POST',
    path: '/internal/v1/runner/refresh',
    body: RunnerRefreshRequest,
    response: RunnerRefreshResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.heartbeat': defineRoute({
    id: 'runner.heartbeat',
    method: 'POST',
    path: '/internal/v1/runner/heartbeat',
    body: RunnerHeartbeat,
    response: RunnerHeartbeatResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.gitCredentials': defineRoute({
    id: 'runner.gitCredentials',
    method: 'POST',
    path: '/internal/v1/runner/git-credentials',
    body: GitCredentialsRequest,
    response: GitCredentialsResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
  'runner.protectorKey': defineRoute({
    id: 'runner.protectorKey',
    method: 'GET',
    path: '/internal/v1/runner/protector-key',
    response: ProtectorKeyResponse,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.secrets': defineRoute({
    id: 'runner.secrets',
    method: 'GET',
    path: '/internal/v1/runner/secrets',
    response: WorkspaceSecretsResponse,
    auth: 'runner',
    scope: 'none',
  }),
  'runner.events': defineRoute({
    id: 'runner.events',
    method: 'POST',
    path: '/internal/v1/runner/events',
    body: RunnerEventsBody,
    response: RunnerEventsResponse,
    auth: 'runner',
    scope: 'none',
    maxBodyBytes: RUNNER_MAX_BODY_BYTES,
  }),
} as const
