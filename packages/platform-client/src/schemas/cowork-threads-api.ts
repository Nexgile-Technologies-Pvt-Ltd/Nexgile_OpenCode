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
 * GET    /api/v1/orgs/:orgId/threads/:threadId/patch          threads.patch      threads:read (the changes as `git apply` takes them, CLI-2)
 * GET    /api/v1/orgs/:orgId/threads/:threadId/asks           threads.asks       threads:read (what it asks a person to approve, CLI-2)
 * POST   /api/v1/orgs/:orgId/threads/:threadId/asks/:askId    threads.answer     a person who is signed in, in the app or in the terminal; no token
 * GET    /api/v1/orgs/:orgId/threads/:threadId/calls          threads.calls      threads:read
 * POST   /api/v1/orgs/:orgId/threads/:threadId/stop           threads.stop       threads:write
 * GET    /api/v1/threads/places                               threads.places     threads:read (the caller's organisations, and which one has a repository, CLI-2)
 *
 * And what an administrator says about it in the settings, where no token reaches:
 *
 * GET, PUT             /api/v1/orgs/:orgId/api-tokens/:tokenId/workspaces   orgs.apiTokens.workspaces.*   the workspaces that a service token may use
 * GET, POST            /api/v1/orgs/:orgId/callback-hosts                   callbackHosts.list, .add      the hosts that may hear of changes
 * POST                 /api/v1/orgs/:orgId/callback-hosts/:hostId/secret    callbackHosts.renew
 * DELETE               /api/v1/orgs/:orgId/callback-hosts/:hostId           callbackHosts.remove
 * GET                  /api/v1/orgs/:orgId/thread-doors                     threadDoors.list               the ways in that an administrator can close
 * PUT                  /api/v1/orgs/:orgId/thread-doors/:door               threadDoors.set                `isOpen`: false closes it for the whole organisation
 *
 * - A token acts for a person: its owner, or for a service token the administrator who named its workspaces. What they may not do in a
 *   workspace at that moment, the token may not do either.
 * - The computer's own sign-in (`nexgile cloud login`) reaches these routes too, with the OAuth scopes `cowork:read`, `cowork:write` and `cowork:approve`.
 *   Other AI tools with such a scope use `/mcp`.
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
  /** Bytes of the changes that may come with a start (CLI-2), and of the whole request. */
  changesBytes: 5 * 1024 * 1024,
  startBodyBytes: 8 * 1024 * 1024,
  /** Addresses of a folder's repository, and organisations of a person. */
  remotes: 20,
  places: 100,
} as const

const words = (max: number) => z.string().min(1).max(max)
const Repository = z.string().trim().min(1).max(300)

/**
 * Changes that are at no host yet (CLI-2): the output of `git diff --binary --full-index <baseCommit>`. The thread's folder begins with them, not
 * committed, on a branch that begins at `baseCommit`, which the repository has at its host.
 */
export const CoworkThreadSentChanges = z.strictObject({
  baseCommit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, { message: 'must be the whole id of a commit, in small letters' }),
  /** In base64 when `encoding` says so: a patch is not always UTF-8. At most `changesBytes` when it is decoded. */
  patch: z.string().min(1),
  encoding: z.enum(['utf-8', 'base64']).default('utf-8'),
})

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
  changes: CoworkThreadSentChanges.optional(),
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
  /** The beginning of an id, or a whole one: people type the first letters. */
  id: z.string().regex(/^[0-9a-f]{4}[0-9a-f-]{0,32}$/i, { message: 'must be the beginning of the id of a thread, 4 characters or more' }).optional(),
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
  /** `step`: something that the agent did; only with `steps=true`. `text` says what it was done with, such as the command. */
  from: z.enum(['person', 'agent', 'step']),
  /** Who wrote it, where the chat knows it. */
  name: z.string().max(300).nullable(),
  /** The door it came through; null: it was written in the app, or by the agent. */
  door: z.string().max(30).nullable(),
  text: z.string().max(20_000),
  /** The text was longer. */
  cut: z.boolean(),
  /** The agent said it between two steps, and goes on. */
  interim: z.boolean(),
  /** Of a step: the tool, and how far it is. */
  tool: z.string().max(200).optional(),
  step: z.enum(['running', 'done', 'failed']).optional(),
  at: Timestamp,
})
export type CoworkThreadMessage = z.infer<typeof CoworkThreadMessage>

