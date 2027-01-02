/**
 * Published creations (SHW-3, docs/cloud/published-creations.md): a page that somebody made in a workspace gets an address, `<app>/p/<name>`, and is
 * shown from a copy that the platform keeps, so no workspace has to run.
 *
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/publications/look  publications.look        whoever may change files there: what would go out
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/publications       publications.publish     the same: the first version, or the next one
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/publications       publications.ofCreation  everybody on the workspace's access list
 * GET    /api/v1/orgs/:orgId/publications                               publications.list        one's own; administrators: all
 * GET    /api/v1/orgs/:orgId/publications/:publicationId                publications.get         who made it, who may publish there, administrators
 * PATCH  /api/v1/orgs/:orgId/publications/:publicationId                publications.update      who made it, and who may publish there
 * DELETE /api/v1/orgs/:orgId/publications/:publicationId                publications.end         the same, and administrators
 * GET    /api/v1/orgs/:orgId/publication-rules                          publications.rules       administrators
 * PUT    /api/v1/orgs/:orgId/publication-rules                          publications.saveRules   the same
 * POST   /api/v1/me/publications/{open,page,rows,write,ask}             publications.open …      a signed-in visitor
 * POST   /api/v1/publications/{open,page,rows,write}                    publications.linkOpen …  a visitor without an account, for the audience `link`
 *
 * The visitors' routes take the name in the body: for the audience `link` it is all that opens the page, and paths are written into logs.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

const MiB = 1024 * 1024
const DAY_MS = 86_400_000

export const PUBLICATION_LIMITS = {
  /** One version's page. What a frame of the web app draws at most (`MAX_FRAME_HTML_LENGTH`). */
  pageBytes: 20 * MiB,
  /** Versions that are kept; the oldest goes, never the one that is out. */
  versions: 20,
  /** Pages of one organisation that are out at the same time. */
  perOrganisation: 5_000,
  /** What visitors keep with a page: as much as the creation itself may keep (`ARTIFACT_ROW_LIMITS`). */
  rowBytes: 64 * 1024,
  rowsBytes: 4 * MiB,
  rows: 5_000,
  collections: 64,
  writes: 20,
  people: 50,
  /** Questions to a model that one page asks in the author's name, in a day. */
  asksPerDay: 200,
} as const

/** The longest time a page may be out without being prolonged, and the usual one, in days. */
export const PUBLICATION_MAX_DAYS = 365
export const PUBLICATION_DAYS = 90

/** Who opens it, from few to many. `people`: whom it names. `org`: every member of the organisation. `link`: whoever has the address, without an account. */
export const PUBLICATION_AUDIENCES = ['people', 'org', 'link'] as const
export type PublicationAudience = (typeof PUBLICATION_AUDIENCES)[number]
export const PUBLICATION_REACHES = ['nobody', ...PUBLICATION_AUDIENCES] as const
export type PublicationReach = (typeof PUBLICATION_REACHES)[number]
/** Whom somebody may publish for who may go as far as `reach`. */
export const publicationAudiencesWithin = (reach: PublicationReach): PublicationAudience[] => PUBLICATION_AUDIENCES.slice(0, PUBLICATION_REACHES.indexOf(reach))

/** What a creation does while it runs that a published page can not. `model`: it asks a model; with `asksModel` that works. */
export const PUBLICATION_NEEDS = ['model', 'files', 'sources', 'saves_itself'] as const
export type PublicationNeed = (typeof PUBLICATION_NEEDS)[number]

/** What stands before the name in an address of the web app. */
export const WEB_PUBLICATION_PATH = '/p/'
/** 128 random bits. */
export const PUBLICATION_NAME = /^[A-Za-z0-9_-]{22}$/
const Name = z.string().regex(PUBLICATION_NAME, 'must be the name of a published page')
export const CreationId = z.string().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'must be the id of a creation')
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, 'must be a SHA-256 in hex')

const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })

/** Something in the text that looks like a key: what it looks like and where, never the value. */
export const PublicationKeyFinding = z.strictObject({ label: z.string().max(200), line: z.number().int().nullable() })
/** Personal data in the text: which kind (`PersonalDataKind`), how often, and the lines of the first ones. Never the value. */
export const PublicationPersonalFinding = z.strictObject({ kind: z.string().max(40), count: z.number().int().min(1), lines: z.array(z.number().int()).max(5) })
export type PublicationPersonalFinding = z.infer<typeof PublicationPersonalFinding>

