/**
 * KNW-6 (#1945): a place where people have their meetings, as the rest of the product sees it; teams.ts, zoom.ts and meet.ts ask theirs. Each
 * call is made with the account of one person, and gives what that person sees of their own meetings.
 *
 * Whatever a place answers is read field by field: a name is one short line, a time a real one, and an address of another host is not called
 * (`mayCall` in ../connections/kinds.ts). What went wrong is a `ConnectionProblem`; no name of a meeting or a person is in one.
 *
 * SWI-3 (#2273): whatever a place refuses it says in words of its own, which each of the three reads: a right that is missing, a rule of the
 * company, an account without a calendar. What is about one meeting only is a `RefusedThere`, and keeps no other meeting back (look.ts).
 */
import { createHash } from 'node:crypto'
import type { SpokenLine } from '@nexgile/file-readers/transcript-text'
import { ARRIVING_MEETING_LIMITS } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionSession, SessionRequest } from '../connections/session.ts'

export interface Series {
  key: string
  name: string
}
export interface SeriesThere extends Series {
  lastAt: Date | null
  nextAt: Date | null
}

/** Somebody who was in a meeting, or was invited. `inside`: whether the place itself says that they are of the same company; null: it does not. */
export interface Participant {
  name: string | null
  address: string | null
  inside: boolean | null
}

export interface MeetingThere {
  /** The same for everybody who was in it. */
  externalId: string
  /** What the place needs to find it again. */
  ref: string
  /** Where a person finds it there; null: nowhere. */
  url: string | null
  name: string
  series: Series | null
  startedAt: Date
  /** As it was planned, where the place says no more. */
  endedAt: Date
  /** Its person marked it as private there. */
  isPrivate: boolean
}

/** One stretch of what was said: a meeting has several when somebody turned the transcript off and on, or everybody left and came back. */
export interface TranscriptPart {
  id: string
  startedAt: Date
  read(): Promise<SpokenLine[]>
}
/**
 * `parts`, in their order. `none`: the meeting has no transcript, or not yet; `open`: one is still being written; `gone`: the meeting is not
 * there any more; `closed`: the place does not give it to this person; `off`: a rule of the company there keeps transcripts from every program.
 */
export type TranscriptThere = { parts: TranscriptPart[]; url?: string | null } | 'none' | 'open' | 'gone' | 'closed' | 'off'

export interface MeetingsOfPerson {
  /** Their meetings that began before `to` and ended, or were to end, after `from`. */
  between(from: Date, to: Date): Promise<MeetingThere[]>
  /** The series of the last 30 days and, where the place knows them, of the next. */
  series(now: Date): Promise<SeriesThere[]>
  /** Null: the place does not say. */
  participants(meeting: Pick<MeetingThere, 'externalId' | 'ref' | 'startedAt' | 'endedAt'>): Promise<Participant[] | null>
  transcript(meeting: Pick<MeetingThere, 'externalId' | 'ref' | 'startedAt' | 'endedAt'>): Promise<TranscriptThere>
  /** Whether it still stands at its time. One that was moved is another meeting there. */
  isAtItsTime(meeting: Pick<MeetingThere, 'externalId' | 'ref' | 'startedAt' | 'endedAt'>): Promise<boolean>
}

export const DAY_MS = 86_400_000
export const HOUR_MS = 3_600_000
/** A list is read to here: nobody has more meetings in two weeks, and a place that never ends its list is not followed for ever. */
const PAGES = 40

/** Somebody turns the transcript on before the meeting was to begin, or after it was to end. */
export const EARLY_MS = HOUR_MS / 2
export const LATE_MS = HOUR_MS

type InCalendar = Pick<MeetingThere, 'externalId' | 'startedAt' | 'endedAt'>
/** From when to when somebody spoke or wrote along; `endedAt` null: it goes on, or the place does not say. */
export interface Stretch {
  startedAt: Date
  endedAt: Date | null
}
/**
 * People use one address for meetings that follow each other, with other people in each. A stretch under it belongs to the entry of the
 * calendar with which it shares the most time, or else to the nearest one; of two, to the one that began later. `others`: `beside` of the
 * meeting.
 */
