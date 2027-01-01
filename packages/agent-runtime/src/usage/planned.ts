/**
 * The reports of the use that go out by themselves, each Monday or on the first of a month (SEE-4, #2197): what the settings of an area say about one,
 * `reports.<name>`, and when it is due. docs/agents/usage.md says it in words.
 */
import { isSeenLine } from '@nexgile/agent-spec/signs'
import { z } from 'zod'
import { namedPlace } from '../secrets/places.ts'
import { USE_BY } from '../store/use.ts'
import { nextTime } from '../triggers/schedule.ts'
import { CSV_LANGUAGES } from './csv.ts'
import { USE_COLUMNS } from './report.ts'
import { USE_BESIDE, USE_TIMES } from './times.ts'

/** The name of such a report, in the settings. */
export const PLANNED_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
/** In one area. */
export const MOST_PLANNED = 50
/** To whom one of them goes. */
const MOST_PEOPLE = 50
const EMAIL = /^[^\s@<>"',;:\\]{1,64}@[^\s@<>"',;:\\]{1,190}$/

/** Whoever has one of these roles sees the use of the area, and nobody else gets a report of it. */
export const SEES_USE = ['administrator', 'auditor', 'builder', 'operator'] as const
/** What each single person has used is for these alone. */
export const SEES_USE_OF_PEOPLE = ['administrator', 'auditor'] as const

const whatSchema = z
  .strictObject({
    time: z.enum(USE_TIMES),
    beside: z.enum(USE_BESIDE).optional(),
    by: z.enum(USE_BY),
    then: z.enum(USE_BY).optional(),
    /** Left out: those that a page shows to somebody who has chosen none. */
    columns: z.array(z.enum(USE_COLUMNS)).min(1).max(USE_COLUMNS.length).refine((all) => new Set(all).size === all.length, 'names a column twice').optional(),
  })
  .refine(({ by, then }) => by !== then, { path: ['then'], message: 'is the same as "by"' })

const toSchema = z.discriminatedUnion('by', [
  z.strictObject({
    by: z.literal('email'),
    /** Everybody with one of these roles in the area. */
    roles: z.array(z.enum(SEES_USE)).max(SEES_USE.length).optional(),
    people: z.array(z.string().trim().max(254).regex(EMAIL, 'is no address of an email')).max(MOST_PEOPLE).optional(),
    as: z.enum(['xlsx', 'csv']).default('xlsx'),
    /** Of the email and of the file. */
    language: z.enum(CSV_LANGUAGES).default('en'),
  }).refine(({ roles = [], people = [] }) => roles.length + people.length > 0, 'names nobody'),
  /** A program, with a call that is signed as each one of the Runtime. */
  z.strictObject({ by: z.literal('webhook'), address: z.string().trim().min(1).max(2000), secret: namedPlace }),
])

export const plannedSchema = z
  .strictObject({
    /** What people call it. Left out: what it is by. */
    title: z.string().trim().min(1).max(100).refine(isSeenLine, 'has signs in it that nobody can see').optional(),
    what: whatSchema,
    each: z.enum(['monday', 'month']),
    /** In the time zone of the area. */
    at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'is no time such as "07:00"').default('07:00'),
    to: toSchema,
    on: z.boolean().default(true),
  })
  .superRefine(({ what, to }, ctx) => {
    if (to.by !== 'email' || !tellsOfPeople(what)) return
    const wrong = (to.roles ?? []).findIndex((role) => !(SEES_USE_OF_PEOPLE as readonly string[]).includes(role))
    if (wrong >= 0) ctx.addIssue({ code: 'custom', path: ['to', 'roles', wrong], message: `may not see what each person has used, and this report says it: ${SEES_USE_OF_PEOPLE.join(' and ')} may` })
  })
export type PlannedReport = z.output<typeof plannedSchema>
export type PlannedReports = Readonly<Record<string, PlannedReport>>

/** Whether what single people have used stands in it. */
export const tellsOfPeople = ({ by, then }: { by: string; then?: string | null | undefined }): boolean => by === 'person' || then === 'person'

/** Whether somebody with these roles may see such a report today. */
export const mayGet = (roles: Iterable<string>, what: Pick<PlannedReport['what'], 'by' | 'then'>): boolean => {
  const those: readonly string[] = tellsOfPeople(what) ? SEES_USE_OF_PEOPLE : SEES_USE
  return [...roles].some((role) => those.includes(role))
}

/** As the settings file writes it: without what goes without saying. */
export function writePlanned({ title, what, each, at, to, on }: PlannedReport): Record<string, unknown> {
  const plain = (value: object): Record<string, unknown> => Object.fromEntries(Object.entries(value).filter(([, inner]) => inner !== undefined && !(Array.isArray(inner) && inner.length === 0)))
  return { ...(title !== undefined && { title }), what: plain(what), each, at, to: plain(to), ...(!on && { on }) }
}

/** When it is due. When this changes, the next one is planned anew. */
export function linesOf({ each, at }: Pick<PlannedReport, 'each' | 'at'>): string {
  const [hour, minute] = at.split(':').map(Number)
  return each === 'monday' ? `${minute} ${hour} * * 1` : `${minute} ${hour} 1 * *`
}

/** The first time after `after`. Where the clock leaves an hour out, as every schedule: right after it. */
export const nextOfPlanned = (planned: Pick<PlannedReport, 'each' | 'at'>, timeZone: string, after: Date): Date => nextTime({ cron: linesOf(planned), timeZone }, after)!
