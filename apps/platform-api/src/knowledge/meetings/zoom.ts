/**
 * KNW-6 (#1945): a person's meetings in Zoom, with their own account (https://developers.zoom.us/docs/api/meetings/):
 *
 * - `GET /users/me/recordings`: the meetings that this person hosted and had recorded in the cloud, with the files of each, and among
 *   them its transcript once Zoom wrote it down. Zoom gives them to the host alone.
 * - `GET /past_meetings/{uuid}/participants`: who was there, and whether they are of the same Zoom account.
 *
 * A meeting whose recording was turned off and on has a transcript for each stretch.
 *
 * As the documentation is on 31 December 2026 (SWI-3, #2273): the list also has a person's own notes (My Notes) and files that they uploaded,
 * which are no meetings, unless it is asked for recordings alone. Who was there takes a while to be counted: until then nobody is named, or
 * each with 0 seconds. An error is a number in the answer (`code`), and one status has many of them.
 */
import { spokenOf } from '@nexgile/file-readers/transcript'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionSession } from '../connections/session.ts'
import { DAY_MS, type Json, jsonOf, lineOf, listOf, type MeetingsOfPerson, type MeetingThere, nameOf, pagesOf, refusedWith, seriesAmong, stringOf, timeOf, type TranscriptPart, webAddressOf } from './place.ts'

/** Zoom's kinds of meetings that come again: https://developers.zoom.us/docs/api/references/abbreviations/#meeting-types; a personal room counts as one. */
const COMES_AGAIN = new Set(['3', '4', '6', '7', '8', '9'])
/** What is in the list and was no meeting: somebody's own notes, and a file that they uploaded. */
const NO_MEETINGS = new Set(['96', '99'])
/** Zoom answers for a month at most. */
const WINDOW_MS = 28 * DAY_MS
const TRANSCRIPT_BYTES = 20 * 1024 * 1024
const TRANSCRIPT_MS = 60_000

const dayOf = (at: Date) => at.toISOString().slice(0, 10)

function meetingOf(entry: Json): MeetingThere | null {
  const [uuid, startedAt] = [stringOf(entry.uuid, 200), timeOf(entry.start_time)]
  if (!uuid || !startedAt || NO_MEETINGS.has(String(entry.type))) return null
  const minutes = typeof entry.duration === 'number' && entry.duration > 0 ? Math.min(entry.duration, 24 * 60) : 0
  const recorded = listOf(entry.recording_files).flatMap((f) => timeOf(f.recording_end)?.getTime() ?? [])
  const name = nameOf(entry.topic)
  const id = typeof entry.id === 'number' || typeof entry.id === 'string' ? String(entry.id).slice(0, 50) : null
  return {
    externalId: uuid,
    ref: startedAt.toISOString(),
    url: webAddressOf(entry.share_url),
    name,
    series: id && COMES_AGAIN.has(String(entry.type)) ? { key: id, name } : null,
    startedAt,
    isPrivate: false,
    endedAt: new Date(Math.max(startedAt.getTime() + minutes * 60_000, ...recorded)),
  }
}

/** In a path an id with a slash in it is written twice over: Zoom's own rule, which was once about some of the slashes. */
const inPath = (uuid: string) => (uuid.includes('/') ? encodeURIComponent(encodeURIComponent(uuid)) : encodeURIComponent(uuid))

