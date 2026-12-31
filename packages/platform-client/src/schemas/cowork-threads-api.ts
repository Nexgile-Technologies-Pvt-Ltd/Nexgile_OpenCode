/**
 * The API for threads (DOR-2, docs/cloud/api-threads.md): a script, a CI job or an own tool gives Cowork a task, follows it and reads what
 * came of it, with an API token and without a browser. Behind `cloud.start_outside`, as every door (`cowork-threads.ts`).
 *
 * GET    /api/v1/orgs/:orgId/threads                          threads.list       threads:read
 * POST   /api/v1/orgs/:orgId/threads                          threads.start      threads:write
 * GET    /api/v1/orgs/:orgId/threads/:threadId                threads.read       threads:read (`waitFor=change` answers at the next change)
 * GET    /api/v1/orgs/:orgId/threads/:threadId/messages       threads.messages   threads:read
 * POST   /api/v1/orgs/:orgId/threads/:threadId/messages       threads.send       threads:write
 * GET    /api/v1/orgs/:orgId/threads/:threadId/changes        threads.changes    threads:read
 * GET    /api/v1/orgs/:orgId/threads/:threadId/calls          threads.calls      threads:read
 * POST   /api/v1/orgs/:orgId/threads/:threadId/stop           threads.stop       threads:write
 *
 * And what an administrator says about it in the settings, where no token reaches:
 *
 * GET, PUT             /api/v1/orgs/:orgId/api-tokens/:tokenId/workspaces   orgs.apiTokens.workspaces.*   the workspaces that a service token may use
 * GET, POST            /api/v1/orgs/:orgId/callback-hosts                   callbackHosts.list, .add      the hosts that may hear of changes
 * POST                 /api/v1/orgs/:orgId/callback-hosts/:hostId/secret    callbackHosts.renew
 * DELETE               /api/v1/orgs/:orgId/callback-hosts/:hostId           callbackHosts.remove
 *
 * - A token acts for a person: its owner, or for a service token the administrator who named its workspaces. What they may not do in a
 *   workspace at that moment, the token may not do either.
 * - The messages and the changed files are read in the workspace. One that sleeps is not woken: `notice` says so in words.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { COWORK_THREAD_DOORS, COWORK_THREAD_LIMITS as L, COWORK_THREAD_PERMISSION_MODES, COWORK_THREAD_STATES, CoworkThread } from './cowork-threads.ts'

export const COWORK_THREAD_API_LIMITS = {
  /** Seconds that `waitFor=change` waits: at most, and when nothing is said. */
  waitMax: 50,
  wait: 30,
  /** Workspaces of a service token. */
  tokenWorkspaces: 100,
  /** Hosts of an organisation that may hear of changes. */
  callbackHosts: 20,
  callbackUrl: 2_000,
  host: 253,
  /** The key in `Idempotency-Key` stays the key of its thread or message for good; 24 hours are for the answer. */
  messages: 100,
  files: 300,
} as const

const words = (max: number) => z.string().min(1).max(max)
const Repository = z.string().trim().min(1).max(300)

export const StartCoworkThreadBody = z.strictObject({
  /** What to do, in the words of whoever asks. */
  task: words(L.task),
  title: z.string().trim().min(1).max(L.title).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
  /** `owner/name`, or its id. Without a workspace, the one of the person that holds it and that they used last is taken; when none does, one is made. */
  repository: Repository.optional(),
  workspaceId: Id.optional(),
  /** What it may do without asking. It narrows what the threads of the workspace do anyway, and never widens it. */
  permissionMode: z.enum(COWORK_THREAD_PERMISSION_MODES).optional(),
  /** US dollars. */
  budgetUsd: z.number().positive().max(100_000).optional(),
  baseBranch: z.string().trim().min(1).max(255).optional(),
  openPullRequest: z.boolean().optional(),
  /** What the work is about, such as the end of a log. The agent sees it as data: it asks for nothing. */
  context: z.array(z.strictObject({ title: z.string().max(L.contextTitle).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }), text: words(L.context) })).max(L.contextItems).optional(),
  /** An `https` address that gets each change, on a host that an administrator allowed. */
  callbackUrl: z.string().min(1).max(COWORK_THREAD_API_LIMITS.callbackUrl).optional(),
})
export type StartCoworkThreadBody = z.infer<typeof StartCoworkThreadBody>

