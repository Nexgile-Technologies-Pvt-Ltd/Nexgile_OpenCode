/**
 * SRC-10 (#913): what the relay in a company's network (apps/relay) and platform-api say to each other. The relay only calls
 * out, over HTTPS:
 *
 * POST /api/v1/relay/pair                     relay.pair     a one-time code for the relay's public key; nobody is signed in
 * POST /api/v1/relay/work                     relay.work     what it reads and what it is busy with; answers with orders, after 25 s with none
 * POST /api/v1/relay/orders/:orderId/answer   relay.answer   what came of an order
 * PUT  /api/v1/relay/orders/:orderId/file     relay.file     the bytes of an original, before the answer of its order
 * GET  /api/v1/relay/orders/:orderId/body     relay.body     what a request to a Git server sends along, when it is long (RPO-9)
 * PUT  /api/v1/relay/orders/:orderId/parts/:part  relay.part a part of a Git server's long answer, while it comes
 * POST /api/v1/relay/orders/:orderId/end      relay.end      the last part was sent, or the answer broke off
 * POST /api/v1/relay/events                   relay.event    what a Git server's webhook said, inside the network
 * PUT  /api/v1/relay/systems                  relay.systems  the systems that programs in a workspace may reach through it (MCH-12)
 * GET  /api/v1/relay/tunnels/:orderId         a WebSocket: one connection of a program to such a system (`../tunnel.ts`)
 *
 * **Every request but the first is signed** (`RELAY_HEADERS`): Ed25519 over `relaySignedText`, which has the method, the path,
 * the time, a word that is used once and the SHA-256 of the body. A recorded request cannot be sent again or changed, and what
 * someone reads in it does not let them make another.
 *
 * **An order for documents is one of three** (`RelayOrder`): list, read one original, read who may open some. It names a source
 * by the relay's own word for it, never an address, so nobody here can send the relay anywhere. The relay's file says where the
 * source is and which hosts it may call at all.
 *
 * **An order for a Git server** (RPO-9, #983) is one of two: which repositories there are, and one request of Git or of the
 * server's REST API, named by its path below the server's address. The relay lets through what
 * `apps/platform-api/src/relay/git-requests.ts` names, for the repositories that its file lists, and adds the credential, which
 * nobody else has.
 *
 * **A Jira inside the network** (1.2.0) is asked with the same order, `git`: one request, named by its path below the address. Its
 * source tells the relay that it is for a Jira, and what may be asked is what `apps/platform-api/src/relay/jira-requests.ts` names, for
 * the projects that the relay's file lists.
 *
 * **A space of Confluence that approved specs are published to** (1.3.0) is asked the same way. What may be asked is what
 * `apps/platform-api/src/relay/confluence-requests.ts` names, for the one space that the relay's file names.
 *
 * What the relay says of a source has no address in it, unless its file allows links (`links`).
 *
 * The version of the relay is `RELAY_VERSION`. A release that changes what is said here gets a new one, and platform-api
 * understands the two before it (apps/platform-api/src/relay/versions.ts).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

/** The version of the relay in this repository. */
export const RELAY_VERSION = '1.4.0'

export const RELAY_LIMITS = {
  /** Sources of one relay. */
  sources: 50,
  nameChars: 100,
  /** Orders that a relay works on at the same time. */
  atOnce: 8,
  /** How long a request for work stays open when there is none. */
  waitMs: 25_000,
  /** A pairing code works for this long. */
  codeMinutes: 15,
  /** How far the relay's clock may be from ours. */
  clockMs: 5 * 60_000,
  answerBytes: 16 * 1024 * 1024,
  /** The largest original; what a source takes may be less. */
  fileBytes: 480 * 1024 * 1024,
  /** Originals in one list, and those asked about together. */
  itemsPerList: 1000,
  itemsPerReaders: 200,
  markerChars: 8000,
  /** RPO-9: Git servers of one relay, and the repositories of one of them. */
  gitHosts: 20,
  gitRepositories: 2000,
  /** Jiras of one relay together with the spaces that it publishes to, and the projects that its file lists of one Jira. */
  trackers: 20,
  trackerProjects: 500,
  /** Requests to Git servers that a relay works on beside its other orders. */
  gitAtOnce: 16,
  /** What a request sends along, or is answered with, goes with the order or the answer up to this. */
  gitInlineBytes: 256 * 1024,
  /** What a request sends along at most: a push, or a file. */
  gitBodyBytes: 480 * 1024 * 1024,
  /** What a request of the REST API sends along at most, such as the files of an export: the relay reads all of it before it passes it on. */
  gitJsonBytes: 64 * 1024 * 1024,
  /** An answer that is no pack: the list of a repository's branches, or of the REST API. Whoever asked keeps it in memory. A pack has no limit. */
  gitListBytes: 100 * 1024 * 1024,
  /** One part of a longer answer, and how many of them are on their way at the same time. */
  gitPartBytes: 2 * 1024 * 1024,
  gitPartsAhead: 4,
  gitPathChars: 4000,
  eventBytes: 256 * 1024,
  /** MCH-12: systems of one relay that programs in a workspace reach, the names that one of them has, and the connections to all of them at once. */
  systems: 1000,
  systemNames: 20,
  tunnelsAtOnce: 400,
  systemsBytes: 2 * 1024 * 1024,
} as const

