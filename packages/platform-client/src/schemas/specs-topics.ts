/**
 * The topics a project's documents should speak of, and which of them are missing (SCP-12, docs/specs/missing-topics.md).
 * The list of topics is part of the product (`PROJECT_TOPICS` of `@nexgile/spec-model/topic-catalogue`); an organisation
 * adds its own.
 *
 * GET    /api/v1/orgs/:orgId/spec-topics                                     specs.ownTopics.list      org.read
 * POST   /api/v1/orgs/:orgId/spec-topics                                     specs.ownTopics.create    org.update (201)
 * PUT    /api/v1/orgs/:orgId/spec-topics/:topicId                            specs.ownTopics.put       org.update
 * DELETE /api/v1/orgs/:orgId/spec-topics/:topicId                            specs.ownTopics.delete    org.update (204)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/topics                 specs.topics.get          a role on the project
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/topics                 specs.topics.setSystems   document.edit: which kinds of system it is
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/topics/:topic/excluded specs.topics.exclude      document.edit: does not matter here, and why
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/topics/:topic/excluded specs.topics.include      document.edit: it matters after all
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/topics/:topic/point    specs.topics.setPoint     document.edit: the open point about it
 *
 * What the agent finds comes in through its tool `record_topics` alone. Each change answers the project's whole list.
 * A topic is named by the product's id or by the id of the organisation's own. 409 `stale_revision`: somebody changed the
 * topic meanwhile, or said already, with another reason, that it does not matter. Past 50 topics of its own, 422
 * `limit_reached` (`own_topics_per_org`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { SpecDocumentKindSchema } from './specs.ts'
import { OPEN_POINT_STATES } from './specs-open-point-kinds.ts'
import { QUALITY_ENTRY_SYSTEMS } from './specs-quality.ts'

export const TOPIC_LIMITS = {
  nameChars: 80,
  questionChars: 300,
  exampleChars: 300,
  words: 20,
  wordChars: 40,
  /** Why a topic does not matter in this project. */
  reasonChars: 500,
  /** What the agent says about a topic. */
  noteChars: 500,
  /** Places that prove one topic. */
  places: 3,
  ownPerOrg: 50,
} as const

/** What the agent finds. */
export const TOPIC_FINDINGS = ['covered', 'partly', 'missing', 'not_relevant'] as const
export type TopicFinding = (typeof TOPIC_FINDINGS)[number]

/**
 * How a topic stands: as the agent found it; `to_confirm`: the agent thinks that it does not matter, and a person has to
 * say so; `not_relevant`: a person did; `outdated`: the words that covered it are no longer in the documents;
 * `unchecked`: nobody looked yet.
 */
export const TOPIC_STATES = ['missing', 'partly', 'outdated', 'to_confirm', 'unchecked', 'covered', 'not_relevant'] as const
export type TopicState = (typeof TOPIC_STATES)[number]

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number) =>
  z.string().trim().min(1).max(max).regex(NO_CONTROLS, { message: 'must be one line without control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const TopicSystems = z
  .array(z.enum(QUALITY_ENTRY_SYSTEMS))
  .min(1)
  .max(QUALITY_ENTRY_SYSTEMS.length)
  .refine((v) => new Set(v).size === v.length, { message: 'must not repeat' })
export type TopicSystems = z.infer<typeof TopicSystems>

/** `accessibility`, or the id of a topic of the organisation's own. */
export const TopicId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/)

export const OwnTopicContent = z.strictObject({
  name: line(TOPIC_LIMITS.nameChars),
  question: line(TOPIC_LIMITS.questionChars),
  examples: z.array(line(TOPIC_LIMITS.exampleChars)).length(2),
  systems: TopicSystems,
  /** How words that belong to the topic begin: the agent gets the passages that have one. */
  words: z.array(line(TOPIC_LIMITS.wordChars)).max(TOPIC_LIMITS.words),
})
export type OwnTopicContent = z.infer<typeof OwnTopicContent>

export const PutOwnTopicBody = z.strictObject({ topic: OwnTopicContent, /** The revision the change was made from: another one answers 409 `stale_revision`. */ revision: z.number().int().min(1).max(2_147_483_647) })
export type PutOwnTopicBody = z.infer<typeof PutOwnTopicBody>
export const CreateOwnTopicBody = z.strictObject({ topic: OwnTopicContent })
export type CreateOwnTopicBody = z.infer<typeof CreateOwnTopicBody>

const PersonName = z.string().max(200).nullable()

export const OwnTopic = z.strictObject({ id: Id, topic: OwnTopicContent, revision: z.number().int().min(1), updatedByName: PersonName, updatedAt: Timestamp })
export type OwnTopic = z.infer<typeof OwnTopic>

const TopicWords = {
  id: TopicId,
  name: z.string().max(TOPIC_LIMITS.nameChars),
  question: z.string().max(TOPIC_LIMITS.questionChars),
  examples: z.array(z.string().max(TOPIC_LIMITS.exampleChars)).length(2),
  systems: z.array(z.enum(QUALITY_ENTRY_SYSTEMS)),
}

export const OwnTopicList = z.strictObject({
  /** False while the switch `specs.missing_topics` is off: then no topic can be changed. */
  enabled: z.boolean(),
  product: z.array(z.strictObject(TopicWords)).max(100),
  own: z.array(OwnTopic).max(TOPIC_LIMITS.ownPerOrg),
})
export type OwnTopicList = z.infer<typeof OwnTopicList>

export const TopicPlace = z.strictObject({
  /** Null once the document is deleted. */
  document: z.strictObject({ id: Id, kind: SpecDocumentKindSchema, title: z.string().max(400), name: z.string().max(200).nullable(), specSlug: z.string().max(64).nullable() }).nullable(),
  /** The criterion, the rule or the heading the words stand at now; null above the first heading, and when they are gone. */
  anchor: z.string().max(200).nullable(),
  headingPath: z.array(z.string().max(400)).max(12),
  quote: z.string().max(4_000),
  /** The words are not in the document any more. */
  isGone: z.boolean(),
})
export type TopicPlace = z.infer<typeof TopicPlace>

export const ProjectTopic = z.strictObject({
  ...TopicWords,
  isOwn: z.boolean(),
  /** The project answers it beside its documents' text too: in its quality targets, or on the Integrations of its designs. */
  seeAlso: z.enum(['quality', 'integrations']).nullable(),
  state: z.enum(TOPIC_STATES),
  /** What the agent found last; it stays while a person says that the topic does not matter. */
  found: z
    .strictObject({ finding: z.enum(TOPIC_FINDINGS), note: z.string().max(4 * TOPIC_LIMITS.noteChars).nullable(), places: z.array(TopicPlace).max(TOPIC_LIMITS.places), checkedAt: Timestamp })
    .nullable(),
  excluded: z.strictObject({ reason: z.string().max(4 * TOPIC_LIMITS.reasonChars), byName: PersonName, at: Timestamp }).nullable(),
  /** The open point somebody made of it. */
  point: z.strictObject({ number: z.number().int().min(1), state: z.enum(OPEN_POINT_STATES) }).nullable(),
})
export type ProjectTopic = z.infer<typeof ProjectTopic>

export const ProjectTopicList = z.strictObject({
  enabled: z.boolean(),
  /** The kinds of system the project is; empty: nobody said yet, and every topic is listed. */
  systems: z.array(z.enum(QUALITY_ENTRY_SYSTEMS)),
  /** A person chose the kinds: the agent keeps to them. */
  isSystemsChosen: z.boolean(),
  /** The last check, and the person whose agent made it. */
  checkedAt: Timestamp.nullable(),
  checkedByName: PersonName,
  items: z.array(ProjectTopic).max(200),
})
export type ProjectTopicList = z.infer<typeof ProjectTopicList>

/** `expected`: the kinds of system the change was made from. When somebody changed them since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
export const SetTopicSystemsBody = z.strictObject({ systems: TopicSystems, expected: z.array(z.enum(QUALITY_ENTRY_SYSTEMS)).max(QUALITY_ENTRY_SYSTEMS.length).optional() })
export type SetTopicSystemsBody = z.infer<typeof SetTopicSystemsBody>
export const ExcludeTopicBody = z.strictObject({ reason: line(TOPIC_LIMITS.reasonChars) })
export type ExcludeTopicBody = z.infer<typeof ExcludeTopicBody>
export const SetTopicPointBody = z.strictObject({ /** The number of an open point of the project; null: none. */ point: z.number().int().min(1).max(2_147_483_647).nullable() })
export type SetTopicPointBody = z.infer<typeof SetTopicPointBody>