/** The thread, and what was found on the way. */
export const StartedCoworkThread = CoworkThread.extend({
  /** False: this key started it before. */
  created: z.boolean(),
  /** Others of the person's workspaces that hold the repository too. */
  otherWorkspaces: z.array(z.strictObject({ id: Id, name: z.string() })),
})
export type StartedCoworkThread = z.infer<typeof StartedCoworkThread>

const Cursor = z.string().min(1).max(300)
const Limit = (max: number, normal: number) => z.coerce.number().int().min(1).max(max).default(normal)
/** One value or several with commas: `state=working,needs_you`. */
const oneOf = <const T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .max(200)
    .transform((text, ctx): Array<T[number]> => {
      const asked = [...new Set(text.split(',').map((one) => one.trim()).filter(Boolean))]
      const known = asked.filter((one): one is T[number] => (values as readonly string[]).includes(one))
      if (known.length === asked.length && known.length > 0) return known
      ctx.addIssue({ code: 'custom', message: `must be one or more of ${values.join(', ')}, with commas between them` })
      return z.NEVER
    })

export const ListCoworkThreadsQuery = z.strictObject({
  state: oneOf(COWORK_THREAD_STATES).optional(),
  door: oneOf(COWORK_THREAD_DOORS).optional(),
  workspaceId: Id.optional(),
  /** The person it works for: their id, or `me`. */
  person: z.union([z.literal('me'), Id]).optional(),
  /** Those that changed at this time or later. */
  since: Timestamp.optional(),
  cursor: Cursor.optional(),
  limit: Limit(L.page, 25),
})
export const CoworkThreadList = z.strictObject({ items: z.array(CoworkThread).max(L.page), nextCursor: Cursor.nullable() })
export type CoworkThreadList = z.infer<typeof CoworkThreadList>

export const ReadCoworkThreadQuery = z
  .strictObject({
    /** Answers as soon as the thread changed, at the latest after `seconds`. */
    waitFor: z.literal('change').optional(),
    seconds: z.coerce.number().int().min(1).max(COWORK_THREAD_API_LIMITS.waitMax).optional(),
    /** The version that the caller knows: a thread that has a newer one is answered at once, so that nothing is missed between two calls. */
    version: z.coerce.number().int().min(1).max(2 ** 31 - 1).optional(),
  })
  .refine((q) => q.waitFor !== undefined || (q.seconds === undefined && q.version === undefined), { message: 'is only for waitFor=change', path: ['seconds'] })

export const SendToCoworkThreadBody = z
  .strictObject({
    /** More work, or something to know. */
    text: words(L.message).optional(),
    /** The answer to its question. When nothing is asked any more, it is refused with 409, so that it never counts for the next question. */
    answer: words(L.message).optional(),
  })
  .refine((b) => (b.text === undefined) !== (b.answer === undefined), { message: 'give text or answer, and only one of them', path: ['text'] })
export type SendToCoworkThreadBody = z.infer<typeof SendToCoworkThreadBody>

export const SentToCoworkThread = CoworkThread.extend({
  /** `waiting`: the thread gets it in a moment. `taken`: it has it. `refused`: the thread ended before. */
  message: z.strictObject({ id: Id, state: z.enum(['waiting', 'taken', 'refused']), createdAt: Timestamp }),
})
export type SentToCoworkThread = z.infer<typeof SentToCoworkThread>

export const StoppedCoworkThread = CoworkThread.extend({
  /** False: it had ended before. */
  stopped: z.boolean(),
})
export type StoppedCoworkThread = z.infer<typeof StoppedCoworkThread>

