/**
 * One chat of a workspace, shared with people or groups of the organisation (SHW-4, docs/cloud/share-a-chat.md). They read a copy that the
 * workspace's runner sends (`internal/shared-chats.ts`), so nothing wakes when they look, and nothing else of the workspace is there to see.
 *
 * Whoever may work in the workspace, about one chat of it:
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/shared-chats/:chatId         sharedChats.ofChat   with whom it is shared, and who reads along
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/shared-chats/:chatId/look    sharedChats.look     what would leave the workspace, as its runner says
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/shared-chats/:chatId/whom    sharedChats.whom     people and groups of the organisation by name
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/shared-chats/:chatId/people  sharedChats.give     somebody may read it, or write in it
 * PUT    /api/v1/orgs/:orgId/workspaces/:workspaceId/shared-chats/:chatId/hides   sharedChats.hide     what is left out
 *
 * Everybody of the organisation, about what they share and what is shared with them:
 * GET    /api/v1/orgs/:orgId/shared-chats                                         sharedChats.list     with me, by me, and for administrators all
 * GET    /api/v1/orgs/:orgId/shared-chats/:sharedChatId                           sharedChats.open
 * GET    /api/v1/orgs/:orgId/shared-chats/:sharedChatId/entries                   sharedChats.entries  with `waitFor=change` the answer comes at the next change
 * GET    /api/v1/orgs/:orgId/shared-chats/:sharedChatId/files/:key                sharedChats.file
 * POST   /api/v1/orgs/:orgId/shared-chats/:sharedChatId/messages                  sharedChats.say      who may write in it
 * POST   /api/v1/orgs/:orgId/shared-chats/:sharedChatId/answer                    sharedChats.answer   the same
 * DELETE /api/v1/orgs/:orgId/shared-chats/:sharedChatId/people/:personId          sharedChats.take     whoever may share the chat, and administrators
 * DELETE /api/v1/orgs/:orgId/shared-chats/:sharedChatId                           sharedChats.end      the same
 *
 * Administrators:
 * GET    /api/v1/orgs/:orgId/shared-chat-rules                                    sharedChats.rules
 * PUT    /api/v1/orgs/:orgId/shared-chat-rules                                    sharedChats.saveRules
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const SHARED_CHAT_LIMITS = {
  chatId: 200,
  title: 200,
  /** People and groups of one chat. */
  people: 50,
  /** Chats of one workspace that are shared at the same time. */
  perWorkspace: 200,
  /** Days until an end that is named. */
  days: 366,
  /** Messages and steps of one copy: the first ones of a longer chat are not in it. */
  entries: 10_000,
  /** Signs of one text of an entry. */
  text: 20_000,
  /** Of the arguments of one step. */
  input: 60_000,
  filesPerEntry: 24,
  files: 1_000,
  fileBytes: 25 * 1024 * 1024,
  fileName: 200,
  /** What a person writes. */
  message: 20_000,
  /** Messages of one chat that wait for its workspace. */
  waiting: 20,
  /** Steps that the author left out, or let through, one by one. */
  chosen: 2_000,
  questions: 8,
  choices: 12,
  question: 4_000,
  choice: 1_000,
  /** Entries of one answer. */
  page: 200,
  /** Seconds that a call with `waitFor=change` waits. */
  waitSeconds: 25,
  words: 200,
  listed: 50,
  /** People and groups that one search shows. */
  found: 20,
} as const

const Title = z.string().max(SHARED_CHAT_LIMITS.title)
const Name = z.string().max(200).nullable()
/** The id of a chat, as the runner names it. */
export const SharedChatOf = z.string().min(1).max(SHARED_CHAT_LIMITS.chatId).regex(/^[A-Za-z0-9][\w.-]*$/)
/** The id of a message or a step of a chat, as the runner names it. */
const EntryId = z.string().min(1).max(200)

export const SharedChatCan = z.enum(['read', 'write'])
export type SharedChatCan = z.infer<typeof SharedChatCan>

/** One person, a group of the organisation, or a group of its directory. */
export const SharedChatTo = z.union([z.strictObject({ userId: Id }), z.strictObject({ groupId: Id }), z.strictObject({ directoryGroupId: Id })])
export type SharedChatTo = z.infer<typeof SharedChatTo>