/** What would go out now. */
export const PublicationLook = z.strictObject({
  creationId: CreationId,
  name: z.string().max(200),
  type: z.string().max(40),
  /** The creation's version that was looked at, and its newest one. */
  version: z.number().int().min(1),
  sizeBytes: z.number().int(),
  /** Of the page as it would go out: `publications.publish` publishes this one and nothing that changed meanwhile. */
  sha256: Sha256,
  /** Keys: it can not go out with one. */
  keys: z.array(PublicationKeyFinding).max(50),
  personal: z.array(PublicationPersonalFinding).max(50),
  needs: z.array(z.enum(PUBLICATION_NEEDS)),
  /** The creation keeps data: visitors can write into it when the author switches that on. */
  keepsData: z.boolean(),
  /** It is what the address shows already. */
  isOut: z.boolean(),
})
export type PublicationLook = z.infer<typeof PublicationLook>

export const PublicationLookRequest = z.strictObject({
  creationId: CreationId,
  /** False: a workspace that sleeps stays asleep, and the answer is `asleep`. */
  wake: z.boolean().default(true),
})
/** `starting`: the workspace wakes up; ask again. */
export const PublicationLookResponse = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('ready'), look: PublicationLook }),
  z.strictObject({ state: z.enum(['starting', 'asleep']) }),
])
export type PublicationLookResponse = z.infer<typeof PublicationLookResponse>

export const PublicationVersion = z.strictObject({
  /** The creation's version. */
  n: z.number().int(),
  sizeBytes: z.number().int(),
  publishedBy: Person.nullable(),
  publishedAt: Timestamp,
})
export type PublicationVersion = z.infer<typeof PublicationVersion>

const PublicationShape = {
  id: Id,
  /** Null: the workspace was deleted. The page stays. */
  workspaceId: Id.nullable(),
  creationId: z.string().max(100),
  /** The creation's name when it was published last. */
  title: z.string().max(200),
  type: z.string().max(40),
  /** The address. */
  url: z.string().max(400),
  audience: z.enum(PUBLICATION_AUDIENCES),
  /** As far as it opens now: the organisation's rules, or who made it having left, can hold it back. */
  opensTo: z.enum(PUBLICATION_REACHES),
  people: z.array(Person).max(PUBLICATION_LIMITS.people),
  keepsData: z.boolean(),
  visitorsWrite: z.boolean(),
  needs: z.array(z.enum(PUBLICATION_NEEDS)),
  asksModel: z.boolean(),
  /** The version that is out. */
  version: z.number().int(),
  /** The people who opened it, how often it was opened with the link alone, and when it was opened last. */
  visitors: z.number().int(),
  linkVisits: z.number().int(),
  openedAt: Timestamp.nullable(),
  createdBy: Person.nullable(),
  createdAt: Timestamp,
  /** When a version came out last. */
  publishedAt: Timestamp,
  expiresAt: Timestamp,
  /** Counts its changes: who changes it says which one they saw. */
  revision: z.number().int(),
}
export const Publication = z.strictObject(PublicationShape)
export type Publication = z.infer<typeof Publication>

export const PublicationMay = z.strictObject({
  /** Whom this person may publish for. Empty: for nobody. */
  audiences: z.array(z.enum(PUBLICATION_AUDIENCES)),
  days: z.number().int(),
  /** An administrator allows pages that ask a model in their author's name. */
  asksModel: z.boolean(),
  /** Change it, publish the next version, and end it; an administrator who does not work there ends it only. */
  change: z.boolean(),
  end: z.boolean(),
})
export type PublicationMay = z.infer<typeof PublicationMay>

export const PublicationDetail = z.strictObject({
  publication: Publication,
  /** The newest first. */
  versions: z.array(PublicationVersion).max(PUBLICATION_LIMITS.versions),
  may: PublicationMay,
})
export type PublicationDetail = z.infer<typeof PublicationDetail>

const People = z.array(Id).max(PUBLICATION_LIMITS.people)
const Days = z.number().int().min(1).max(PUBLICATION_MAX_DAYS)

/** What is left out stays as it is; for the first version it is the usual: people of the organisation, for reading, 90 days. */
export const PublishCreationRequest = z.strictObject({
  creationId: CreationId,
  version: z.number().int().min(1),
  /** Of the look that the person saw. Another page by now is a 409 (`changed_meanwhile`). */
  sha256: Sha256,
  /** The person read which personal data is in it. Without it a page that has some is a 409 (`personal_data`). */
  hasSeenPersonalData: z.boolean().default(false),
  /** The published page as the person saw it, 0: it had none. Another one by now is a 409 (`changed_meanwhile`). */
  revision: z.number().int().min(0).optional(),
  audience: z.enum(PUBLICATION_AUDIENCES).optional(),
  people: People.optional(),
  days: Days.optional(),
  visitorsWrite: z.boolean().optional(),
  asksModel: z.boolean().optional(),
})
export type PublishCreationRequest = z.input<typeof PublishCreationRequest>
export const PublishCreationResponse = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('published'), ...PublicationDetail.shape }),
  z.strictObject({ state: z.literal('starting') }),
])
export type PublishCreationResponse = z.infer<typeof PublishCreationResponse>