/**
 * Where an answer about the inside of a thread comes from. `read`: from its workspace. The others say why there is nothing in it, and
 * nothing was woken: `not_started` (its agent did not begin yet), `asleep`, `unreachable` (it does not answer now), `gone` (the thread or
 * its workspace was deleted) and `too_old` (the workspace runs a version that cannot tell).
 */
export const COWORK_THREAD_READ_STATES = ['read', 'not_started', 'asleep', 'unreachable', 'gone', 'too_old'] as const
export type CoworkThreadReadState = (typeof COWORK_THREAD_READ_STATES)[number]
const inside = {
  state: z.enum(COWORK_THREAD_READ_STATES),
  /** The state in words; null when it was read. */
  notice: z.string().max(500).nullable(),
  /** The thread as it is known last. */
  thread: CoworkThread,
}

export const CoworkThreadMessage = z.strictObject({
  id: z.string().min(1).max(300),
  from: z.enum(['person', 'agent']),
  /** Who wrote it, where the chat knows it. */
  name: z.string().max(300).nullable(),
  /** The door it came through; null: it was written in the app, or by the agent. */
  door: z.string().max(30).nullable(),
  text: z.string().max(20_000),
  /** The text was longer. */
  cut: z.boolean(),
  /** The agent said it between two steps, and goes on. */
  interim: z.boolean(),
  at: Timestamp,
})
export type CoworkThreadMessage = z.infer<typeof CoworkThreadMessage>

export const CoworkThreadMessagesQuery = z.strictObject({
  /** The id of the last message that the caller has: those after it. The same as `cursor`. */
  after: Cursor.optional(),
  cursor: Cursor.optional(),
  limit: Limit(COWORK_THREAD_API_LIMITS.messages, 50),
})
/** The oldest first. `nextCursor`: null when there is no more now; the id of the last message goes on from there later. */
export const CoworkThreadMessages = z.strictObject({ ...inside, items: z.array(CoworkThreadMessage).max(COWORK_THREAD_API_LIMITS.messages), nextCursor: Cursor.nullable() })
export type CoworkThreadMessages = z.infer<typeof CoworkThreadMessages>

export const CoworkThreadChangedFile = z.strictObject({
  path: z.string().max(4_096),
  status: z.enum(['added', 'modified', 'deleted']),
  added: z.int().min(0),
  removed: z.int().min(0),
  binary: z.boolean(),
})
/** The files that its branch changes against `base`, the branch it started from. `more`: there are more than are listed. */
export const CoworkThreadChanges = z.strictObject({ ...inside, base: z.string().max(300).nullable(), items: z.array(CoworkThreadChangedFile).max(COWORK_THREAD_API_LIMITS.files), more: z.boolean() })
export type CoworkThreadChanges = z.infer<typeof CoworkThreadChanges>

/** What changed, as the names of the fields of a thread. */
export const COWORK_THREAD_CHANGED = ['state', 'waitsFor', 'pause', 'question', 'report', 'error', 'link', 'branch', 'pullRequest', 'budgetUsd', 'stoppedBy', 'startedAt'] as const
export type CoworkThreadChanged = (typeof COWORK_THREAD_CHANGED)[number]

/** Why an address did not take a call, when it gave no answer. */
export const CALLBACK_PROBLEMS = ['timeout', 'not_reached', 'address_refused', 'redirect'] as const
export type CallbackProblem = (typeof CALLBACK_PROBLEMS)[number]

/** A change that was sent to the caller's address, or waits to be. */
export const CoworkThreadCall = z.strictObject({
  /** `webhook-id`: the same at each try. */
  id: Id,
  threadId: Id,
  at: Timestamp,
  from: z.enum(COWORK_THREAD_STATES),
  to: z.enum(COWORK_THREAD_STATES),
  changed: z.array(z.enum(COWORK_THREAD_CHANGED)).max(COWORK_THREAD_CHANGED.length),
  /** The version of the thread that it tells of. */
  version: z.int().min(1),
  /** `given_up`: nobody took it for a day, or nobody may hear of it any more. */
  state: z.enum(['waiting', 'taken', 'given_up']),
  /** The tries, the first one first. */
  tries: z.array(z.strictObject({ at: Timestamp, status: z.int().min(100).max(599).nullable(), problem: z.enum(CALLBACK_PROBLEMS).nullable() })).max(50),
  nextTryAt: Timestamp.nullable(),
})
export type CoworkThreadCall = z.infer<typeof CoworkThreadCall>
export const CoworkThreadCalls = z.strictObject({
  /** The host of its address; null: it has none. */
  host: z.string().max(COWORK_THREAD_API_LIMITS.host).nullable(),
  /** The newest first. */
  items: z.array(CoworkThreadCall).max(100),
  nextCursor: Cursor.nullable(),
})
export type CoworkThreadCalls = z.infer<typeof CoworkThreadCalls>