export const SharedChatPerson = z.object({
  id: Id,
  to: SharedChatTo,
  name: Name,
  /** How many people a group has now; null for a person. */
  people: z.number().int().min(0).nullable(),
  can: SharedChatCan,
  until: Timestamp.nullable(),
  givenBy: Id,
  givenByName: Name,
  givenAt: Timestamp,
})
export type SharedChatPerson = z.infer<typeof SharedChatPerson>

/** What is left out of the copy, besides secrets, which never leave the workspace. */
export const SharedChatHides = z.strictObject({
  /** What the agent wrote into files: the reader sees which ones changed, and not how. */
  files: z.boolean(),
  /** Nothing up to this message or step: the chat is shared from there on. */
  until: EntryId.nullable(),
  /** Messages and steps that somebody left out. */
  steps: z.array(EntryId).max(SHARED_CHAT_LIMITS.chosen),
  /** Steps that may hold personal data and were looked at: they are shown. The rules of the organisation can forbid that. */
  shown: z.array(EntryId).max(SHARED_CHAT_LIMITS.chosen),
})
export type SharedChatHides = z.infer<typeof SharedChatHides>
export const NOTHING_HIDDEN: SharedChatHides = { files: false, until: null, steps: [], shown: [] }

export const SharedChatReader = z.object({ userId: Id, name: Name, since: Timestamp })
export type SharedChatReader = z.infer<typeof SharedChatReader>

export const SharedChat = z.object({
  id: Id,
  workspaceId: Id,
  chatId: z.string(),
  title: Title,
  people: z.array(SharedChatPerson),
  hides: SharedChatHides,
  /** Counts the changes of whom it is shared with and what is left out: whoever changes it says which one they saw. */
  revision: z.number().int().min(1),
  createdAt: Timestamp,
  /** Who has the page open now. */
  reading: z.array(SharedChatReader),
})
export type SharedChat = z.infer<typeof SharedChat>

/** How far the organisation lets its people share a chat. */
export const SharedChatRule = z.enum(['nobody', 'read', 'write'])
export type SharedChatRule = z.infer<typeof SharedChatRule>

export const SharedChatOfChat = z.object({
  share: SharedChat.nullable(),
  /** How far the person may share this chat: the rule of the organisation, and what the sets of rules say. */
  most: SharedChatRule,
})
export type SharedChatOfChat = z.infer<typeof SharedChatOfChat>

/** Somebody a chat can be shared with: a person, a group or a group of the directory, by a part of the name; a person also by the whole address of their e-mail. */
export const SharedChatWhom = z.object({
  found: z.array(z.object({ to: SharedChatTo, name: Name, people: z.number().int().min(0).nullable() })).max(SHARED_CHAT_LIMITS.found),
  hasMore: z.boolean(),
})
export type SharedChatWhom = z.infer<typeof SharedChatWhom>

// ── what leaves the workspace ───────────────────────────────────────────────

/** Why something is left out without anybody choosing it. */
export const SharedChatFound = z.object({
  why: z.enum(['personal_data']),
  /** The kinds that were found, as `packages/shared/src/personal-data/kinds.ts` names them. None: nobody could look into an attached file, or `isLocked`. */
  kinds: z.array(z.string().max(60)).max(30),
  /** A rule of the organisation forbids it: nobody can let it through. */
  isLocked: z.boolean(),
})
export type SharedChatFound = z.infer<typeof SharedChatFound>

export const SharedChatLookItem = z.object({
  id: EntryId,
  kind: z.enum(['message', 'answer', 'step', 'plan']),
  /** Its first words, or what the step did. Secrets are masked. */
  label: z.string().max(300),
  /** Files that this step wrote. */
  files: z.array(z.string().max(1_000)).max(20),
  secrets: z.number().int().min(0),
  found: SharedChatFound.nullable(),
  isShown: z.boolean(),
})
export type SharedChatLookItem = z.infer<typeof SharedChatLookItem>

export const SharedChatLook = z.object({
  title: Title,
  items: z.array(SharedChatLookItem).max(SHARED_CHAT_LIMITS.entries),
  /** Files that the chat changed. */
  files: z.array(z.string().max(1_000)).max(500),
  pictures: z.number().int().min(0),
  films: z.number().int().min(0),
  creations: z.number().int().min(0),
  /** Values of secrets that are masked in what is shown. */
  secrets: z.number().int().min(0),
})
export type SharedChatLook = z.infer<typeof SharedChatLook>

