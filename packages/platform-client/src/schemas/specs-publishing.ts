/**
 * SRC-17 (#920): the approved spec as pages that people read in Confluence or SharePoint (docs/specs/publishing.md).
 *
 * GET    /api/v1/orgs/:orgId/publish-targets                                 specs.publishTargets.list           knowledge.connect
 * POST   /api/v1/orgs/:orgId/publish-targets                                 specs.publishTargets.create         knowledge.connect (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/publish-targets/:targetId/check                 specs.publishTargets.check          knowledge.connect
 * PUT    /api/v1/orgs/:orgId/publish-targets/:targetId/credential            specs.publishTargets.setCredential  knowledge.connect
 * DELETE /api/v1/orgs/:orgId/publish-targets/:targetId                       specs.publishTargets.delete         knowledge.connect
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/publishing             specs.publishing.get                specs.project.view
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/publishing             specs.publishing.set                specs.project.manage
 * GET    /api/v1/orgs/:orgId/specs/:specId/publication                       specs.publication.get               specs.document.read
 * POST   /api/v1/orgs/:orgId/specs/:specId/publication                       specs.publication.publish           specs.project.manage (202)
 * DELETE /api/v1/orgs/:orgId/specs/:specId/publication                       specs.publication.stop              specs.project.manage
 *
 * A **target** is one space of Confluence, or one folder of SharePoint, with a credential of its own that may write there and
 * in no other place. It is no connection: a connection only reads. A space of a Confluence inside the customer's own network has
 * no credential here: the relay there has it, and lets nothing but that one space be written in. An Owner or Admin of the
 * organisation adds a target, and before that nothing is published. An Admin of a project chooses the target, and whether every spec is published or only chosen ones.
 *
 * What is published is the version of each document that was approved last. A draft is not.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { EntraClientId, EntraTenant } from './entra.ts'
import { ConfluenceCloudCredential, ConfluenceDataCenterCredential, KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONNECTION_PROBLEMS, SharePointCredential, ThroughRelay, type KnowledgeConnectionKind } from './knowledge-connections.ts'
import { SpecPhaseSchema } from './specs-approvals.ts'
import { TimeZone } from './workspaces.ts'

export const PUBLISH_TARGET_KINDS = ['confluence_cloud', 'confluence_datacenter', 'sharepoint'] as const satisfies readonly KnowledgeConnectionKind[]
export type PublishTargetKind = (typeof PUBLISH_TARGET_KINDS)[number]

/**
 * What our code asks an administrator for to publish, and nothing else, as `KNOWLEDGE_CONNECTION_RIGHTS` does for reading.
 * Confluence Cloud: the scopes of the token. SharePoint: the app's permission, with the role `write` on the one site.
 */
export const PUBLISH_TARGET_RIGHTS = {
  confluence_cloud: ['read:space:confluence', 'read:page:confluence', 'write:page:confluence', 'read:content-details:confluence', 'write:attachment:confluence'],
  confluence_datacenter: [],
  sharepoint: ['Sites.Selected'],
} as const satisfies Record<PublishTargetKind, readonly string[]>

export const PUBLISHING_LIMITS = {
  targetsPerOrg: 10,
  nameChars: 100,
  placeChars: 1000,
  /** Spaces of a Confluence that a check looks at: whether the credential could write in one of them. */
  spacesLookedAt: 500,
  /** Specs that somebody should look at, of a project: the ones that are named. */
  attention: 20,
  /** The longest page that Confluence takes. */
  pageBytes: 5 * 1024 * 1024,
  /** The largest file that SharePoint takes in one request. */
  fileBytes: 250 * 1024 * 1024,
  /** SRC-18: days that somebody has to decide what was changed in a published page, before it is written over. */
  editDays: 14,
} as const
const L = PUBLISHING_LIMITS

/**
 * Why a target does not work: what a connection says (`KNOWLEDGE_CONNECTION_PROBLEMS`), or `place_read_only`: the credential
 * may not write in the place; `writes_elsewhere`: it could write in other places too; `too_many_places`: it sees more
 * spaces than are looked at.
 */
export const PUBLISH_TARGET_PROBLEMS = [...KNOWLEDGE_CONNECTION_PROBLEMS, 'place_read_only', 'writes_elsewhere', 'too_many_places'] as const
export type PublishTargetProblem = (typeof PUBLISH_TARGET_PROBLEMS)[number]