export function isOfMeeting({ startedAt: from, endedAt: to }: Stretch, meeting: InCalendar, others: readonly InCalendar[]): boolean {
  // less than nothing: how far away it is
  const shared = ({ startedAt, endedAt }: InCalendar) => Math.min((to ?? from).getTime(), endedAt.getTime()) - Math.max(from.getTime(), startedAt.getTime())
  return !others.some((o) => shared(o) > shared(meeting) || (shared(o) === shared(meeting) && o.startedAt > meeting.startedAt))
}
/** The other entries under the same address that something in the time of the meeting may belong to. */
export async function beside<M extends InCalendar>(meeting: InCalendar, between: (from: Date, to: Date) => Promise<M[]>, isSameAddress: (other: M) => boolean): Promise<M[]> {
  const all = await between(new Date(meeting.startedAt.getTime() - 2 * EARLY_MS), new Date(meeting.endedAt.getTime() + 2 * LATE_MS))
  return all.filter((m) => m.externalId !== meeting.externalId && isSameAddress(m))
}

export type Json = Record<string, unknown>
export const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
export const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : [])
export const stringOf = (value: unknown, max: number): string | null => (typeof value === 'string' && value !== '' && value.length <= max ? value : null)
/** Another person wrote it: one line, without what changes the direction of the text around it. */
export const lineOf = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null
  const line = value.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()
  return Array.from(line).slice(0, max).join('').trim() || null
}
/** A meeting without a name has none in the list either, and the app says so in the reader's language. */
export const nameOf = (value: unknown): string => lineOf(value, ARRIVING_MEETING_LIMITS.nameChars) ?? ''
export const timeOf = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null
  // Microsoft gives a time without a zone, in the zone that was asked for: ours is always UTC
  const at = new Date(/(?:Z|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value}Z`)
  return Number.isNaN(at.getTime()) ? null : at
}
export const webAddressOf = (value: unknown): string | null => {
  const url = typeof value === 'string' && value.length <= 2048 ? URL.parse(value) : null
  return url?.protocol === 'https:' && !url.username && !url.password ? url.href : null
}
export const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32)

export function jsonOf(res: SafeResponse): Json {
  try {
    const body: unknown = JSON.parse(res.text())
    if (isJson(body)) return body
  } catch {
    // said below
  }
  throw new ConnectionProblem('unreachable', 'The answer cannot be read.')
}

/** An answer that nothing more is known about than its status. */
export class RefusedThere extends ConnectionProblem {
  constructor(readonly status: number) {
    super('unreachable', `The place of the meetings answered with an error (${status}).`)
  }
}
export const refusedWith = (res: SafeResponse): ConnectionProblem => new RefusedThere(res.status)

/** Every page of a list. `next`: the address or path of the page after this one; null: it was the last. `refused`: what the place means with another answer than 200. */
export async function pagesOf(session: ConnectionSession, path: string, init: SessionRequest, next: (page: Json) => string | null, refused: (res: SafeResponse) => ConnectionProblem = refusedWith): Promise<Json[]> {
  const pages: Json[] = []
  for (let at: string | null = path; at !== null && pages.length < PAGES; ) {
    const res = await session.request(at, init)
    if (res.status !== 200) throw refused(res)
    const page = jsonOf(res)
    pages.push(page)
    const after = next(page)
    // a page that names itself would be read for ever
    at = after === at ? null : after
  }
  return pages
}

/** The series among these meetings, by name; the ones that a person met last, first. */
export function seriesAmong(meetings: ReadonlyArray<Pick<MeetingThere, 'series' | 'startedAt'>>, now: Date): SeriesThere[] {
  const found = new Map<string, SeriesThere>()
  // the newest first: a series has the name that it has now
  for (const { series, startedAt } of meetings.toSorted((a, b) => b.startedAt.getTime() - a.startedAt.getTime())) {
    if (!series) continue
    const one = found.get(series.key) ?? { ...series, lastAt: null, nextAt: null }
    if (startedAt > now) one.nextAt = startedAt
    else one.lastAt ??= startedAt
    found.set(series.key, one)
  }
  return [...found.values()]
}