export const PublicationOfCreation = z.strictObject({
  /** Null: it is not published. */
  detail: PublicationDetail.nullable(),
  may: PublicationMay,
})
export type PublicationOfCreation = z.infer<typeof PublicationOfCreation>

/** `days`: from now on. 409 (`changed_meanwhile`) when it is not at `revision` any more. */
export const UpdatePublicationRequest = z.strictObject({
  revision: z.number().int(),
  audience: z.enum(PUBLICATION_AUDIENCES).optional(),
  people: People.optional(),
  days: Days.optional(),
  visitorsWrite: z.boolean().optional(),
  asksModel: z.boolean().optional(),
  /** Goes back, or forward again, to a version that is kept. */
  version: z.number().int().min(1).optional(),
  /** The address of before opens nothing any more. */
  newAddress: z.literal(true).optional(),
}).refine((body) => Object.entries(body).some(([key, value]) => key !== 'revision' && value !== undefined), 'names nothing to change')
export type UpdatePublicationRequest = z.input<typeof UpdatePublicationRequest>

export const PUBLICATIONS_PAGE = 50
export const PublicationList = z.strictObject({
  publications: z.array(z.strictObject({ ...PublicationShape, workspaceName: z.string().max(200).nullable() })).max(PUBLICATIONS_PAGE),
  total: z.number().int(),
  nextCursor: z.string().max(200).nullable(),
  /** This person may look at all of the organisation, and end them. */
  mayAll: z.boolean(),
})
export type PublicationList = z.infer<typeof PublicationList>
export type ListedPublication = PublicationList['publications'][number]

export const PublicationRules = z.strictObject({
  /** How far somebody may publish. Pages that went further open no further from that moment. */
  reach: z.enum(PUBLICATION_REACHES),
  days: Days,
  /** A page may ask a model with the rights and the budget of who published it. */
  asksModel: z.boolean(),
})
export type PublicationRules = z.infer<typeof PublicationRules>
export const PUBLICATION_RULES: PublicationRules = { reach: 'org', days: PUBLICATION_DAYS, asksModel: false }
export const SavePublicationRulesRequest = PublicationRules.extend({ revision: z.number().int().optional() })
export const PublicationRulesResponse = z.strictObject({
  rules: PublicationRules,
  /** 0: the usual ones. */
  revision: z.number().int(),
  /** Pages that are for more people than the rules allow, and so open to fewer now. */
  heldBack: z.number().int(),
})
export type PublicationRulesResponse = z.infer<typeof PublicationRulesResponse>

// ── visitors ─────────────────────────────────────────────────────────────────

export const VisitPublicationRequest = z.strictObject({ name: Name })
export const PublishedPage = z.strictObject({
  title: z.string().max(200),
  type: z.string().max(40),
  version: z.number().int(),
  publishedAt: Timestamp,
  /** Who published it, for people of the organisation; null for others, and when they left. */
  by: z.string().max(200).nullable(),
  /** Null for a personal space. */
  organization: z.string().max(200).nullable(),
  /** The capabilities that the page declares: it gets `window.nexgile` for them. */
  declares: z.array(z.string().max(32)).max(16),
  mayWrite: z.boolean(),
  asksModel: z.boolean(),
  /** Goes up with each change of what is kept with the page. */
  rowsRev: z.number().int(),
  /** The cards beside the page, for somebody who may change or end it. */
  manage: z.strictObject({ orgId: Id, publicationId: Id }).nullable(),
})
export type PublishedPage = z.infer<typeof PublishedPage>
/** 404 for a name that never was, one that ended, and one of an organisation that the person is not in: the same answer. */
export const VisitPublicationResponse = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('open'), page: PublishedPage }),
  /** The person is in the organisation, and the page is not for them: whom to ask. */
  z.strictObject({ state: z.literal('ask'), person: z.string().max(200).nullable(), organization: z.string().max(200).nullable() }),
])
export type VisitPublicationResponse = z.infer<typeof VisitPublicationResponse>