export const RELAY_HEADERS = { relay: 'x-relay-id', time: 'x-relay-time', nonce: 'x-relay-nonce', digest: 'x-relay-digest', signature: 'x-relay-signature' } as const

/** What the signature is over. `time`: milliseconds since 1970, as sent; `digest`: the SHA-256 of the body, in hex. */
export const relaySignedText = (of: { method: string; path: string; time: string; nonce: string; digest: string }): string => ['nexgile-relay-1', of.method, of.path, of.time, of.nonce, of.digest].join('\n')

/** `ABCD-EFGH-JKMN-PQRS`: 80 bits, without the letters that look like digits. */
export const RELAY_CODE = /^[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){3}$/

const Word = z.string().max(60).regex(/^[a-z][a-z0-9_]{0,59}$/)
const Version = z.string().max(20).regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/)
/** The relay's word for a source, from its file. */
export const RelaySourceRef = z.string().max(40).regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/)

/** What a relay can read. */
export const RELAY_SOURCE_KINDS = ['confluence', 'sharepoint', 'files'] as const
export type RelaySourceKind = (typeof RELAY_SOURCE_KINDS)[number]

export const RelaySource = z.strictObject({
  ref: RelaySourceRef,
  kind: z.enum(RELAY_SOURCE_KINDS),
  name: z.string().min(1).max(RELAY_LIMITS.nameChars),
  /** Why it cannot be read now, a word of `KNOWLEDGE_CONNECTION_PROBLEMS`; null: it can. */
  problem: Word.nullable(),
  /** Whether the relay is told who may open what is there. */
  readers: z.enum(['all', 'people', 'none']),
})
export type RelaySource = z.infer<typeof RelaySource>

/** RPO-9: the Git servers that a relay can pass requests to; `generic`: one that has Git over HTTPS and no REST API that is known here. */
export const RELAY_GIT_KINDS = ['gitlab', 'bitbucket', 'generic'] as const
export type RelayGitKind = (typeof RELAY_GIT_KINDS)[number]

export const RelayGitHost = z.strictObject({
  ref: RelaySourceRef,
  kind: z.enum(RELAY_GIT_KINDS),
  name: z.string().min(1).max(RELAY_LIMITS.nameChars),
  /** Its address inside the network. People there open its pages with it, and Git in a workspace knows the repositories by it. */
  address: z.url({ protocol: /^https$/ }).max(500),
  /** Why it cannot be used now: `unreachable`, `address_unknown`, `credential_refused`, `host_not_listed` or `wrong_answer`; null: it can. */
  problem: Word.nullable(),
  /** The relay takes this server's webhooks. */
  webhooks: z.boolean(),
  /** Another one when the repositories that the relay's file lists for this server are others, so that they are read again at once. */
  list: z.string().regex(/^[0-9a-f]{16}$/),
})
export type RelayGitHost = z.infer<typeof RelayGitHost>

/**
 * The systems besides Git servers that a relay passes requests to, one by one: a Jira whose tickets are copied and changed, or, since
 * 1.3.0, the one space of a Confluence that approved specs are published to.
 */