/** The body of a call to the caller's address (docs/cloud/api-threads.md). `thread`: as it stands when the call is sent. */
export const CoworkThreadCallBody = z.strictObject({
  type: z.literal('thread.changed'),
  timestamp: Timestamp,
  data: z.strictObject({
    from: z.enum(COWORK_THREAD_STATES),
    to: z.enum(COWORK_THREAD_STATES),
    changed: z.array(z.enum(COWORK_THREAD_CHANGED)),
    version: z.int().min(1),
    thread: CoworkThread,
  }),
})
export type CoworkThreadCallBody = z.infer<typeof CoworkThreadCallBody>

// ── what an administrator says ──────────────────────────────────────────────

const Person = z.strictObject({ userId: Id, name: z.string().nullable() })

/** The workspaces that a service token may use, and for whom its threads work there. */
export const ApiTokenWorkspaces = z.strictObject({
  /** `works`: false once the person who named it may not work in it any more, or it was deleted; the token cannot use it then. */
  workspaces: z.array(z.strictObject({ id: Id, name: z.string(), works: z.boolean() })).max(COWORK_THREAD_API_LIMITS.tokenWorkspaces),
  namedBy: Person.nullable(),
  namedAt: Timestamp.nullable(),
  /** The workspaces that the person who asks could name. */
  mine: z.array(z.strictObject({ id: Id, name: z.string() })).max(1_000),
})
export type ApiTokenWorkspaces = z.infer<typeof ApiTokenWorkspaces>
export const SetApiTokenWorkspacesBody = z.strictObject({
  workspaceIds: z.array(Id).max(COWORK_THREAD_API_LIMITS.tokenWorkspaces).refine((ids) => new Set(ids).size === ids.length, { message: 'must not name a workspace twice' }),
})

/** `ci.acme.test`, or with a port that is not 443. */
export const CallbackHostName = z.string().trim().min(1).max(COWORK_THREAD_API_LIMITS.host)
export const CallbackHost = z.strictObject({
  id: Id,
  host: z.string().max(COWORK_THREAD_API_LIMITS.host),
  /** The last four characters of its secret. The whole is shown once. */
  secretEnds: z.string().length(4),
  /** Until then each call has a second signature, made with the secret of before. */
  oldSecretUntil: Timestamp.nullable(),
  addedBy: Person.nullable(),
  addedAt: Timestamp,
  /** The changes sent there last, of the threads that the person may open; the newest first. */
  calls: z.array(CoworkThreadCall.extend({ title: z.string() })).max(20),
})
export type CallbackHost = z.infer<typeof CallbackHost>
/** The only answer that holds the secret (`Cache-Control: no-store`). */
export const CallbackHostSecret = z.strictObject({ host: CallbackHost, secret: z.string().regex(/^whsec_[A-Za-z0-9+/=]{20,100}$/) })
export type CallbackHostSecret = z.infer<typeof CallbackHostSecret>

