/**
 * Online meetings that stand in no calendar, and what Teams has written down while people talked:
 * https://learn.microsoft.com/en-us/graph/api/resources/onlinemeeting. One for a day in the calendar comes with `add-event`.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotAllowed } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { addressesIn, type Asks, instant, isAddress, sent, timeIn } from '../asking.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { listed, quoted, timeOf } from './common.ts'

interface Meeting { id: string; subject?: string | null; startDateTime?: string; endDateTime?: string; joinWebUrl?: string | null; chatInfo?: { threadId?: string | null } | null; joinMeetingIdSettings?: { joinMeetingId?: string | null; passcode?: string | null } | null }
const asMeeting = (value: Json | undefined): Meeting => {
  const one = value as unknown as Meeting | undefined
  if (!isText(one?.id) || !isText(one.joinWebUrl)) throw new TypeError('This is no online meeting.')
  return one
}

/** So long a meeting lasts when nobody says it. */
const HALF_AN_HOUR = 30 * 60_000
/** "If the externalId is already there, the meeting with it comes back": so another try with the same key makes no second one. */
const makeMeeting: AppFunction = async (parts) => {
  const { input, run } = parts
  const start = timeIn(input.start, 'start')
  const end = isText(input.end) ? timeIn(input.end, 'end') : start + HALF_AN_HOUR
  if (end <= start) throw new BadInput('The meeting has to end after it begins.')
  const people = addressesIn(input.people)
  const wrong = people.find((mail) => !isAddress(mail))
  if (wrong !== undefined) throw new BadInput(`"${startOf(wrong, 100)}" is no mail address.`)
  const title = String(input.title).trim()
  if (title === '') throw new BadInput('The meeting needs a title.')
  const body = {
    externalId: String(run.uuid), subject: title, startDateTime: instant(start), endDateTime: instant(end),
    ...(people.length > 0 && { participants: { attendees: people.map((upn) => ({ upn, role: 'attendee' })) } }),
  }
  const { value } = await sent(parts, 'POST', '/me/onlineMeetings/createOrGet', { body, how: { mayRepeat: true } })
  const one = asMeeting(value)
  return {
    meeting: one.id, title: one.subject ?? title, start: timeOf(one.startDateTime), end: timeOf(one.endDateTime), joinLink: one.joinWebUrl!, chat: one.chatInfo?.threadId ?? null,
    code: one.joinMeetingIdSettings?.joinMeetingId ?? null, passcode: one.joinMeetingIdSettings?.passcode ?? null,
  }
}
const cancelMeeting: AppFunction = async (parts) => {
  const { meeting } = parts.input
  await parts.ask({ method: 'DELETE', path: '/me/onlineMeetings/{meeting}' }, { meeting: meeting! }, { mayRepeat: true, takes: [404] })
  return { meeting: meeting! }
}

/** By its number, or by the address with which people come in. */
async function meetingAt(parts: Asks, text: string): Promise<Meeting> {
  if (!/^https:\/\//i.test(text)) return asMeeting((await parts.ask({ method: 'GET', path: '/me/onlineMeetings/{meeting}' }, { meeting: text })).value)
  const { all } = await listed<Meeting>(parts, '/me/onlineMeetings', 1, { query: { $filter: `JoinWebUrl eq ${quoted(text)}` }, page: null })
  if (all[0] === undefined) throw new BadInput('The account knows no meeting with this address. It has to have been invited to it.')
  return asMeeting(all[0] as unknown as Json)
}

interface Notes { id: string; createdDateTime?: string; endDateTime?: string | null }
/** One after the other, by the names of those who spoke. Somebody who goes on speaking stands there once. */
export function linesIn(vtt: string): string {
  const lines: Array<{ who: string | null; said: string[] }> = []
  for (const cue of vtt.replaceAll('\r', '').split(/\n{2,}/)) {
    const [, text] = /^(?:[^\n]*\n)?[\d:.]+ --> [^\n]*\n([\s\S]+)$/.exec(cue.trim()) ?? []
    if (text === undefined) continue
    for (const line of text.split('\n')) {
      const [, who = null, inside = line] = /^<v(?:\.[\w.-]+)?\s+([^>]+)>([\s\S]*?)(?:<\/v>)?$/.exec(line.trim()) ?? []
      const said = unmarked(inside)
      if (said === '') continue
      const last = lines.at(-1)
      if (last !== undefined && last.who === who) last.said.push(said)
      else lines.push({ who, said: [said] })
    }
  }
  return lines.map(({ who, said }) => `${who === null ? '' : `${unmarked(who)}: `}${said.join(' ')}`).join('\n')
}
/** https://www.w3.org/TR/webvtt1/#webvtt-cue-text-span */
const unmarked = (text: string): string => text.replaceAll(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&nbsp;', ' ').replaceAll('&lrm;', '\u200E').replaceAll('&rlm;', '\u200F').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()

const MOST_NOTES = 10 * 1024 * 1024
const PLAIN = 'application/vnd.microsoft.graph.transcript+text'
/** With the names of those who spoke, where the administrator of the tenant lets a program see them: https://learn.microsoft.com/en-us/graph/api/calltranscript-get */
async function contentOf(parts: FunctionParts, values: JsonObject): Promise<{ text: string; hasNames: boolean }> {
  const read = async (format: string, takes: number[]) => parts.ask({ method: 'GET', path: '/me/onlineMeetings/{meeting}/transcripts/{note}/content', query: { $format: format } }, values, { asFile: MOST_NOTES, takes })
  const named = await read('text/vtt', [403])
  const { file } = named.status === 403 ? await read(PLAIN, []) : named
  return { text: linesIn(new TextDecoder().decode(file!.bytes)), hasNames: named.status !== 403 }
}
const readNotes: AppFunction = async (parts) => {
  const { input } = parts
  const { id: meeting, subject } = await meetingAt(parts, String(input.meeting).trim())
  const { status, value } = await parts.ask({ method: 'GET', path: '/me/onlineMeetings/{meeting}/transcripts' }, { meeting: inAnswer(meeting, 'the number of the meeting') }, { takes: [403] })
  if (status === 403) throw new NotAllowed('The account may not read what was written down in this meeting: the right for it is missing, or the administrator of the tenant has turned it off for programs.')
  const all = (value as unknown as { value: Notes[] }).value.toSorted((a, b) => Date.parse(b.createdDateTime ?? '') - Date.parse(a.createdDateTime ?? ''))
  const facts = { meeting, title: subject ?? null, others: all.map(({ id, createdDateTime }) => ({ note: id, startedAt: timeOf(createdDateTime) })) }
  const one = isText(input.note) ? all.find(({ id }) => id === input.note) : all[0]
  if (one === undefined) {
    if (isText(input.note)) throw new BadInput('This meeting has no notes with this number.')
    parts.note('Teams has written down nothing in this meeting: nobody has turned it on, or it is not ready yet.')
    return { ...facts, note: null, startedAt: null, endedAt: null, hasNames: false, text: null }
  }
  const { text, hasNames } = await contentOf(parts, { meeting, note: inAnswer(one.id, 'the number of the notes') })
  if (!hasNames) parts.note('The administrator of the tenant does not let a program see who has said what, so the names are missing.')
  return { ...facts, others: facts.others.filter(({ note }) => note !== one.id), note: one.id, startedAt: timeOf(one.createdDateTime), endedAt: isText(one.endDateTime) ? timeOf(one.endDateTime) : null, hasNames, text }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'make-online-meeting': makeMeeting, 'cancel-online-meeting': cancelMeeting, 'read-meeting-notes': readNotes }