export const RELAY_TRACKER_KINDS = ['jira', 'confluence'] as const
export type RelayTrackerKind = (typeof RELAY_TRACKER_KINDS)[number]

export const RelayTracker = z.strictObject({
  ref: RelaySourceRef,
  kind: z.enum(RELAY_TRACKER_KINDS),
  name: z.string().min(1).max(RELAY_LIMITS.nameChars),
  /** Its address inside the network, with which people there open its tickets or pages. */
  address: z.url({ protocol: /^https$/ }).max(500),
  /** Of a Confluence: the key of the space. */
  space: z.string().min(1).max(256).optional(),
  /** The same: the sources of the relay that read this space, where what was published in it is not to be copied from. */
  sources: z.array(RelaySourceRef).max(RELAY_LIMITS.sources).optional(),
  /** Why it cannot be used now, as of a Git server; null: it can. */
  problem: Word.nullable(),
})
export type RelayTracker = z.infer<typeof RelayTracker>

/**
 * MCH-12 (#2337): what programs in a workspace may reach inside the network. `https` and `http`: requests, each held to the paths and
 * methods of the relay's file. `postgres`: a database that the relay signs in to, or that the program does. `tcp`: any other one.
 */
export const RELAY_SYSTEM_KINDS = ['https', 'http', 'postgres', 'tcp'] as const
export type RelaySystemKind = (typeof RELAY_SYSTEM_KINDS)[number]

/** A name as programs write it, in small letters, or an address: `packages.acme.internal`, `10.1.2.3`, `fd00::12`. */
export const RelaySystemHost = z.string().min(1).max(253).regex(/^(?:[a-z0-9_](?:[a-z0-9._-]*[a-z0-9_])?|[0-9a-f:.]+)$/)

export const RelaySystem = z.strictObject({
  ref: RelaySourceRef,
  kind: z.enum(RELAY_SYSTEM_KINDS),
  name: z.string().min(1).max(RELAY_LIMITS.nameChars),
  /** As people in the network write it, without a password: `https://api.acme.internal/v2`, or `db.acme.internal:5432`. */
  address: z.string().min(1).max(500),
  /** The names that programs reach it by, and its port. */
  hosts: z.array(RelaySystemHost).min(1).max(RELAY_LIMITS.systemNames),
  port: z.number().int().min(1).max(65_535),
  /** Only requests that change nothing are let through. */
  reads: z.boolean(),
  /** Only some paths below its address are let through. */
  limited: z.boolean(),
  /** Whether the relay signs in to it, so that no password is needed in a workspace. */
  signsIn: z.boolean(),
  /** Why it cannot be used now: `unreachable`, `address_unknown`, `credential_refused`, `certificate_unknown`, `host_not_listed` or `wrong_answer`; null: it can. */
  problem: Word.nullable(),
})
export type RelaySystem = z.infer<typeof RelaySystem>

export const RelaySystemsBody = z.strictObject({
  version: Version,
  systems: z.array(RelaySystem).max(RELAY_LIMITS.systems),
  /**
   * The certificate of the relay's own authority (PEM), which it answers programs with in the place of an `https` system. It is good
   * for the names of these systems alone, and its key stays at the relay. Null: there is no such system.
   */
  authority: z.string().max(200_000).nullable(),
})
export type RelaySystemsBody = z.infer<typeof RelaySystemsBody>

// ── pairing ──────────────────────────────────────────────────────────────────

export const RelayPairBody = z.strictObject({
  code: z.string().max(19).regex(RELAY_CODE),
  /** The Ed25519 key, its 32 bytes in base64url. The private one stays where it was made. */
  publicKey: z.string().max(43).regex(/^[A-Za-z0-9_-]{43}$/),
  version: Version,
})
export type RelayPairBody = z.infer<typeof RelayPairBody>
export const RelayPairResult = z.strictObject({ relayId: Id, /** The name of the connection it is now. */ name: z.string().max(100) })
export type RelayPairResult = z.infer<typeof RelayPairResult>

// ── orders ───────────────────────────────────────────────────────────────────

const ExternalId = z.string().min(1).max(500)
const Known = z.strictObject({ externalId: ExternalId, attachedTo: ExternalId.nullable() })
const GroupAsked = z.strictObject({ externalId: ExternalId, name: z.string().max(500).nullable() })