// ── the copy ────────────────────────────────────────────────────────────────

/** SHA-256 of a file of the copy. */
export const SharedChatFileKey = z.string().regex(/^[0-9a-f]{64}$/)

export const SharedChatFile = z.object({
  /** Null: not in the copy. `why` says so. `held`: it holds a key or a password. */
  key: SharedChatFileKey.nullable(),
  why: z.enum(['coming', 'too_large', 'too_many', 'no_room', 'gone', 'held']).optional(),
  kind: z.enum(['picture', 'file', 'film', 'creation']),
  name: z.string().max(SHARED_CHAT_LIMITS.fileName),
  type: z.string().max(100),
  size: z.number().int().min(0),
  /** How the text of the entry names it, so that a page finds the file behind a picture or a card. */
  path: z.string().max(1_000).optional(),
})
export type SharedChatFile = z.infer<typeof SharedChatFile>

const Text = z.string().max(SHARED_CHAT_LIMITS.text + 100)
const Input = z.record(z.string().max(200), z.unknown())

/** A message or a step of the chat, as a reader gets it: the fields of `StoredMessage` that say something to them, and nothing more. */
export const SharedChatEntry = z.object({
  id: EntryId,
  type: z.enum(['user', 'assistant', 'tool', 'error', 'plan', 'left_out']),
  /** Milliseconds. */
  at: z.number().int().min(0),
  content: Text,
  /** It was longer in the chat. */
  isCut: z.boolean().optional(),
  turnId: z.string().max(200).optional(),
  isIntermediate: z.boolean().optional(),
  /** Who wrote it; without: whoever works with the chat in its workspace. */
  author: z.object({ id: Id.nullable(), name: z.string().max(200) }).optional(),
  /** The id that `sharedChats.say` gave it. */
  sentAs: z.string().max(200).optional(),
  toolName: z.string().max(300).optional(),
  toolUseId: z.string().max(200).optional(),
  parentToolUseId: z.string().max(200).optional(),
  toolInput: Input.optional(),
  toolResult: Text.optional(),
  toolStatus: z.enum(['pending', 'executing', 'completed', 'error', 'backgrounded']).optional(),
  toolDuration: z.number().min(0).optional(),
  toolIntent: z.string().max(1_000).optional(),
  toolDisplayName: z.string().max(300).optional(),
  /** Files that this step wrote. */
  wrote: z.array(z.string().max(1_000)).max(20).optional(),
  /** What it wrote was left out. */
  isWroteHidden: z.boolean().optional(),
  toolDiffStats: z.object({ additions: z.number().int().min(0), deletions: z.number().int().min(0) }).optional(),
  isError: z.boolean().optional(),
  errorTitle: z.string().max(300).optional(),
  creation: z.object({ id: z.string().max(200), version: z.number().int().min(0), action: z.string().max(40), type: z.string().max(40), name: z.string().max(300) }).optional(),
  files: z.array(SharedChatFile).max(SHARED_CHAT_LIMITS.filesPerEntry).optional(),
  /** Of `left_out`: somebody left it out, or it may hold personal data. */
  why: z.enum(['author', 'personal_data']).optional(),
})
export type SharedChatEntry = z.infer<typeof SharedChatEntry>

export const SharedChatQuestion = z.object({
  header: z.string().max(200),
  text: z.string().max(SHARED_CHAT_LIMITS.question),
  choices: z.array(z.object({ label: z.string().min(1).max(SHARED_CHAT_LIMITS.choice), description: z.string().max(SHARED_CHAT_LIMITS.choice) })).max(SHARED_CHAT_LIMITS.choices),
  isMultiple: z.boolean(),
})
export type SharedChatQuestion = z.infer<typeof SharedChatQuestion>

/** What the chat waits for. `member`: something that only whoever works in the workspace can decide, such as the approval of a command. */
export const SharedChatAsk = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('question'), id: z.string().min(1).max(400), questions: z.array(SharedChatQuestion).min(1).max(SHARED_CHAT_LIMITS.questions) }),
  z.object({ kind: z.literal('member') }),
])
export type SharedChatAsk = z.infer<typeof SharedChatAsk>