/** The version that `open` named: another one by now is a 409 (`other_version`). */
export const PublishedPageRequest = z.strictObject({ name: Name, version: z.number().int().min(1) })
/** Not `text/html`: nobody opens it on the domain of the app. */
export const PUBLISHED_PAGE_TYPE = 'application/vnd.nexgile.page'

const RowName = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/, 'is 1 to 64 letters, digits, "_", "-" or ".", not starting with "."')
export const PublishedRow = z.strictObject({
  id: z.string().max(64),
  data: z.json(),
  updatedAt: Timestamp,
  by: z.enum(['agent', 'user']),
  /** Who wrote it, for people of the organisation. */
  person: z.strictObject({ name: z.string().max(200) }).nullable(),
})
export type PublishedRow = z.infer<typeof PublishedRow>
export const PublishedRowsRequest = z.strictObject({ name: Name, /** What the visitor has: nothing newer is `collections: null`. */ rev: z.number().int().min(0).optional() })
export const PublishedRowsResponse = z.strictObject({
  rev: z.number().int(),
  collections: z.array(z.strictObject({ name: z.string().max(64), rows: z.array(PublishedRow) })).max(PUBLICATION_LIMITS.collections).nullable(),
})
export type PublishedRowsResponse = z.infer<typeof PublishedRowsResponse>

/** What a visitor sends of a row: any JSON. How large and how deep it is, is checked where it is written, without going down into it here. */
const RowData = z.unknown().refine((value) => value !== undefined, 'is missing')
const RowFields = z.unknown().refine((value) => typeof value === 'object' && value !== null && !Array.isArray(value), 'must be an object of the fields to change')
/** As a creation writes its rows (`ArtifactRowWrite`). */
export const PublishedRowWrite = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), collection: RowName, data: RowData }),
  z.strictObject({ op: z.literal('set'), collection: RowName, id: RowName, data: RowData }),
  z.strictObject({ op: z.literal('update'), collection: RowName, id: RowName, data: RowFields, /** Makes the row when there is none. */ create: z.literal(true).optional() }),
  z.strictObject({ op: z.literal('delete'), collection: RowName, id: RowName }),
])
export type PublishedRowWrite = z.infer<typeof PublishedRowWrite>
export const WritePublishedRowsRequest = z.strictObject({ name: Name, writes: z.array(PublishedRowWrite).min(1).max(PUBLICATION_LIMITS.writes) })
export const WritePublishedRowsResponse = z.strictObject({ rev: z.number().int(), /** The ids that `add` gave, in order. */ ids: z.array(z.string().max(64)) })
export type WritePublishedRowsResponse = z.infer<typeof WritePublishedRowsResponse>

/** As a creation asks (`ArtifactAiRequest`). */
export const AskPublishedModelRequest = z.strictObject({
  name: Name,
  prompt: z.string().min(1).max(100_000),
  system: z.string().max(20_000).optional(),
  maxTokens: z.number().int().min(1).max(4_096).default(1_024),
})
export const AskPublishedModelResponse = z.strictObject({ text: z.string() })

// ── routes ───────────────────────────────────────────────────────────────────

const OrgParams = z.strictObject({ orgId: Id })
const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
const PublicationParams = z.strictObject({ orgId: Id, publicationId: Id })

const READS = { auth: 'session_or_token', scope: 'org', scopes: ['workspaces:read'] } as const
const WRITES = { auth: 'session_or_token', scope: 'org', scopes: ['workspaces:write'] } as const
const RULES = { auth: 'session', scope: 'org' } as const
const PERSON = { auth: 'session', scope: 'user' } as const
const ANYBODY = { auth: 'public', scope: 'none' } as const
/** A page of 20 MB is read from the workspace, and a workspace takes a moment to draw slides. */
const LONG = { answerSeconds: 100 } as const

