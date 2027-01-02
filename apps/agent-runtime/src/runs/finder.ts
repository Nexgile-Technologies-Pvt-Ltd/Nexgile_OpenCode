/**
 * The filter of the runs (OBS-1, #2047): its fields as they stand in an address, the times that they mean in the area, and the bars of the
 * charts. The list, the numbers above it and a view that somebody keeps all read it here, so they never mean different runs.
 */
import { PROOFS, PROOFS_OF_RUNS, SEVERITIES, type Severity } from '@nexgile/agent-spec/content-rules'
import { isSeenLine } from '@nexgile/agent-spec/signs'
import { startOfDay, endOfDay, windowOf, dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import { type AreaTx, LONGEST_TAG, oldestRunAt, type PartOfPackage, RUN_HAS, type RunAsk, type RunChoice, type RunFinder, type RunHas, type RunState, type StarterKind } from '@nexgile/agent-runtime/store'
import { startOf } from '@nexgile/agent-spec/cut'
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
/** The same for the chat program and the language of a message: there is none, or nobody could tell it. */
export const NONE = '-'
/** So many values one field can have. */
export const MOST_VALUES = 50

/** A text of one line that can be read. */
export const Tag = z.string().trim().min(1).max(LONGEST_TAG).refine(isSeenLine, 'has signs in it that nobody can see')
/** `2026-12-24`, a day of the area, or a moment in UTC such as `2026-12-24T09:00:00.000Z`. */
const Moment = z.union([Day, z.iso.datetime()], { error: 'is not a day such as 2026-12-24 and not a moment such as 2026-12-24T09:00:00.000Z' })
const NoMore = z.string().regex(/^\d{1,9}(?:\.\d{1,9})?$/, 'is not an amount such as 0.50')

/** One of these: with a comma between two of them, or with the end of a line where a value can hold a comma. What is wrong is told of the field itself. */
const several = <Out>(one: z.ZodType<Out, string>, between: ',' | '\n' = ',') => z.string().transform((text, ctx): Out[] => {
  const parts = [...new Set(text.split(between))]
  const read = parts.map((part) => one.safeParse(part))
  const wrong = read.findIndex(({ success }) => !success)
  if (wrong >= 0) ctx.addIssue({ code: 'custom', message: `${parts.length > 1 ? `has "${startOf(parts[wrong]!, 60)}", which ` : ''}${read[wrong]!.error!.issues[0]!.message}` })
  if (parts.length > MOST_VALUES) ctx.addIssue({ code: 'custom', message: `has more than ${MOST_VALUES} values` })
  return read.flatMap(({ data }) => (data === undefined ? [] : [data]))
})
/** Something of a package. In front of it can stand its package: `refunds/clerk`. */
const PartName = Id.transform((text): PartOfPackage => {
  const at = text.indexOf('/')
  return at > 0 && at < text.length - 1 ? { package: text.slice(0, at), id: text.slice(at + 1) } : { id: text }
})
const CHOICE = /^(?:([a-z0-9-]{1,100})\/)?([a-z0-9-]{1,100}):([a-z0-9-]{1,100})$/
const Choice = z.string().regex(CHOICE, 'is not a choice such as supplier:south').transform((text): RunChoice => {
  const [, name, connection, key] = CHOICE.exec(text)!
  return { ...(name !== undefined && { package: name }), connection: connection!, key: key! }
})
const Owner = z.string().regex(/^(?:person|api):/, 'is not a person such as person:… or a key such as api:…').transform((text) => ({ kind: text.slice(0, text.indexOf(':')) as 'person' | 'api', id: text.slice(text.indexOf(':') + 1) })).pipe(z.object({ kind: z.enum(['person', 'api']), id: Id }))
const Has = z.string().transform((text) => (text.startsWith('-') ? { not: true, has: text.slice(1) } : { not: false, has: text })).pipe(z.object({ not: z.boolean(), has: z.enum(RUN_HAS) }))
/** An empty text is no number, and not 0. */
const written = <T extends z.ZodType>(number: T) => z.preprocess((text) => (text === '' ? 'nothing' : text), number)
const Whole = written(z.coerce.number().int().min(0).max(1e12))
const Score = written(z.coerce.number().min(1).max(5))
/** What can be asked the other way round. */
export const NEGATABLE = ['package', 'workflow', 'agent', 'release', 'choice', 'state', 'who', 'startedBy', 'model', 'tool', 'error', 'tag', 'costCentre', 'proof', 'conversation', 'case', 'mark', 'channel', 'language', 'severity', 'rule', 'document'] as const
export type Negatable = (typeof NEGATABLE)[number]

/**
 * What can be asked of a run, all of it as text, as it stands in an address. Everything that is asked has to hold. A field with several values asks for one of
 * them (SEE-2): with a comma between two, and with the end of a line in a tag, a model and a cost centre, whose names can hold a comma.
 */
export const FINDER = {
  /** The beginning of the key of a case, a whole number that another system shows, or the id of a run, of an action or of a stop, for the runs that it has ended or held. */
  search: Search.optional(),
  /** Only those that ended within so many hours, a week at most, and whose record is still there. */
  endedWithinHours: z.coerce.number().int().min(1).max(168).optional(),
  /** The last hours or days until now. The days are those of the area, with today. */
  last: z.enum(Object.keys(LAST) as [keyof typeof LAST]).optional(),
  /** Made on this day or later, or at this moment or later. In place of `last`. */
  from: Moment.optional(),
  /** Made on this day at the latest, or before this moment. */
  to: Moment.optional(),
  package: several(Id).optional(),
  /** Also with its package in front of it, such as `refunds/refund`. So are the agents and the tools. */
  workflow: several(PartName).optional(),
  /** One that has asked a model in the run, or works on it from outside. */
  agent: several(PartName).optional(),
  /** The connection that its start has chosen (docs/agents/connection-choices.md): the name in the package, `:` and the key, such as `supplier:south`. In front of it can stand the package: `orders/supplier:south`. */
  choice: several(Choice).optional(),
  /** The id of a release. */
  release: several(Id).optional(),
  state: z.string().transform((text) => text.split(',')).pipe(z.array(z.enum(STATES))).optional(),
  /** `person:` or `api:` with an id: whoever has started the run, or in whose name it works, with the runs that these have started. */
  who: several(Owner).optional(),
  startedBy: several(z.enum(STARTS)).optional(),
  /** The connection, `/` and the name of the model, or `*`: it has asked any of them. */
  model: several(z.string().min(1).max(500), '\n').optional(),
  /** The id of a read or an action. */
  tool: several(PartName).optional(),
  /** It has worked for longer than so many milliseconds, without the times at which it waited. */
  longerThanMs: Whole.optional(),
  /** Its models have cost more, in US dollars. */
  dearerThanUsd: NoMore.optional(),
  /** The code of its error. */
  error: several(Id).optional(),
  /** Whoever has only a role that a package names sees no tags, so none of their runs has one. */
  tag: several(Tag, '\n').optional(),
  /** The id of a cost centre that the use of the run counts for, or `-`: it has none. */
  costCentre: several(Tag, '\n').optional(),
  /** What stands in its record: a text in which something was found, what a person approved or answered, what a rule decided, a stop, or a fault. */
  proof: several(z.enum(PROOFS_OF_RUNS)).optional(),
  /**
   * What one of the numbers above the runs is counted from: a time that is over, a first word, tokens, a cost, a conversation, a person who started it
   * or in whose name it works, the score of a judge, a wait for a person, a call of a tool, or something that a cache saved. Whoever has only a role
   * that a package names sees no scores, so none of their runs has one. `file`: one came in with it, or was written in it. `sources`: a question
   * over several sources, `sources_refused`: one that got no answer, `sources_unmatched`: an answer in which too much found no partner. `left`: it ended in the middle, no other run goes on with it,
   * and something that it has done in another system stands there (`runs.left`). `half_done`: it is open, and something that it has done there stands already. These two find the run that has started the
   * others, and not each of them. `answers_unsourced`: an answer went on with sentences that no source says, `answers_untrue`: one that says that something was done or will be
   * done, and nothing shows it, `answers_incomplete`: one that leaves out something that was asked. `came_again`: something else came for its case, such as a second letter about the same invoice, and nobody has read it. One that says nothing but thanks is none
   * (`runs.came_again`). Of several, all have to hold, and `-` in front of one says that it has none: `file,-wait`.
   */
  has: several(Has).optional(),
  /** The ids of conversations: their answers, and the runs that these have started. */
  conversation: several(Id).optional(),
  /** The ids of cases. */
  case: several(Id).optional(),
  /** Its models have used more tokens, those that went in and those that came out together, and fewer. */
  moreTokensThan: Whole.optional(),
  fewerTokensThan: Whole.optional(),
  /** Of the tokens that came out: more of them for thinking. A vendor that does not tell them has none here. */
  moreThinkingThan: Whole.optional(),
  /** More milliseconds went by until a person could read the first word. */
  firstWordOverMs: Whole.optional(),
  /** What judges gave it, from 1 to 5, both with it. Whoever has only a role that a package names sees no scores and no marks, so none of their runs has one. */
  scoreFrom: Score.optional(),
  scoreTo: Score.optional(),
  /** One person at least has marked it as good, or as bad. */
  mark: several(z.enum(['good', 'bad'])).optional(),
  /** The chat program over which the message came that it answers, such as `slack`. `-`: over none. */
  channel: several(Id).optional(),
  /** The language of that message, such as `de`. `-`: there is no message, or it was too short to tell. */
  language: several(z.string().regex(/^(?:[a-z]{2}|-)$/, 'is not a language such as de')).optional(),
  /** A rule of the area found something this bad in it, or one of these rules did, as `<what>/<rule>`: `value/iban`, `rule/promises-return`. Whoever has only a role that a package names sees no finds, so none of their runs has one. */
  severity: several(z.enum(SEVERITIES)).optional(),
  rule: several(z.string().max(420).regex(/^(?:value|own|mark|topic|harm|rule|server)\/./u, 'is not a rule such as value/iban'), '\n').optional(),
  /**
   * It has read one of these documents, by the number that its system gives it: `knowledge/refund-rules/late-orders` for one of a knowledge base, and otherwise as `page` stands beside each document
   * in the record of a run. With the end of a line between two. Tries and tests are not found by it. Whoever has only a role that a package names hears of no document, so none of their runs has one.
   */
  document: several(z.string().min(1).max(2_000), '\n').optional(),
  /** Only in one of these versions, as the system of the document counts: in a knowledge base the version in which this text came. */
  documentVersion: several(z.string().min(1).max(200)).optional(),
  /**
   * `read`, or left out: the run itself has read it. `touched`: also those that rest on such a run without reading it themselves. These are the runs that have started one, those that repeat one and
   * took over the step that had read it, and the later answers of the same conversation.
   */
  documentBy: z.enum(['read', 'touched']).optional(),
  /** The names of fields of this filter that are asked the other way round: `not=agent,tag` finds the runs of all other agents that have none of these tags. */
  not: several(z.enum(NEGATABLE)).optional(),
} as const
const Finder = z.object(FINDER)
export type FinderQuery = z.output<typeof Finder>

/** The list has always known these, each with one value. All others are found in the facts of the runs (OBS-1). */
export const asksMore = ({ search: _search, endedWithinHours: _ended, state: _state, package: name, workflow, choice, ...query }: FinderQuery): boolean =>
  (name?.length ?? 0) > 1 || (choice?.length ?? 0) > 1 || choice?.[0]?.package !== undefined || (workflow?.length ?? 0) > 1 || workflow?.[0]?.package !== undefined || Object.values(query).some((value) => value !== undefined)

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

/** `documentVersion` and `documentBy` say more about `document`, and nothing without it: a list of all runs would look like the answer. */
function checkDocument({ document, documentVersion, documentBy }: FinderQuery): void {
  const alone = document !== undefined ? null : documentVersion !== undefined ? 'documentVersion' : documentBy !== undefined ? 'documentBy' : null
  if (alone) throw new HttpError('bad_request', 'Say which document it is about.', { fields: [{ field: alone, message: 'stands without "document"' }] })
}

/** The runs that a filter asks for, of those that the caller may see. */
export function finderOf(query: FinderQuery, { caller, area, timeZone, now }: { caller: Caller; area: string; timeZone: string; now: Date }): RunFinder {
  const { search, endedWithinHours, last, from, to, longerThanMs, dearerThanUsd, has = [], scoreFrom, scoreTo } = query
  checkDocument(query)
  const seesAll = seesAllRuns(caller, area)
  // of a tag or a mark they would learn that somebody has put it on their run, of a score that a judge looked at it, and of a document that there is one with this name
  const isHidden = (field: string): boolean => !seesAll && ['tag', 'mark', 'score', 'severity', 'rule', 'document'].includes(field)
  const asks: RunAsk[] = []
  const single: Partial<RunFinder> = {}
  /** One value as the store has always taken it, and everything else as what the store calls an ask. */
  const ask = <T>(field: Negatable, one: (value: T) => Partial<RunFinder> | null, more: (values: T[]) => RunAsk): void => {
    const values = query[field] as T[] | undefined
    if (values === undefined) return
    const isNot = query.not?.includes(field) ?? false
    const alone = !isNot && !isHidden(field) && values.length === 1 ? one(values[0]!) : null
    if (alone) Object.assign(single, alone)
    else asks.push({ ...(isHidden(field) ? { by: 'nothing' } : more(values)), ...(isNot && { not: true }) } as RunAsk)
  }
  const ofPackage = (field: 'workflow' | 'agent' | 'tool'): void => ask<PartOfPackage>(field, (one) => (one.package === undefined ? { [field]: one.id } : null), (any) => ({ by: field, any }))
  const orNone = (values: readonly string[]): Array<string | null> => values.map((value) => (value === NONE ? null : value))
  ask<string>('package', (one) => ({ package: one }), (any) => ({ by: 'package', any }))
  ofPackage('workflow')
  ofPackage('agent')
  ofPackage('tool')
  ask<RunChoice>('choice', (one) => (one.package === undefined ? { choice: one } : null), (any) => ({ by: 'choice', any }))
  ask<string>('release', (releaseId) => ({ releaseId }), (any) => ({ by: 'release', any }))
  if (query.state !== undefined && !query.not?.includes('state')) single.states = query.state
  else ask<RunState>('state', () => null, (any) => ({ by: 'state', any }))
  ask<{ kind: 'person' | 'api'; id: string }>('who', (who) => ({ who }), (any) => ({ by: 'who', any }))
  ask<StarterKind>('startedBy', (startedBy) => ({ startedBy }), (any) => ({ by: 'startedBy', any }))
  ask<string>('model', (model) => ({ model }), (any) => ({ by: 'model', any }))
  ask<string>('error', (error) => ({ error }), (any) => ({ by: 'error', any }))
  ask<string>('tag', (tag) => ({ tag }), (any) => ({ by: 'tag', any }))
  ask<string>('costCentre', (centre) => ({ costCentre: centre === NO_CENTRE ? null : centre }), (any) => ({ by: 'costCentre', any: orNone(any) }))
  ask<keyof typeof PROOFS>('proof', (proof) => ({ events: PROOFS[proof] }), (any) => ({ by: 'events', any: any.flatMap((proof) => PROOFS[proof]) }))
  ask<string>('conversation', () => null, (any) => ({ by: 'conversation', any }))
  ask<string>('case', () => null, (any) => ({ by: 'case', any }))
  ask<'good' | 'bad'>('mark', () => null, (any) => ({ by: 'mark', any }))
  ask<Severity>('severity', () => null, (any) => ({ by: 'severity', any }))
  ask<string>('rule', () => null, (any) => ({ by: 'rule', any }))
  ask<string>('document', () => null, (any) => ({ by: 'document', any, ...(query.documentVersion && { versions: query.documentVersion }), ...(query.documentBy === 'touched' && { orTouched: true }) }))
  ask<string>('channel', () => null, (any) => ({ by: 'channel', any: orNone(any) }))
  ask<string>('language', () => null, (any) => ({ by: 'language', any: orNone(any) }))
  for (const { has: one, not } of has) asks.push({ ...(isHidden(one) ? { by: 'nothing' } : { by: 'has', any: [one as RunHas] }), ...(not && { not: true }) } as RunAsk)
  const { moreTokensThan, fewerTokensThan, moreThinkingThan, firstWordOverMs } = query
  if (moreTokensThan !== undefined || fewerTokensThan !== undefined) asks.push({ by: 'tokens', more: moreTokensThan, less: fewerTokensThan })
  if (moreThinkingThan !== undefined) asks.push({ by: 'thinking', more: moreThinkingThan })
  if (firstWordOverMs !== undefined) asks.push({ by: 'firstWordMs', more: firstWordOverMs })
  if (scoreFrom !== undefined || scoreTo !== undefined) asks.push(isHidden('score') ? { by: 'nothing' } : { by: 'score', from: scoreFrom, to: scoreTo })
  return {
    ...timesOf({ last, from, to }, timeZone, now), text: search, endedAfter: endedWithinHours === undefined ? undefined : new Date(now.getTime() - endedWithinHours * HOUR_MS), longerThanMs, dearerThanUsd, ...single,
    ...(asks.length > 0 && { asks }), ...runsOf(caller, area),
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
