/**
 * Google Calendar: https://developers.google.com/workspace/calendar/api/v3/reference
 *
 * It knows no key against repeats, but it takes the number of a new event from us, and never the same one twice.
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppFunction } from '../index.ts'
import { DAY, dateOf, dayAt, dayOf, MINUTE, minuteAt, minuteIn, momentAt, weekday, written, zoneIn } from '../clock.ts'
import { addressesIn, type Asks, got, sent, timeIn } from '../asking.ts'
import { isText } from '../common.ts'
import { listed } from './common.ts'
import { textOfPage } from '../texts/page.ts'

interface When { date?: string; dateTime?: string; timeZone?: string }
interface Guest { email: string; displayName?: string; responseStatus?: string; organizer?: boolean; self?: boolean; resource?: boolean; optional?: boolean }
interface Event {
  id: string
  etag?: string
  status?: string
  summary?: string
  description?: string
  location?: string
  htmlLink?: string
  hangoutLink?: string
  start?: When
  end?: When
  attendees?: Guest[]
  attendeesOmitted?: boolean
  organizer?: { email?: string }
  recurringEventId?: string
  recurrence?: string[]
  eventType?: string
  transparency?: string
}

const EVENTS = '/calendars/{calendar}/events'
const EVENT = `${EVENTS}/{event}`
const calendarOf = ({ calendar }: JsonObject): string => (isText(calendar) ? calendar.trim() : 'primary')
const ANSWERS: Readonly<Record<string, string>> = { accepted: 'yes', declined: 'no', tentative: 'maybe', needsAction: 'open' }

/** The clock of the calendar. It stands in every answer about its events, also when there are none. */
async function zoneOf(parts: Asks, calendar: string): Promise<string> {
  const { timeZone } = (await got(parts, EVENTS, { at: 'calendar', values: { calendar }, query: { maxResults: 1, fields: 'timeZone' } })) as { timeZone?: string }
  return timeZone ?? 'UTC'
}
/** An event of whole days has no times, so it begins at midnight by the clock of the calendar. */
const momentIn = (when: When | undefined, zone: string): number => (when?.date !== undefined ? momentAt(dayOf(when.date), 0, zone) : Date.parse(when?.dateTime ?? ''))

function shown(event: Event, zone: string): JsonObject {
  const isAllDay = event.start?.date !== undefined
  const at = (when: When | undefined): string | null => (when?.date !== undefined ? written(momentIn(when, zone), zone) : (when?.dateTime ?? null))
  const isCancelled = event.status === 'cancelled'
  const text = event.description ?? ''
  return {
    event: event.id, title: event.summary ?? '', from: at(event.start), until: at(event.end), isAllDay, where: event.location ?? null, text: /<[a-z!/]|&#?\w+;/i.test(text) ? textOfPage(text) : text,
    organizer: event.organizer?.email ?? null,
    guests: (event.attendees ?? []).map(({ email, displayName, responseStatus = 'needsAction', resource, optional }) => ({ mail: email, name: displayName ?? null, answer: ANSWERS[responseStatus] ?? 'open', isRoom: resource === true, isOptional: optional === true })),
    meeting: event.hangoutLink ?? null, link: event.htmlLink ?? null, series: event.recurringEventId ?? null, isRepeated: event.recurrence !== undefined || event.recurringEventId !== undefined, isCancelled,
    // a calendar that shows only when somebody is busy has no name for the event
    isPrivate: !isCancelled && event.summary === undefined && event.htmlLink === undefined, version: event.etag ?? null,
  }
}

// ── Free times ────────────────────────────────────────────────────────────────────────────────────────────────────────

const WORK_DAYS = [1, 2, 3, 4, 5]
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
/** https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query */
const MOST_CALENDARS = 50
const WHY: Readonly<Record<string, string>> = { notFound: 'there is no such calendar, or this account may not see it', groupTooBig: 'this group has too many people', tooManyCalendarsRequested: 'these are too many calendars at once', internalError: 'Google could not read it now' }

