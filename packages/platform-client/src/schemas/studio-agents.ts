/**
 * Every agent of an organisation in one list (#1770, docs/agents/agents-list.md): what it is for, what it may do, and where it works. The list
 * is made of the newest version of each project, and of the versions that are active in a Runtime.
 *
 * GET /api/v1/orgs/:orgId/studio/agents    studio.agents.list    studio.project.view
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK } from './studio-projects.ts'
import { studioRead } from './studio-rights.ts'

export const STUDIO_AGENTS_LIMITS = {
  page: 50,
  /** Agents that one answer looks at, those of the projects that changed last first. */
  looked: 10_000,
  /** So long one answer reads files that nobody has read yet. What is left is read for the next one (`waiting`). */
  readingMs: 400,
  /** Tools and places that a row names. */
  tools: 100,
  /** Skills and texts that the page of an agent names. */
  knows: 100,
  places: 20,
  search: 200,
} as const
const L = STUDIO_AGENTS_LIMITS

/** `acts`: it, or a helper that it asks, can change something. `looks`: it only looks something up. `answers`: it has nothing but what it is given. */
export const STUDIO_AGENT_DOES = ['acts', 'looks', 'answers'] as const
export type StudioAgentDoes = (typeof STUDIO_AGENT_DOES)[number]
/** `works`: active in an area with real work. `tried`: active in areas for tests only. `released`: it has a release and is active nowhere. `draft`: no release has it. */
export const STUDIO_AGENT_STAGES = ['works', 'tried', 'released', 'draft'] as const
export type StudioAgentStage = (typeof STUDIO_AGENT_STAGES)[number]

const Count = z.number().int().min(0)
const Version = z.number().int().min(1)

export const StudioAgentPlace = z.strictObject({
  runtime: z.strictObject({ id: Id, name: z.string() }),
  area: z.string(),
  isTest: z.boolean(),
  /** Of the release that is active there. */
  version: z.string(),
})
export type StudioAgentPlace = z.infer<typeof StudioAgentPlace>

export const StudioAgentItem = z.strictObject({
  project: z.strictObject({ id: Id, title: z.string(), version: Version, updatedAt: Timestamp }),
  /** The name of its file in the package. */
  id: z.string(),
  /** Null for a file that nobody can read: `isBroken` is true then. */
  title: z.string().nullable(),
  description: z.string(),
  isBroken: z.boolean(),
  /** False: it is active somewhere, and the newest version of its project no longer has it. */
  inNewest: z.boolean(),
  /** The role of the model in the package. */
  model: z.string().nullable(),
  does: z.enum(STUDIO_AGENT_DOES),
  stage: z.enum(STUDIO_AGENT_STAGES),
  tools: z.array(z.strictObject({ kind: z.enum(['read', 'action', 'rule']), id: z.string() })).max(L.tools),
  /** The agents that it asks. */
  helpers: z.array(z.string()).max(50),
  /** The last published release that has it. */
  release: z.strictObject({ version: z.string(), at: Timestamp }).nullable(),
  places: z.array(StudioAgentPlace).max(L.places),
})
export type StudioAgentItem = z.infer<typeof StudioAgentItem>

export const StudioAgentQuery = z.strictObject({
  /** Words that the title, the description, the tools or the project have. */
  search: z.string().trim().max(L.search).default(''),
  does: z.enum(STUDIO_AGENT_DOES).optional(),
  stage: z.enum(STUDIO_AGENT_STAGES).optional(),
  /** So many of them are left out: `next` of the page before. */
  after: z.coerce.number().int().min(0).max(L.looked).default(0),
})
/** What the service makes of the query. */
export type StudioAgentQuery = z.infer<typeof StudioAgentQuery>

export const StudioAgentList = z.strictObject({
  agents: z.array(StudioAgentItem).max(L.page),
  next: Count.nullable(),
  /** Those that the words and the filters leave. */
  total: Count,
  all: Count,
  /** Projects that have at least one agent. */
  projects: Count,
  /** How many the words leave, for each filter. */
  counts: z.strictObject({ does: z.record(z.enum(STUDIO_AGENT_DOES), Count), stage: z.record(z.enum(STUDIO_AGENT_STAGES), Count) }),
  /** Files that were not read yet: ask again. */
  waiting: Count,
  /** True: there are more agents than one answer looks at. */
  isCut: z.boolean(),
})
export type StudioAgentList = z.infer<typeof StudioAgentList>

export const STUDIO_AGENT_ROUTES = {
  'studio.agents.list': defineRoute({
    id: 'studio.agents.list', ...studioRead, ...STUDIO_PACKAGE_WORK, method: 'GET', path: '/api/v1/orgs/:orgId/studio/agents', params: z.strictObject({ orgId: Id }), query: StudioAgentQuery, response: StudioAgentList,
  }),
} as const
