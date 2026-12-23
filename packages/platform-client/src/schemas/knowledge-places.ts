/**
 * SRC-3.2 (#899): choosing what is copied from a connected document system, and what a person sees before anything is.
 * For Owners and Admins of the organisation (`knowledge.connect`), who also make the connections; a signed-in person only:
 *
 * GET    /api/v1/orgs/:orgId/knowledge-connections/:connectionId/places?within=&page=   specs.knowledgePlaces.list
 * POST   /api/v1/orgs/:orgId/knowledge-connections/:connectionId/places                 specs.knowledgePlaces.find
 * POST   /api/v1/orgs/:orgId/knowledge-connections/:connectionId/sources                specs.knowledgePlaces.connect
 * GET    /api/v1/orgs/:orgId/knowledge-sources/:sourceId/choice                         specs.knowledgePlaces.get
 * PUT    /api/v1/orgs/:orgId/knowledge-sources/:sourceId/choice                         specs.knowledgePlaces.change
 * POST   /api/v1/orgs/:orgId/knowledge-sources/:sourceId/choice/confirm                 specs.knowledgePlaces.confirm
 * DELETE /api/v1/orgs/:orgId/knowledge-sources/:sourceId/choice                         specs.knowledgePlaces.cancel
 * DELETE /api/v1/orgs/:orgId/knowledge-sources/:sourceId/place?copies=…                 specs.knowledgePlaces.leave
 *
 * **Connecting a place** makes a source in the state `preview` and counts what is there. Nothing is copied, and nothing is
 * scheduled, before a person confirmed the numbers of that count, which `confirm` names by its id. A place above the limits
 * of a source cannot be confirmed (422 `limit_reached`): it is counted again with narrower filters. **Changing the filters**
 * of a source that is synced already counts first in the same way, and the old filters stay until the new numbers are
 * confirmed.
 *
 * What a document system refuses answers 409 `conflict` with `details.reason`, a word of `KNOWLEDGE_PLACE_PROBLEMS` or of
 * `KNOWLEDGE_CONNECTION_PROBLEMS`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { KNOWLEDGE_CONNECTION_LIMITS, KnowledgeConnectionDeleteQuery, type KnowledgeConnectionKind } from './knowledge-connections.ts'
import { KNOWLEDGE_CONTENT_TYPES, KNOWLEDGE_NAME_MAX_CHARS, KNOWLEDGE_SOURCE_URL_MAX_CHARS, KnowledgeContentTypeSchema, KnowledgeSource, KnowledgeSourceName, SourceWord } from './specs-knowledge.ts'

/** The kinds of connections with places to choose here. */
export const KNOWLEDGE_PLACE_KINDS = ['sharepoint'] as const satisfies readonly KnowledgeConnectionKind[]
export const hasKnowledgePlaces = (kind: KnowledgeConnectionKind): boolean => (KNOWLEDGE_PLACE_KINDS as readonly string[]).includes(kind)

export const KNOWLEDGE_PLACE_LIMITS = {
  idChars: 1500,
  pageChars: 8000,
  /** Folders left out of one source. */
  leaveOut: 100,
  /** How long a count can be confirmed, in hours: later the numbers may not be true any more. */
  countHours: 24,
} as const

/** Why a place cannot be chosen, counted or confirmed. Open list. */
export const KNOWLEDGE_PLACE_PROBLEMS = [
  /** The app or the account may not read it. */
  'place_closed',
  /** It is not there (any more), or not one of the connection's. */
  'place_gone',
  /** The same place is copied to here already. */
  'place_taken',
  /** This connection has no places to choose. */
  'no_places',
  /** The document system gave no usable answer. */
  'unreachable',
  /** The person confirmed a count that is not the last one, or one that is over. */
  'count_changed',
  /** The source is being synced: its filters are changed after that. */
  'sync_open',
  'connection_paused',
  /** Its connection was removed. */
  'disconnected',
  /** Nothing waits for an answer. */
  'nothing_to_confirm',
] as const
export type KnowledgePlaceProblem = (typeof KNOWLEDGE_PLACE_PROBLEMS)[number]

const PlaceId = z.string().min(1).max(KNOWLEDGE_PLACE_LIMITS.idChars)
/** A name of the document system, as it is there. */
const PlaceName = z.string().max(KNOWLEDGE_NAME_MAX_CHARS)
const PlaceUrl = z.string().max(KNOWLEDGE_SOURCE_URL_MAX_CHARS).nullable()

export const KnowledgePlace = z.strictObject({
  /** What `within`, `placeId` and `leaveOut` take. */
  id: PlaceId,
  /** `site`, `library` or `folder`. Open list. */
  kind: SourceWord,
  name: PlaceName,
  url: PlaceUrl,
  /** `none`: the app or the account may not read it. */
  access: z.enum(['read', 'none']),
  /** Whether it can be connected, and whether there may be places in it. */
  canChoose: z.boolean(),
  canOpen: z.boolean(),
})
export type KnowledgePlace = z.infer<typeof KnowledgePlace>