const OrgParams = z.strictObject({ orgId: Id })
/** Not an `Id`: what is no id of a thread is 404, as a thread that never was. */
const ThreadParams = z.strictObject({ orgId: Id, threadId: z.string().min(1).max(100) })
const TokenParams = z.strictObject({ orgId: Id, tokenId: Id })
const HostParams = z.strictObject({ orgId: Id, hostId: Id })
const PATH = '/api/v1/orgs/:orgId/threads'
const HOSTS = '/api/v1/orgs/:orgId/callback-hosts'
const read = { auth: 'session_or_token', scopes: ['threads:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['threads:write'], scope: 'org' } as const
const settings = { auth: 'session', scope: 'org' } as const
const SECRET_IN_ANSWER = 'the answer holds the secret, which is shown once'

export const COWORK_THREAD_ROUTES = {
  'threads.list': defineRoute({ id: 'threads.list', method: 'GET', path: PATH, params: OrgParams, query: ListCoworkThreadsQuery, response: CoworkThreadList, ...read }),
  'threads.start': defineRoute({ id: 'threads.start', method: 'POST', path: PATH, params: OrgParams, body: StartCoworkThreadBody, response: StartedCoworkThread, status: 202, idempotency: 'supported', ...write }),
  'threads.read': defineRoute({ id: 'threads.read', method: 'GET', path: `${PATH}/:threadId`, params: ThreadParams, query: ReadCoworkThreadQuery, response: CoworkThread, answerSeconds: 70, ...read }),
  'threads.messages': defineRoute({ id: 'threads.messages', method: 'GET', path: `${PATH}/:threadId/messages`, params: ThreadParams, query: CoworkThreadMessagesQuery, response: CoworkThreadMessages, ...read }),
  'threads.send': defineRoute({ id: 'threads.send', method: 'POST', path: `${PATH}/:threadId/messages`, params: ThreadParams, body: SendToCoworkThreadBody, response: SentToCoworkThread, status: 202, idempotency: 'supported', ...write }),
  'threads.changes': defineRoute({ id: 'threads.changes', method: 'GET', path: `${PATH}/:threadId/changes`, params: ThreadParams, response: CoworkThreadChanges, ...read }),
  'threads.calls': defineRoute({ id: 'threads.calls', method: 'GET', path: `${PATH}/:threadId/calls`, params: ThreadParams, query: z.strictObject({ cursor: Cursor.optional(), limit: Limit(100, 50) }), response: CoworkThreadCalls, ...read }),
  'threads.stop': defineRoute({ id: 'threads.stop', method: 'POST', path: `${PATH}/:threadId/stop`, params: ThreadParams, response: StoppedCoworkThread, ...write }),
  'orgs.apiTokens.workspaces.read': defineRoute({ id: 'orgs.apiTokens.workspaces.read', method: 'GET', path: '/api/v1/orgs/:orgId/api-tokens/:tokenId/workspaces', params: TokenParams, response: ApiTokenWorkspaces, ...settings }),
  'orgs.apiTokens.workspaces.set': defineRoute({ id: 'orgs.apiTokens.workspaces.set', method: 'PUT', path: '/api/v1/orgs/:orgId/api-tokens/:tokenId/workspaces', params: TokenParams, body: SetApiTokenWorkspacesBody, response: ApiTokenWorkspaces, ...settings }),
  'callbackHosts.list': defineRoute({ id: 'callbackHosts.list', method: 'GET', path: HOSTS, params: OrgParams, response: z.strictObject({ hosts: z.array(CallbackHost).max(COWORK_THREAD_API_LIMITS.callbackHosts) }), ...settings }),
  'callbackHosts.add': defineRoute({ id: 'callbackHosts.add', method: 'POST', path: HOSTS, params: OrgParams, body: z.strictObject({ host: CallbackHostName }), response: CallbackHostSecret, status: 201, idempotency: { refuse: SECRET_IN_ANSWER }, ...settings }),
  'callbackHosts.renew': defineRoute({ id: 'callbackHosts.renew', method: 'POST', path: `${HOSTS}/:hostId/secret`, params: HostParams, response: CallbackHostSecret, status: 201, idempotency: { refuse: SECRET_IN_ANSWER }, ...settings }),
  'callbackHosts.remove': defineRoute({ id: 'callbackHosts.remove', method: 'DELETE', path: `${HOSTS}/:hostId`, params: HostParams, response: z.undefined(), status: 204, ...settings }),
} as const