const OrgParams = z.strictObject({ orgId: Id })
const OwnParams = z.strictObject({ orgId: Id, topicId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const TopicParams = z.strictObject({ orgId: Id, projectId: Id, topic: TopicId })

/** Room for the longest topic in JSON, every character escaped. */
const TOPIC_BODY_BYTES = 32 * 1024

const base = '/api/v1/orgs/:orgId/spec-topics'
const project = '/api/v1/orgs/:orgId/spec-projects/:projectId/topics'

export const SPECS_TOPIC_ROUTES = {
  'specs.ownTopics.list': defineRoute({ id: 'specs.ownTopics.list', method: 'GET', path: base, params: OrgParams, response: OwnTopicList, auth: 'session', scope: 'org' }),
  'specs.ownTopics.create': defineRoute({
    id: 'specs.ownTopics.create',
    method: 'POST',
    path: base,
    params: OrgParams,
    body: CreateOwnTopicBody,
    response: OwnTopic,
    status: 201,
    idempotency: 'supported',
    maxBodyBytes: TOPIC_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.ownTopics.put': defineRoute({
    id: 'specs.ownTopics.put',
    method: 'PUT',
    path: `${base}/:topicId`,
    params: OwnParams,
    body: PutOwnTopicBody,
    response: OwnTopic,
    maxBodyBytes: TOPIC_BODY_BYTES,
    auth: 'session',
    scope: 'org',
  }),
  'specs.ownTopics.delete': defineRoute({ id: 'specs.ownTopics.delete', method: 'DELETE', path: `${base}/:topicId`, params: OwnParams, response: z.undefined(), status: 204, auth: 'session', scope: 'org' }),
  'specs.topics.get': defineRoute({ id: 'specs.topics.get', method: 'GET', path: project, params: ProjectParams, response: ProjectTopicList, auth: 'session', scope: 'org' }),
  'specs.topics.setSystems': defineRoute({ id: 'specs.topics.setSystems', method: 'PUT', path: project, params: ProjectParams, body: SetTopicSystemsBody, response: ProjectTopicList, auth: 'session', scope: 'org' }),
  'specs.topics.exclude': defineRoute({ id: 'specs.topics.exclude', method: 'PUT', path: `${project}/:topic/excluded`, params: TopicParams, body: ExcludeTopicBody, response: ProjectTopicList, auth: 'session', scope: 'org' }),
  'specs.topics.include': defineRoute({ id: 'specs.topics.include', method: 'DELETE', path: `${project}/:topic/excluded`, params: TopicParams, response: ProjectTopicList, auth: 'session', scope: 'org' }),
  'specs.topics.setPoint': defineRoute({ id: 'specs.topics.setPoint', method: 'PUT', path: `${project}/:topic/point`, params: TopicParams, body: SetTopicPointBody, response: ProjectTopicList, auth: 'session', scope: 'org' }),
} as const