export const PUBLICATION_ROUTES = {
  'publications.look': defineRoute({
    id: 'publications.look', method: 'POST', path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/publications/look', params: WorkspaceParams, body: PublicationLookRequest, response: PublicationLookResponse, ...WRITES, ...LONG,
  }),
  /** The same version twice is one version. 422 `key_found` for a page with a key in it. */
  'publications.publish': defineRoute({
    id: 'publications.publish', method: 'POST', path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/publications', params: WorkspaceParams, body: PublishCreationRequest, response: PublishCreationResponse, ...WRITES, ...LONG,
    idempotency: 'supported',
  }),
  'publications.ofCreation': defineRoute({
    id: 'publications.ofCreation', method: 'GET', path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/publications', params: WorkspaceParams, query: z.strictObject({ creationId: CreationId }), response: PublicationOfCreation, ...READS,
  }),
  /** The newest first. `search`: the title or who made it. `all`: of everybody, for administrators. */
  'publications.list': defineRoute({
    id: 'publications.list', method: 'GET', path: '/api/v1/orgs/:orgId/publications', params: OrgParams,
    query: z.strictObject({ search: z.string().trim().max(100).optional(), cursor: z.string().max(200).optional(), whose: z.enum(['mine', 'all']).default('mine') }), response: PublicationList, ...READS,
  }),
  'publications.get': defineRoute({ id: 'publications.get', method: 'GET', path: '/api/v1/orgs/:orgId/publications/:publicationId', params: PublicationParams, response: PublicationDetail, ...READS }),
  'publications.update': defineRoute({
    id: 'publications.update', method: 'PATCH', path: '/api/v1/orgs/:orgId/publications/:publicationId', params: PublicationParams, body: UpdatePublicationRequest, response: PublicationDetail, ...WRITES,
    idempotency: 'supported',
  }),
  /** At once, for everybody; the copies and what visitors wrote go with it. Asked again it answers the same. */
  'publications.end': defineRoute({
    id: 'publications.end', method: 'DELETE', path: '/api/v1/orgs/:orgId/publications/:publicationId', params: PublicationParams, response: z.strictObject({ ended: z.literal(true) }), ...WRITES,
    idempotency: 'supported',
  }),
  'publications.rules': defineRoute({ id: 'publications.rules', method: 'GET', path: '/api/v1/orgs/:orgId/publication-rules', params: OrgParams, response: PublicationRulesResponse, ...RULES }),
  'publications.saveRules': defineRoute({
    id: 'publications.saveRules', method: 'PUT', path: '/api/v1/orgs/:orgId/publication-rules', params: OrgParams, body: SavePublicationRulesRequest, response: PublicationRulesResponse, ...RULES,
    idempotency: 'supported',
  }),
  'publications.open': defineRoute({ id: 'publications.open', method: 'POST', path: '/api/v1/me/publications/open', body: VisitPublicationRequest, response: VisitPublicationResponse, ...PERSON }),
  'publications.page': defineRoute({
    id: 'publications.page', method: 'POST', path: '/api/v1/me/publications/page', body: PublishedPageRequest, response: { kind: 'stream', contentTypes: [PUBLISHED_PAGE_TYPE] }, ...PERSON,
  }),
  'publications.rows': defineRoute({ id: 'publications.rows', method: 'POST', path: '/api/v1/me/publications/rows', body: PublishedRowsRequest, response: PublishedRowsResponse, ...PERSON }),
  /** All of them or none. */
  'publications.write': defineRoute({ id: 'publications.write', method: 'POST', path: '/api/v1/me/publications/write', body: WritePublishedRowsRequest, maxBodyBytes: PUBLICATION_LIMITS.rowBytes * PUBLICATION_LIMITS.writes + 64 * 1024, response: WritePublishedRowsResponse, ...PERSON }),
  /** With the rights and the budget of who published it, for people of the organisation. */
  'publications.ask': defineRoute({ id: 'publications.ask', method: 'POST', path: '/api/v1/me/publications/ask', body: AskPublishedModelRequest, response: AskPublishedModelResponse, ...PERSON, ...LONG }),
  'publications.linkOpen': defineRoute({ id: 'publications.linkOpen', method: 'POST', path: '/api/v1/publications/open', body: VisitPublicationRequest, response: VisitPublicationResponse, ...ANYBODY }),
  'publications.linkPage': defineRoute({
    id: 'publications.linkPage', method: 'POST', path: '/api/v1/publications/page', body: PublishedPageRequest, response: { kind: 'stream', contentTypes: [PUBLISHED_PAGE_TYPE] }, ...ANYBODY,
  }),
  'publications.linkRows': defineRoute({ id: 'publications.linkRows', method: 'POST', path: '/api/v1/publications/rows', body: PublishedRowsRequest, response: PublishedRowsResponse, ...ANYBODY }),
  'publications.linkWrite': defineRoute({ id: 'publications.linkWrite', method: 'POST', path: '/api/v1/publications/write', body: WritePublishedRowsRequest, maxBodyBytes: PUBLICATION_LIMITS.rowBytes * PUBLICATION_LIMITS.writes + 64 * 1024, response: WritePublishedRowsResponse, ...ANYBODY }),
} as const

/** When an address ends that is good for `days` from `at` on. */
export const publicationEnd = (at: Date, days: number): Date => new Date(at.getTime() + days * DAY_MS)