/** Zoom's own number for what it refuses: https://developers.zoom.us/docs/api/errors/. */
function codeOf(res: SafeResponse): number | null {
  try {
    const { code } = jsonOf(res)
    return typeof code === 'number' ? code : null
  } catch {
    return null
  }
}
/** The app no longer has a scope that it had. */
const LACKS_SCOPE = new Set([104, 4711])
/** The person's account has no recordings in the cloud, or is not there any more. */
const NOT_IN_PLAN = new Set([200, 1001, 1010])
function refusedByZoom(res: SafeResponse): ConnectionProblem {
  const code = codeOf(res)
  if (code !== null && LACKS_SCOPE.has(code)) return new ConnectionProblem('rights_missing', 'The sign-in at Zoom lacks a right that is needed.')
  if (res.status !== 429 && code !== null && NOT_IN_PLAN.has(code)) return new ConnectionProblem('account_lacks', 'The account at Zoom has no recordings in the cloud.')
  return refusedWith(res)
}
export function zoomMeetings(session: ConnectionSession): MeetingsOfPerson {
  const known = new Map<string, Json>()

  async function between(from: Date, to: Date): Promise<MeetingThere[]> {
    const found: MeetingThere[] = []
    for (let begin = from.getTime(); begin <= to.getTime(); begin += WINDOW_MS + DAY_MS) {
      const query = (token?: string) => `/users/me/recordings?${new URLSearchParams({ from: dayOf(new Date(begin)), to: dayOf(new Date(Math.min(begin + WINDOW_MS, to.getTime()))), page_size: '300', recording_source_type: 'cloud_recording_only', ...(token ? { next_page_token: token } : {}) })}`
      const pages = await pagesOf(session, query(), {}, (page) => {
        const token = stringOf(page.next_page_token, 500)
        return token && query(token)
      }, refusedByZoom)
      for (const entry of pages.flatMap((page) => listOf(page.meetings))) {
        const meeting = meetingOf(entry)
        if (!meeting || known.has(meeting.externalId)) continue
        known.set(meeting.externalId, entry)
        found.push(meeting)
      }
    }
    return found.filter((m) => m.startedAt <= to && m.endedAt >= from)
  }

  return {
    async between(from, to) {
      known.clear()
      // a meeting is listed by the day on which it began
      return between(new Date(from.getTime() - DAY_MS), to).then((all) => all.filter((m) => m.endedAt >= from))
    },

    async series(now) {
      known.clear()
      return seriesAmong(await between(new Date(now.getTime() - 30 * DAY_MS), now), now)
    },

    async participants({ externalId }) {
      const query = (token?: string) => `/past_meetings/${inPath(externalId)}/participants?${new URLSearchParams({ page_size: '300', ...(token ? { next_page_token: token } : {}) })}`
      const first = await session.request(query())
      // not every plan of Zoom tells who was there
      if (first.status >= 400 && first.status < 500) return null
      const pages = await pagesOf(session, query(), {}, (page) => {
        const token = stringOf(page.next_page_token, 500)
        return token && query(token)
      })
      const came = pages.flatMap((page) => listOf(page.participants))
      // "nobody from outside" must not be read out of a list that Zoom has not finished
      if (came.every((p) => p.duration === 0)) throw new ConnectionProblem('unreachable', 'Zoom has not counted yet who was in the meeting.')
      return came.map((p) => ({ name: lineOf(p.name, 200), address: lineOf(p.user_email, 320), inside: typeof p.internal_user === 'boolean' ? p.internal_user : null }))
    },

    async transcript({ externalId, ref }) {
      const began = timeOf(ref)
      if (!known.has(externalId) && began) await between(new Date(began.getTime() - DAY_MS), new Date(began.getTime() + DAY_MS))
      const entry = known.get(externalId)
      if (!entry) return 'gone'
      const files = listOf(entry.recording_files)
      const written = files.filter((f) => f.file_type === 'TRANSCRIPT')
      // the words are made of the recording, once that is done
      if (written.length === 0) return files.some((f) => f.status === 'processing') ? 'open' : 'none'
      const parts = written.flatMap((f): TranscriptPart[] => {
        const [id, at, address] = [stringOf(f.id, 200), timeOf(f.recording_start), webAddressOf(f.download_url)]
        return id && at && address && (f.status === undefined || f.status === 'completed') ? [{ id, startedAt: at, read: () => said(address) }] : []
      })
      return parts.length < written.length ? 'open' : { parts: parts.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime()), url: webAddressOf(entry.share_url) }
    },

    /** What is asked of is what was recorded, and that stays when it was. */
    isAtItsTime: () => Promise.resolve(true),
  }

  async function said(address: string) {
    const res = await session.request(address, { headers: { accept: 'text/vtt, */*' }, maxBytes: TRANSCRIPT_BYTES, timeoutMs: TRANSCRIPT_MS, maxRedirects: 3 })
    if (res.status !== 200) throw refusedWith(res)
    return spokenOf(res.text(), 'text/vtt')
  }
}
