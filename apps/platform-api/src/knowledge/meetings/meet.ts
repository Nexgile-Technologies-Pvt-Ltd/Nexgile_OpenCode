/**
 * KNW-6 (#1945): a person's meetings in Google Meet, with their own account:
 *
 * - `GET /calendar/v3/calendars/primary/events` (https://developers.google.com/workspace/calendar/api/v3/reference/events/list): their own
 *   calendar, for the name, the time, the series, who was invited, and the code of the meeting.
 * - `GET /v2/conferenceRecords?filter=space.meeting_code = "…"` (https://developers.google.com/workspace/meet/api/reference/rest/v2/conferenceRecords/list):
 *   what took place under that code, and below it who was there, and the transcripts with their lines. Google keeps them for 30 days.
 *
 * Everybody who leaves and comes back begins another record, so one meeting may have several. A meeting that is in no calendar is not found.
 */
import type { SpokenLine } from '@nexgile/file-readers/transcript-text'
import { GOOGLE_API_HOST } from '../connections/kinds.ts'
import type { ConnectionSession } from '../connections/session.ts'
import { beside, DAY_MS, EARLY_MS, isJson, isOfMeeting, LATE_MS, type Json, lineOf, listOf, type MeetingsOfPerson, type MeetingThere, nameOf, pagesOf, type Participant, seriesAmong, stringOf, timeOf, type TranscriptPart, webAddressOf } from './place.ts'

const CALENDAR = `https://${GOOGLE_API_HOST}/calendar/v3/calendars/primary/events`
const FIELDS = 'nextPageToken,items(id,status,summary,start,end,recurringEventId,organizer(email,displayName),attendees(email,displayName,resource),conferenceData(conferenceId,conferenceSolution(key)))'
/** `abc-mnop-xyz`. */
const CODE = /^[a-z0-9-]{3,64}$/i
const RECORD = /^conferenceRecords\/[\w-]{1,200}$/
const TRANSCRIPT = /^conferenceRecords\/[\w-]{1,200}\/transcripts\/[\w-]{1,200}$/

interface GoogleMeeting extends MeetingThere {
  people: Participant[]
}

function meetingOf(event: Json): GoogleMeeting | null {
  const conference = isJson(event.conferenceData) ? event.conferenceData : null
  const code = stringOf(conference?.conferenceId, 64)
  const [startedAt, endedAt] = [event.start, event.end].map((at) => timeOf(isJson(at) ? at.dateTime : null))
  if (!code || !CODE.test(code) || !startedAt || !endedAt || event.status === 'cancelled') return null
  const series = stringOf(event.recurringEventId, 600)
  const name = nameOf(event.summary)
  const people = [event.organizer, ...listOf(event.attendees).filter((a) => a.resource !== true)].filter(isJson).map((p) => ({ name: lineOf(p.displayName, 200), address: lineOf(p.email, 320), inside: null }))
  return {
    externalId: `${code.toLowerCase()}/${startedAt.toISOString()}`,
    ref: code.toLowerCase(),
    url: `https://meet.google.com/${code.toLowerCase()}`,
    name,
    series: series ? { key: series, name } : null,
    startedAt,
    endedAt,
    // whoever invites stands among the invited too
    people: [...new Map(people.map((p) => [p.address?.toLowerCase() ?? p.name, p])).values()],
  }
}

const nextOf = (path: string) => (page: Json) => {
  const token = stringOf(page.nextPageToken, 2000)
  return token && `${path}${path.includes('?') ? '&' : '?'}pageToken=${encodeURIComponent(token)}`
}