const noControls = (s: string) => !/\p{Cc}/u.test(s)
const Name = z.string().trim().min(1).max(L.nameChars).refine(noControls, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** Confluence: the key or address of a space. SharePoint: the address of a folder or a library, as the browser shows it. */
const Place = z.string().trim().min(1).max(L.placeChars).refine(noControls, { message: 'must not contain control characters' })
const Address = z.string().trim().min(1).max(KNOWLEDGE_CONNECTION_LIMITS.addressChars)
const ExpiresAt = Timestamp.nullable().optional()

export const PublishTargetCreateBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('confluence_cloud'), name: Name, address: Address, place: Place, credential: ConfluenceCloudCredential, credentialExpiresAt: ExpiresAt }),
  /**
   * One inside the customer's own network, which we cannot call, is given by the relay that reaches it instead (`relay`): the relay's
   * file has its address, the space and the token.
   */
  z
    .strictObject({ kind: z.literal('confluence_datacenter'), name: Name, address: Address.optional(), place: Place.optional(), credential: ConfluenceDataCenterCredential.optional(), relay: ThroughRelay.optional(), credentialExpiresAt: ExpiresAt })
    .superRefine(({ relay, ...given }, ctx) => {
      for (const path of ['address', 'place', 'credential'] as const) {
        if ((given[path] !== undefined) === (relay !== undefined)) ctx.addIssue({ code: 'custom', path: [path], message: relay ? "is in the relay's own file" : 'is needed' })
      }
      if (relay && given.credentialExpiresAt) ctx.addIssue({ code: 'custom', path: ['credentialExpiresAt'], message: "is that of a token, which is in the relay's own file" })
    }),
  z.strictObject({ kind: z.literal('sharepoint'), name: Name, tenant: EntraTenant, clientId: EntraClientId, place: Place, credential: SharePointCredential, credentialExpiresAt: ExpiresAt }),
])
export type PublishTargetCreateBody = z.infer<typeof PublishTargetCreateBody>

/** The new credential, of the target's kind. `clientId`: SharePoint, when it is of another app. */
export const PublishTargetCredentialBody = z.strictObject({ credential: z.union([SharePointCredential, ConfluenceCloudCredential]), clientId: EntraClientId.optional(), credentialExpiresAt: ExpiresAt })
export type PublishTargetCredentialBody = z.infer<typeof PublishTargetCredentialBody>

export const PUBLISH_TARGET_STATES = ['ok', 'failing', 'expired'] as const
export type PublishTargetState = (typeof PUBLISH_TARGET_STATES)[number]

const PlaceText = z.string().max(2 * L.placeChars)
export const PublishTarget = z.strictObject({
  id: Id,
  kind: z.enum(PUBLISH_TARGET_KINDS),
  name: z.string().max(L.nameChars),
  state: z.enum(PUBLISH_TARGET_STATES),
  /** The space, or the folder, as it is called there, and its address. */
  place: z.strictObject({ name: PlaceText, url: PlaceText }),
  /** SharePoint. */
  tenant: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.tenantChars).nullable(),
  clientId: z.string().max(36).nullable(),
  /** Confluence: the base address. */
  address: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.addressChars).nullable(),
  /** What kind of credential is stored. Never the credential. `relay`: none is, the relay has its own. */
  credential: z.enum(['secret', 'certificate', 'token', 'relay']),
  /** Of a Confluence inside the customer's network: the relay that reaches it. */
  through: ThroughRelay.optional(),
  credentialExpiresAt: Timestamp.nullable(),
  lastCheckedAt: Timestamp,
  /** One of `PUBLISH_TARGET_PROBLEMS`; null while the last check found nothing wrong. */
  problem: z.string().max(60).nullable(),
  /** Of `writes_elsewhere`: the places, by name. */
  elsewhere: z.array(z.string().max(255)).max(20),
  /** The projects that publish there. */
  projects: z.number().int().min(0),
  createdAt: Timestamp,
})
export type PublishTarget = z.infer<typeof PublishTarget>
export const PublishTargetList = z.strictObject({ targets: z.array(PublishTarget).max(L.targetsPerOrg), enabled: z.boolean() })
export type PublishTargetList = z.infer<typeof PublishTargetList>
export const PublishTargetResult = z.strictObject({ target: PublishTarget })
export type PublishTargetResult = z.infer<typeof PublishTargetResult>