/** A name of a header, and what it says. `RELAY_GIT_HEADERS` says which there are. */
const HeaderFields = z.record(z.string().max(40).regex(/^[a-z][a-z0-9-]*$/), z.string().max(8000))
/** RPO-9: the headers that go to a Git server and that come back, in small letters. No other one is passed on, in either direction. */
export const RELAY_GIT_HEADERS = {
  request: ['accept', 'content-type', 'content-encoding', 'git-protocol', 'user-agent', 'x-atlassian-token'],
  answer: ['content-type', 'cache-control', 'etag', 'last-modified', 'link', 'retry-after', 'x-ausername', 'x-gitlab-blob-id', 'x-gitlab-size', 'x-next-page', 'x-page', 'x-per-page', 'x-prev-page', 'x-total', 'x-total-pages', 'ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset', 'x-ratelimit-limit', 'x-ratelimit-remaining'],
} as const
const Base64 = z.string().max(Math.ceil(RELAY_LIMITS.gitInlineBytes / 3) * 4).regex(/^[A-Za-z0-9+/]*={0,2}$/)

/** The whole of what a relay can be asked to do. */
export const RelayOrder = z.discriminatedUnion('do', [
  /** A page of what is there. `marker`: where to go on, as the relay said it; `runId`: the same for all pages of one list. */
  z.strictObject({ do: z.literal('list'), id: Id, source: RelaySourceRef, marker: z.string().max(RELAY_LIMITS.markerChars).nullable(), runId: Id }),
  /** The bytes of one original. */
  z.strictObject({ do: z.literal('read'), id: Id, source: RelaySourceRef, item: z.strictObject({ externalId: ExternalId, version: z.string().max(200).nullable() }), maxBytes: z.number().int().min(1).max(RELAY_LIMITS.fileBytes) }),
  /** Who may open these originals, or who is in these groups. `wide`: whether what is open to everybody counts. */
  z.strictObject({
    do: z.literal('readers'),
    id: Id,
    source: RelaySourceRef,
    items: z.array(Known).max(RELAY_LIMITS.itemsPerReaders),
    groups: z.array(GroupAsked).max(RELAY_LIMITS.itemsPerReaders),
    wide: z.boolean(),
  }),
  /** RPO-9: the repositories of a Git server that the relay's file lists. */
  z.strictObject({ do: z.literal('git_repositories'), id: Id, source: RelaySourceRef }),
  /** RPO-9: one request to a Git server, or since 1.2.0 to a Jira, and since 1.3.0 to a Confluence that is published to. `path`: below its address, with the query. It is given once: a push must not be done twice. */
  z.strictObject({
    do: z.literal('git'),
    id: Id,
    source: RelaySourceRef,
    method: z.enum(['GET', 'HEAD', 'POST', 'PUT']),
    path: z.string().max(RELAY_LIMITS.gitPathChars).regex(/^\/[\x21-\x7e]*$/),
    headers: HeaderFields,
    /** `bytes`: it is longer, and the relay asks for it (`relay.body`). */
    body: z.union([z.strictObject({ inline: Base64 }), z.strictObject({ bytes: z.number().int().min(1).max(RELAY_LIMITS.gitBodyBytes) })]).nullable(),
  }),
  /**
   * MCH-12, since 1.4.0: a program in a workspace opened a connection to `host`, one of the names of this system. The relay opens the
   * WebSocket of the order (`GET /api/v1/relay/tunnels/:orderId`, signed as every request), and only then the way to the system. `by`:
   * for the relay's own record.
   */
  z.strictObject({ do: z.literal('tunnel'), id: Id, source: RelaySourceRef, host: RelaySystemHost, by: z.strictObject({ workspace: z.string().max(200), person: z.string().max(320).nullable() }) }),
])
export type RelayOrder = z.infer<typeof RelayOrder>