export const CoworkThreadMessagesQuery = z.strictObject({
  /** The id of the last message that the caller has: those after it. The same as `cursor`. */
  after: Cursor.optional(),
  cursor: Cursor.optional(),
  limit: Limit(COWORK_THREAD_API_LIMITS.messages, 50),
  /** What the agent does between its messages too. */
  steps: z.enum(['true', 'false']).transform((v) => v === 'true').default(false),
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

const Patch = z.strictObject({ encoding: z.enum(['utf-8', 'base64']), text: z.string() })
export type CoworkThreadPatchText = z.infer<typeof Patch>
/**
 * What the thread changed, as `git apply` takes it (CLI-2). `patch`: from `baseCommit`, or, when changes came with the start, from those: `sent` are they,
 * from `baseCommit`. Null: there is nothing, or it cannot be read. `tooLarge`: more than 8 MB; its branch has it all.
 */
export const CoworkThreadPatch = z.strictObject({
  ...inside,
  /** The branch it started from. */
  base: z.string().max(300).nullable(),
  baseCommit: z.string().max(64).nullable(),
  sent: Patch.nullable(),
  patch: Patch.nullable(),
  tooLarge: z.boolean(),
})
export type CoworkThreadPatch = z.infer<typeof CoworkThreadPatch>

export const COWORK_THREAD_ASK_ACTIONS = ['run', 'edit', 'use', 'other'] as const
/** Something that the thread wants to do and may not without a person (CLI-2). */
export const CoworkThreadAsk = z.strictObject({
  id: z.string().min(1).max(300),
  /** Runs a command, uses a tool of a source, changes a file, or something else. */
  action: z.enum(COWORK_THREAD_ASK_ACTIONS),
  /** The whole command, or the tool with what it is called with. Of one for the app: a part of it, or only its tool. */
  what: z.string().max(20_000),
  /** Why it is asked. */
  reason: z.string().max(2_000).nullable(),
  /** All lines of an edit. `replaces`: the file has so many lines now, and none of them stays. */
  edit: z.strictObject({ lines: z.array(z.strictObject({ kind: z.enum(['added', 'removed', 'same', 'gap']), text: z.string() })), replaces: z.int().min(0).nullable() }).nullable(),
  /** It is answered in the app: it cannot be shown whole here, or it does what nobody approves from afar, such as a merge. It can be denied here. */
  inApp: z.boolean(),
})
export type CoworkThreadAsk = z.infer<typeof CoworkThreadAsk>
/** `mayAnswer`: the caller is a person who may approve in the thread's workspace. A token never may. */
export const CoworkThreadAsks = z.strictObject({ ...inside, items: z.array(CoworkThreadAsk).max(100), mayAnswer: z.boolean() })
export type CoworkThreadAsks = z.infer<typeof CoworkThreadAsks>

/** `approve`: this once. `allow_thread`: the same thing for the rest of the thread. */
export const COWORK_THREAD_ANSWERS = ['approve', 'allow_thread', 'deny'] as const
export type CoworkThreadAnswer = (typeof COWORK_THREAD_ANSWERS)[number]
export const AnswerCoworkThreadBody = z.strictObject({ answer: z.enum(COWORK_THREAD_ANSWERS) })
/** The thread as it is known last: what it does with the answer is its next change. */
export const AnsweredCoworkThread = CoworkThread.extend({ answered: z.enum(COWORK_THREAD_ANSWERS) })
export type AnsweredCoworkThread = z.infer<typeof AnsweredCoworkThread>

/** Why nobody starts a thread there now. `rights`: the person's role, or no workspace was named for the token. `closed`: an administrator closed this way in. */
export const COWORK_THREAD_PLACE_REFUSALS = ['off', 'rights', 'closed', 'suspended', 'own_key', 'sso_required', 'address_refused'] as const
/** An organisation of the caller, and the repository there that one of the addresses names (CLI-2). */
export const CoworkThreadPlace = z.strictObject({
  organisation: z.strictObject({ id: Id, slug: z.string(), name: z.string() }),
  /** Null: the caller may start threads there. */
  refused: z.enum(COWORK_THREAD_PLACE_REFUSALS).nullable(),
  repository: z.strictObject({ id: Id, fullName: z.string().max(300), defaultBranch: z.string().max(300).nullable() }).nullable(),
})
export type CoworkThreadPlace = z.infer<typeof CoworkThreadPlace>
/** `remote`: an address of the repository as Git knows it, or `owner/name`; several are given one after the other. */
export const CoworkThreadPlacesQuery = z.strictObject({
  remote: z.union([z.string(), z.array(z.string())]).transform((v) => (typeof v === 'string' ? [v] : v)).pipe(z.array(z.string().trim().min(1).max(2_000)).max(COWORK_THREAD_API_LIMITS.remotes)).default([]),
})
export const CoworkThreadPlaces = z.strictObject({ items: z.array(CoworkThreadPlace).max(COWORK_THREAD_API_LIMITS.places) })
export type CoworkThreadPlaces = z.infer<typeof CoworkThreadPlaces>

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

/** The ways in that an administrator closes for the whole organisation. The others have a page of their own: Chat programs, Automations (tickets), Git (comments). */
export const CLOSABLE_THREAD_DOORS = ['api', 'mcp', 'cli'] as const satisfies readonly (typeof COWORK_THREAD_DOORS)[number][]
export type ClosableThreadDoor = (typeof CLOSABLE_THREAD_DOORS)[number]
/** `closedBy` is null for one that is open, and for one that was closed by somebody whose account is gone. */
export const ThreadDoor = z.strictObject({ door: z.enum(CLOSABLE_THREAD_DOORS), isOpen: z.boolean(), closedBy: z.strictObject({ userId: Id, name: z.string().nullable() }).nullable(), closedAt: z.iso.datetime().nullable() })
export type ThreadDoor = z.infer<typeof ThreadDoor>

const OrgParams = z.strictObject({ orgId: Id })
/** Not an `Id`: what is no id of a thread is 404, as a thread that never was. */
const ThreadParams = z.strictObject({ orgId: Id, threadId: z.string().min(1).max(100) })
const TokenParams = z.strictObject({ orgId: Id, tokenId: Id })
const HostParams = z.strictObject({ orgId: Id, hostId: Id })
const DoorParams = z.strictObject({ orgId: Id, door: z.enum(CLOSABLE_THREAD_DOORS) })
const AskParams = ThreadParams.extend({ askId: z.string().min(1).max(300) })
const PATH = '/api/v1/orgs/:orgId/threads'
const HOSTS = '/api/v1/orgs/:orgId/callback-hosts'
const DOORS = '/api/v1/orgs/:orgId/thread-doors'
const read = { auth: 'session_or_token', scopes: ['threads:read', 'cowork:read'], scope: 'org' } as const
const write = { auth: 'session_or_token', scopes: ['threads:write', 'cowork:write'], scope: 'org' } as const
const settings = { auth: 'session', scope: 'org' } as const
const SECRET_IN_ANSWER = 'the answer holds the secret, which is shown once'

export const COWORK_THREAD_ROUTES = {
  'threads.list': defineRoute({ id: 'threads.list', method: 'GET', path: PATH, params: OrgParams, query: ListCoworkThreadsQuery, response: CoworkThreadList, ...read }),
  'threads.start': defineRoute({ id: 'threads.start', method: 'POST', path: PATH, params: OrgParams, body: StartCoworkThreadBody, response: StartedCoworkThread, status: 202, idempotency: 'supported', maxBodyBytes: COWORK_THREAD_API_LIMITS.startBodyBytes, ...write }),
  'threads.read': defineRoute({ id: 'threads.read', method: 'GET', path: `${PATH}/:threadId`, params: ThreadParams, query: ReadCoworkThreadQuery, response: CoworkThread, answerSeconds: 70, ...read }),
  'threads.messages': defineRoute({ id: 'threads.messages', method: 'GET', path: `${PATH}/:threadId/messages`, params: ThreadParams, query: CoworkThreadMessagesQuery, response: CoworkThreadMessages, ...read }),
  'threads.send': defineRoute({ id: 'threads.send', method: 'POST', path: `${PATH}/:threadId/messages`, params: ThreadParams, body: SendToCoworkThreadBody, response: SentToCoworkThread, status: 202, idempotency: 'supported', ...write }),
  'threads.changes': defineRoute({ id: 'threads.changes', method: 'GET', path: `${PATH}/:threadId/changes`, params: ThreadParams, response: CoworkThreadChanges, ...read }),
  'threads.patch': defineRoute({ id: 'threads.patch', method: 'GET', path: `${PATH}/:threadId/patch`, params: ThreadParams, response: CoworkThreadPatch, ...read }),
  'threads.asks': defineRoute({ id: 'threads.asks', method: 'GET', path: `${PATH}/:threadId/asks`, params: ThreadParams, response: CoworkThreadAsks, ...read }),
  'threads.answer': defineRoute({ id: 'threads.answer', method: 'POST', path: `${PATH}/:threadId/asks/:askId`, params: AskParams, body: AnswerCoworkThreadBody, response: AnsweredCoworkThread, idempotency: 'supported', auth: 'session_or_token', scopes: ['cowork:approve'], scope: 'org' }),
  'threads.calls': defineRoute({ id: 'threads.calls', method: 'GET', path: `${PATH}/:threadId/calls`, params: ThreadParams, query: z.strictObject({ cursor: Cursor.optional(), limit: Limit(100, 50) }), response: CoworkThreadCalls, ...read }),
  'threads.stop': defineRoute({ id: 'threads.stop', method: 'POST', path: `${PATH}/:threadId/stop`, params: ThreadParams, response: StoppedCoworkThread, ...write }),
  'threads.places': defineRoute({ id: 'threads.places', method: 'GET', path: '/api/v1/threads/places', query: CoworkThreadPlacesQuery, response: CoworkThreadPlaces, auth: 'session_or_token', scopes: ['threads:read', 'cowork:read'], scope: 'user' }),
  'orgs.apiTokens.workspaces.read': defineRoute({ id: 'orgs.apiTokens.workspaces.read', method: 'GET', path: '/api/v1/orgs/:orgId/api-tokens/:tokenId/workspaces', params: TokenParams, response: ApiTokenWorkspaces, ...settings }),
  'orgs.apiTokens.workspaces.set': defineRoute({ id: 'orgs.apiTokens.workspaces.set', method: 'PUT', path: '/api/v1/orgs/:orgId/api-tokens/:tokenId/workspaces', params: TokenParams, body: SetApiTokenWorkspacesBody, response: ApiTokenWorkspaces, ...settings }),
  'callbackHosts.list': defineRoute({ id: 'callbackHosts.list', method: 'GET', path: HOSTS, params: OrgParams, response: z.strictObject({ hosts: z.array(CallbackHost).max(COWORK_THREAD_API_LIMITS.callbackHosts) }), ...settings }),
  'callbackHosts.add': defineRoute({ id: 'callbackHosts.add', method: 'POST', path: HOSTS, params: OrgParams, body: z.strictObject({ host: CallbackHostName }), response: CallbackHostSecret, status: 201, idempotency: { refuse: SECRET_IN_ANSWER }, ...settings }),
  'callbackHosts.renew': defineRoute({ id: 'callbackHosts.renew', method: 'POST', path: `${HOSTS}/:hostId/secret`, params: HostParams, response: CallbackHostSecret, status: 201, idempotency: { refuse: SECRET_IN_ANSWER }, ...settings }),
  'callbackHosts.remove': defineRoute({ id: 'callbackHosts.remove', method: 'DELETE', path: `${HOSTS}/:hostId`, params: HostParams, response: z.undefined(), status: 204, ...settings }),
  'threadDoors.list': defineRoute({ id: 'threadDoors.list', method: 'GET', path: DOORS, params: OrgParams, response: z.strictObject({ doors: z.array(ThreadDoor).length(CLOSABLE_THREAD_DOORS.length) }), ...settings }),
  'threadDoors.set': defineRoute({ id: 'threadDoors.set', method: 'PUT', path: `${DOORS}/:door`, params: DoorParams, body: z.strictObject({ isOpen: z.boolean() }), response: ThreadDoor, ...settings }),
} as const
