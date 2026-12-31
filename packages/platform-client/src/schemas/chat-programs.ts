/**
 * Threads of Cowork that people start and follow from a chat program (DOR-4, docs/cloud/chat-programs.md). Behind `cloud.chat_programs`.
 *
 * GET    /api/v1/orgs/:orgId/chat-programs                      chatPrograms.list        org.read (what is connected, and the person's own links)
 * POST   /api/v1/orgs/:orgId/chat-programs/prepare              chatPrograms.prepare     knowledge.connect (the file of the app, and its address here)
 * POST   /api/v1/orgs/:orgId/chat-programs                      chatPrograms.connect     knowledge.connect
 * GET    /api/v1/chat-programs/installed                        chatPrograms.installed   whoever began, back from the page of the chat program
 * PATCH  /api/v1/orgs/:orgId/chat-programs/:programId           chatPrograms.update      knowledge.connect (pause, or go on)
 * POST   /api/v1/orgs/:orgId/chat-programs/:programId/check     chatPrograms.check       knowledge.connect (asks the program again)
 * GET    /api/v1/orgs/:orgId/chat-programs/:programId/problems  chatPrograms.problems    knowledge.connect
 * DELETE /api/v1/orgs/:orgId/chat-programs/:programId           chatPrograms.remove      knowledge.connect
 * GET    /api/v1/orgs/:orgId/chat-rooms                         chatPrograms.rooms       org.read (private ones: knowledge.connect)
 * GET    /api/v1/orgs/:orgId/chat-rooms/:roomId                 chatPrograms.readRoom    knowledge.connect (with what one can choose)
 * PATCH  /api/v1/orgs/:orgId/chat-rooms/:roomId                 chatPrograms.updateRoom  knowledge.connect
 * GET    /api/v1/orgs/:orgId/chat-people                        chatPrograms.people      knowledge.connect
 * DELETE /api/v1/orgs/:orgId/chat-accounts/:accountId/link      chatPrograms.unlink      org.read (one's own; of others: knowledge.connect)
 * POST   /api/v1/orgs/:orgId/chat-links/look                    chatPrograms.lookAtLink  org.read
 * POST   /api/v1/orgs/:orgId/chat-links/claim                   chatPrograms.claimLink   org.read
 * POST   /api/v1/webhooks/chat/:programId                       chatPrograms.hear        the proof of the chat program
 *
 * - A change needs the `version` that was read: 409 `version_conflict` when somebody else changed it meanwhile.
 * - A link stands in the fragment of an address and in the body of a call, never in a path, so no log holds it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, PageQuery, Timestamp } from './common.ts'

export const CHAT_PROGRAM_LIMITS = {
  /** Programs of an organisation. */
  programs: 20,
  /** Repositories and people that one can choose from. */
  repositories: 500,
  people: 1_000,
  /** People that may be named for a channel. */
  named: 200,
  problems: 20,
  eventBytes: 1_000_000,
} as const

/** Whom the bot listens to in a channel: everybody who is linked, those who may change things in the organisation, or the ones that are named. */
export const CHAT_ROOM_WHO = ['linked', 'editors', 'people'] as const
export type ChatRoomWho = (typeof CHAT_ROOM_WHO)[number]

/** `works`; it does not take the login any more; nobody answers there; a right or a consent is missing; somebody paused it. */
export const CHAT_PROGRAM_STATES = ['works', 'login', 'away', 'missing', 'paused'] as const
export type ChatProgramState = (typeof CHAT_PROGRAM_STATES)[number]

const Name = z.string().max(300)
const Version = z.number().int().min(1)
const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })
const Repository = z.strictObject({ id: Id, fullName: z.string().max(300) })
/** A word of the chat program for what went wrong, such as `channel_not_found`. */
const Word = z.string().max(200)