/** What everybody on a project is told of a target. */
const TargetInProject = PublishTarget.pick({ id: true, kind: true, name: true, state: true, place: true })
export type PublishTargetInProject = z.infer<typeof TargetInProject>

/** `all`: every spec, after each approval; `chosen`: only those that an Admin published by hand. */
export const PUBLISHED_SPECS = ['all', 'chosen'] as const
export type PublishedSpecs = (typeof PUBLISHED_SPECS)[number]

export const ProjectPublishing = z.strictObject({
  /** The kill switch `specs.publishing`. */
  enabled: z.boolean(),
  /** Null: the project publishes nowhere. */
  target: TargetInProject.nullable(),
  specs: z.enum(PUBLISHED_SPECS),
  /** Specs that are there, and those whose last publication failed or asks. */
  published: z.number().int().min(0),
  toLookAt: z.number().int().min(0),
  /** The newest of those to look at. */
  attention: z.array(z.strictObject({ slug: z.string().max(64), title: z.string().max(200), state: z.enum(['asks', 'edited', 'failed']) })).max(L.attention),
  /** For who may change it: the targets of the organisation. */
  targets: z.array(TargetInProject).max(L.targetsPerOrg),
  allowed: z.array(z.enum(['manage'])).max(1),
})
export type ProjectPublishing = z.infer<typeof ProjectPublishing>

/**
 * `timeZone`: of the days on the pages. With `all`, the specs that are approved already are published at once. What is left out
 * stays as it is, so that two people who change one each keep both.
 */
export const ProjectPublishingBody = z
  .strictObject({ targetId: Id.nullable().optional(), specs: z.enum(PUBLISHED_SPECS).optional(), timeZone: TimeZone })
  .refine((b) => b.targetId !== undefined || b.specs !== undefined, { message: 'targetId or specs is required' })
export type ProjectPublishingBody = z.infer<typeof ProjectPublishingBody>

/**
 * Of a spec. `off`: no approval publishes it; `nothing`: nothing of it is approved yet; `waiting`: it is being published;
 * `published`; `asks`: some of its sources can be read by some people only, so a person has to say yes; `failed` (`problem`).
 */
export const PUBLICATION_STATES = ['off', 'nothing', 'waiting', 'published', 'edited', 'asks', 'failed'] as const
export type PublicationState = (typeof PUBLICATION_STATES)[number]

/**
 * Why a publication failed: `page_deleted`: a page of ours was deleted there, and **Try again** makes a new one;
 * `place_closed`: the credential may not write there any more; `refused`: the document system did not take a page;
 * `too_large`; `no_font`: a PDF cannot show the letters of the document; `target_failing`: the credential does not work;
 * `locked` (somebody has the file open there), `unreachable`, `too_many_requests` and `failed` (the page could not be made
 * here): it is tried again by itself.
 */
export const PUBLICATION_PROBLEMS = ['page_deleted', 'place_closed', 'refused', 'too_large', 'no_font', 'target_failing', 'locked', 'unreachable', 'too_many_requests', 'failed'] as const
export type PublicationProblem = (typeof PUBLICATION_PROBLEMS)[number]

export const PublishedDocument = z.strictObject({
  kind: SpecPhaseSchema,
  /** Its title there. */
  title: z.string().max(255),
  url: PlaceText,
  /** The revision that was approved, when, and by how many. */
  version: z.number().int().min(0),
  approvedAt: Timestamp,
  approvals: z.number().int().min(0),
  /** Its phase was reopened since: the page says that a newer version is being worked on. */
  newerVersion: z.boolean(),
})
export type PublishedDocument = z.infer<typeof PublishedDocument>

