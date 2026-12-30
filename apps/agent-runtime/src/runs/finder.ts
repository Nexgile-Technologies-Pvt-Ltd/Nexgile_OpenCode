/**
 * The filter of the runs (OBS-1, #2047): its fields as they stand in an address, the times that they mean in the area, and the bars of the
 * charts. The list, the numbers above it and a view that somebody keeps all read it here, so they never mean different runs.
 */
import { PROOFS, PROOFS_OF_RUNS } from '@nexgile/agent-spec/content-rules'
import { startOfDay, endOfDay, windowOf, dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { type AreaTx, LONGEST_TAG, oldestRunAt, RUN_HAS, type RunFinder } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Day, Id, Search } from '../http/fields.ts'
import { runsOf, seesAllRuns } from './may-see.ts'

export const STATES = ['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue'] as const
export const STARTS = ['person', 'api', 'schedule', 'event', 'workflow'] as const
/** Of these times, the last one is still going on: the last day is today. */
export const LAST = { '24h': { per: 'hour', times: 24 }, '7d': { per: 'day', times: 7 }, '30d': { per: 'day', times: 30 }, '90d': { per: 'day', times: 90 } } as const
export const PERIODS = ['hour', 'day', 'week', 'month'] as const
export type Period = (typeof PERIODS)[number]

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** A picture with more bars says nothing any more. */
export const MOST_BARS = 400

/** Of a run whose use counts for no cost centre. The id of one begins with a letter or a digit. */
export const NO_CENTRE = '-'

/** A text of one line that can be read. */
export const Tag = z.string().trim().min(1).max(LONGEST_TAG).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]*$/u, 'has signs in it that nobody can see')
/** `2026-12-24`, a day of the area, or a moment in UTC such as `2026-12-24T09:00:00.000Z`. */
const Moment = z.union([Day, z.iso.datetime()], { error: 'is not a day such as 2026-12-24 and not a moment such as 2026-12-24T09:00:00.000Z' })
const NoMore = z.string().regex(/^\d{1,9}(?:\.\d{1,9})?$/, 'is not an amount such as 0.50')

/** What can be asked of a run, all of it as text, as it stands in an address. */
export const FINDER = {
  /** The beginning of the key of a case, a whole receipt, or the id of a run. */
  search: Search.optional(),
  /** Only those that ended within so many hours, a week at most, and whose record is still there. */
  endedWithinHours: z.coerce.number().int().min(1).max(168).optional(),
  /** The last hours or days until now. The days are those of the area, with today. */
  last: z.enum(Object.keys(LAST) as [keyof typeof LAST]).optional(),
  /** Made on this day or later, or at this moment or later. In place of `last`. */
  from: Moment.optional(),
  /** Made on this day at the latest, or before this moment. */
  to: Moment.optional(),
  package: Id.optional(),
  workflow: Id.optional(),
  /** One that has asked a model in the run, or works on it from outside. */
  agent: Id.optional(),
  /** The id of a release. */
  release: Id.optional(),
  state: z.string().transform((text) => text.split(',')).pipe(z.array(z.enum(STATES))).optional(),
  /** `person:` or `api:` with an id: whoever has started the run, or in whose name it works, with the runs that these have started. */
  who: z.string().regex(/^(?:person|api):/, 'is not a person such as person:… or a key such as api:…').transform((text) => ({ kind: text.slice(0, text.indexOf(':')) as 'person' | 'api', id: text.slice(text.indexOf(':') + 1) })).pipe(z.object({ kind: z.enum(['person', 'api']), id: Id })).optional(),
  startedBy: z.enum(STARTS).optional(),
  /** The connection, `/` and the name of the model, or `*`: it has asked any of them. */
  model: z.string().min(1).max(500).optional(),
  /** The id of a read or an action. */
  tool: Id.optional(),
  /** It has worked for longer than so many milliseconds, without the times at which it waited. */
  longerThanMs: z.coerce.number().int().min(0).max(1e12).optional(),
  /** Its models have cost more, in US dollars. */
  dearerThanUsd: NoMore.optional(),
  /** The code of its error. */
  error: Id.optional(),
  /** Whoever has only a role that a package names sees no tags, so none of their runs has one. */
  tag: Tag.optional(),
  /** The id of a cost centre that the use of the run counts for, or `-`: it has none. */
  costCentre: Tag.optional(),
  /** What stands in its record: a text in which something was found, what a person approved or answered, what a rule decided, a stop, or a fault. */
  proof: z.enum(PROOFS_OF_RUNS).optional(),
  /**
   * What one of the numbers above the runs is counted from: a time that is over, a first word, tokens, a cost, a conversation, a person who started it
   * or in whose name it works, the score of a judge, a wait for a person, a call of a tool, or something that a cache saved. Whoever has only a role
   * that a package names sees no scores, so none of their runs has one.
   */
  has: z.enum(RUN_HAS).optional(),
} as const
const Finder = z.object(FINDER)
export type FinderQuery = z.output<typeof Finder>

/** The fields that the list did not have before. */
export const asksMore = (query: FinderQuery): boolean => (['last', 'from', 'to', 'agent', 'release', 'who', 'startedBy', 'model', 'tool', 'longerThanMs', 'dearerThanUsd', 'error', 'tag', 'costCentre', 'proof', 'has'] as const).some((field) => query[field] !== undefined)