/** A right that the app asks for, by its name in the chat program, and what needs it. */
export const ChatProgramRight = z.strictObject({ name: z.string().max(100), why: z.string().max(500) })
export type ChatProgramRight = z.infer<typeof ChatProgramRight>
/** One that the app does not have. `where`: the teams in which nobody agreed to it, where each team does so by itself; empty: everywhere. */
export const MissingChatRight = ChatProgramRight.extend({ where: z.array(z.string().max(300)).max(50) })
export type MissingChatRight = z.infer<typeof MissingChatRight>

export const ChatProgram = z.strictObject({
  id: Id,
  kind: z.string().max(30),
  /** As people call it: Slack. */
  title: Name,
  /** Its workspace or tenant. */
  name: Name,
  botName: Name.nullable(),
  state: z.enum(CHAT_PROGRAM_STATES),
  /** What the program said, when it does not work. */
  word: Word.nullable(),
  since: Timestamp.nullable(),
  heardAt: Timestamp.nullable(),
  /** Where the bot is now, and how many people are linked. */
  rooms: z.number().int().min(0),
  linked: z.number().int().min(0),
  /** Which way of its kind (`kinds[].ways`) connects it. */
  way: z.string().max(30),
  /** Where the chat program sends its events. */
  address: z.string().max(2_000).nullable(),
  /** The rights that the app lacks there, by their names in the chat program, and what does not work without each. Only for those who may change it. */
  missing: z.array(MissingChatRight).max(50),
  /** The page of the app in the chat program, where somebody gives it a right. */
  appPage: z.string().max(2_000).nullable(),
  connectedBy: Person.nullable(),
  createdAt: Timestamp,
  version: Version,
})
export type ChatProgram = z.infer<typeof ChatProgram>

/** What the form asks to connect a program of a kind. */
export const ChatProgramField = z.strictObject({ name: z.string().max(60), label: Name, hint: z.string().max(500).nullable(), isSecret: z.boolean(), /** A text of several lines, such as a certificate with its key. */ isLong: z.boolean().optional() })
export type ChatProgramField = z.infer<typeof ChatProgramField>

/** One way to connect a kind of program. The name and the text are the platform's: the app has words of its own for the ways that it knows. */
export const ChatProgramWay = z.strictObject({
  way: z.string().max(30),
  fields: z.array(ChatProgramField).max(20),
  /** What the app may do there. */
  rights: z.array(ChatProgramRight).max(50),
  /** There is a file from which the app is made (`chatPrograms.prepare`). */
  hasFile: z.boolean(),
  /** That file names the app by a number that the chat program gives first, so it is there only once the program is connected. */
  fileAfter: z.boolean(),
  /** After the form, a page of the chat program asks whether the app may come in. */
  asksThere: z.boolean(),
})
export type ChatProgramWay = z.infer<typeof ChatProgramWay>

export const ChatProgramList = z.strictObject({
  items: z.array(ChatProgram).max(CHAT_PROGRAM_LIMITS.programs),
  /** The kinds that can be connected here. Their ways are only for those who may connect one. */
  kinds: z.array(z.strictObject({ kind: z.string().max(30), title: Name, guide: z.string().max(200).nullable(), ways: z.array(ChatProgramWay).max(5) })).max(20),
  /** The person's own accounts. */
  mine: z.array(z.strictObject({ accountId: Id, programId: Id, name: Name, linkedAt: Timestamp })).max(CHAT_PROGRAM_LIMITS.programs),
  mayChange: z.boolean(),
})
export type ChatProgramList = z.infer<typeof ChatProgramList>