export function googleMeetings(session: ConnectionSession): MeetingsOfPerson {
  const known = new Map<string, GoogleMeeting>()
  const all = async (path: string, key: string) => (await pagesOf(session, path, {}, nextOf(path))).flatMap((page) => listOf(page[key]))

  async function between(from: Date, to: Date): Promise<GoogleMeeting[]> {
    const events = await all(`${CALENDAR}?${new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', maxResults: '250', fields: FIELDS })}`, 'items')
    const found = events.flatMap((event) => meetingOf(event) ?? [])
    for (const meeting of found) known.set(meeting.externalId, meeting)
    return found
  }

  /** What took place under the code of the meeting at its time, and not at that of another one with the same code. */
  async function records(meeting: Pick<MeetingThere, 'externalId' | 'ref' | 'startedAt' | 'endedAt'>): Promise<Array<{ name: string; isOver: boolean }>> {
    const { ref, startedAt, endedAt } = meeting
    const [first, last] = [new Date(startedAt.getTime() - EARLY_MS), new Date(endedAt.getTime() + LATE_MS)]
    const filter = `space.meeting_code = "${ref}" AND start_time>="${first.toISOString()}" AND start_time<="${last.toISOString()}"`
    const about = await all(`/conferenceRecords?${new URLSearchParams({ filter, pageSize: '100' })}`, 'conferenceRecords')
    if (about.length === 0) return []
    const others = await beside(meeting, between, (m) => m.ref === ref)
    return about.flatMap((r) => {
      const [name, over] = [stringOf(r.name, 300), timeOf(r.endTime)]
      return name && RECORD.test(name) && isOfMeeting({ startedAt: timeOf(r.startTime) ?? startedAt, endedAt: over }, meeting, others) ? [{ name, isOver: over !== null }] : []
    })
  }

  const participantsOf = (record: string) => all(`/${record}/participants?pageSize=250`, 'participants')

  return {
    between,

    async series(now) {
      const month = 30 * DAY_MS
      return seriesAmong(await between(new Date(now.getTime() - month), new Date(now.getTime() + month)), now)
    },

    /** Those who were invited, by their address; and those who came by telephone, without an account, or in greater number than were invited: Google has no address of them. */
    async participants(meeting) {
      if (!known.has(meeting.externalId)) await between(meeting.startedAt, meeting.endedAt)
      const invited = known.get(meeting.externalId)?.people
      if (!invited) return null
      const came = (await Promise.all((await records(meeting)).map(({ name }) => participantsOf(name)))).flat()
      const strangers = new Map<string, Participant>()
      const members = new Set<string>()
      for (const p of came) {
        const other = [p.anonymousUser, p.phoneUser].find(isJson)
        if (other) strangers.set(String(p.name), { name: lineOf(other.displayName, 200), address: null, inside: false })
        else if (isJson(p.signedinUser)) members.add(stringOf(p.signedinUser.user, 200) ?? String(p.name))
      }
      const more = Math.max(0, members.size - invited.length)
      return [...invited, ...strangers.values(), ...Array.from({ length: more }, () => ({ name: null, address: null, inside: false }))]
    },

    async transcript(meeting) {
      const took = await records(meeting)
      if (took.length === 0) return 'none'
      if (took.some((r) => !r.isOver)) return 'open'
      const written = (await Promise.all(took.map(async (record) => (await all(`/${record.name}/transcripts?pageSize=100`, 'transcripts')).map((t) => ({ ...t, record: record.name }) as Json)))).flat()
      if (written.length === 0) return 'none'
      if (written.some((t) => t.state === 'STARTED')) return 'open'
      const parts = written.flatMap((t): TranscriptPart[] => {
        const [name, at] = [stringOf(t.name, 500), timeOf(t.startTime)]
        return name && TRANSCRIPT.test(name) && at ? [{ id: name, startedAt: at, read: () => said(name, String(t.record), at) }] : []
      })
      if (parts.length < written.length) return 'open'
      const document = written.map((t) => webAddressOf(isJson(t.docsDestination) ? t.docsDestination.exportUri : null)).find((u) => u !== null)
      return { parts: parts.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime()), ...(document ? { url: document } : {}) }
    },
  }

  async function said(transcript: string, record: string, began: Date): Promise<SpokenLine[]> {
    const names = new Map((await participantsOf(record)).map((p) => [p.name, lineOf([p.signedinUser, p.anonymousUser, p.phoneUser].find(isJson)?.displayName, 200)]))
    return (await all(`/${transcript}/entries?pageSize=100`, 'transcriptEntries')).flatMap((entry) => {
      const [text, start, end] = [lineOf(entry.text, 10_000), timeOf(entry.startTime), timeOf(entry.endTime)]
      if (!text || !start) return []
      const seconds = (at: Date) => Math.max(0, (at.getTime() - began.getTime()) / 1000)
      return [{ start: seconds(start), end: seconds(end ?? start), speaker: names.get(entry.participant) ?? null, text }]
    })
  }
}
