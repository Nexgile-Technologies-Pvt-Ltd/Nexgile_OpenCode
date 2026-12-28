/**
 * KNW-6 (#1945): a person's meetings in Microsoft Teams, asked of Microsoft Graph with their own account:
 *
 * - `GET /me/calendarView` (https://learn.microsoft.com/en-us/graph/api/user-list-calendarview): their calendar without what stands in an
 *   entry (`Calendars.ReadBasic`): name, time, series, who was invited, and the address to join, which leads to the meeting.
 * - `GET /me/onlineMeetings?$filter=JoinWebUrl eq '…'` (https://learn.microsoft.com/en-us/graph/api/onlinemeeting-get): the meeting itself.
 * - `GET /me/onlineMeetings/{id}/transcripts` and `…/content` (https://learn.microsoft.com/en-us/graph/api/onlinemeeting-list-transcripts).
 *
 * A series is one meeting there with one list of transcripts, so those of one day are told by their time (`isOfMeeting`). A meeting that is in
 * nobody's calendar ("Meet now") is not found.
 */
import { spokenOf } from '@nexgile/file-readers/transcript'
import type { SpokenLine } from '@nexgile/file-readers/transcript-text'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import type { ConnectionSession } from '../connections/session.ts'
import { beside, DAY_MS, digestOf, EARLY_MS, isJson, isOfMeeting, LATE_MS, type Json, jsonOf, lineOf, listOf, type MeetingsOfPerson, type MeetingThere, nameOf, pagesOf, type Participant, refusedWith, seriesAmong, stringOf, timeOf, type TranscriptPart, webAddressOf } from './place.ts'

const FIELDS = 'subject,start,end,type,seriesMasterId,isOnlineMeeting,isCancelled,onlineMeeting,onlineMeetingUrl,organizer,attendees'
const IN_UTC = { headers: { prefer: 'outlook.timezone="UTC"' } }
/** A meeting of 24 hours with much to say. */
const TRANSCRIPT_BYTES = 20 * 1024 * 1024
const TRANSCRIPT_MS = 60_000

/** The address to join: the meeting's own, without the password that some have behind it. */
const meetingIn = (join: string): string => {
  const url = new URL(join)
  return `${url.origin}${url.pathname}`
}

const personOf = (value: unknown): Participant | null => {
  const at = isJson(value) && isJson(value.emailAddress) ? value.emailAddress : null
  const [name, address] = [lineOf(at?.name, 200), lineOf(at?.address, 320)]
  return name || address ? { name, address, inside: null } : null
}

interface TeamsMeeting extends MeetingThere {
  people: Participant[]
}

function meetingOf(event: Json): TeamsMeeting | null {
  const join = webAddressOf(isJson(event.onlineMeeting) ? event.onlineMeeting.joinUrl : event.onlineMeetingUrl)
  const [startedAt, endedAt] = [event.start, event.end].map((at) => timeOf(isJson(at) ? at.dateTime : null))
  if (!join || !startedAt || !endedAt || event.isOnlineMeeting === false || event.isCancelled === true) return null
  const master = stringOf(event.seriesMasterId, 600)
  const name = nameOf(event.subject)
  return {
    externalId: `${digestOf(meetingIn(join))}/${startedAt.toISOString()}`,
    ref: join,
    url: meetingIn(join),
    name,
    series: master ? { key: master, name } : null,
    startedAt,
    endedAt,
    people: [event.organizer, ...listOf(event.attendees)].flatMap((p) => personOf(p) ?? []),
  }
}

/** Graph's own word for what it refuses: `error.innerError.code` is the finer one. */
function reasonOf(res: SafeResponse): string {
  const { error } = jsonOf(res)
  const inner = isJson(error) && isJson(error.innerError) ? error.innerError.code : null
  return String(inner ?? (isJson(error) ? error.code : '')).slice(0, 100)
}
/** Rules of the company there: programs get no transcripts at all, or none that says who spoke. */
const RULES = new Set(['GraphAccessToTranscriptsDisabled', 'SpeakerAttributionNotAllowed'])