const isDay = (text: string): boolean => text.length === 10
const dayStart = (day: string, timeZone: string): Date => {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return startOfDay(year, month, date, timeZone)
}

/** From when until when a filter asks, `to` not with it. Without a time in the filter both are left out. */
export function timesOf({ last, from, to }: Pick<FinderQuery, 'last' | 'from' | 'to'>, timeZone: string, now: Date): { from?: Date; to?: Date } {
  if (last !== undefined) {
    if (from !== undefined || to !== undefined) throw new HttpError('bad_request', 'Say the last days or the first and the last one, not both.', { fields: [{ field: 'last', message: 'stands beside "from" or "to"' }] })
    const { per, times } = LAST[last]
    const { start, end } = windowOf(per, now, timeZone, null)
    return { from: per === 'hour' ? new Date(start!.getTime() - (times - 1) * HOUR_MS) : dayStart(dayAfter(dayOf(now, timeZone), 1 - times), timeZone), to: end! }
  }
  const times = {
    ...(from !== undefined && { from: isDay(from) ? dayStart(from, timeZone) : new Date(from) }),
    ...(to !== undefined && { to: isDay(to) ? endOfDay(to, timeZone) : new Date(to) }),
  }
  if (times.from && times.to && times.from >= times.to) throw new HttpError('bad_request', 'The end of the time is not after its beginning.', { fields: [{ field: 'to', message: 'is not after "from"' }] })
  return times
}

/** The runs that a filter asks for, of those that the caller may see. */
export function finderOf({ search, endedWithinHours, last, from, to, package: name, workflow, agent, release, state, who, startedBy, model, tool, longerThanMs, dearerThanUsd, error, tag, costCentre, proof, has }: FinderQuery, { caller, area, timeZone, now }: { caller: Caller; area: string; timeZone: string; now: Date }): RunFinder {
  // of a tag they would learn that somebody has put it on their run, and of a score that a judge looked at it
  const isHidden = (tag !== undefined || has === 'score') && !seesAllRuns(caller, area)
  return {
    ...timesOf({ last, from, to }, timeZone, now), text: search, endedAfter: endedWithinHours === undefined ? undefined : new Date(now.getTime() - endedWithinHours * HOUR_MS), package: name, workflow, agent, releaseId: release, states: isHidden ? [] : state, who, startedBy, model, tool, longerThanMs, dearerThanUsd, error, tag: isHidden ? undefined : tag, costCentre: costCentre === NO_CENTRE ? null : costCentre, events: proof && PROOFS[proof], has, ...runsOf(caller, area),
  }
}

/** Bars that people can still tell apart: of hours for two days, of days for a quarter, of weeks for two years. */
export function periodFor(from: Date, to: Date): Period {
  const days = (to.getTime() - from.getTime()) / DAY_MS
  return days <= 2.1 ? 'hour' : days <= 93 ? 'day' : days <= 740 ? 'week' : 'month'
}

/**
 * Where the bars begin and end, the first at `from` and the last at `to`. Between them, each begins with an hour, a day, a week or a month of
 * the area, so one of a day in spring has 23 hours.
 */
export function edgesOf(from: Date, to: Date, per: Period, timeZone: string): Date[] {
  const edges = [from]
  for (let at = windowOf(per, from, timeZone, null).end!; at < to; at = windowOf(per, at, timeZone, null).end!) {
    edges.push(at)
    if (edges.length > MOST_BARS) throw new HttpError('bad_request', `This time has more than ${MOST_BARS} bars. Ask for a shorter time, or for longer bars.`, { fields: [{ field: 'per', message: 'is too short for this time' }] })
  }
  return [...edges, to]
}

/** The bars for the numbers of these runs. A filter without a time is about everything from the day of the oldest run until the end of today. */
export async function barsFor(tx: AreaTx, { from, to, forPerson }: Pick<RunFinder, 'from' | 'to' | 'forPerson'>, per: Period | undefined, timeZone: string, now: Date): Promise<{ edges: Date[]; per: Period }> {
  const today = windowOf('day', now, timeZone, null)
  let first = from
  if (first === undefined) {
    const oldest = await oldestRunAt(tx, { forPerson })
    first = oldest === null ? today.start! : windowOf('day', oldest, timeZone, null).start!
    if (to !== undefined && first >= to) first = new Date(to.getTime() - DAY_MS)
  }
  // a time that is still to come has one empty day
  const last = to ?? (first < today.end! ? today.end! : new Date(first.getTime() + DAY_MS))
  const bars = per ?? periodFor(first, last)
  return { edges: edgesOf(first, last, bars, timeZone), per: bars }
}

/**
 * The filter of a view that somebody keeps, as it stands in the address. What people typed into the field of the search is not kept: the key
 * of a case can be the name or the address of somebody, and a view stays when the case is deleted.
 */
const { search: _, ...KEPT } = FINDER
const wordsOf = (fields: typeof FINDER | typeof KEPT) => z.record(z.string().max(50), z.string().max(1000)).superRefine((raw, ctx) => {
  for (const { path, message } of z.strictObject(fields).safeParse(raw).error?.issues ?? []) ctx.addIssue({ code: 'custom', path: [...path], message })
})
export const KeptFilter = wordsOf(KEPT)
/** The whole filter of a page, with what somebody looks for. */
export const SentFilter = wordsOf(FINDER)