export const ChatRoom = z.strictObject({
  id: Id,
  programId: Id,
  /** Null: the program has not said it. */
  name: Name.nullable(),
  isPrivate: z.boolean(),
  /** False: the bot was taken out, or the channel is gone. */
  isThere: z.boolean(),
  isArchived: z.boolean(),
  /** Another company reads it too: nothing but the state of a thread and its link is shown there, whatever is chosen. */
  isShared: z.boolean(),
  /** Where threads work that start there; null: the bot asks each time. */
  repository: Repository.nullable(),
  who: z.enum(CHAT_ROOM_WHO),
  people: z.array(Person).max(CHAT_PROGRAM_LIMITS.named),
  shows: z.strictObject({ reports: z.boolean(), code: z.boolean(), cost: z.boolean() }),
  version: Version,
})
export type ChatRoom = z.infer<typeof ChatRoom>

const SearchQuery = PageQuery.extend({ q: z.string().max(200).optional() })
const counted = <T extends z.ZodType>(item: T) => z.strictObject({ items: z.array(item).max(100), nextCursor: z.string().min(1).max(512).nullable(), /** All that the search finds, on every page. */ total: z.number().int().min(0) })
export const ChatRoomList = counted(ChatRoom)
export type ChatRoomList = z.infer<typeof ChatRoomList>
export const ChatRoomDetails = z.strictObject({ item: ChatRoom, repositories: z.array(Repository).max(CHAT_PROGRAM_LIMITS.repositories), people: z.array(Person).max(CHAT_PROGRAM_LIMITS.people) })
export type ChatRoomDetails = z.infer<typeof ChatRoomDetails>

/** An account that wrote to the bot. `asked`: the bot asked them to connect it. `refused`: a wrong number was given for its link. The others can never be linked. */
export const CHAT_ACCOUNT_STATES = ['linked', 'asked', 'refused', 'guest', 'other_company', 'bot'] as const
export type ChatAccountState = (typeof CHAT_ACCOUNT_STATES)[number]
export const ChatAccount = z.strictObject({
  id: Id,
  programId: Id,
  /** Its number in the chat program: two people can have the same name there. */
  outsideId: z.string().max(300),
  name: Name,
  state: z.enum(CHAT_ACCOUNT_STATES),
  /** How often a wrong number was given. */
  refused: z.number().int().min(0),
  lastMessageAt: Timestamp.nullable(),
})
export type ChatAccount = z.infer<typeof ChatAccount>
/** A member with their accounts, or an account of which nobody knows whose it is. */
export const ChatPerson = z.strictObject({ person: Person.nullable(), accounts: z.array(ChatAccount).max(CHAT_PROGRAM_LIMITS.programs) })
export type ChatPerson = z.infer<typeof ChatPerson>
export const ChatPeopleList = counted(ChatPerson)
export type ChatPeopleList = z.infer<typeof ChatPeopleList>

export const ChatProblem = z.strictObject({
  at: Timestamp,
  /** `busy`, `away`, `login`, `gone`, `refused`, or a word of ours for an event that came to nothing. */
  code: z.string().max(60),
  word: Word.nullable(),
  /** The channel; null: a chat with one person, or a private channel. */
  room: Name.nullable(),
})
export type ChatProblem = z.infer<typeof ChatProblem>