export const SharedChatNow = z.object({
  isWorking: z.boolean(),
  doing: z.string().max(300).nullable(),
  ask: SharedChatAsk.nullable(),
  repository: z.string().max(300).nullable(),
  branch: z.string().max(300).nullable(),
  pullRequest: z.object({ number: z.number().int().min(1), url: z.url({ protocol: /^https?$/ }).max(2_000), state: z.enum(['open', 'draft', 'merged', 'closed']).nullable() }).nullable(),
  /** The first messages of the chat are not in the copy, because it is too long. */
  isCutAtStart: z.boolean(),
})
export type SharedChatNow = z.infer<typeof SharedChatNow>

// ── what a reader gets ──────────────────────────────────────────────────────

/** A message of the reader that has not reached the chat. */
export const SharedChatWaiting = z.object({ id: Id, text: z.string(), at: Timestamp })
export type SharedChatWaiting = z.infer<typeof SharedChatWaiting>

/** In the `details` of a 404 for somebody whom the chat was not given, but who works in its workspace: the chat itself. */
export const SharedChatWorksThere = z.object({ chat: z.object({ workspaceId: Id, chatId: z.string() }) })
export type SharedChatWorksThere = z.infer<typeof SharedChatWorksThere>

export const SharedChatOpened = z.object({
  id: Id,
  title: Title,
  can: SharedChatCan,
  until: Timestamp.nullable(),
  sharedBy: z.object({ id: Id, name: Name }),
  sharedAt: Timestamp,
  /** The reader has a place in the workspace too: the chat itself, for the way there. */
  chat: z.object({ workspaceId: Id, chatId: z.string() }).nullable(),
  /** The reader may end it, as one who shares it or as an administrator. */
  mayEnd: z.boolean(),
})
export type SharedChatOpened = z.infer<typeof SharedChatOpened>

export const SharedChatEntries = z.object({
  share: SharedChatOpened,
  /** For the next question (`after`); 0 before the workspace has sent anything. */
  n: z.number().int().min(0),
  total: z.number().int().min(0),
  now: SharedChatNow.nullable(),
  /** The workspace runs, so that the copy follows the chat. */
  isAwake: z.boolean(),
  /** These are the last entries, and what the page had of them is over; false: only those that changed since `after`, or older ones before `before`. */
  isWhole: z.boolean(),
  /** In the order of the chat. */
  entries: z.array(z.object({ place: z.number().int().min(0), entry: SharedChatEntry })),
  waiting: z.array(SharedChatWaiting),
  /** Who can start the workspace, while a message of the reader waits for it: names. */
  wakers: z.array(z.string().max(200)).max(5),
  /** Stands for all of this besides the entries: what the reader may do there, what waits, whether the workspace runs. */
  mark: z.string().max(64),
})
export type SharedChatEntries = z.infer<typeof SharedChatEntries>

export const SharedChatEntriesQuery = z.strictObject({
  after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  before: z.coerce.number().int().min(0).max(1_000_000).optional(),
  /** That of the last answer: with `waitFor` the answer comes also when it is another one. */
  mark: z.string().min(1).max(64).optional(),
  waitFor: z.literal('change').optional(),
})
export type SharedChatEntriesQuery = z.infer<typeof SharedChatEntriesQuery>

export const SharedChatListed = z.object({
  id: Id,
  title: Title,
  /** What the person may do there; null: it is not shared with them. */
  can: SharedChatCan.nullable(),
  until: Timestamp.nullable(),
  sharedBy: z.object({ id: Id, name: Name }).nullable(),
  sharedAt: Timestamp,
  changedAt: Timestamp,
  isWorking: z.boolean(),
  isAsking: z.boolean(),
  /** For those who may see it: with whom it is shared. */
  people: z.array(SharedChatPerson).nullable(),
  workspace: z.object({ id: Id, name: z.string(), chatId: z.string() }).nullable(),
  mayEnd: z.boolean(),
})
export type SharedChatListed = z.infer<typeof SharedChatListed>

export const SharedChatWhich = z.enum(['with_me', 'by_me', 'all'])
export type SharedChatWhich = z.infer<typeof SharedChatWhich>