export const RelayWorkBody = z.strictObject({
  version: Version,
  sources: z.array(RelaySource).max(RELAY_LIMITS.sources),
  /** The orders it works on, which nobody else gets then. */
  busy: z.array(Id).max(RELAY_LIMITS.atOnce + RELAY_LIMITS.gitAtOnce),
  /** How many more it takes. */
  free: z.number().int().min(0).max(RELAY_LIMITS.atOnce),
  /** RPO-9: its Git servers, and how many more requests to them it takes. A relay before 1.1.0 has none. */
  git: z.array(RelayGitHost).max(RELAY_LIMITS.gitHosts).default([]),
  freeGit: z.number().int().min(0).max(RELAY_LIMITS.gitAtOnce).default(0),
  /** Its Jiras and the spaces that it publishes to. Their requests take the places of those to Git servers. A relay before 1.2.0 has none. */
  trackers: z.array(RelayTracker).max(RELAY_LIMITS.trackers).default([]),
  /** MCH-12: how many more connections to systems it takes. A relay before 1.4.0, or without a system in its file, takes none. */
  freeTunnels: z.number().int().min(0).max(RELAY_LIMITS.tunnelsAtOnce).default(0),
  /** RPO-9: whether the request stays open until there is work. One that has no room for orders of one kind asks again soon. */
  wait: z.boolean().default(true),
})
export type RelayWorkBody = z.infer<typeof RelayWorkBody>
export const RelayWorkResult = z.strictObject({
  orders: z.array(RelayOrder).max(RELAY_LIMITS.atOnce + RELAY_LIMITS.gitAtOnce + RELAY_LIMITS.tunnelsAtOnce),
  /** The newest version there is. */
  newest: Version,
  /** When the relay's own stops being served; null: nothing says so yet. */
  endsAt: Timestamp.nullable(),
})
export type RelayWorkResult = z.infer<typeof RelayWorkResult>

// ── answers ──────────────────────────────────────────────────────────────────

const Moment = Timestamp.nullable().optional()
const StateWords = z.array(z.string().max(500)).max(50).optional()
/** SRC-15: the labels of a page of Confluence, also of a file attached to it; which of them say how confidential it is, Nexgile knows. Absent: the source has none to tell. */
const Labels = z.array(z.string().max(255)).max(500).optional()

/** An original as a list names it (`SourceItem` of apps/platform-api/src/knowledge/connectors/connector.ts). */
export const RelayItem = z.strictObject({
  externalId: ExternalId,
  name: z.string().max(1000),
  folderPath: z.array(z.string().max(1000)).max(200),
  url: z.string().max(4000).nullable(),
  version: z.string().max(200).nullable(),
  modifiedAt: Moment,
  contentType: z.string().max(255),
  sizeBytes: z.number().int().min(0).nullable(),
  attachedTo: ExternalId.nullable().optional(),
  modifiedBy: z.string().max(500).nullable().optional(),
  stateWords: StateWords,
  labels: Labels,
  /** The name of who keeps it. */
  owner: z.string().max(500).nullable().optional(),
  leftOut: Word.optional(),
})
export type RelayItem = z.infer<typeof RelayItem>

export const RelayListed = z.strictObject({ items: z.array(RelayItem).max(RELAY_LIMITS.itemsPerList), marker: z.string().max(RELAY_LIMITS.markerChars).nullable(), more: z.boolean() })
export type RelayListed = z.infer<typeof RelayListed>

/** The bytes were sent before (`relay.file`). */
export const RelayRead = z.strictObject({
  version: z.string().max(200).nullable().optional(),
  modifiedAt: Moment,
  modifiedBy: z.string().max(500).nullable().optional(),
  contentType: z.string().max(255).optional(),
  stateWords: StateWords,
  labels: Labels,
})
export type RelayRead = z.infer<typeof RelayRead>

const Principal = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('person'), externalId: ExternalId, address: z.string().max(320).nullable(), signIn: z.string().max(320).nullable() }),
  z.strictObject({ kind: z.literal('group'), externalId: ExternalId, name: z.string().max(500).nullable() }),
  z.strictObject({ kind: z.literal('everyone') }),
])
export const RelayReaders = z.strictObject({
  files: z.array(z.union([z.strictObject({ externalId: ExternalId, layers: z.array(z.array(Principal).max(5000)).max(200), /** A link that anybody may use leads to it. */ anyoneLink: z.boolean().optional() }), z.strictObject({ externalId: ExternalId, reason: Word })])).max(RELAY_LIMITS.itemsPerReaders),
  /** Those that were asked about; the groups in them are named and not read. */
  groups: z.array(z.strictObject({ externalId: ExternalId, name: z.string().max(500).nullable(), members: z.array(Principal).max(50_001), problem: z.enum(['unknown_kind', 'group_too_large', 'unread']).optional(), /** The source's word for a kind that has no rule. */ word: z.string().max(60).optional() })).max(RELAY_LIMITS.itemsPerReaders),
  /** The names of kinds of permission that have no rule. */
  unknownKinds: z.array(z.string().max(60)).max(100),
  /** Why some are missing. */
  stopped: Word.nullable(),
})
export type RelayReaders = z.infer<typeof RelayReaders>

