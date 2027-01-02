/**
 * Graph takes an invitation apart: the day, the time and the place are fields of the mail, and no part of its text
 * (https://learn.microsoft.com/en-us/graph/api/resources/eventmessagerequest). It gives them only when nobody names the fields that they want. Whoever
 * proposes another time does so in a field of the answer: https://learn.microsoft.com/en-us/graph/outlook-calendar-meeting-proposals
 */
import { type CalendarSpan, type CalendarTime, type Invitation, type InvitationDoes, timeThere } from '@nexgile/agent-spec/invitations'
import { jsonIn, refusalIn } from '../asking.ts'
import { inAnswer, isText } from '../common.ts'
import type { FunctionParts } from '../index.ts'
import type { Written } from '../texts/mail.ts'
import type { Box, Mail } from './mail.ts'

interface When { dateTime?: string; timeZone?: string }
interface EventMail {
  meetingMessageType?: string | null
  isAllDay?: boolean | null
  startDateTime?: When | null
  endDateTime?: When | null
  location?: { displayName?: string | null } | null
  type?: string | null
  recurrence?: unknown
  proposedNewTime?: { start?: When | null; end?: When | null } | null
  subject?: string | null
  from?: Mail['from']
  /** Only when Graph gives it. */
  event?: { subject?: string | null; originalStartTimeZone?: string | null; start?: When | null; end?: When | null; isAllDay?: boolean | null; location?: { displayName?: string | null } | null } | null
}
/** https://learn.microsoft.com/en-us/graph/api/resources/eventmessage#properties. The list there has another spelling of one of them. */
const DOES: Readonly<Record<string, InvitationDoes>> = {
  meetingRequest: 'invites', meetingCancelled: 'cancels', meetingAccepted: 'accepts', meetingDeclined: 'declines', meetingTentativelyAccepted: 'maybe', meetingTenativelyAccepted: 'maybe',
}
const MB = 1024 * 1024
/** The event in the calendar: only there stand the title without "Accepted:" in front of it, and the time zone of whoever invites. https://learn.microsoft.com/en-us/graph/api/eventmessage-get */
const WITH_EVENT = 'microsoft.graph.eventMessage/event($select=subject,originalStartTimeZone,start,end,isAllDay,location)'

/** What a mail says as an invitation, or as the answer to one. Null: it is neither. */
export async function invitationOfMail({ ask, note, zone }: Pick<FunctionParts, 'ask' | 'note' | 'zone'>, box: Box, mail: Mail): Promise<Written['invitation']> {
  if (!/\.eventMessage/i.test(mail['@odata.type'] ?? '')) return null
  const read = async (query: Record<string, string>): Promise<EventMail> =>
    jsonIn(await ask({ method: 'GET', path: `${box.path}/messages/{mail}`, query }, { ...box.values, mail: inAnswer(mail.id, 'the number of the mail') }, { asFile: 40 * MB })) as unknown as EventMail
  let found: EventMail
  try {
    found = await read({ $expand: WITH_EVENT }).catch((error: unknown) => {
      // the event is gone, or this account sees no calendar. The mail says the rest itself
      if (refusalIn(error) === null) throw error
      return read({})
    })
  } catch (error) {
    if (refusalIn(error) === null) throw error
    note('This mail is an invitation or the answer to one, and Microsoft 365 did not give its day and its time.')
    return null
  }
  const of = invitationFrom(found)
  return of && { of, zone: (await zone?.()) ?? null }
}

function invitationFrom({ meetingMessageType, isAllDay, startDateTime, endDateTime, location, type, recurrence, proposedNewTime, subject, from, event }: EventMail): Invitation | null {
  const says = DOES[meetingMessageType ?? '']
  if (says === undefined) return null
  /** `2027-01-14T09:00:00.0000000`, by the clock of UTC, because nothing else is asked for. */
  const timeIn = (when: When | null | undefined, isDay: boolean): CalendarTime | null => {
    const [, day, time] = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d))?/.exec(when?.dateTime ?? '') ?? []
    if (day === undefined) return null
    return isDay || time === undefined ? { day, time: null, zone: '' } : timeThere({ day, time, zone: when?.timeZone ?? 'UTC' }, event?.originalStartTimeZone ?? '')
  }
  const span = (start: When | null | undefined, end: When | null | undefined, isDay: boolean): CalendarSpan | null => {
    const first = timeIn(start, isDay)
    return first && { start: first, end: timeIn(end, isDay) }
  }
  // the event can have been moved since this mail came, so what the mail says itself counts first
  const isOfMail = isText(startDateTime?.dateTime)
  const isDay = (isOfMail ? isAllDay : event?.isAllDay) === true
  const when = isOfMail ? span(startDateTime, endDateTime, isDay) : span(event?.start, event?.end, isDay)
  const other = span(proposedNewTime?.start, proposedNewTime?.end, false)
  const isAnswer = says === 'accepts' || says === 'declines' || says === 'maybe'
  if (when === null && !isAnswer) return null
  const by = from?.emailAddress
  return {
    does: other ? 'proposes' : says, when: other ?? when, before: other ? when : null, title: event?.subject ?? subject ?? '', where: location?.displayName ?? event?.location?.displayName ?? '', about: '', comment: '', to: null,
    who: isAnswer && isText(by?.address) ? { name: isText(by.name) && by.name !== by.address ? by.name : null, address: by.address } : null,
    // what a place in a series is called there is misspelt: https://learn.microsoft.com/en-us/graph/api/resources/eventmessagerequest#properties
    isRepeated: type === 'seriesMaster' || (recurrence !== null && recurrence !== undefined), isOneOfSeries: /^(?:occur+ence|exception)$/i.test(type ?? ''), isChanged: false,
  }
}