export const SpecPublication = z.strictObject({
  enabled: z.boolean(),
  /** Null: the project publishes nowhere. */
  target: TargetInProject.nullable(),
  state: z.enum(PUBLICATION_STATES),
  /** One of `PUBLICATION_PROBLEMS`, of a `failed` one. */
  problem: z.string().max(60).nullable(),
  /** Of `target_failing`: one of `PUBLISH_TARGET_PROBLEMS`. */
  targetProblem: z.string().max(60).nullable(),
  /** Of a `failed` one that is tried again by itself: when. */
  nextTryAt: Timestamp.nullable(),
  /** Of `asks`: how many sources only some people can read. */
  limitedSources: z.number().int().min(0),
  /** Of `edited` (SRC-18): how many changes of the pages nobody decided yet, and when they are written over. */
  edits: z.strictObject({ open: z.number().int().min(0), until: Timestamp }).nullable(),
  /** The page of the spec, or null: a folder of SharePoint has none. */
  url: PlaceText.nullable(),
  publishedAt: Timestamp.nullable(),
  documents: z.array(PublishedDocument).max(10),
  allowed: z.array(z.enum(['publish'])).max(1),
})
export type SpecPublication = z.infer<typeof SpecPublication>

/** `acceptLimitedSources`: the number that the person read; 409 `conflict` with `details.reason` `sources_changed` when it is another one now. */
export const PublishSpecBody = z.strictObject({ acceptLimitedSources: z.number().int().min(1).optional() })
export type PublishSpecBody = z.infer<typeof PublishSpecBody>

const OrgParams = z.strictObject({ orgId: Id })
const TargetParams = z.strictObject({ orgId: Id, targetId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SpecParams = z.strictObject({ orgId: Id, specId: Id })
const TARGETS = '/api/v1/orgs/:orgId/publish-targets'
const PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId/publishing'
const SPEC = '/api/v1/orgs/:orgId/specs/:specId/publication'
const own = { auth: 'session', scope: 'org' } as const

export const SPECS_PUBLISHING_ROUTES = {
  'specs.publishTargets.list': defineRoute({ ...own, id: 'specs.publishTargets.list', method: 'GET', path: TARGETS, params: OrgParams, response: PublishTargetList }),
  /** 400 with `details.reason` of `PUBLISH_TARGET_PROBLEMS` when the credential does not work, or could write in another place (`details.places`): nothing is stored. */
  'specs.publishTargets.create': defineRoute({ ...own, id: 'specs.publishTargets.create', method: 'POST', path: TARGETS, params: OrgParams, body: PublishTargetCreateBody, response: PublishTargetResult, status: 201, idempotency: 'supported' }),
  'specs.publishTargets.check': defineRoute({ ...own, id: 'specs.publishTargets.check', method: 'POST', path: `${TARGETS}/:targetId/check`, params: TargetParams, response: PublishTargetResult }),
  'specs.publishTargets.setCredential': defineRoute({ ...own, id: 'specs.publishTargets.setCredential', method: 'PUT', path: `${TARGETS}/:targetId/credential`, params: TargetParams, body: PublishTargetCredentialBody, response: PublishTargetResult }),
  /** The credential goes, and the projects publish nowhere. The pages stay there. */
  'specs.publishTargets.delete': defineRoute({ ...own, id: 'specs.publishTargets.delete', method: 'DELETE', path: `${TARGETS}/:targetId`, params: TargetParams, response: z.undefined(), status: 204 }),
  'specs.publishing.get': defineRoute({ ...own, id: 'specs.publishing.get', method: 'GET', path: PROJECT, params: ProjectParams, response: ProjectPublishing }),
  'specs.publishing.set': defineRoute({ ...own, id: 'specs.publishing.set', method: 'PUT', path: PROJECT, params: ProjectParams, body: ProjectPublishingBody, response: ProjectPublishing }),
  'specs.publication.get': defineRoute({ ...own, id: 'specs.publication.get', method: 'GET', path: SPEC, params: SpecParams, response: SpecPublication }),
  /** Publishes what was approved last, now and after each approval: also **Try again**, and the yes to limited sources. */
  'specs.publication.publish': defineRoute({ ...own, id: 'specs.publication.publish', method: 'POST', path: SPEC, params: SpecParams, body: PublishSpecBody, response: SpecPublication, status: 202, idempotency: 'supported' }),
  /** No approval publishes the spec any more. Its pages stay there. */
  'specs.publication.stop': defineRoute({ ...own, id: 'specs.publication.stop', method: 'DELETE', path: SPEC, params: SpecParams, response: SpecPublication }),
} as const
