/**
 * Which fields of an answer have something in them, and whether that has come to an end (docs/agents/changed-systems.md). A system that calls a field
 * otherwise since its last update still gives an answer that fits: the field is left out, and nobody hears it. Only many answers in a row show it. Pure.
 *
 * Fields have the names of the package here. Nothing that a system said is kept: neither a value nor a name that only the system knows.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'

/** How often something was there, up to the last time that it was, and how often it was not since then. */
export interface Count {
  /** Up to the last time that it was there: all answers, and those with it. */
  answers: number
  came: number
  /** On so many days (UTC) it was there, and the last one of them. */
  days: number
  lastDay: string | null
  /** In so many answers in a row it was not there, and since when. */
  missed: number
  since: string | null
  /** The most answers in a row without it that came to an end, and the longest time of this kind: a night, or a week in which nobody works. */
  mostMissed: number
  longestMs: number
}

const NONE: Count = { answers: 0, came: 0, days: 0, lastDay: null, missed: 0, since: null, mostMissed: 0, longestMs: 0 }
/** Of a larger answer the first fields and the first entries say enough. */
const MOST_FIELDS = 100
const MOST_ENTRIES = 1_000
/** What was long ago counts less and less: a field that came always last year and seldom since then comes seldom. */
const MOST_COUNTED = 2_000
/** So seldom it would come to this by chance. */
const CHANCE = 1e-9
/** A field is missed in so many answers in a row, for so long, and was there on so many days before: a night of orders of another kind is no change. */
const LEAST_MISSED = 30
const LEAST_MISSED_MS = 2 * 60 * 60_000
const LEAST_DAYS = 3
/** An empty list is often right: nothing is open at the weekend. So one has to be known. */
const LEAST_DAYS_OF_LIST = 7
/** And so many times as long as ever before. */
const TIMES_AS_LONG = 2

/** A value that fits is there by itself, so nothing can be learnt of it. */
const isAlwaysThere = (schema: DataSchema): boolean =>
  schema.nullable !== true && (schema.type === 'integer' || schema.type === 'boolean' || (schema.type === 'string' && (schema.enum !== undefined || schema.format !== undefined || (schema.minLength ?? 0) > 0)) || (schema.type === 'array' && (schema.minItems ?? 0) > 0))

/** Many systems write a text without a letter or an empty list for what nobody has filled in. */
const isNothing = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0)

/**
 * For each field that can be empty: whether something stood in it, in one entry of its list at least. `lines[].price` is the price of a line, and '' is
 * the answer as a whole. A field whose object or list is not there says nothing, so it is left out. `value`: as it fits the schema.
 */
export function cameIn(schema: DataSchema, value: Json): Map<string, boolean> {
  const came = new Map<string, boolean>()
  const look = (schema: DataSchema, values: readonly unknown[], path: string, mayBeMissing: boolean): void => {
    if (came.size >= MOST_FIELDS || values.length === 0) return
    const there = values.filter((one) => !isNothing(one))
    if (mayBeMissing || !isAlwaysThere(schema)) {
      // a group of fields that always has to be there is no field of its own
      if (schema.type !== 'object' || mayBeMissing || schema.nullable === true) came.set(path, there.length > 0)
    }
    // a list of single values says it by itself
    if (schema.type === 'array' && (schema.items.type === 'object' || schema.items.type === 'array')) look(schema.items, there.flatMap((list) => (list as unknown[]).slice(0, MOST_ENTRIES)).slice(0, MOST_ENTRIES), `${path}[]`, false)
    if (schema.type !== 'object') return
    for (const [name, field] of Object.entries(schema.properties)) {
      look(field, there.map((one) => (one as Record<string, unknown>)[name]), path === '' ? name : `${path}.${name}`, schema.required?.includes(name) !== true)
    }
  }
  look(schema, [value], '', false)
  return came
}

/** One more answer. */
export function counted(before: Count | undefined, came: boolean, at: Date): Count {
  const { answers, came: times, days, lastDay, missed, since, mostMissed, longestMs } = before ?? NONE
  if (!came) return { ...(before ?? NONE), missed: missed + 1, since: since ?? at.toISOString() }
  const day = at.toISOString().slice(0, 10)
  return { answers: answers + missed + 1, came: times + 1, days: days + (day === lastDay ? 0 : 1), lastDay: day, missed: 0, since: null, mostMissed: Math.max(mostMissed, missed), longestMs: Math.max(longestMs, since === null ? 0 : at.getTime() - Date.parse(since)) }
}

/** What a program has counted since its last look, behind what was known then. */
export function together(known: Count | undefined, news: Count, at: Date): Count {
  if (!known) return news
  if (news.came === 0) return { ...known, missed: known.missed + news.missed, since: known.since ?? news.since }
  const [answers, came] = [known.answers + known.missed + news.answers, known.came + news.came]
  const half = answers > MOST_COUNTED ? 2 : 1
  return {
    answers: Math.ceil(answers / half), came: Math.ceil(came / half),
    days: known.days + news.days - (known.lastDay !== null && known.lastDay === news.lastDay ? 1 : 0),
    lastDay: known.lastDay !== null && news.lastDay !== null && known.lastDay > news.lastDay ? known.lastDay : news.lastDay,
    missed: news.missed, since: news.since,
    // how many of the news were missed before the first one that had it again is not known, so rather too many
    mostMissed: Math.max(known.mostMissed, known.missed === 0 ? 0 : known.missed + news.answers - news.came, news.mostMissed), longestMs: Math.max(known.longestMs, known.since === null ? 0 : at.getTime() - Date.parse(known.since), news.longestMs),
  }
}

/**
 * Whether so many misses in a row are more than chance. What came in 30 of 30 answers may be missing in the next one, so how often it was missing
 * before is never taken for zero.
 */
const isNoChance = ({ answers, came, missed }: Count): boolean => missed * Math.log((answers - came + 1) / (answers + 2)) < Math.log(CHANCE)

/** `isList`: the answer as a whole is a list, and nothing stands in it. */
export function isGone(count: Count, now: Date, isList: boolean): boolean {
  if (count.since === null || count.days < (isList ? LEAST_DAYS_OF_LIST : LEAST_DAYS)) return false
  const ms = now.getTime() - Date.parse(count.since)
  return count.missed >= Math.max(LEAST_MISSED, TIMES_AS_LONG * count.mostMissed) && ms >= Math.max(LEAST_MISSED_MS, TIMES_AS_LONG * count.longestMs) && isNoChance(count)
}

/** For whether a call works at all: fewer are enough, because each of these runs failed. */
export const isOver = (count: Count, leastMissed: number): boolean => count.missed >= leastMissed && isNoChance(count)
