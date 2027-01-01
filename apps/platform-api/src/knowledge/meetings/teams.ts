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
 *
 * As the documentation is on 31 December 2026 (SWI-3, #2273): since the end of July a company decides whether programs get transcripts from
 * Microsoft Graph at all, and whether they are told who spoke (https://learn.microsoft.com/en-us/microsoftteams/meeting-transcript-api-access).
 * Both are off until an administrator turns them on. Without the second one the words can be had all the same, in a form without names, and
 * nobody can say then whether somebody from outside spoke.
 */
import { spokenOf } from '@nexgile/file-readers/transcript'
import type { SpokenLine } from '@nexgile/file-readers/transcript-text'
import { KNOWLEDGE_CONNECTION_RIGHTS } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionSession } from '../connections/session.ts'
import { beside, DAY_MS, digestOf, EARLY_MS, isJson, isOfMeeting, LATE_MS, type Json, jsonOf, lineOf, listOf, type MeetingsOfPerson, type MeetingThere, nameOf, pagesOf, type Participant, refusedWith, seriesAmong, stringOf, timeOf, type TranscriptPart, webAddressOf } from './place.ts'

const FIELDS = 'subject,start,end,type,sensitivity,seriesMasterId,isOnlineMeeting,isCancelled,onlineMeeting,onlineMeetingUrl,organizer,isOrganizer,attendees'
const IN_UTC = { headers: { prefer: 'outlook.timezone="UTC"' } }
/** A meeting of 24 hours with much to say. */
const TRANSCRIPT_BYTES = 20 * 1024 * 1024
const TRANSCRIPT_MS = 60_000

/** The words with their times, and no name: what is left where a company does not let programs know who spoke. */
const WITHOUT_NAMES = 'application/vnd.microsoft.graph.transcript+text'
const LINE_OF_TIME = /^\s*\d{1,3}:\d\d:\d\d\.\d+\s*-->/

/** That form is WebVTT without its first line, and with an empty one between the time and the words. */
const asWebVtt = (text: string): string => `WEBVTT\n\n${text.split(/\r?\n/).filter((line) => line.trim() !== '').map((line) => (LINE_OF_TIME.test(line) ? `\n${line.trim()}` : line.trim())).join('\n')}\n`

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
  // the person themselves is not from outside, whatever address they have at Microsoft; of a meeting that somebody else made it is not told which guest they are
  const own = event.isOrganizer === true ? (personOf(event.organizer)?.address ?? null) : null
  return {
    externalId: `${digestOf(meetingIn(join))}/${startedAt.toISOString()}`,
    ref: join,
    url: meetingIn(join),
    name,
    series: master ? { key: master, name } : null,
    startedAt,
    endedAt,
    // personal, private or confidential
    isPrivate: typeof event.sensitivity === 'string' && event.sensitivity !== 'normal',
    people: [event.organizer, ...listOf(event.attendees)].flatMap((p) => personOf(p) ?? []).map((p) => (own !== null && p.address === own ? { ...p, inside: true } : p)),
  }
}

/** Graph's own words for what it refuses, one inside the other: the innermost says most, and is the first here. */
function reasonsOf(res: SafeResponse): string[] {
  const words: string[] = []
  try {
    let { error } = jsonOf(res)
    for (let deep = 0; isJson(error) && deep < 5; deep++) {
      if (typeof error.code === 'string') words.unshift(error.code.slice(0, 100))
      // it is written in both ways
      error = error.innerError ?? error.innererror
    }
  } catch {
    // an answer without a word
  }
  return words
}
/** A rule of the company there: programs get no transcripts at all. */
const isClosedToPrograms = (res: SafeResponse) => res.status === 403 && reasonsOf(res).includes('GraphAccessToTranscriptsDisabled')
const isWithoutNames = (res: SafeResponse) => res.status === 403 && reasonsOf(res).includes('SpeakerAttributionNotAllowed')

/** What Graph says about the whole calendar. */
function refusedByGraph(res: SafeResponse): ConnectionProblem {
  const words = reasonsOf(res)
  if (words.some((w) => /^MailboxNotEnabledForRESTAPI$|^ErrorNonExistentMailbox$|^ResourceNotFound$/i.test(w))) return new ConnectionProblem('account_lacks', 'The account at Microsoft has no calendar.')
  if (res.status !== 403) return refusedWith(res)
  if (words.includes('insufficient_claims')) return new ConnectionProblem('policy_blocked', 'A rule of the company at Microsoft keeps programs out.')
  return new ConnectionProblem('rights_missing', 'The sign-in at Microsoft lacks a right that is needed.', undefined, KNOWLEDGE_CONNECTION_RIGHTS.teams_meetings)
}

export function teamsMeetings(session: ConnectionSession): MeetingsOfPerson {
  const known = new Map<string, TeamsMeeting>()

  async function between(from: Date, to: Date): Promise<TeamsMeeting[]> {
    const query = new URLSearchParams({ startDateTime: from.toISOString(), endDateTime: to.toISOString(), $select: FIELDS, $top: '100' })
    const pages = await pagesOf(session, `/me/calendarView?${query}`, IN_UTC, (page) => webAddressOf(page['@odata.nextLink']), refusedByGraph)
    const found = pages.flatMap((page) => listOf(page.value)).flatMap((event) => meetingOf(event) ?? [])
    for (const meeting of found) known.set(meeting.externalId, meeting)
    return found
  }

  /** The meeting's id for this person; what else came of asking. */
  async function idOf(join: string): Promise<string | 'gone' | 'closed' | 'off'> {
    const res = await session.request(`/me/onlineMeetings?${new URLSearchParams({ $filter: `JoinWebUrl eq '${join.replaceAll("'", "''")}'` })}`)
    if (res.status === 403) return isClosedToPrograms(res) ? 'off' : 'closed'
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
      if (id === 'gone' || id === 'closed' || id === 'off') return id
      const base = `/me/onlineMeetings/${encodeURIComponent(id)}/transcripts`
      const first = await session.request(base)
      if (first.status === 403) return isClosedToPrograms(first) ? 'off' : 'closed'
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

    async isAtItsTime({ externalId, startedAt, endedAt }) {
      return (await between(startedAt, endedAt)).some((m) => m.externalId === externalId)
    },
  }

  async function said(path: string): Promise<SpokenLine[]> {
    const ask = (accept: string) => session.request(path, { headers: { accept }, maxBytes: TRANSCRIPT_BYTES, timeoutMs: TRANSCRIPT_MS, maxRedirects: 2 })
    const res = await ask('text/vtt')
    if (isWithoutNames(res)) {
      const nameless = await ask(WITHOUT_NAMES)
      if (isClosedToPrograms(nameless)) throw new TranscriptsOff()
      if (nameless.status !== 200) throw refusedWith(nameless)
      return spokenOf(asWebVtt(nameless.text()), 'text/vtt').map((line) => ({ ...line, speaker: null }))
    }
    if (isClosedToPrograms(res)) throw new TranscriptsOff()
    if (res.status !== 200) throw refusedWith(res)
    return spokenOf(res.text(), 'text/vtt')
  }
}

/** Found only when the words were asked for: the company took them from programs since the list was read. */
export class TranscriptsOff extends Error {
  override readonly name = 'TranscriptsOff'
}
