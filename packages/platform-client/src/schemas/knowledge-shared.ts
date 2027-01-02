/**
 * SRC-8 (#911): one source of the organisation's own files for several projects (`knowledge.connect`: Owners and Admins with
 * a session; `ask` and `dropAsk`: the Owners and Admins of the project).
 *
 * GET    /api/v1/orgs/:orgId/knowledge-sources/:sourceId/projects                  specs.knowledgeShared.projects.get
 * PATCH  /api/v1/orgs/:orgId/knowledge-sources/:sourceId/projects                  specs.knowledgeShared.projects.change
 * GET    /api/v1/orgs/:orgId/knowledge-source-asks                                 specs.knowledgeShared.asks
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-source-ask         specs.knowledgeShared.ask
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-source-ask         specs.knowledgeShared.dropAsk (204)
 *
 * A source that is shared with projects (`only`) is there for people with a role on one of them, and for the organisation's
 * Owners and Admins; each file is stored and read once. Who may read a file at its source (SRC-6) is asked besides. A
 * source that is not shared is for everyone in the organisation, in each project. Only a source that a connection keeps is
 * shared: one a script fills, and one of a project, answer 409 `conflict` (`reason`: `source_of_script`, `source_of_project`).
 *
 * Every change says what it does and not what is there afterwards, so two people who share at once do not undo each other,
 * and the same change again changes nothing.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { KNOWLEDGE_SOURCE_ASK_MAX_CHARS, KnowledgeSource, KnowledgeSourceAsk } from './specs-knowledge.ts'

/** Projects of one source (`limit_reached`, `details.limit`: `knowledge_source_projects`). */
export const KNOWLEDGE_SOURCE_PROJECTS_MAX = 200
/** Asks that one answer names, the oldest first. */
export const KNOWLEDGE_SOURCE_ASKS_SHOWN = 100

const Projects = z.array(Id).max(KNOWLEDGE_SOURCE_PROJECTS_MAX)

/** A project that a source is shared with. */
export const KnowledgeSharedProject = z.strictObject({
  id: Id,
  key: z.string().max(6),
  name: z.string().max(200),
  /** Nobody reads the source by a role on an archived project. */
  archived: z.boolean(),
  sharedAt: Timestamp,
})
export type KnowledgeSharedProject = z.infer<typeof KnowledgeSharedProject>

export const KnowledgeSourceSharing = z.strictObject({
  /** False: the source is for everyone in the organisation. */
  only: z.boolean(),
  /** By name; none while `only` is false. */
  projects: z.array(KnowledgeSharedProject).max(KNOWLEDGE_SOURCE_PROJECTS_MAX),
})
export type KnowledgeSourceSharing = z.infer<typeof KnowledgeSourceSharing>

/**
 * `only: true`: from now on the source is for its projects alone, at first for none but those of `add`. `only: false`: it is
 * for everyone in the organisation again, and its projects are forgotten; it stands alone. `add` and `remove` without it
 * change a source that is shared (409 `conflict` with `reason: 'open_to_everyone'` when it is not).
 */
export const KnowledgeSourceSharingBody = z
  .strictObject({ only: z.boolean().optional(), add: Projects.optional(), remove: Projects.optional() })
  .refine((b) => b.only !== undefined || b.add !== undefined || b.remove !== undefined, { message: 'must change something' })
  .refine((b) => b.only !== false || (b.add === undefined && b.remove === undefined), { message: 'only: false stands alone', path: ['only'] })
  .refine((b) => !b.add?.some((id) => b.remove?.some((other) => other.toLowerCase() === id.toLowerCase())), { message: 'names a project that is added too', path: ['remove'] })
export type KnowledgeSourceSharingBody = z.infer<typeof KnowledgeSourceSharingBody>
export const KnowledgeSourceSharingResult = z.strictObject({ source: KnowledgeSource, sharing: KnowledgeSourceSharing })
export type KnowledgeSourceSharingResult = z.infer<typeof KnowledgeSourceSharingResult>

/** What the Admins of projects ask the organisation's Owners and Admins for: one ask a project, the oldest first. */
export const KnowledgeSourceAskList = z.strictObject({
  asks: z.array(KnowledgeSourceAsk.extend({ project: z.strictObject({ id: Id, key: z.string().max(6), name: z.string().max(200) }) })).max(KNOWLEDGE_SOURCE_ASKS_SHOWN),
  total: z.number().int().min(0),
})
export type KnowledgeSourceAskList = z.infer<typeof KnowledgeSourceAskList>
/** Asking again replaces the words of the ask that is open. The Owners and Admins are told of one ask of a project a day. */
export const KnowledgeSourceAskBody = z.strictObject({
  note: z.string().trim().min(1).max(KNOWLEDGE_SOURCE_ASK_MAX_CHARS),
  /** The ask that the person saw, null for none: 409 `conflict` with the reason `changed_meanwhile` and what stands there `now`, when somebody else asked since. */
  was: z.strictObject({ note: z.string().max(10_000).nullable() }).optional(),
})
export type KnowledgeSourceAskBody = z.infer<typeof KnowledgeSourceAskBody>
export const KnowledgeSourceAskResult = z.strictObject({ ask: KnowledgeSourceAsk })

const SourceParams = z.strictObject({ orgId: Id, sourceId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const KNOWLEDGE_SHARED_ROUTES = {
  'specs.knowledgeShared.projects.get': defineRoute({
    id: 'specs.knowledgeShared.projects.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/projects',
    params: SourceParams,
    response: KnowledgeSourceSharing,
    ...session,
  }),
  'specs.knowledgeShared.projects.change': defineRoute({
    id: 'specs.knowledgeShared.projects.change',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/knowledge-sources/:sourceId/projects',
    params: SourceParams,
    body: KnowledgeSourceSharingBody,
    response: KnowledgeSourceSharingResult,
    ...session,
  }),
  'specs.knowledgeShared.asks': defineRoute({
    id: 'specs.knowledgeShared.asks',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-source-asks',
    params: z.strictObject({ orgId: Id }),
    response: KnowledgeSourceAskList,
    ...session,
  }),
  'specs.knowledgeShared.ask': defineRoute({
    id: 'specs.knowledgeShared.ask',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-source-ask',
    params: ProjectParams,
    body: KnowledgeSourceAskBody,
    response: KnowledgeSourceAskResult,
    ...session,
  }),
  'specs.knowledgeShared.dropAsk': defineRoute({
    id: 'specs.knowledgeShared.dropAsk',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge-source-ask',
    params: ProjectParams,
    response: z.undefined(),
    status: 204,
    ...session,
  }),
} as const