export function teamsMeetings(session: ConnectionSession): MeetingsOfPerson {
  const known = new Map<string, TeamsMeeting>()

  async function between(from: Date, to: Date): Promise<TeamsMeeting[]> {
    const query = new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $select: FIELDS, $top: '100' })
    const pages = await pagesOf(session, `/me/calendarView?${query}`, IN_UTC, (page) => webAddressOf(page['@odata.nextLink']))
    const found = pages.flatMap((page) => listOf(page.value)).flatMap((event) => meetingOf(event) ?? [])
    for (const meeting of found) known.set(meeting.externalId, meeting)
    return found
  }

  /** The meeting's id for this person; what else came of asking. */
  async function idOf(join: string): Promise<string | 'gone' | 'closed'> {
    const res = await session.request(`/me/onlineMeetings?${new URLSearchParams({ $filter: `JoinWebUrl eq '${join.replaceAll("'", "''")}'` })}`)
    if (res.status === 403) return 'closed'
    if (res.status === 404) return 'gone'
    if (res.status !== 200) throw refusedWith(res)
    return stringOf(listOf(jsonOf(res).value)[0]?.id, 1000) ?? 'gone'
  }

  return {
    between,

    async series(now) {
      const month = 30 * DAY_MS
      return seriesAmong(await between(new Date(now.getTime() - month), new Date(now.getTime() + month)), now)
    },

    /** Those who were invited: who came with the address alone is not told. Whoever spoke and was not invited is noticed in the transcript (look.ts). */
    async participants(meeting) {
      if (!known.has(meeting.externalId)) await between(meeting.startedAt, meeting.endedAt)
      return known.get(meeting.externalId)?.people ?? null
    },

    async transcript(meeting) {
      const { ref, startedAt, endedAt } = meeting
      const id = await idOf(ref)
      if (id === 'gone' || id === 'closed') return id
      const base = `/me/onlineMeetings/${encodeURIComponent(id)}/transcripts`
      const first = await session.request(base)
      if (first.status === 403) return RULES.has(reasonOf(first)) ? 'off' : 'closed'
      if (first.status === 404) return 'gone'
      if (first.status !== 200) throw refusedWith(first)
      const list = [jsonOf(first)]
      const next = webAddressOf(list[0]!['@odata.nextLink'])
      if (next) list.push(...(await pagesOf(session, next, {}, (page) => webAddressOf(page['@odata.nextLink']))))
      const about = list.flatMap((page) => listOf(page.value)).flatMap((t) => {
        const [part, at] = [stringOf(t.id, 1000), timeOf(t.createdDateTime)]
        return part && at && at.getTime() >= startedAt.getTime() - EARLY_MS && at.getTime() <= endedAt.getTime() + LATE_MS ? [{ id: part, startedAt: at, endedAt: timeOf(t.endDateTime) }] : []
      })
      if (about.length === 0) return 'none'
      const others = await beside(meeting, between, (m) => m.url === meetingIn(ref))
      const there = about.filter((t) => isOfMeeting(t, meeting, others))
      if (there.length === 0) return 'none'
      return {
        parts: there
          .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
          .map(({ id: part, startedAt: at }): TranscriptPart => ({ id: part, startedAt: at, read: () => said(`${base}/${encodeURIComponent(part)}/content`) })),
      }
    },
  }

  async function said(path: string): Promise<SpokenLine[]> {
    const res = await session.request(path, { headers: { accept: 'text/vtt' }, maxBytes: TRANSCRIPT_BYTES, timeoutMs: TRANSCRIPT_MS, maxRedirects: 2 })
    if (res.status === 403 && RULES.has(reasonOf(res))) throw new TranscriptsOff()
    if (res.status !== 200) throw refusedWith(res)
    return spokenOf(res.text(), 'text/vtt')
  }
}

/** Found only when a transcript was asked for: no program there may have it with the names of who spoke. */
export class TranscriptsOff extends Error {
  override readonly name = 'TranscriptsOff'
}
