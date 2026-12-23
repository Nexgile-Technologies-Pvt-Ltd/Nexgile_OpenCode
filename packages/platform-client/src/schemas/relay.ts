/**
 * SRC-10 (#913): what the relay in a company's network (apps/relay) and platform-api say to each other. The relay only calls
 * out, over HTTPS:
 *
 * POST /api/v1/relay/pair                     relay.pair     a one-time code for the relay's public key; nobody is signed in
 * POST /api/v1/relay/work                     relay.work     what it reads and what it is busy with; answers with orders, after 25 s with none
 * POST /api/v1/relay/orders/:orderId/answer   relay.answer   what came of an order
 * PUT  /api/v1/relay/orders/:orderId/file     relay.file     the bytes of an original, before the answer of its order
 *
 * **Every request but the first is signed** (`RELAY_HEADERS`): Ed25519 over `relaySignedText`, which has the method, the path,
 * the time, a word that is used once and the SHA-256 of the body. A recorded request cannot be sent again or changed, and what
 * someone reads in it does not let them make another.
 *
 * **An order is one of three** (`RelayOrder`): list, read one original, read who may open some. It names a source by the
 * relay's own word for it, never an address, so nobody here can send the relay anywhere. The relay's file says where the
 * source is and which hosts it may call at all.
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
export const RELAY_VERSION = '1.0.0'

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
])
export type RelayOrder = z.infer<typeof RelayOrder>

export const RelayWorkBody = z.strictObject({
  version: Version,
  sources: z.array(RelaySource).max(RELAY_LIMITS.sources),
  /** The orders it works on, which nobody else gets then. */
  busy: z.array(Id).max(RELAY_LIMITS.atOnce),
  /** How many more it takes. */
  free: z.number().int().min(0).max(RELAY_LIMITS.atOnce),
})
export type RelayWorkBody = z.infer<typeof RelayWorkBody>
export const RelayWorkResult = z.strictObject({
  orders: z.array(RelayOrder).max(RELAY_LIMITS.atOnce),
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

/**
 * `failed`: a word of `ConnectorErrorCode`, or of `RELAY_REFUSALS` when the relay did not do it at all. `retryAfter`: the
 * source's own, seconds or a date.
 */
export const RelayFailed = z.strictObject({ failed: Word, retryAfter: z.string().max(40).nullable().optional() })
export const RelayAnswerBody = z.union([RelayFailed, z.strictObject({ listed: RelayListed }), z.strictObject({ read: RelayRead }), z.strictObject({ readers: RelayReaders })])
export type RelayAnswerBody = z.infer<typeof RelayAnswerBody>

/** Orders the relay turns down by its own file: no source has this name, or its address is on a host that the file does not list. */
export const RELAY_REFUSALS = ['source_not_listed', 'host_not_listed'] as const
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
} as const