const Way = { kind: z.string().min(1).max(30), way: z.string().min(1).max(30) }
export const PrepareChatProgramBody = z.strictObject({ ...Way, /** A program that is connected already and gets another login. Left out: a new one. */ programId: Id.optional() })
export type PrepareChatProgramBody = z.input<typeof PrepareChatProgramBody>
/** What somebody takes to the chat program to make the app there. */
export const PreparedChatProgram = z.strictObject({
  /** The number that the program has here once it is connected. The same each time, until one is connected with it. */
  programId: Id,
  address: z.string().max(2_000),
  file: z.strictObject({ name: z.string().max(200), type: z.string().max(100), text: z.string().max(100_000), /** `text` is Base64, for a file that is no text. */ isBase64: z.boolean() }).nullable(),
  /** The page of the chat program that takes the file. */
  link: z.string().max(20_000).nullable(),
})
export type PreparedChatProgram = z.infer<typeof PreparedChatProgram>
export const ConnectChatProgramBody = z.strictObject({
  ...Way,
  /** From `chatPrograms.prepare`, or that of the program that gets another login. */
  programId: Id,
  /** For a program that is connected, what is left out stays as it was. */
  fields: z.record(z.string().min(1).max(60), z.string().max(8_000)).refine((all) => Object.keys(all).length <= 20, { message: 'has too many fields' }),
})
export type ConnectChatProgramBody = z.input<typeof ConnectChatProgramBody>
/** `open`: the page of the chat program that asks whether the app may come in. The browser goes there, and comes back to the page Chat programs. */
export const ConnectedChatProgram = z.strictObject({ item: ChatProgram.nullable(), open: z.string().max(4_000).nullable() })
export type ConnectedChatProgram = z.infer<typeof ConnectedChatProgram>
/** What the page of the chat program brings back. Nothing of it is said again in an answer or a log. */
export const InstalledQuery = z.object({ code: z.string().max(4_000).optional(), state: z.string().max(300).optional(), error: z.string().max(300).optional() })
export type InstalledQuery = z.infer<typeof InstalledQuery>
/** What the page Chat programs says of it, `?connected=<result>`: it works; the person said no there; it took too long, or was used before; somebody else had begun it, or may not do it any more; the chat program said something else (`&word=`). */
export const CHAT_INSTALL_RESULTS = ['ok', 'denied', 'expired', 'not_yours', 'refused'] as const
export type ChatInstallResult = (typeof CHAT_INSTALL_RESULTS)[number]
export const CHAT_INSTALLED_PATH = '/api/v1/chat-programs/installed'
export const UpdateChatProgramBody = z.strictObject({ paused: z.boolean(), version: Version })
export type UpdateChatProgramBody = z.input<typeof UpdateChatProgramBody>
export const UpdateChatRoomBody = z
  .strictObject({
    repositoryId: Id.nullable().optional(),
    who: z.enum(CHAT_ROOM_WHO).optional(),
    people: z.array(Id).max(CHAT_PROGRAM_LIMITS.named).optional(),
    shows: z.strictObject({ reports: z.boolean().optional(), code: z.boolean().optional(), cost: z.boolean().optional() }).optional(),
    version: Version,
  })
  .refine((body) => Object.keys(body).length > 1, { message: 'changes nothing: name what is to change' })
export type UpdateChatRoomBody = z.input<typeof UpdateChatRoomBody>

const Token = z.strictObject({ token: z.string().regex(/^[\w-]{20,100}$/) })
export const ChatLink = z.strictObject({
  /** The account, as `mine` of the list has it once it is linked. */
  accountId: Id,
  /** As people call the chat program, and its workspace there. */
  title: Name,
  program: Name,
  account: Name,
  endsAt: Timestamp,
  /** Somebody's account is linked already, or the person has another one there: it is replaced. */
  replaces: Name.nullable(),
})
export type ChatLink = z.infer<typeof ChatLink>
export const ChatLinkCode = z.strictObject({ /** The person writes it to the bot. */ code: z.string().regex(/^\d{6}$/), endsAt: Timestamp })
export type ChatLinkCode = z.infer<typeof ChatLinkCode>

const PATH = '/api/v1/orgs/:orgId'
const Org = z.strictObject({ orgId: Id })
const One = z.strictObject({ orgId: Id, programId: Id })
const Room = z.strictObject({ orgId: Id, roomId: Id })
const Nothing = z.strictObject({})
const session = { auth: 'session', scope: 'org' } as const