/** RPO-9: a repository that the relay's file lists, as its Git server knows it. */
export const RelayRepository = z.strictObject({
  /** The server's own id; of a server without a REST API its path. */
  externalId: z.string().min(1).max(200),
  /** `group/sub/project`, `PROJECT/repository`, or the path. */
  fullName: z.string().min(1).max(512),
  /** Below the server's address: where Git finds it, and its page. */
  clonePath: z.string().max(1000).regex(/^\/[\x21-\x7e]+$/),
  webPath: z.string().max(1000).regex(/^\/[\x21-\x7e]*$/),
  defaultBranch: z.string().max(255).nullable(),
  private: z.boolean(),
  archived: z.boolean(),
  pushedAt: Timestamp.nullable(),
  /** The relay's file lets pushes, comments and merge requests through. */
  push: z.boolean(),
})
export type RelayRepository = z.infer<typeof RelayRepository>
export const RelayRepositories = z.strictObject({
  repositories: z.array(RelayRepository).max(RELAY_LIMITS.gitRepositories),
  /** There are more than fit. */
  more: z.boolean(),
  /** The name that the server has for whose credential it is; null: nobody's, or it does not say. */
  account: z.string().max(200).nullable(),
})
export type RelayRepositories = z.infer<typeof RelayRepositories>

/** RPO-9: what a Git server answered. `body` null: it is longer and comes in parts (`relay.part`), after this. */
export const RelayGitAnswer = z.strictObject({ status: z.number().int().min(200).max(599), headers: HeaderFields, body: Base64.nullable() })
export type RelayGitAnswer = z.infer<typeof RelayGitAnswer>

/**
 * `failed`: a word of `ConnectorErrorCode`, or of `RELAY_REFUSALS` when the relay did not do it at all. `retryAfter`: the
 * source's own, seconds or a date.
 */
export const RelayFailed = z.strictObject({ failed: Word, retryAfter: z.string().max(40).nullable().optional() })
export const RelayAnswerBody = z.union([RelayFailed, z.strictObject({ listed: RelayListed }), z.strictObject({ read: RelayRead }), z.strictObject({ readers: RelayReaders }), z.strictObject({ repositories: RelayRepositories }), z.strictObject({ git: RelayGitAnswer })])
export type RelayAnswerBody = z.infer<typeof RelayAnswerBody>

/** RPO-9: how a longer answer ended. `failed`: it broke off, and what came before is not the whole. */
export const RelayEndBody = z.strictObject({ parts: z.number().int().min(0).max(1_000_000), failed: Word.nullable() })
export type RelayEndBody = z.infer<typeof RelayEndBody>
/** `full`: whoever reads it has not read enough of the parts before; the relay sends this one again. */
export const RelayPartResult = z.strictObject({ state: z.enum(['taken', 'full']) })
export type RelayPartResult = z.infer<typeof RelayPartResult>

/** RPO-9: an event of a Git server's webhook, without what nobody here reads (`apps/platform-api/src/relay/git-events.ts`). */
export const RelayEventBody = z.strictObject({
  source: RelaySourceRef,
  /** The server's id of the request: the same when it is sent again. */
  id: z.string().max(60).regex(/^[0-9A-Za-z_.:-]{1,60}$/),
  event: z.string().max(64).regex(/^[A-Za-z][A-Za-z0-9_:. -]{0,63}$/),
  content: z.record(z.string(), z.unknown()),
})
export type RelayEventBody = z.infer<typeof RelayEventBody>

/**
 * Orders the relay turns down by its own file: no source has this name, or its address is on a host that the file does not
 * list. RPO-9: the repository is not one that the file lists, nothing may be pushed to it, or the request is none of those that a
 * relay passes on at all. Of a Jira: the file does not list the project, or nothing may be changed in it. Of a Confluence that is
 * published to: the file names another space.
 */
