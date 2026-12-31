/**
 * What stands above the list of the audit log (SEE-6, docs/agents/audit-overview.md): the numbers of a time, what is worth a look, and whether the log is
 * whole. For whoever reads the log (`audit.read`), behind the switch `studio.gaps.org`.
 *
 * - `audit.overview`: how many events there were with the filters of `audit.list`, what became of them, who did them, and the same for as long a time before.
 *   Each number is the number of rows of the list with the same filters.
 * - `audit.look`: what is unusual in a time, each with why, and who has seen it. It says what is unusual, never that somebody did wrong.
 * - `audit.look.see`, `audit.look.unsee`: a person has seen one, with a note, or takes that back. The first one counts: whoever comes later hears of it.
 * - `audit.seal`: until when the log was checked and is whole, or where it breaks. `audit.seal.prove` has it checked now.
 * - `audit.overview.file`: all of it as a PDF. That it was saved is in the log.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { AUDIT_KINDS, AUDIT_MAX_ACTION_FILTERS, AuditActionFilter, AuditFilterFields, AuditTime } from './audit.ts'
import { Id, Timestamp } from './common.ts'
import { TimeZone } from './workspaces.ts'

const OrgParams = z.strictObject({ orgId: Id })
const Count = z.number().int().min(0)
/** Somebody or a program. `name`: null when nobody here has this id any more. */
const Named = z.strictObject({ id: z.string().max(200), name: z.string().max(200).nullable() })

export const AUDIT_OVERVIEW_LIMITS = {
  /** Kinds of targets that have a line of their own. */
  targets: 8,
  /** Of a time that is longer, only its last days are looked through for what is unusual. */
  lookDays: 92,
  /** The most that one answer names. */
  looks: 200,
  note: 500,
} as const

export const AuditOverviewQuery = z.strictObject({
  from: AuditTime,
  to: AuditTime,
  /** Where a day begins. */
  timeZone: TimeZone.default('UTC'),
  action: z.union([AuditActionFilter, z.array(AuditActionFilter).min(1).max(AUDIT_MAX_ACTION_FILTERS)]).optional(),
  ...AuditFilterFields,
})

const Sums = z.strictObject({
  events: Count,
  /** Of these: refused, because somebody may not do it, and failed. All others went well. */
  denied: Count,
  failed: Count,
  /** Everybody who did one of them. */
  people: Count,
  /** Tokens, runners and other systems that did one of them. Nexgile itself is not counted. */
  programs: Count,
})

export const AUDIT_OVERVIEW_STEPS = ['day', 'week', 'month'] as const

export const AuditOverviewSchema = z.strictObject({
  from: Timestamp,
  to: Timestamp,
  timeZone: z.string().max(64),
  sums: Sums,
  /** As long a time before, up to the same hour of its last day as now. Null: there is none, because the organisation is younger, or because its events are not kept any more. */
  before: z.strictObject({ from: Timestamp, to: Timestamp, sums: Sums }).nullable(),
  /** What a bar stands for: days of at most 62 days, weeks from Monday of at most half a year, else months. */
  step: z.enum(AUDIT_OVERVIEW_STEPS),
  /** Each step of the time in its order, also one without an event. The first and the last one can be cut short. */
  times: z.array(z.strictObject({ from: Timestamp, to: Timestamp, events: Count, notWell: Count })).max(80),
  /** Those with an event, the largest first. */
  kinds: z.array(z.strictObject({ kind: z.enum(AUDIT_KINDS), events: Count })).max(AUDIT_KINDS.length),
  /** What it was done to, the largest first. `type` null: to nothing in particular, which no filter finds. */
  targets: z.array(z.strictObject({ type: z.string().max(100).nullable(), events: Count })).max(AUDIT_OVERVIEW_LIMITS.targets),
  /** All that have no line of their own. */
  otherTargets: z.strictObject({ types: Count, events: Count }),
})

export const AUDIT_LOOK_KINDS = ['refusals', 'country', 'token', 'rights', 'export', 'night', 'sending'] as const

/** `actor`: who did it. A person, or a token with its name. */
const Actor = Named.extend({ type: z.enum(['user', 'api_token', 'runner', 'system', 'webhook', 'anonymous', 'operator']) })
const Look = {
  /** What to send to `audit.look.see`. */
  id: z.string().min(3).max(400),
  /** When it happened, or began. */
  at: Timestamp,
  /** Who has seen it, and what they wrote. Null: nobody yet, or there is far more of it since. */
  seen: z.strictObject({ by: Named.nullable(), at: Timestamp, note: z.string().max(AUDIT_OVERVIEW_LIMITS.note) }).nullable(),
}
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const AuditLookSchema = z.discriminatedUnion('kind', [
  /** A person was refused more often on a day than on any day of the four weeks before. `usual`: the most on one of these. */
  z.strictObject({ ...Look, kind: z.literal('refusals'), who: Actor, day: Day, count: Count, usual: Count }),
  /** A person was at work from a country for the first time. `others`: from where they were before. */
  z.strictObject({ ...Look, kind: z.literal('country'), who: Actor, country: z.string().length(2), others: z.array(z.string().length(2)).max(20) }),
  /** A token was used again. `last`: the use before, or when it was made. */
  z.strictObject({ ...Look, kind: z.literal('token'), who: Actor, last: Timestamp, days: Count }),
  /** Somebody may do more than before. `right`: a word for what they may do now. `by`: who gave it. `count`: so many at once. */
  z.strictObject({ ...Look, kind: z.literal('rights'), right: z.string().max(60), to: Named.nullable(), by: Actor.nullable(), action: z.string().max(100), count: Count }),
  /** Data was taken out by somebody who took none out in the four weeks before. */
  z.strictObject({ ...Look, kind: z.literal('export'), who: Actor, day: Day, action: z.string().max(100), count: Count }),
  /** A person changed something between 23:00 and 5:00 who does not usually work then. */
  z.strictObject({ ...Look, kind: z.literal('night'), who: Actor, day: Day, until: Timestamp, count: Count }),
  /** A program that follows the log has not asked for much longer than it usually takes. `until`: it asks again since then. */
  z.strictObject({ ...Look, kind: z.literal('sending'), who: Actor, until: Timestamp.nullable(), usualSeconds: z.number().min(0) }),
])