const findFreeTimes: AppFunction = async (parts) => {
  const { input } = parts
  const people = addressesIn(input.people)
  if (people.length === 0) throw new BadInput('Say for whom.')
  if (people.length > MOST_CALENDARS) throw new BadInput(`These are ${people.length} calendars, and Google looks at ${MOST_CALENDARS} at once.`)
  const [from, until] = [Math.max(timeIn(input.from, 'from'), 0), timeIn(input.until, 'until')]
  if (until <= from) throw new BadInput('"until" is not later than "from".')
  if (until - from > 90 * DAY) throw new BadInput('This is a longer time than Google looks at: take at most 90 days.')
  const length = Number(input.minutes) * MINUTE
  const zone = zoneIn(input.zone) ?? (await zoneOf(parts, 'primary'))
  const [opens, closes] = [minuteIn(input.dayFrom, 'dayFrom', 0), minuteIn(input.dayUntil, 'dayUntil', 24 * 60)]
  if (closes <= opens) throw new BadInput('"dayUntil" is not later than "dayFrom".')
  const days = Array.isArray(input.days) && input.days.length > 0 ? input.days.map((day) => DAYS.indexOf(String(day)) + 1) : WORK_DAYS

  const { value } = await sent(parts, 'POST', '/freeBusy', { at: 'calendar', body: { timeMin: written(from, 'UTC'), timeMax: written(until, 'UTC'), timeZone: 'UTC', calendarExpansionMax: MOST_CALENDARS, items: people.map((id) => ({ id })) } })
  const { calendars = {}, groups = {} } = value as unknown as Record<'calendars' | 'groups', Record<string, { errors?: Array<{ reason: string }>; busy?: Array<{ start: string; end: string }>; calendars?: string[] }>>
  // nobody is free only because nobody can see their calendar
  const isKnown = (mail: string): boolean => Object.keys({ ...calendars, ...groups }).some((id) => id.toLowerCase() === mail.toLowerCase())
  const wrong = [...Object.entries({ ...calendars, ...groups }).flatMap(([id, { errors = [] }]) => (errors.length > 0 ? [`${id}: ${WHY[errors[0]!.reason] ?? errors[0]!.reason}`] : [])), ...people.filter((mail) => !isKnown(mail)).map((mail) => `${mail}: Google says nothing about it`)]
  if (wrong.length > 0) throw new BadInput(`Nobody knows when everybody is free. ${wrong.slice(0, 5).join('; ')}.`)

  const busy = Object.values(calendars).flatMap(({ busy: spans = [] }) => spans.map(({ start, end }) => [Date.parse(start), Date.parse(end)] as const)).sort(([a], [b]) => a - b)
  const free: JsonObject[] = []
  const add = (start: number, end: number): void => {
    if (end - start >= length) free.push({ from: written(start, zone), until: written(end, zone), minutes: Math.floor((end - start) / MINUTE) })
  }
  for (const [start, end] of openTimes(from, until, zone, days, opens, closes)) {
    let at = start
    for (const [begins, ends] of busy) {
      if (begins >= end) break
      if (ends <= at) continue
      add(at, begins)
      at = Math.max(at, ends)
    }
    add(at, end)
    if (free.length > parts.limit) break
  }
  return { times: free }
}
/** The hours of each day in which a meeting can be, joined where one goes on into the next. */
function openTimes(from: number, until: number, zone: string, days: readonly number[], opens: number, closes: number): Array<[number, number]> {
  const open: Array<[number, number]> = []
  for (let day = dayAt(from, zone); day <= dayAt(until, zone); day++) {
    if (!days.includes(weekday(day))) continue
    const start = Math.max(from, momentAt(day, opens, zone))
    const end = Math.min(until, closes === 24 * 60 ? momentAt(day + 1, 0, zone) : momentAt(day, closes, zone))
    if (end <= start) continue
    if (open.at(-1)?.[1] === start) open.at(-1)![1] = end
    else open.push([start, end])
  }
  return open
}

// ── Finding and reading ───────────────────────────────────────────────────────────────────────────────────────────────

const findEvents: AppFunction = async (parts) => {
  const { input } = parts
  const [from, until] = [timeIn(input.from, 'from'), timeIn(input.until, 'until')]
  if (until <= from) throw new BadInput('"until" is not later than "from".')
  const { all, last } = await listed<Event>(parts, EVENTS, 'items', parts.limit + 1, {
    at: 'calendar', values: { calendar: calendarOf(input) }, query: { timeMin: written(from, 'UTC'), timeMax: written(until, 'UTC'), singleEvents: true, orderBy: 'startTime', q: isText(input.words) ? input.words.trim() : undefined }, page: 250,
  })
  const zone = String(last.timeZone ?? 'UTC')
  // where somebody works on a day is no event that anybody has
  return { events: all.filter(({ status, eventType }) => status !== 'cancelled' && eventType !== 'workingLocation').map((event) => shown(event, zone)) }
}

