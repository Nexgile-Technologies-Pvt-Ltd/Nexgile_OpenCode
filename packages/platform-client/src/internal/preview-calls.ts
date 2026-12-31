/**
 * How the previews door (SHW-1, apps/platform-api/src/modules/previews) reaches an app that runs in a workspace: over
 * the runner's own port, beside its WebSocket RPC (docs/cloud/previews.md).
 *
 * - **HTTP:** the visitor's request goes to `PREVIEW_CALL_PREFIX` followed by its own path and query, with the token in
 *   `PREVIEW_CALL_TOKEN_HEADER`. The runner writes it to the app through the port router, never to an address.
 * - **WebSocket:** an upgrade of the same path; the runner passes its bytes on as they are.
 *
 * The token (`typ: nexgile-preview-call+jwt`, signed with PLT-09's keys, `kid` of `GET /internal/v1/jwks.json`) names
 * the workspace, the runner, the preview, the port and whose app it is. It says nothing about the visitor: the runner
 * and the app do not learn who looks. It is good for many requests until it ends (60 s at most), for this one port only.
 *
 * Every answer carries `PREVIEW_CALL_RESULT_HEADER`: `app` when it is the app's own, else why there is none
 * (`PREVIEW_CALL_PROBLEMS`), with an empty body. An app's own header of this name is taken away on the runner, so an app
 * cannot pretend that it does not run. Browser-safe: zod only.
 */
import { z } from 'zod'
import { RUNNER_TOKEN_MAX_LIFETIME_SECONDS } from './runner-token.ts'

export const PREVIEW_CALL_TOKEN_TYP = 'nexgile-preview-call+jwt'

/** Longest lifetime of the token (`exp - iat`), in seconds. */
export const PREVIEW_CALL_MAX_LIFETIME_SECONDS = RUNNER_TOKEN_MAX_LIFETIME_SECONDS

/** Before the visitor's own path, which starts with `/`. */
export const PREVIEW_CALL_PREFIX = '/preview'

export const PREVIEW_CALL_TOKEN_HEADER = 'x-nexgile-preview-token'
/** Names (comma-separated) of headers that the way between adds by itself and that the visitor did not send. */
export const PREVIEW_CALL_WITHOUT_HEADER = 'x-nexgile-preview-without'
export const PREVIEW_CALL_RESULT_HEADER = 'x-nexgile-preview'
/** The value of `PREVIEW_CALL_RESULT_HEADER` on an answer that is the app's. */
export const PREVIEW_CALL_FROM_APP = 'app'

/**
 * Why a call has no answer of the app: the token does not count, the switch is off, nothing listens on the port, the
 * chat is gone, too many connections are open, or the app closed the connection without an answer.
 */
export const PREVIEW_CALL_PROBLEMS = ['refused', 'off', 'no_listener', 'thread_ended', 'busy', 'no_answer'] as const
export type PreviewCallProblem = (typeof PREVIEW_CALL_PROBLEMS)[number]

/** The HTTP status of each problem on the way to the door. */
export const PREVIEW_CALL_PROBLEM_STATUS: Record<PreviewCallProblem, number> = {
  refused: 403,
  off: 403,
  no_listener: 502,
  thread_ended: 410,
  busy: 503,
  no_answer: 502,
}

export function isPreviewCallProblem(value: unknown): value is PreviewCallProblem {
  return typeof value === 'string' && (PREVIEW_CALL_PROBLEMS as readonly string[]).includes(value)
}

/** Whose app it is, as the dev-server host knows it: a chat's id, `thread-app-<id>` or `project-run-<id>`. */
export const PreviewAppOwner = z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)

/** A port an app may be shared on. Lower ones need rights that a workspace's commands do not have. */
export const PreviewPort = z.number().int().min(1024).max(65_535)

export const PreviewCallClaims = z.strictObject({
  iss: z.string().url(), // PLATFORM_PUBLIC_URL
  aud: z.string().startsWith('nexgile-runner:'), // 'nexgile-runner:<workspaceId>'
  sub: z.uuid(), // the preview
  org: z.uuid(),
  ws: z.uuid(),
  rid: z.uuid(),
  scope: z.literal('preview'),
  port: PreviewPort,
  owner: PreviewAppOwner,
  /** The chat it belongs to: without it (deleted), the app is not reached any more. */
  chat: PreviewAppOwner.optional(),
  jti: z.uuid(),
  iat: z.number().int(),
  exp: z.number().int(), // exp - iat <= 60
})
export type PreviewCallClaims = z.infer<typeof PreviewCallClaims>

/** `previews:describe`, which platform-api asks before it makes a preview: is there an app, and whose. */
export const PreviewDescribeArgs = z.strictObject({
  port: PreviewPort,
  /** The chat the person shares from: its own app is found before another one on the same port. */
  sessionId: PreviewAppOwner.optional(),
})
export type PreviewDescribeArgs = z.infer<typeof PreviewDescribeArgs>

export const PreviewDescribeResult = z.discriminatedUnion('state', [
  z.object({ state: z.literal('app'), owner: PreviewAppOwner, chat: PreviewAppOwner.nullable(), title: z.string().max(200).nullable(), command: z.string().max(500).nullable() }),
  z.object({ state: z.literal('no_listener') }),
  z.object({ state: z.literal('unknown_chat') }),
])
export type PreviewDescribeResult = z.infer<typeof PreviewDescribeResult>