export const SharedChatList = z.object({ chats: z.array(SharedChatListed), nextCursor: z.string().nullable(), total: z.number().int().min(0) })
export type SharedChatList = z.infer<typeof SharedChatList>

// ── what somebody asks for ──────────────────────────────────────────────────

const What = { can: SharedChatCan, until: Timestamp.nullable() }

export const SharedChatGiveRequest = z.strictObject({
  to: SharedChatTo,
  ...What,
  /** What they had, as far as the person knows; null: nothing. When it is something else by now, nothing changes. */
  was: z.strictObject(What).nullable(),
  /** For a chat that is not shared yet: what is left out. Without it only secrets, and what may hold personal data. */
  hides: SharedChatHides.optional(),
})
export type SharedChatGiveRequest = z.infer<typeof SharedChatGiveRequest>

export const SharedChatHideRequest = z.strictObject({ hides: SharedChatHides, revision: z.number().int().min(1) })
export type SharedChatHideRequest = z.infer<typeof SharedChatHideRequest>

export const SharedChatLookRequest = z.strictObject({ hides: SharedChatHides })
export type SharedChatLookRequest = z.infer<typeof SharedChatLookRequest>

/** `id`: made by the page, so that the same message sent twice comes once. */
export const SharedChatSayRequest = z.strictObject({ id: Id, text: z.string().trim().min(1).max(SHARED_CHAT_LIMITS.message) })
export type SharedChatSayRequest = z.infer<typeof SharedChatSayRequest>
/** `waits`: the workspace could not be started now; the message is kept until it runs. */
export const SharedChatSayResult = z.object({ result: z.enum(['sent', 'waits']) })
export type SharedChatSayResult = z.infer<typeof SharedChatSayResult>

export const SharedChatAnswerRequest = z.strictObject({
  askId: z.string().min(1).max(400),
  answer: z.union([
    z.strictObject({ text: z.string().trim().min(1).max(SHARED_CHAT_LIMITS.message) }),
    /** The labels that were chosen, for each question in its order. */
    z.strictObject({ choices: z.array(z.array(z.string().min(1).max(SHARED_CHAT_LIMITS.choice)).max(SHARED_CHAT_LIMITS.choices)).min(1).max(SHARED_CHAT_LIMITS.questions) }),
  ]),
})
export type SharedChatAnswerRequest = z.infer<typeof SharedChatAnswerRequest>
/** `over`: somebody was first, or the chat waits for something else by now. */
export const SharedChatAnswerResult = z.object({ result: z.enum(['taken', 'over']) })
export type SharedChatAnswerResult = z.infer<typeof SharedChatAnswerResult>

export const SharedChatRules = z.object({ most: SharedChatRule, revision: z.number().int().min(0), updatedAt: Timestamp.nullable(), updatedByName: Name })
export type SharedChatRules = z.infer<typeof SharedChatRules>
/** What the settings API reads and writes of it. */
export const SharedChatMost = z.strictObject({ most: SharedChatRule })
export const SharedChatRulesRequest = SharedChatMost.extend({ revision: z.number().int().min(0) })
export type SharedChatRulesRequest = z.infer<typeof SharedChatRulesRequest>

const READS = { auth: 'session_or_token', scope: 'org', scopes: ['workspaces:read', 'workspaces:connect'] } as const
const CHANGES = { auth: 'session_or_token', scope: 'org', scopes: ['workspaces:write', 'workspaces:connect'] } as const
const OfChat = z.strictObject({ orgId: Id, workspaceId: Id, chatId: SharedChatOf })
const One = z.strictObject({ orgId: Id, sharedChatId: Id })
const ofChat = '/api/v1/orgs/:orgId/workspaces/:workspaceId/shared-chats/:chatId'
const one = '/api/v1/orgs/:orgId/shared-chats/:sharedChatId'
/** The preview says something of each message and step of a long chat. */
const HIDES_BYTES = 1024 * 1024

