/**
 * The new parts of Studio in an organisation (RDY-1, docs/agents/new-parts.md#new-parts-of-an-organisation): Nexgile opens a part, and the Owners and
 * Admins turn it on and off, each time with a reason. What a part is called, what it does and how it was tried is no answer of a route: it stands in
 * `STUDIO_GROUPS` of `@nexgile/agent-spec/parts`, which comes with the page.
 *
 * Under /api/v1/orgs/:orgId/studio/parts:
 *
 * GET    /                  studio.parts.list     studio.project.view
 * GET    /:part/stops       studio.parts.stops    org.update            what stops when it goes off, and which rules hold all the same
 * PUT    /:part             studio.parts.turn     org.update
 * POST   /:part/ask         studio.parts.ask      org.update            asks Nexgile to open a part
 *
 * Nothing that was made with a part is deleted when it goes off. 409 `conflict` with `details` as `StudioPartRefusal` says: somebody else turned the
 * part meanwhile, or it is not there to be turned on.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_GAPS_GROUPS } from './flags.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_PART_LIMITS = { reason: 200, askedFor: 500 } as const
const L = STUDIO_PART_LIMITS

const words = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
    .refine((text) => !/[^\P{Cc}\n]/u.test(text), 'must not contain control characters')

/** `closed`: Nexgile has not opened it for the organisation. `open`: it can be turned on. `on`: Nexgile turned it on, until somebody turns it off. */
export const STUDIO_PART_STANDINGS = ['closed', 'open', 'on'] as const

export const StudioPart = z.strictObject({
  /** Three letters, as in its switch `studio.gaps.<part>`. A tab that is open while a new one ships leaves out what it does not know. */
  part: z.string().regex(/^[a-z]{3}$/),
  standing: z.enum(STUDIO_PART_STANDINGS),
  isOn: z.boolean(),
  /** It is open, and works all the same not here: `place`, this installation has no place where Runtimes of ours run. */
  lacks: z.literal('place').nullable(),
  /** The last time that somebody here turned it. Null: nobody did. `by` null: their account is deleted. */
  turned: z.strictObject({ isOn: z.boolean(), by: StudioPerson.nullable(), at: Timestamp, reason: z.string() }).nullable(),
  /** How often it was turned here. Whoever turns it says which number they saw. */
  number: z.number().int().min(0),
  /** The organisation began with it when it was made: nobody had to turn it on. */
  fromStart: z.boolean(),
  /** Somebody asked Nexgile to open it, and it is not open yet. */
  asked: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp, for: z.string() }).nullable(),
})
export type StudioPart = z.infer<typeof StudioPart>

export const StudioParts = z.strictObject({
  parts: z.array(StudioPart).max(200),
  /** Runtimes that are connected with the organisation. Most parts do nothing without one. */
  runtimes: z.number().int().min(0),
})
export type StudioParts = z.infer<typeof StudioParts>

/**
 * What a part works with now. `stops`: it does nothing while the part is off. `holds`: a rule that somebody made with the part, which holds also
 * while the organisation has it off, so that nobody gets around it that way. It is changed once the part is on again.
 */
export const STUDIO_PART_STOPS = ['tokens', 'trial', 'waiting_skills', 'waiting_tests', 'waiting_tables', 'mail_designs', 'waiting_rules'] as const
export const STUDIO_PART_HOLDS = ['locks', 'unit_rules', 'shut_projects', 'owners_needed', 'skill_approval', 'known_answers', 'content_rules', 'severities', 'hosted_runtime'] as const
export const StudioPartStops = z.strictObject({
  stops: z.array(z.strictObject({ what: z.enum(STUDIO_PART_STOPS), count: z.number().int().min(1) })),
  holds: z.array(z.strictObject({ what: z.enum(STUDIO_PART_HOLDS), count: z.number().int().min(1) })),
})
export type StudioPartStops = z.infer<typeof StudioPartStops>

export const StudioPartTurn = z.strictObject({
  isOn: z.boolean(),
  /** Why, for the audit log. */
  reason: words(L.reason),
  /** `number` of the part as the page showed it. */
  number: z.number().int().min(0),
})
export type StudioPartTurn = z.infer<typeof StudioPartTurn>

export const StudioPartAsk = z.strictObject({
  /** What they want to do with it, for whoever opens it at Nexgile. */
  for: words(L.askedFor),
})
export type StudioPartAsk = z.infer<typeof StudioPartAsk>

/**
 * `details` of 409. `turned`: somebody turned it since the page was read. `closed`: Nexgile has not opened it, or closed it again. `no_place`: this
 * installation has no place where Runtimes of ours run. `open_already`: there is nothing to ask for. `part`: as it is now.
 */
export const STUDIO_PART_REFUSALS = ['turned', 'closed', 'no_place', 'open_already'] as const
export const StudioPartRefusal = z.object({ reason: z.enum(STUDIO_PART_REFUSALS), part: StudioPart })
export type StudioPartRefusal = z.infer<typeof StudioPartRefusal>

const PATH = '/api/v1/orgs/:orgId/studio/parts'
const ofPart = z.strictObject({ orgId: Id, part: z.enum(STUDIO_GAPS_GROUPS) })

export const STUDIO_PART_ROUTES = {
  'studio.parts.list': defineRoute({ ...studioRead, id: 'studio.parts.list', method: 'GET', path: PATH, params: z.strictObject({ orgId: Id }), response: StudioParts }),
  'studio.parts.stops': defineRoute({ ...studioPeople('settings'), id: 'studio.parts.stops', method: 'GET', path: `${PATH}/:part/stops`, params: ofPart, response: StudioPartStops }),
  'studio.parts.turn': defineRoute({ ...studioPeople('settings'), id: 'studio.parts.turn', method: 'PUT', repeatable: true, path: `${PATH}/:part`, params: ofPart, body: StudioPartTurn, response: StudioPart }),
  'studio.parts.ask': defineRoute({ ...studioPeople('settings'), id: 'studio.parts.ask', method: 'POST', path: `${PATH}/:part/ask`, params: ofPart, body: StudioPartAsk, response: StudioPart, idempotency: 'supported' }),
} as const
