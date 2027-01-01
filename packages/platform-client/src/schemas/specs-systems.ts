/**
 * Where a project's agent may look besides the project's own knowledge: systems of the organisation that have an MCP server
 * (docs/specs/other-systems.md). An Owner or Admin connects the system (`knowledge-connections.ts`, the kind `mcp`), says which of
 * its tools are on, and for which projects.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/connected-systems                 specs.systems.get
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/connected-systems/:connectionId   specs.systems.set
 * POST   /api/v1/orgs/:orgId/connected-systems/:connectionId/sign-in                    specs.systems.signIn
 * DELETE /api/v1/orgs/:orgId/connected-systems/:connectionId/sign-in                    specs.systems.signOut
 * GET    /api/v1/oauth/system-callback                                                  specs.systems.callback
 *
 * Nothing is copied: the agent asks the system when it needs to, so nobody is told when something changes there. Whoever sees the
 * project sees which systems those are. Who may choose (`knowledge.connect`) also sees the others that are connected.
 *
 * A system is asked with one account for everybody, or with the account of the person who asks the agent. Such a person signs in there
 * first: `signIn` answers the address that their browser opens in a window of its own. The system sends them back to the callback,
 * which goes on (303) to the web app's `OAUTH_DONE_PATH` with `kind=system`, `result` (`OAUTH_DONE_RESULTS`) and, once it is known to
 * be their own sign-in, `system` (the connection's id). No code, state or token is in an answer or a log line.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { KNOWLEDGE_CONNECTION_LIMITS } from './knowledge-connections.ts'
import { KNOWLEDGE_CONNECTION_STATES, SYSTEM_SIGN_IN_STATES } from './limits-and-names.ts'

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
  /** Whether the reader signed in there; null where one account asks for everybody, or anybody may read. */
  signIn: z.enum(SYSTEM_SIGN_IN_STATES).nullable(),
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

/** Where every system sends people back to: who registers Nexgile there by hand enters `<origin>` + this. */
export const SYSTEM_CALLBACK_PATH = '/api/v1/oauth/system-callback'
/** A sign-in that did not come back by then is started again. */
export const SYSTEM_SIGN_IN_MINUTES = 10

/** `projectId`: the project whose agent may ask the system; null for who connects systems (`knowledge.connect`). */
export const SystemSignInBody = z.strictObject({ projectId: Id.nullable() })
export type SystemSignInBody = z.infer<typeof SystemSignInBody>
export const SystemSignInResult = z.strictObject({ url: z.url().max(8000) })
export type SystemSignInResult = z.infer<typeof SystemSignInResult>
/** What a system adds is its own; only these are read. */
export const SystemCallbackQuery = z.object({
  state: z.string().min(1).max(200).optional(),
  code: z.string().min(1).max(8000).optional(),
  error: z.string().max(200).optional(),
  iss: z.string().max(2000).optional(),
})
export type SystemCallbackQuery = z.infer<typeof SystemCallbackQuery>

const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/connected-systems'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const signIn = '/api/v1/orgs/:orgId/connected-systems/:connectionId/sign-in'
const SystemParams = z.strictObject({ orgId: Id, connectionId: Id })
const own = { auth: 'session', scope: 'org' } as const

export const SPECS_SYSTEMS_ROUTES = {
  'specs.systems.get': defineRoute({ ...own, id: 'specs.systems.get', method: 'GET', path: base, params: ProjectParams, response: ConnectedSystems }),
  /** 404 for a connection that is none to an MCP server. */
  'specs.systems.set': defineRoute({ ...own, id: 'specs.systems.set', method: 'PUT', path: `${base}/:connectionId`, params: ProjectParams.extend({ connectionId: Id }), body: ConnectedSystemBody, response: ConnectedSystems }),
  'specs.systems.signIn': defineRoute({ ...own, id: 'specs.systems.signIn', method: 'POST', path: signIn, params: SystemParams, body: SystemSignInBody, response: SystemSignInResult }),
  /** The person's own; it is given back there too, where the system takes that. */
  'specs.systems.signOut': defineRoute({ ...own, id: 'specs.systems.signOut', method: 'DELETE', path: signIn, params: SystemParams, response: z.undefined(), status: 204 }),
  'specs.systems.callback': defineRoute({ id: 'specs.systems.callback', method: 'GET', path: SYSTEM_CALLBACK_PATH, query: SystemCallbackQuery, response: { kind: 'redirect' }, status: 303, auth: 'session', scope: 'user' }),
} as const