export const SHARED_CHAT_ROUTES = {
  'sharedChats.ofChat': defineRoute({ id: 'sharedChats.ofChat', method: 'GET', path: ofChat, params: OfChat, response: SharedChatOfChat, ...READS }),
  'sharedChats.look': defineRoute({
    id: 'sharedChats.look', method: 'POST', path: `${ofChat}/look`, params: OfChat, body: SharedChatLookRequest, response: SharedChatLook, maxBodyBytes: HIDES_BYTES, answerSeconds: 60, ...CHANGES,
  }),
  'sharedChats.whom': defineRoute({
    id: 'sharedChats.whom', method: 'GET', path: `${ofChat}/whom`, params: OfChat, query: z.strictObject({ words: z.string().trim().min(1).max(SHARED_CHAT_LIMITS.words) }), response: SharedChatWhom, ...READS,
  }),
  'sharedChats.give': defineRoute({
    id: 'sharedChats.give', method: 'PUT', path: `${ofChat}/people`, params: OfChat, body: SharedChatGiveRequest, response: SharedChat, maxBodyBytes: HIDES_BYTES, answerSeconds: 60, ...CHANGES,
    idempotency: 'supported',
  }),
  'sharedChats.hide': defineRoute({
    id: 'sharedChats.hide', method: 'PUT', path: `${ofChat}/hides`, params: OfChat, body: SharedChatHideRequest, response: SharedChat, maxBodyBytes: HIDES_BYTES, ...CHANGES,
    idempotency: 'supported',
  }),
  'sharedChats.list': defineRoute({
    id: 'sharedChats.list', method: 'GET', path: '/api/v1/orgs/:orgId/shared-chats', params: z.strictObject({ orgId: Id }),
    query: z.strictObject({ which: SharedChatWhich, words: z.string().trim().min(1).max(SHARED_CHAT_LIMITS.words).optional(), cursor: z.string().min(1).max(200).optional() }),
    response: SharedChatList, ...READS,
  }),
  'sharedChats.open': defineRoute({ id: 'sharedChats.open', method: 'GET', path: one, params: One, response: SharedChatOpened, ...READS }),
  'sharedChats.entries': defineRoute({
    id: 'sharedChats.entries', method: 'GET', path: `${one}/entries`, params: One, query: SharedChatEntriesQuery, response: SharedChatEntries, answerSeconds: SHARED_CHAT_LIMITS.waitSeconds + 15, ...READS,
  }),
  'sharedChats.file': defineRoute({
    id: 'sharedChats.file', method: 'GET', path: `${one}/files/:key`, params: One.extend({ key: SharedChatFileKey }), response: { kind: 'stream', contentTypes: ['application/octet-stream'] }, ...READS,
  }),
  'sharedChats.say': defineRoute({ id: 'sharedChats.say', method: 'POST', path: `${one}/messages`, params: One, body: SharedChatSayRequest, response: SharedChatSayResult, maxBodyBytes: 128 * 1024, answerSeconds: 100, ...CHANGES, idempotency: 'supported' }),
  'sharedChats.answer': defineRoute({ id: 'sharedChats.answer', method: 'POST', path: `${one}/answer`, params: One, body: SharedChatAnswerRequest, response: SharedChatAnswerResult, maxBodyBytes: 256 * 1024, answerSeconds: 60, ...CHANGES, idempotency: 'supported' }),
  'sharedChats.take': defineRoute({
    id: 'sharedChats.take', method: 'DELETE', path: `${one}/people/:personId`, params: One.extend({ personId: Id }), response: z.object({ isOver: z.boolean() }), ...CHANGES,
    idempotency: 'supported',
  }),
  'sharedChats.end': defineRoute({ id: 'sharedChats.end', method: 'DELETE', path: one, params: One, response: z.object({ isOver: z.boolean() }), ...CHANGES, idempotency: 'supported' }),
  'sharedChats.rules': defineRoute({
    id: 'sharedChats.rules', method: 'GET', path: '/api/v1/orgs/:orgId/shared-chat-rules', params: z.strictObject({ orgId: Id }), response: SharedChatRules, auth: 'session', scope: 'org',
  }),
  'sharedChats.saveRules': defineRoute({
    id: 'sharedChats.saveRules', method: 'PUT', path: '/api/v1/orgs/:orgId/shared-chat-rules', params: z.strictObject({ orgId: Id }), body: SharedChatRulesRequest, response: SharedChatRules, auth: 'session', scope: 'org',
    idempotency: 'supported',
  }),
} as const
