/**
 * How the previews door (SHW-1, apps/platform-api/src/modules/previews) reaches an app that runs in a workspace: over
 * the runner's own port, beside its WebSocket RPC (docs/cloud/previews.md).
 *
 * - **HTTP:** the visitor's request goes to `PREVIEW_CALL_PREFIX` followed by its own path and query, with the token in
 *   `PREVIEW_CALL_TOKEN_HEADER`. The runner writes it to the app through the port router, never to an address.
 * - **WebSocket:** an upgrade of the same path; the runner passes its bytes on as they are.
 *
 * The token (`typ: nexgile-preview-call+jwt`, signed with PLT-09's keys, `kid` of `GET /internal/v1/jwks.json`) names
 * the workspace, the runner, the preview, the port and whose app it is. It says nothing about the visitor (but for a
 * person's own editor, SHW-6): the runner and the app do not learn who looks. It is good for many requests until it ends (60 s at most), for this one port only.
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
  /** SHW-6: the visitor, for a person's own editor only: the runner lets nobody else to it (`webEditorOwner`). */
  person: z.uuid().optional(),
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
  z.object({ state: z.literal('app'), owner: PreviewAppOwner, chat: PreviewAppOwner.nullable(), title: z.string().max(200).nullable(), command: z.string().max(500).nullable(), branch: z.string().max(300).nullish() }),
  z.object({ state: z.literal('no_listener') }),
  z.object({ state: z.literal('unknown_chat') }),
])
export type PreviewDescribeResult = z.infer<typeof PreviewDescribeResult>

/**
 * SHW-2: the state of the code that an app shows, on each answer of the app: the branch and the commit of the folder it runs in, as the runner reads them.
 * An app cannot write them itself (every header of ours is taken out of its answer).
 */
export const PREVIEW_CALL_BRANCH_HEADER = 'x-nexgile-preview-branch'
export const PREVIEW_CALL_COMMIT_HEADER = 'x-nexgile-preview-commit'

/** An app as a person may name it: a line of the list of what runs in the workspace. */
const RunningApp = z.object({ port: PreviewPort, owner: PreviewAppOwner, chat: PreviewAppOwner.nullable(), title: z.string().max(200).nullable(), command: z.string().max(500).nullable() })

/** `previews:apps`: every app that answers in the workspace now. */
export const PreviewAppsResult = z.object({ apps: z.array(RunningApp).max(200) })
export type PreviewAppsResult = z.infer<typeof PreviewAppsResult>

const App = { port: PreviewPort, owner: PreviewAppOwner, chat: PreviewAppOwner.optional() }

/**
 * `previews:start`: a visitor came, and the app does not run. The runner starts it as it was started before (it keeps the command and the folder; nobody
 * else says what is started), or says how far it is. Asked again and again while a waiting page is open. `again`: also after it failed.
 */
export const PreviewStartArgs = z.strictObject({ ...App, again: z.boolean().default(false) })
export type PreviewStartArgs = z.input<typeof PreviewStartArgs>

const Told = { command: z.string().max(500), startedAt: z.number().int(), output: z.string().max(8_000) }
export const PreviewStartResult = z.discriminatedUnion('state', [
  z.object({ state: z.literal('running') }),
  z.object({ state: z.literal('starting'), ...Told }),
  /** `exited`: with this code. `silent`: it runs, and nothing answers on the port after a long time. `not_started`: there was no place or no way to start it. */
  z.object({ state: z.literal('failed'), ...Told, why: z.enum(['exited', 'silent', 'not_started']), exitCode: z.number().int().nullable() }),
  /** Nobody knows how it was started, or it was stopped by a person. */
  z.object({ state: z.literal('unknown'), command: z.string().max(500).nullable() }),
  /** The chat is gone, or its thread was closed and with it the folder it worked in. */
  z.object({ state: z.literal('gone') }),
])
export type PreviewStartResult = z.infer<typeof PreviewStartResult>

/** The longest comment, in characters, and the largest picture with it, in bytes. */
export const PREVIEW_COMMENT_CHARS = 2_000
export const PREVIEW_PICTURE_BYTES = 1_500_000

/** Where on the page a comment stands. The app's own page says it, so all of it is somebody's text. */
export const PreviewPlace = z.strictObject({
  path: z.string().max(2_000),
  title: z.string().max(200),
  selector: z.string().max(500),
  tag: z.string().max(40),
  text: z.string().max(300),
  /** Pixels from the top left of the window, and the window. */
  rect: z.strictObject({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  window: z.strictObject({ width: z.number(), height: z.number() }),
})
export type PreviewPlace = z.infer<typeof PreviewPlace>

/** `previews:comment`: what a visitor wrote about the app, for its chat. The same `id` twice is one message. */
export const PreviewCommentArgs = z.strictObject({
  ...App,
  chat: PreviewAppOwner,
  id: z.uuid(),
  /** Who wrote it: the work that follows is theirs, with their rights. */
  by: z.strictObject({ id: z.uuid(), name: z.string().min(1).max(200) }),
  text: z.string().min(1).max(PREVIEW_COMMENT_CHARS),
  place: PreviewPlace.nullable(),
  picture: z.string().max(Math.ceil(PREVIEW_PICTURE_BYTES / 3) * 4).regex(/^[A-Za-z0-9+/]*={0,2}$/).nullable(),
})
export type PreviewCommentArgs = z.input<typeof PreviewCommentArgs>
/** `queued`: the thread takes it when it can. `closed`: the thread is over. `gone`: there is no such chat. `busy`: too much waits already. */
export const PreviewCommentResult = z.object({ state: z.enum(['sent', 'queued', 'closed', 'gone', 'busy', 'not_now']),
  /** It had come before: nothing happened now. */
  isAgain: z.boolean().optional(),
})
export type PreviewCommentResult = z.infer<typeof PreviewCommentResult>

/**
 * `previews:link`: the address for the text of the chat's pull request and its thread's report; null takes it out. `sharedUntil`: how long others may open
 * the app at all, also when no text says so; only for the app of a thread on a machine of its own (MCH-2), which is kept for them as long.
 */
export const PreviewLinkArgs = z.strictObject({ ...App, chat: PreviewAppOwner, url: z.string().max(400).startsWith('http').nullable(), until: z.number().int().nullable(), sharedUntil: z.number().int().nullable().optional() })
export type PreviewLinkArgs = z.input<typeof PreviewLinkArgs>
export const PreviewLinkResult = z.object({ state: z.enum(['kept', 'no_thread', 'gone']) })
export type PreviewLinkResult = z.infer<typeof PreviewLinkResult>