async function eventWith(parts: Asks, calendar: string, event: string): Promise<Event> {
  return (await got(parts, EVENT, { at: 'calendar', values: { calendar, event } })) as unknown as Event
}
const CANCELLED = 'This event was cancelled.'
const readEvent: AppFunction = async (parts) => {
  const calendar = calendarOf(parts.input)
  // Of one that is cancelled Google promises the number and no more. It is an answer all the same: whoever has cancelled it looks here whether it is so
  const event = await eventWith(parts, calendar, String(parts.input.event))
  return shown(event, event.start?.date === undefined ? 'UTC' : await zoneOf(parts, calendar))
}

// ── Writing ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a person wrote stays what they wrote: a calendar shows its text as HTML. */
const asText = (text: string): string => (/<[a-z!/]|&#?\w+;/i.test(text) ? text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r?\n/g, '<br>') : text)
/** https://developers.google.com/workspace/calendar/api/v3/reference/events */
const MOST_GUESTS = 200
const EVERY: Readonly<Record<string, string>> = { day: 'FREQ=DAILY', 'work-day': 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', week: 'FREQ=WEEKLY', 'two-weeks': 'FREQ=WEEKLY;INTERVAL=2', month: 'FREQ=MONTHLY', year: 'FREQ=YEARLY' }

/** From when until when. A day is written without a time, and the last one is the day after it is over. */
function times(from: number, until: number, isAllDay: boolean, zone: string): { start: When; end: When } {
  if (until <= from && !(isAllDay && dayAt(from, zone) === dayAt(until, zone))) throw new BadInput('The event would end before it begins.')
  if (!isAllDay) return { start: { dateTime: written(from, zone), timeZone: zone }, end: { dateTime: written(until, zone), timeZone: zone } }
  const [first, last] = [dayAt(from, zone), dayAt(until, zone)]
  const end = minuteAt(until, zone) === 0 && last > first ? last : last + 1
  return { start: { date: dateOf(first) }, end: { date: dateOf(end) } }
}

const SAYS = { sendUpdates: 'all' }
const AS_READ = { 'If-Match': '${run.version}' }
const makeEvent: AppFunction = async (parts) => {
  const { input, run } = parts
  const calendar = calendarOf(input)
  const guests = addressesIn(input.guests)
  if (guests.length > MOST_GUESTS) throw new BadInput(`An event has at most ${MOST_GUESTS} guests.`)
  const [from, until] = [timeIn(input.from, 'from'), timeIn(input.until, 'until')]
  const zone = zoneIn(input.zone) ?? (await zoneOf(parts, calendar))
  const isAllDay = input.isAllDay === true
  const every = isText(input.every) ? EVERY[input.every] : undefined
  if (every === undefined && isText(input.lastDay)) throw new BadInput('"lastDay" is for an event that is repeated. Say in "every" how often.')
  // a series of times ends at a moment, and one of days on a day
  const last = isText(input.lastDay) ? (isAllDay ? input.lastDay.replaceAll('-', '') : written(momentAt(dayOf(input.lastDay) + 1, 0, zone) - 1000, 'UTC').replace(/[-:]/g, '')) : null
  const id = run.uuid!.replaceAll('-', '')
  const body: JsonObject = {
    id, summary: String(input.title), ...(isText(input.text) && { description: asText(input.text) }), ...(isText(input.where) && { location: input.where }), ...(times(from, until, isAllDay, zone) as unknown as JsonObject),
    ...(guests.length > 0 && { attendees: guests.map((email) => ({ email })) }), ...(every !== undefined && { recurrence: [`RRULE:${every}${last === null ? '' : `;UNTIL=${last}`}`] }),
    ...(input.isMeeting === true && { conferenceData: { createRequest: { requestId: id, conferenceSolutionKey: { type: 'hangoutsMeet' } } } }),
  }
  const { status, value } = await sent(parts, 'POST', EVENTS, { at: 'calendar', values: { calendar }, query: { ...SAYS, conferenceDataVersion: 1 }, body, how: { mayRepeat: true, takes: [409] } })
  // its number is taken: the try before this one has made it
  let event = status === 409 ? await eventWith(parts, calendar, id) : (value as unknown as Event)
  if (event.status === 'cancelled') throw new BadInput('This event was made, and somebody has cancelled it since.')
  if (input.isMeeting === true && event.hangoutLink === undefined) event = await eventWith(parts, calendar, id)
  if (input.isMeeting === true && event.hangoutLink === undefined) parts.note('The event is there. Google still makes the link for the meeting: read the event again in a moment.')
  return shown(event, zone)
}

/** Nobody can see whether a change that got no answer was made, so it is compared with what stands there. */
const changeEvent: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const calendar = calendarOf(input)
  const [add, away] = [addressesIn(input.addGuests), addressesIn(input.removeGuests)]
  if (['title', 'text', 'where', 'from', 'until'].every((name) => input[name] === undefined || input[name] === null) && add.length + away.length === 0) throw new BadInput('Say what to change.')
  if (known === null) await writeDown({ begun: true })
  for (let tries = 1; ; tries++) {
    const before = await eventWith(parts, calendar, String(input.event))
    if (before.status === 'cancelled') throw new BadInput(CANCELLED)
    if (before.attendeesOmitted === true) throw new BadInput('Google does not show all guests of this event, so they cannot be changed here.')
    const zone = before.start?.timeZone ?? (await zoneOf(parts, calendar))
    const body = changesOf(before, input, add, away, zone)
    if (Object.keys(body).length === 0) return shown(before, zone)
    // the version that the agent has read, or else the one of just now: the list of guests goes back whole
    const isOurs = !parts.run.version && before.etag !== undefined
    const { status, value } = await parts.ask({ method: 'PATCH', at: 'calendar', path: EVENT, query: SAYS, body: '${input.body}', headers: AS_READ }, { calendar, event: input.event!, body }, isOurs ? { ifVersion: before.etag!, ...(tries < 3 && { takes: [412] }) } : {})
    if (status !== 412) return shown(value as unknown as Event, zone)
  }
}
function changesOf(event: Event, input: JsonObject, add: readonly string[], away: readonly string[], zone: string): JsonObject {
  const body: JsonObject = {}
  if (typeof input.title === 'string' && input.title !== (event.summary ?? '')) body.summary = input.title
  if (typeof input.where === 'string' && input.where !== (event.location ?? '')) body.location = input.where
  if (typeof input.text === 'string' && asText(input.text) !== (event.description ?? '')) body.description = asText(input.text)
  if (isText(input.from) || isText(input.until)) {
    const [begins, ends] = [momentIn(event.start, zone), momentIn(event.end, zone)]
    const from = isText(input.from) ? timeIn(input.from, 'from') : begins
    // one that only begins at another time stays as long as it was
    const until = isText(input.until) ? timeIn(input.until, 'until') : from + (ends - begins)
    if (from !== begins || until !== ends) Object.assign(body, times(from, until, event.start?.date !== undefined, zone))
  }
  const same = (mail: string) => (guest: Guest): boolean => guest.email.toLowerCase() === mail.toLowerCase()
  const there = event.attendees ?? []
  const guests = [...there.filter((guest) => !away.some((mail) => same(mail)(guest))), ...add.filter((mail) => !there.some(same(mail))).map((email) => ({ email }))]
  if (guests.length > MOST_GUESTS) throw new BadInput(`An event has at most ${MOST_GUESTS} guests.`)
  if (guests.length !== there.length || add.some((mail) => !there.some(same(mail)))) body.attendees = guests as unknown as Json
  return body
}

const cancelEvent: AppFunction = async (parts) => {
  const { input, known, writeDown, ask } = parts
  const where = { calendar: calendarOf(input), event: input.event! }
  if (known === null) await writeDown({ begun: true })
  else {
    // cancelled by the try before this one, and then it has another version
    const { status, value } = await ask({ method: 'GET', at: 'calendar', path: EVENT }, where, { takes: [404, 410] })
    if (status >= 400 || (value as unknown as Event).status === 'cancelled') return {}
  }
  const { status } = await ask({ method: 'DELETE', at: 'calendar', path: EVENT, query: SAYS, headers: AS_READ }, where, { mayRepeat: true, takes: [410] })
  if (status === 410) parts.note('This event was cancelled before.')
  return {}
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-free-times': findFreeTimes, 'find-events': findEvents, 'read-event': readEvent, 'make-event': makeEvent, 'change-event': changeEvent, 'cancel-event': cancelEvent,
}