export const KnowledgePlacesQuery = z.strictObject({ within: PlaceId.optional(), page: z.string().min(1).max(KNOWLEDGE_PLACE_LIMITS.pageChars).optional() })
export const KnowledgePlaceList = z.strictObject({
  places: z.array(KnowledgePlace).max(1000),
  /** The `page` of the rest; null at the end of the list. A page can be empty and have a next one. */
  next: z.string().max(KNOWLEDGE_PLACE_LIMITS.pageChars).nullable(),
})
export type KnowledgePlaceList = z.infer<typeof KnowledgePlaceList>

/** The address of a site that is not in the list. One that can be read joins the connection's sites; another is only told about. */
export const KnowledgePlaceFindBody = z.strictObject({ address: z.string().trim().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.addressChars) })
export type KnowledgePlaceFindBody = z.infer<typeof KnowledgePlaceFindBody>
export const KnowledgePlaceFound = z.strictObject({
  place: KnowledgePlace,
  /** Of `KNOWLEDGE_CONNECTION_RIGHTS`: what the app lacks for every site. Empty, and no access: it lacks the role on this one. */
  missingRights: z.array(z.string().max(100)).max(50),
})
export type KnowledgePlaceFound = z.infer<typeof KnowledgePlaceFound>

const MaxBytes = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
/** What is not copied of a place. Nothing in it: every file that can be read. */
export const KnowledgeSourceFilters = z.strictObject({
  /** Only these types; absent: all. */
  types: z.array(KnowledgeContentTypeSchema).min(1).max(KNOWLEDGE_CONTENT_TYPES.length).optional(),
  maxBytes: MaxBytes.optional(),
  /** Only what changed then or later. */
  changedSince: Timestamp.optional(),
  /** Folders left out with everything in them, by the ids of their places. */
  leaveOut: z.array(PlaceId).min(1).max(KNOWLEDGE_PLACE_LIMITS.leaveOut).optional(),
})
export type KnowledgeSourceFilters = z.infer<typeof KnowledgeSourceFilters>

/** The same as they are stored: `leaveOut` with the names, null for a folder that is not there (any more). */
export const KnowledgeStoredFilters = z.strictObject({
  types: z.array(KnowledgeContentTypeSchema).max(KNOWLEDGE_CONTENT_TYPES.length).nullable(),
  maxBytes: MaxBytes.nullable(),
  changedSince: Timestamp.nullable(),
  leaveOut: z.array(z.strictObject({ id: PlaceId, name: PlaceName.nullable() })).max(KNOWLEDGE_PLACE_LIMITS.leaveOut),
})
export type KnowledgeStoredFilters = z.infer<typeof KnowledgeStoredFilters>

export const KnowledgePlaceConnectBody = z.strictObject({
  /** The project the files are copied to; null: the organisation's own files. */
  projectId: Id.nullable(),
  /** A library or a folder. */
  placeId: PlaceId,
  name: KnowledgeSourceName,
  filters: KnowledgeSourceFilters,
})
export type KnowledgePlaceConnectBody = z.infer<typeof KnowledgePlaceConnectBody>
export const KnowledgeChoiceBody = z.strictObject({ filters: KnowledgeSourceFilters })
export type KnowledgeChoiceBody = z.infer<typeof KnowledgeChoiceBody>
/** The count the person read. */
export const KnowledgeChoiceConfirmBody = z.strictObject({ countId: Id })
export type KnowledgeChoiceConfirmBody = z.infer<typeof KnowledgeChoiceConfirmBody>

const Count = z.number().int().min(0)
const Bytes = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

/** What a count found. `files` is `copy.files` and the files of `leftOut` together, and so are the bytes. */
export const KnowledgePlaceNumbers = z.strictObject({
  files: Count,
  bytes: Bytes,
  copy: z.strictObject({ files: Count, bytes: Bytes }),
  /** Files to copy whose size the document system did not say: their bytes are in no number. */
  sizeUnknown: Count,
  /** The files to copy by type, the most first. */
  types: z.array(z.strictObject({ contentType: KnowledgeContentTypeSchema, files: Count, bytes: Bytes })).max(KNOWLEDGE_CONTENT_TYPES.length),
  /** The files left out by reason, the most first. */
  leftOut: z
    .array(
      z.strictObject({
        /** As in `KnowledgeNotCopied`. */
        reason: z.string().max(60),
        /** Of `unsupported_type`: what they are, `picture`, `video`, `sound` or `other`; null for another reason. */
        kind: SourceWord.nullable(),
        /** Of `too_large` and `filter_size`: the most bytes a file can have; null for another reason. */
        maxBytes: Bytes.nullable(),
        files: Count,
        bytes: Bytes,
      }),
    )
    .max(100),
  /** Files that were copied before and that this choice has no more: they are marked as gone. */
  gone: Count,
})
export type KnowledgePlaceNumbers = z.infer<typeof KnowledgePlaceNumbers>

