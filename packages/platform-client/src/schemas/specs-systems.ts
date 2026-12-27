/**
 * Where a project's agent may look besides the project's own knowledge: systems of the organisation that have an MCP server
 * (docs/specs/other-systems.md). An Owner or Admin connects the system (`knowledge-connections.ts`, the kind `mcp`), says which of
 * its tools are on, and for which projects.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/connected-systems                 specs.systems.get
 * PUT /api/v1/orgs/:orgId/spec-projects/:projectId/connected-systems/:connectionId   specs.systems.set
 *
 * Nothing is copied: the agent asks the system when it needs to, so nobody is told when something changes there. Whoever sees the
 * project sees which systems those are. Who may choose (`knowledge.connect`) also sees the others that are connected.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONNECTION_STATES } from './knowledge-connections.ts'

export const SYSTEM_LIMITS = {
  /** Questions to the systems of a project in one answer or one draft. */
  callsPerAnswer: 30,
  callsPerOrgMinute: 120,
  /** What one answer of a system gives the agent; the rest is left out. */
  answerChars: 40_000,
  /** What is read of one answer at most. */
  answerBytes: 4 * 1024 * 1024,
  argumentsBytes: 16 * 1024,
} as const

export const ConnectedSystem = z.strictObject({
  id: Id,
  name: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.nameChars),
  state: z.enum(KNOWLEDGE_CONNECTION_STATES),
  /** The agent of this project may look there. */
  on: z.boolean(),
  /** What it may use there, in the system's words for people (else by name); empty: nothing yet, and an Admin turns tools on. */
  tools: z.array(z.string().max(KNOWLEDGE_CONNECTION_LIMITS.toolTitleChars)).max(KNOWLEDGE_CONNECTION_LIMITS.tools),
})
export type ConnectedSystem = z.infer<typeof ConnectedSystem>

export const ConnectedSystems = z.strictObject({
  systems: z.array(ConnectedSystem).max(KNOWLEDGE_CONNECTION_LIMITS.perOrg),
  /** The kill switch `specs.connected_systems`. */
  enabled: z.boolean(),
  mayChoose: z.boolean(),
})
export type ConnectedSystems = z.infer<typeof ConnectedSystems>

export const ConnectedSystemBody = z.strictObject({ on: z.boolean() })
export type ConnectedSystemBody = z.infer<typeof ConnectedSystemBody>

const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/connected-systems'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const own = { auth: 'session', scope: 'org' } as const

export const SPECS_SYSTEMS_ROUTES = {
  'specs.systems.get': defineRoute({ ...own, id: 'specs.systems.get', method: 'GET', path: base, params: ProjectParams, response: ConnectedSystems }),
  /** 404 for a connection that is none to an MCP server. */
  'specs.systems.set': defineRoute({ ...own, id: 'specs.systems.set', method: 'PUT', path: `${base}/:connectionId`, params: ProjectParams.extend({ connectionId: Id }), body: ConnectedSystemBody, response: ConnectedSystems }),
} as const