export const AuditLookQuery = z.strictObject({ from: AuditTime, to: AuditTime })
export const AuditLooksSchema = z.strictObject({
  /** The time zone of the organisation: a day and a night are the same for everybody who looks. */
  timeZone: z.string().max(64),
  /** The time that was looked through. It begins later than what was asked for when that is longer than 92 days. */
  from: Timestamp,
  to: Timestamp,
  /** What nobody has seen first, the newest at the top. */
  items: z.array(AuditLookSchema).max(AUDIT_OVERVIEW_LIMITS.looks),
  /** There are more. */
  more: Count,
})

export const AuditLookSeeBody = z.strictObject({ id: z.string().min(3).max(400), note: z.string().trim().min(1).max(AUDIT_OVERVIEW_LIMITS.note) })
export const AuditLookUnseeBody = z.strictObject({ id: z.string().min(3).max(400) })

export const AUDIT_SEAL_WHY = ['changed', 'missing', 'order', 'end', 'anchor'] as const
export const AuditSealSchema = z.strictObject({
  /** The last check that ended. Null: there was none yet. */
  proof: z.strictObject({
    isWhole: z.boolean(),
    at: Timestamp,
    /** Null: the weekly check, or somebody who is gone. */
    by: Named.nullable(),
    isWeekly: z.boolean(),
    events: Count,
    /** When the last event happened that was checked. Null: there was none. */
    until: Timestamp.nullable(),
    /** The first event that is not right: its number in the chain, when it happened (null: it is gone), and what is wrong with it. */
    broken: z.strictObject({ number: Count, at: Timestamp.nullable(), why: z.enum(AUDIT_SEAL_WHY) }).nullable(),
  }).nullable(),
  /** One is asked for, or at work. */
  waits: z.strictObject({ since: Timestamp, by: Named.nullable() }).nullable(),
  /** The last one that somebody asked for could not be done. It says nothing about the log. */
  isStopped: z.boolean(),
  /** Events since the last check: sealed, and not sealed yet (which takes seconds). */
  since: z.strictObject({ sealed: Count, unsealed: Count }),
})

export const AuditOverviewFileQuery = AuditOverviewQuery
const READS = { auth: 'session_or_token', scope: 'org', scopes: ['audit:read'] } as const
/** People alone say what they have seen, and ask for a check. */
const PEOPLE = { auth: 'session', scope: 'org' } as const

export const AUDIT_OVERVIEW_ROUTES = {
  'audit.overview': defineRoute({ id: 'audit.overview', method: 'GET', path: '/api/v1/orgs/:orgId/audit-events/overview', params: OrgParams, query: AuditOverviewQuery, response: AuditOverviewSchema, ...READS }),
  'audit.overview.file': defineRoute({
    id: 'audit.overview.file', method: 'GET', path: '/api/v1/orgs/:orgId/audit-events/overview/file', params: OrgParams, query: AuditOverviewFileQuery,
    response: { kind: 'stream', contentTypes: ['application/pdf'] }, ...READS,
  }),
  'audit.look': defineRoute({ id: 'audit.look', method: 'GET', path: '/api/v1/orgs/:orgId/audit-events/look', params: OrgParams, query: AuditLookQuery, response: AuditLooksSchema, ...READS }),
  'audit.look.see': defineRoute({ id: 'audit.look.see', method: 'POST', path: '/api/v1/orgs/:orgId/audit-events/look/seen', params: OrgParams, body: AuditLookSeeBody, response: AuditLookSchema, ...PEOPLE }),
  'audit.look.unsee': defineRoute({ id: 'audit.look.unsee', method: 'DELETE', path: '/api/v1/orgs/:orgId/audit-events/look/seen', params: OrgParams, body: AuditLookUnseeBody, response: AuditLookSchema, ...PEOPLE }),
  'audit.seal': defineRoute({ id: 'audit.seal', method: 'GET', path: '/api/v1/orgs/:orgId/audit-events/seal', params: OrgParams, response: AuditSealSchema, ...READS }),
  'audit.seal.prove': defineRoute({ id: 'audit.seal.prove', method: 'POST', path: '/api/v1/orgs/:orgId/audit-events/seal/proof', params: OrgParams, response: AuditSealSchema, ...PEOPLE }),
} as const

export type AuditOverview = z.infer<typeof AuditOverviewSchema>
export type AuditOverviewSums = z.infer<typeof Sums>
export type AuditOverviewStep = (typeof AUDIT_OVERVIEW_STEPS)[number]
export type AuditOverviewRequest = z.input<typeof AuditOverviewQuery>
export type AuditLook = z.infer<typeof AuditLookSchema>
export type AuditLookKind = (typeof AUDIT_LOOK_KINDS)[number]
export type AuditLookOf<Kind extends AuditLookKind> = Extract<AuditLook, { kind: Kind }>
export type AuditLooks = z.infer<typeof AuditLooksSchema>
export type AuditSeal = z.infer<typeof AuditSealSchema>
export type AuditSealWhy = (typeof AUDIT_SEAL_WHY)[number]