export const CHAT_PROGRAM_ROUTES = {
  'chatPrograms.list': defineRoute({ id: 'chatPrograms.list', method: 'GET', path: `${PATH}/chat-programs`, params: Org, response: ChatProgramList, ...session }),
  'chatPrograms.connect': defineRoute({ id: 'chatPrograms.connect', method: 'POST', path: `${PATH}/chat-programs`, params: Org, body: ConnectChatProgramBody, response: ConnectedChatProgram, ...session }),
  'chatPrograms.prepare': defineRoute({ id: 'chatPrograms.prepare', method: 'POST', path: `${PATH}/chat-programs/prepare`, params: Org, body: PrepareChatProgramBody, response: PreparedChatProgram, ...session }),
  // without a session the answer is a redirect too, to the sign-in
  'chatPrograms.installed': defineRoute({ id: 'chatPrograms.installed', method: 'GET', path: CHAT_INSTALLED_PATH, query: InstalledQuery, response: { kind: 'redirect' }, status: 303, auth: 'session', scope: 'user' }),
  'chatPrograms.update': defineRoute({ id: 'chatPrograms.update', method: 'PATCH', path: `${PATH}/chat-programs/:programId`, params: One, body: UpdateChatProgramBody, response: z.strictObject({ item: ChatProgram }), ...session }),
  'chatPrograms.check': defineRoute({ id: 'chatPrograms.check', method: 'POST', path: `${PATH}/chat-programs/:programId/check`, params: One, response: z.strictObject({ item: ChatProgram }), ...session }),
  'chatPrograms.problems': defineRoute({ id: 'chatPrograms.problems', method: 'GET', path: `${PATH}/chat-programs/:programId/problems`, params: One, response: z.strictObject({ items: z.array(ChatProblem).max(CHAT_PROGRAM_LIMITS.problems) }), ...session }),
  'chatPrograms.remove': defineRoute({ id: 'chatPrograms.remove', method: 'DELETE', path: `${PATH}/chat-programs/:programId`, params: One, response: Nothing, ...session }),
  'chatPrograms.rooms': defineRoute({ id: 'chatPrograms.rooms', method: 'GET', path: `${PATH}/chat-rooms`, params: Org, query: SearchQuery, response: ChatRoomList, ...session }),
  'chatPrograms.readRoom': defineRoute({ id: 'chatPrograms.readRoom', method: 'GET', path: `${PATH}/chat-rooms/:roomId`, params: Room, response: ChatRoomDetails, ...session }),
  'chatPrograms.updateRoom': defineRoute({ id: 'chatPrograms.updateRoom', method: 'PATCH', path: `${PATH}/chat-rooms/:roomId`, params: Room, body: UpdateChatRoomBody, response: z.strictObject({ item: ChatRoom }), ...session }),
  'chatPrograms.people': defineRoute({ id: 'chatPrograms.people', method: 'GET', path: `${PATH}/chat-people`, params: Org, query: SearchQuery, response: ChatPeopleList, ...session }),
  'chatPrograms.unlink': defineRoute({ id: 'chatPrograms.unlink', method: 'DELETE', path: `${PATH}/chat-accounts/:accountId/link`, params: z.strictObject({ orgId: Id, accountId: Id }), response: Nothing, ...session }),
  'chatPrograms.lookAtLink': defineRoute({ id: 'chatPrograms.lookAtLink', method: 'POST', path: `${PATH}/chat-links/look`, params: Org, body: Token, response: ChatLink, ...session }),
  'chatPrograms.claimLink': defineRoute({ id: 'chatPrograms.claimLink', method: 'POST', path: `${PATH}/chat-links/claim`, params: Org, body: Token, response: ChatLinkCode, ...session }),
  'chatPrograms.hear': defineRoute({
    id: 'chatPrograms.hear', method: 'POST', path: '/api/v1/webhooks/chat/:programId', params: z.strictObject({ programId: Id }), response: { kind: 'stream', contentTypes: ['text/plain', 'application/json'] },
    idempotency: { byHandler: 'an event is kept once by its key in cowork_chat_events' }, maxBodyBytes: CHAT_PROGRAM_LIMITS.eventBytes, rawBody: { contentTypes: ['application/json', 'application/x-www-form-urlencoded'], timeoutSeconds: 30 }, auth: 'webhook', scope: 'none',
  }),
} as const