export const KnowledgePlaceCount = z.strictObject({
  id: Id,
  /** `counting`; `counted`, waiting for the answer; `failed`, with why; `over`: nobody confirmed it in time, or it was stopped. */
  state: z.enum(['counting', 'counted', 'failed', 'over']),
  /** Files found so far. */
  listed: Count,
  startedAt: Timestamp,
  countedAt: Timestamp.nullable(),
  /** Until when the document system asked us to wait. */
  waitUntil: Timestamp.nullable(),
  errorCode: z.string().max(60).nullable(),
  filters: KnowledgeStoredFilters,
  numbers: KnowledgePlaceNumbers.nullable(),
  /** The limits that the source would be over: it cannot be confirmed. `found`: what it would hold. */
  over: z.array(z.strictObject({ limit: z.enum(['files', 'bytes']), max: Bytes, found: Bytes })).max(2),
})
export type KnowledgePlaceCount = z.infer<typeof KnowledgePlaceCount>

export const KnowledgeSourceChoice = z.strictObject({
  source: KnowledgeSource,
  /** Null once the connection is removed. */
  connectionId: Id.nullable(),
  /** The names from the top (site, library, folders), and the address. */
  place: z.strictObject({ id: PlaceId.nullable(), names: z.array(PlaceName).max(50), url: PlaceUrl }),
  /** What is in force: for a source nobody confirmed yet, what was chosen last. */
  filters: KnowledgeStoredFilters,
  /** The count that runs or waits for an answer, or the last one while nothing was confirmed. */
  count: KnowledgePlaceCount.nullable(),
})
export type KnowledgeSourceChoice = z.infer<typeof KnowledgeSourceChoice>
export const KnowledgeSourceChoiceResult = z.strictObject({ choice: KnowledgeSourceChoice })
export type KnowledgeSourceChoiceResult = z.infer<typeof KnowledgeSourceChoiceResult>

const ConnectionParams = z.strictObject({ orgId: Id, connectionId: Id })
const SourceParams = z.strictObject({ orgId: Id, sourceId: Id })
const CONNECTION = '/api/v1/orgs/:orgId/knowledge-connections/:connectionId'
const SOURCE = '/api/v1/orgs/:orgId/knowledge-sources/:sourceId'
const session = { auth: 'session', scope: 'org' } as const

export const KNOWLEDGE_PLACE_ROUTES = {
  'specs.knowledgePlaces.list': defineRoute({ id: 'specs.knowledgePlaces.list', method: 'GET', path: `${CONNECTION}/places`, params: ConnectionParams, query: KnowledgePlacesQuery, response: KnowledgePlaceList, ...session }),
  'specs.knowledgePlaces.find': defineRoute({ id: 'specs.knowledgePlaces.find', method: 'POST', path: `${CONNECTION}/places`, params: ConnectionParams, body: KnowledgePlaceFindBody, response: KnowledgePlaceFound, ...session }),
  'specs.knowledgePlaces.connect': defineRoute({
    id: 'specs.knowledgePlaces.connect',
    method: 'POST',
    path: `${CONNECTION}/sources`,
    params: ConnectionParams,
    body: KnowledgePlaceConnectBody,
    response: KnowledgeSourceChoiceResult,
    status: 201,
    idempotency: 'supported',
    ...session,
  }),
  'specs.knowledgePlaces.get': defineRoute({ id: 'specs.knowledgePlaces.get', method: 'GET', path: `${SOURCE}/choice`, params: SourceParams, response: KnowledgeSourceChoiceResult, ...session }),
  'specs.knowledgePlaces.change': defineRoute({ id: 'specs.knowledgePlaces.change', method: 'PUT', path: `${SOURCE}/choice`, params: SourceParams, body: KnowledgeChoiceBody, response: KnowledgeSourceChoiceResult, ...session }),
  'specs.knowledgePlaces.confirm': defineRoute({
    id: 'specs.knowledgePlaces.confirm',
    method: 'POST',
    path: `${SOURCE}/choice/confirm`,
    params: SourceParams,
    body: KnowledgeChoiceConfirmBody,
    response: KnowledgeSourceChoiceResult,
    ...session,
  }),
  'specs.knowledgePlaces.cancel': defineRoute({ id: 'specs.knowledgePlaces.cancel', method: 'DELETE', path: `${SOURCE}/choice`, params: SourceParams, response: z.undefined(), status: 204, ...session }),
  'specs.knowledgePlaces.leave': defineRoute({ id: 'specs.knowledgePlaces.leave', method: 'DELETE', path: `${SOURCE}/place`, params: SourceParams, query: KnowledgeConnectionDeleteQuery, response: z.undefined(), status: 204, ...session }),
} as const