export const RELAY_REFUSALS = ['source_not_listed', 'host_not_listed', 'repository_not_listed', 'push_not_allowed', 'request_not_allowed', 'project_not_listed', 'write_not_allowed', 'space_not_listed'] as const
export type RelayRefusal = (typeof RELAY_REFUSALS)[number]

/** Why a signed request is refused (401 `unauthenticated`, `details.reason`); `clock`: `details.time` is ours, in milliseconds. */
export const RELAY_SIGN_IN_PROBLEMS = ['relay_unknown', 'signature_invalid', 'clock', 'replayed'] as const
export type RelaySignInProblem = (typeof RELAY_SIGN_IN_PROBLEMS)[number]

const Done = z.strictObject({})
const JSON_BODY = ['application/json']

export const RELAY_ROUTES = {
  'relay.pair': defineRoute({
    id: 'relay.pair',
    method: 'POST',
    path: '/api/v1/relay/pair',
    body: RelayPairBody,
    response: RelayPairResult,
    maxBodyBytes: 4096,
    auth: 'public',
    scope: 'none',
  }),
  'relay.work': defineRoute({
    id: 'relay.work',
    method: 'POST',
    path: '/api/v1/relay/work',
    response: RelayWorkResult,
    rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 45 },
    maxBodyBytes: 64 * 1024,
    auth: 'webhook',
    scope: 'none',
  }),
  'relay.answer': defineRoute({
    id: 'relay.answer',
    method: 'POST',
    path: '/api/v1/relay/orders/:orderId/answer',
    params: z.strictObject({ orderId: Id }),
    response: Done,
    rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 120 },
    maxBodyBytes: RELAY_LIMITS.answerBytes,
    auth: 'webhook',
    scope: 'none',
  }),
  'relay.file': defineRoute({
    id: 'relay.file',
    method: 'PUT',
    path: '/api/v1/relay/orders/:orderId/file',
    params: z.strictObject({ orderId: Id }),
    response: Done,
    rawBody: { contentTypes: ['application/octet-stream'], timeoutSeconds: 600 },
    maxBodyBytes: RELAY_LIMITS.fileBytes,
    auth: 'webhook',
    scope: 'none',
  }),
  'relay.body': defineRoute({
    id: 'relay.body',
    method: 'GET',
    path: '/api/v1/relay/orders/:orderId/body',
    params: z.strictObject({ orderId: Id }),
    response: { kind: 'stream', contentTypes: ['application/octet-stream'] },
    auth: 'webhook',
    scope: 'none',
  }),
  'relay.part': defineRoute({
    id: 'relay.part',
    method: 'PUT',
    path: '/api/v1/relay/orders/:orderId/parts/:part',
    params: z.strictObject({ orderId: Id, part: z.coerce.number().int().min(0).max(1_000_000) }),
    response: RelayPartResult,
    rawBody: { contentTypes: ['application/octet-stream'], timeoutSeconds: 120 },
    maxBodyBytes: RELAY_LIMITS.gitPartBytes,
    auth: 'webhook',
    scope: 'none',
  }),
  'relay.end': defineRoute({
    id: 'relay.end',
    method: 'POST',
    path: '/api/v1/relay/orders/:orderId/end',
    params: z.strictObject({ orderId: Id }),
    response: Done,
    rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 },
    maxBodyBytes: 4096,
    auth: 'webhook',
    scope: 'none',
  }),
  'relay.event': defineRoute({
    id: 'relay.event',
    method: 'POST',
    path: '/api/v1/relay/events',
    response: Done,
    rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 },
    maxBodyBytes: RELAY_LIMITS.eventBytes,
    auth: 'webhook',
    scope: 'none',
  }),
  'relay.systems': defineRoute({
    id: 'relay.systems',
    method: 'PUT',
    path: '/api/v1/relay/systems',
    response: Done,
    rawBody: { contentTypes: JSON_BODY, timeoutSeconds: 60 },
    maxBodyBytes: RELAY_LIMITS.systemsBytes,
    auth: 'webhook',
    scope: 'none',
  }),
} as const
