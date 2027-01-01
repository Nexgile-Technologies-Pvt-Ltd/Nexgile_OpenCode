/**
 * Which fields the records of a company have in its systems (CNX-8, docs/agents/connect-studio.md), behind the switch `studio.gaps.cnx`. Studio has
 * no way to a system of a customer: it asks a connected Runtime, in an area for tests, over a ready connection that signs in by itself. Names, kinds
 * and choices of fields come back, and no value of a record.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/systems:
 *
 * GET    /                    studio.systems.places  studio.project.view   the systems that can be asked
 * POST   /work                studio.systems.ask     studio.package.edit
 * GET    /work/:workId        studio.systems.work    studio.project.view
 * POST   /work/:workId/stop   studio.systems.stop    studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_SYSTEMS_LIMITS = {
  places: 500,
  /** Characters of the name of a kind of record, as `FIELDS_LIMITS` of `@nexgile/agent-spec/studio-link` says. */
  name: 300,
  /** Characters of a choice that another one is within, and how many of those there are. */
  value: 1_000,
  within: 5,
} as const
const L = STUDIO_SYSTEMS_LIMITS

const Name = z.string().min(1).max(100)
/** As the connections of an area are named in the settings of a Runtime. */
const ConnectionName = Name.regex(/^[a-z0-9][a-z0-9-]*$/, 'is a name: small letters, digits and "-"')

export const StudioSystem = z.strictObject({
  runtimeId: Id,
  runtime: z.string(),
  area: z.string(),
  /** The id of the connection in that area. A package can call its own one something else. */
  connection: z.string(),
  /** The id of the system in the catalogue of ready connections. */
  app: z.string(),
  /** What the Runtime can ask the system for with `choices`, by the ids of the catalogue. Empty for a program that knows only fields. */
  choices: z.array(z.string()),
  /** False: nothing is heard of the Runtime now. */
  isThere: z.boolean(),
})
export type StudioSystem = z.infer<typeof StudioSystem>

/** Why a connected Runtime has no system for Studio. */
export const STUDIO_SYSTEM_MISSING = [
  /** An older program. */
  'too_old',
  /** `studio.orders` of its settings does not name `fields`. */
  'not_taken',
  /** No area for tests, or none with a ready connection that signs in by itself and whose system says which fields there are. */
  'no_system',
] as const

export const STUDIO_SYSTEMS_WORKS = ['kinds', 'fields', 'choices'] as const
export type StudioSystemsWorkKind = (typeof STUDIO_SYSTEMS_WORKS)[number]

export const StudioSystemsPlaces = z.strictObject({
  systems: z.array(StudioSystem).max(L.places),
  /** Connected Runtimes without one, and why. */
  others: z.array(z.strictObject({ runtimeId: Id, runtime: z.string(), why: z.enum(STUDIO_SYSTEM_MISSING) })).max(L.places),
})
export type StudioSystemsPlaces = z.infer<typeof StudioSystemsPlaces>

const at = { runtimeId: Id, area: Name, connection: ConnectionName }
const ChoiceName = z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9-]*$/)
const Within = z.record(ChoiceName, z.string().min(1).max(L.value)).refine((all) => Object.keys(all).length <= L.within, { message: `At most ${L.within} of them.` })
export const StudioSystemsAsk = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('kinds'), ...at }),
  /** `kind`: as the system calls it, such as `Case`. */
  z.strictObject({ do: z.literal('fields'), ...at, kind: z.string().min(1).max(L.name) }),
  /** What the company has set up there: `of` is the id in the catalogue, such as `state`, and `within` says of which others, by their ids: `{ "project": "WEB" }`. */
  z.strictObject({ do: z.literal('choices'), ...at, of: ChoiceName, within: Within }),
])
export type StudioSystemsAsk = z.input<typeof StudioSystemsAsk>

export const StudioSystemsWork = z.strictObject({
  id: Id,
  do: z.enum(STUDIO_SYSTEMS_WORKS),
  /** Of `fields`: the kind of record. */
  kind: z.string().nullable(),
  /** Of `choices`: what was asked for, and within which others. */
  of: z.string().nullable(),
  within: z.record(z.string(), z.string()).nullable(),
  runtimeId: Id,
  runtime: z.string(),
  area: z.string(),
  connection: z.string(),
  state: z.enum(['waiting', 'running', 'done', 'failed', 'stopped']),
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
  /** Why there is no result, for people. */
  message: z.string().nullable(),
  /** When it is done: read with `CompanyKinds`, `CompanyFields` or `CompanyChoices` of `@nexgile/agent-spec/studio-link`. */
  result: z.record(z.string(), z.unknown()).nullable(),
})
export type StudioSystemsWork = z.infer<typeof StudioSystemsWork>

const SYSTEMS = '/api/v1/orgs/:orgId/studio/projects/:projectId/systems'
const WORK = `${SYSTEMS}/work` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofWork = z.strictObject({ orgId: Id, projectId: Id, workId: Id })

export const STUDIO_SYSTEMS_ROUTES = {
  'studio.systems.places': defineRoute({ ...studioRead, id: 'studio.systems.places', method: 'GET', path: SYSTEMS, params: ofProject, response: StudioSystemsPlaces }),
  'studio.systems.ask': defineRoute({ ...studioWrite, id: 'studio.systems.ask', method: 'POST', path: WORK, params: ofProject, body: StudioSystemsAsk, response: StudioSystemsWork, status: 201, idempotency: 'supported' }),
  'studio.systems.work': defineRoute({ ...studioRead, id: 'studio.systems.work', method: 'GET', path: `${WORK}/:workId`, params: ofWork, response: StudioSystemsWork }),
  'studio.systems.stop': defineRoute({ ...studioWrite, id: 'studio.systems.stop', method: 'POST', repeatable: true, path: `${WORK}/:workId/stop`, params: ofWork, response: StudioSystemsWork }),
} as const
