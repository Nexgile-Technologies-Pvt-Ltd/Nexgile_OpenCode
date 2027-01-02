/**
 * The calendar of Outlook: https://learn.microsoft.com/en-us/graph/api/resources/calendar-overview
 *
 * Graph gives every time by the clock of UTC, because nothing else is asked for. It takes our number of an event (`transactionId`) and does not make a
 * second one for it. What it does with the number a while later nobody has written down, so a second try looks for the event first.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { placeOf, windowsOf } from '@nexgile/agent-spec/invitations'
import { BadInput, ChangedThere } from '../../calls/fill.ts'
import { asText } from '../../calls/html.ts'
import type { Json, JsonObject } from '../../json.ts'
import { addressesIn, type Asks, each, got, instant, sent, timeIn } from '../asking.ts'
import { type Appointment, type AppointmentParts, appointmentTimes, DAYS_OF_SERIES, datesOf, lookAround, lookedAt, mayBeShared, MOST_DATES, MOST_ENTRIES, MOST_LOOKED_AT as MOST_OTHERS, movedDates, type Span, withAdded } from '../appointments.ts'
import { asPage, askedTimes, freeTimes, movedSpan, mustKeepDay, mustKnow, newSpan } from '../calendars.ts'
import { DAY, dateOf, dayAt, dayOf, MINUTE, minuteAt, momentAt, weekday, written } from '../clock.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { boxOf, listed } from './common.ts'

interface When { dateTime: string; timeZone: string }
interface Address { name?: string; address?: string }
interface Attendee { type?: string; status?: { response?: string }; emailAddress?: Address }
interface Place { displayName?: string; locationEmailAddress?: string; locationType?: string }
interface Event {
  '@odata.etag'?: string
  id: string
  subject?: string | null
  body?: { contentType?: string; content?: string }
  start?: When
  end?: When
  originalStartTimeZone?: string
  isAllDay?: boolean
  isCancelled?: boolean
  isOrganizer?: boolean
  isOnlineMeeting?: boolean
  onlineMeeting?: { joinUrl?: string } | null
  sensitivity?: string
  showAs?: string
  responseStatus?: { response?: string } | null
  location?: Place
  locations?: Place[]
  attendees?: Attendee[]
  organizer?: { emailAddress?: Address }
  seriesMasterId?: string | null
  type?: string
  webLink?: string
  transactionId?: string | null
}
type Box = ReturnType<typeof boxOf>

const SHOWN = 'id,subject,body,start,end,originalStartTimeZone,isAllDay,isCancelled,isOrganizer,isOnlineMeeting,onlineMeeting,sensitivity,location,locations,attendees,organizer,seriesMasterId,type,webLink,transactionId'
const ANSWERS: Readonly<Record<string, string>> = { accepted: 'yes', organizer: 'yes', declined: 'no', tentativelyAccepted: 'maybe' }

/** `2027-03-30T08:00:00.0000000`, by the clock of UTC. */
const momentIn = (when: When | undefined): number => Date.parse(`${(when?.dateTime ?? '').slice(0, 19)}Z`)
const zoneOf = (event: Event): string => placeOf(event.originalStartTimeZone) ?? 'UTC'
const sameMail = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase()

/** Teams writes how to join below the text, behind a long line: https://learn.microsoft.com/en-us/graph/outlook-calendar-online-meetings */
const BEHIND = /(?<![^\S\n])\n?[^\S\n]*_{40,}[\s\S]*$/
const textOf = ({ body, isOnlineMeeting }: Event): string => {
  const text = body?.contentType?.toLowerCase() === 'html' ? asText(body.content ?? '') : (body?.content ?? '')
  return (isOnlineMeeting ? text.replace(BEHIND, '') : text).trim()
}

function shown(event: Event): JsonObject {
  const zone = zoneOf(event)
  const isAllDay = event.isAllDay === true
  // whole days begin and end at midnight, wherever somebody looks at them
  const at = (when: When | undefined): string => written(isAllDay ? momentAt(dayOf((when?.dateTime ?? '').slice(0, 10)), 0, zone) : momentIn(when), zone)
  const places = (event.locations ?? (event.location ? [event.location] : [])).flatMap(({ displayName }) => (isText(displayName) ? [displayName] : []))
  return {
    event: event.id, title: event.subject ?? '', from: at(event.start), until: at(event.end), isAllDay, where: places.length > 0 ? places.join('; ') : null, text: textOf(event),
    organizer: event.organizer?.emailAddress?.address ?? null,
    guests: (event.attendees ?? []).flatMap(({ type, status, emailAddress }) => (isText(emailAddress?.address) ? [{ mail: emailAddress.address, name: emailAddress.name ?? null, answer: ANSWERS[status?.response ?? ''] ?? 'open', isRoom: type === 'resource', isOptional: type === 'optional' }] : [])),
    meeting: event.onlineMeeting?.joinUrl ?? null, link: event.webLink ?? null, series: event.seriesMasterId ?? null, isRepeated: event.type !== undefined && event.type !== 'singleInstance',
    isCancelled: event.isCancelled === true, isPrivate: event.sensitivity === 'private' || event.sensitivity === 'confidential', version: event['@odata.etag'] ?? null,
  }
}

// ── Free times ──────────────────────────────────────────────────────────────────────────────────────

/** "up to 20 entities at once" and "less than 62 days": https://learn.microsoft.com/en-us/graph/outlook-get-free-busy-schedule#limits-and-error-conditions */
const [MOST_AT_ONCE, MOST_DAYS] = [20, 60]
const MOST_CALENDARS = 100
const SLOT = 30
interface Schedule { scheduleId: string; availabilityView?: string; scheduleItems?: Array<{ status: string; start: When; end: When }>; error?: { responseCode?: string; message?: string } }
/** Somebody who works in another place is there. */
const IS_FREE = ['free', 'workingElsewhere']

const groupsOf = <One>(all: readonly One[]): One[][] => Array.from({ length: Math.ceil(all.length / MOST_AT_ONCE) }, (_, n) => all.slice(n * MOST_AT_ONCE, (n + 1) * MOST_AT_ONCE))
/** Somebody who shows nothing to others has an entry without a word about it. */
const isSeen = ({ error, availabilityView, scheduleItems = [] }: Schedule): boolean => error === undefined && (isText(availabilityView) || scheduleItems.length > 0)

const findFreeTimes: AppFunction = async (parts) => {
  const asked = await askedTimes(parts.input, async () => 'UTC', { calendars: MOST_CALENDARS, who: 'this search' })
  const { people, from, until } = asked
  // a person sees more in their own name than in that of a shared mailbox, and a program has no name of its own
  const box = parts.isProgram ? boxOf(parts.input) : boxOf({})
  const spans = Array.from({ length: Math.ceil((until - from) / (MOST_DAYS * DAY)) }, (_, n) => [from + n * MOST_DAYS * DAY, Math.min(until, from + (n + 1) * MOST_DAYS * DAY)] as const)
  const groups = groupsOf(people)
  const answers = await each(spans.flatMap((span) => groups.map((group) => [span, group] as const)), async ([[begins, ends], group]) => {
    const time = (at: number): JsonObject => ({ dateTime: instant(at).slice(0, 19), timeZone: 'UTC' })
    const { value } = await sent(parts, 'POST', `${box.path}/calendar/getSchedule`, { values: box.values, body: { schedules: group, startTime: time(begins), endTime: time(ends), availabilityViewInterval: SLOT } })
    const { value: all } = value as unknown as { value: Schedule[] }
    return group.map((mail) => ({ mail, begins, ends, one: all.find(({ scheduleId }) => sameMail(scheduleId, mail)) }))
  }, 2)
  const all = answers.flat()
  const isKnown = ({ one }: (typeof all)[number]): boolean => one !== undefined && isSeen(one)
  mustKnow([...new Set(all.filter((entry) => !isKnown(entry)).map(({ mail, one }) => `${mail}: ${one?.error?.message ?? 'this account may not see when they are busy'}`))])
  return { times: freeTimes(asked, all.flatMap(({ one, begins, ends }) => busyIn(one!, begins, ends)), parts.limit) }
}
function busyIn({ scheduleItems, availabilityView = '' }: Schedule, from: number, until: number): Array<readonly [number, number]> {
  if (scheduleItems !== undefined) {
    return scheduleItems.filter(({ status }) => !IS_FREE.includes(status)).map(({ start, end }) => {
      const span = [momentIn(start), momentIn(end)] as const
      if (span.some(Number.isNaN)) throw new TypeError('This is no time.')
      return span
    })
  }
  // one digit for each half hour, for somebody who shows no more than that: "0= free or working elswhere"
  return [...availabilityView].flatMap((digit, index) => (digit === '0' ? [] : [[from + index * SLOT * MINUTE, Math.min(until, from + (index + 1) * SLOT * MINUTE)] as const]))
}

// ── Finding and reading ──────────────────────────────────────────────────────────────────────────────

/** "The specified view range exceeds the maximum range of 1825 days." */
const MOST_VIEW = 1825
const MOST_LOOKED_AT = 5_000

const findEvents: AppFunction = async (parts) => {
  const { input } = parts
  const [from, until] = [timeIn(input.from, 'from'), timeIn(input.until, 'until')]
  if (until <= from) throw new BadInput('"until" is not later than "from".')
  if (until - from > MOST_VIEW * DAY) throw new BadInput('This is a longer time than Outlook looks at: take at most five years.')
  const box = boxOf(input)
  const words = isText(input.words) ? input.words.toLowerCase().split(/\s+/).filter((word) => word !== '') : []
  // this list of Outlook knows no search
  const holds = (event: Event): boolean => {
    const people = [event.organizer?.emailAddress, ...(event.attendees ?? []).map(({ emailAddress }) => emailAddress)].flatMap((one) => [one?.name, one?.address])
    const text = [event.subject, textOf(event), ...(event.locations ?? []).map(({ displayName }) => displayName), ...people].join('\n').toLowerCase()
    return words.every((word) => text.includes(word))
  }
  let seen = 0
  const { all, more } = await listed<Event>(parts, `${box.path}/calendarView`, parts.limit + 1, { values: box.values, query: { startDateTime: instant(from), endDateTime: instant(until), $select: SHOWN, $orderby: 'start/dateTime' }, page: words.length > 0 ? 200 : 100, isSome: words.length > 0, asFile: MOST_PAGE, stop: () => seen >= MOST_LOOKED_AT }, (events) => {
    seen += events.length
    return events.filter((event) => event.isCancelled !== true && holds(event))
  })
  if (more && seen >= MOST_LOOKED_AT && all.length <= parts.limit) parts.note(`These are out of the first ${MOST_LOOKED_AT.toLocaleString('en')} events of this time. Look at a shorter time to see the others.`)
  return { events: all.map(shown) }
}
/** With their texts, a list of events can be longer than other answers. */
const MOST_PAGE = 40 * 1024 * 1024

const eventWith = async (parts: Asks, box: Box, event: Json): Promise<Event> => (await got(parts, `${box.path}/events/{event}`, { values: { ...box.values, event }, query: { $select: SHOWN } })) as unknown as Event
const readEvent: AppFunction = async (parts) => shown(await eventWith(parts, boxOf(parts.input), parts.input.event!))

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────────

/** Outlook takes 500, and an agent that invites more than this has made a mistake. */
const MOST_GUESTS = 200
const WORK_WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']
const WEEK = [...WORK_WEEK, 'saturday', 'sunday']

/** The first and the last moment, by a clock that Exchange knows. A day is written from midnight to midnight, and the last one is the day after it is over. */
function times(from: number, until: number, isAllDay: boolean, zone: string, isSeries = false): { start: When; end: When } {
  if (until <= from && !(isAllDay && dayAt(from, zone) === dayAt(until, zone))) throw new BadInput('The event would end before it begins.')
  const name = windowsOf(zone, from)
  if (isAllDay) {
    const [first, last] = [dayAt(from, zone), dayAt(until, zone)]
    const end = minuteAt(until, zone) === 0 && last > first ? last : last + 1
    const midnight = (day: number): When => ({ dateTime: `${dateOf(day)}T00:00:00`, timeZone: name ?? 'UTC' })
    return { start: midnight(first), end: midnight(end) }
  }
  if (isSeries && name === null) throw new BadInput(`Outlook knows no clock like that of "${zone}", so a series there would move by an hour. Write another time zone.`)
  const local = (at: number): When => ({ dateTime: written(at, zone).slice(0, 19), timeZone: name! })
  // in the hour that comes twice in autumn, the time on the clock does not say which one is meant
  const isPlain = (at: number): boolean => name !== null && momentAt(dayAt(at, zone), minuteAt(at, zone), zone) === at
  const exact = (at: number): When => ({ dateTime: instant(at).slice(0, 19), timeZone: 'UTC' })
  return isSeries || (isPlain(from) && isPlain(until)) ? { start: local(from), end: local(until) } : { start: exact(from), end: exact(until) }
}

/** Again every …, as Outlook says it: https://learn.microsoft.com/en-us/graph/outlook-schedule-recurring-events */
function recurrence(every: string, from: number, zone: string, lastDay: string | null): JsonObject {
  const day = dayAt(from, zone)
  const date = dateOf(day)
  const [, month, dayOfMonth] = date.split('-').map(Number) as [number, number, number]
  const weekly = (interval: number, daysOfWeek: string[]): JsonObject => ({ type: 'weekly', interval, daysOfWeek, firstDayOfWeek: 'monday' })
  const today = [WEEK[weekday(day) - 1]!]
  const patterns: Readonly<Record<string, JsonObject>> = {
    day: { type: 'daily', interval: 1 }, 'work-day': weekly(1, WORK_WEEK), week: weekly(1, today), 'two-weeks': weekly(2, today),
    month: { type: 'absoluteMonthly', interval: 1, dayOfMonth }, year: { type: 'absoluteYearly', interval: 1, dayOfMonth, month },
  }
  if (lastDay !== null && dayOf(lastDay) < day) throw new BadInput('"lastDay" is before the first event.')
  return { pattern: patterns[every]!, range: { startDate: date, recurrenceTimeZone: windowsOf(zone, from)!, ...(lastDay === null ? { type: 'noEnd' } : { type: 'endDate', endDate: lastDay }) } }
}

const attendee = (address: string, type: 'required' | 'resource'): JsonObject => ({ type, emailAddress: { address } })
/** The place that everybody reads, and the room that Outlook books. */
const placeWith = (where: Json | undefined, rooms: readonly string[]): JsonObject | null =>
  isText(where) || rooms.length > 0 ? { displayName: isText(where) ? where : rooms.join('; '), ...(rooms.length === 1 && { locationEmailAddress: rooms[0]!, locationType: 'conferenceRoom' }) } : null
const ROOM_SAYS = 'A room says by itself whether it is free. Read the event again in a moment to see its answer.'

function zoneFor(input: JsonObject): string {
  if (!isText(input.zone)) return 'UTC'
  const zone = placeOf(input.zone)
  if (zone === null) throw new BadInput(`"${startOf(input.zone, 60)}" is no time zone. Write one such as "Europe/Berlin".`)
  return zone
}

const makeEvent: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const box = boxOf(input)
  const [guests, rooms] = [addressesIn(input.guests), addressesIn(input.rooms)]
  if (guests.length + rooms.length > MOST_GUESTS) throw new BadInput(`An event has at most ${MOST_GUESTS} guests.`)
  const [from, until] = newSpan(input)
  const isAllDay = input.isAllDay === true
  const every = isText(input.every) ? input.every : null
  if (every === null && isText(input.lastDay)) throw new BadInput('"lastDay" is for an event that is repeated. Say in "every" how often.')
  if ((every !== null || isAllDay) && !isText(input.zone)) throw new BadInput(`Say in "zone" by whose clock ${every === null ? 'these days begin' : 'the series goes'}, such as "Europe/Berlin".`)
  const zone = zoneFor(input)
  const place = placeWith(input.where, rooms)
  const body: JsonObject = {
    subject: String(input.title), ...(times(from, until, isAllDay, zone, every !== null) as unknown as JsonObject), transactionId: run.uuid!, ...(isAllDay && { isAllDay }),
    ...(isText(input.text) && { body: { contentType: 'html', content: asPage(input.text) } }), ...(place !== null && { location: place }),
    ...(guests.length + rooms.length > 0 && { attendees: [...guests.filter((mail) => !rooms.some((room) => sameMail(room, mail))).map((mail) => attendee(mail, 'required')), ...rooms.map((mail) => attendee(mail, 'resource'))] }),
    ...(every !== null && { recurrence: recurrence(every, from, zone, isText(input.lastDay) ? input.lastDay : null) }), ...(input.isMeeting === true && { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' }),
  }
  let event = known === null ? null : await madeBefore(parts, box)
  if (event === null) {
    await writeDown({ begun: true })
    const { status, value } = await sent(parts, 'POST', `${box.path}/events`, { values: box.values, body, how: { mayRepeat: true, takes: [409] } })
    event = status === 409 ? await madeBefore(parts, box) : (value as unknown as Event)
    if (event === null) throw new BadInput('Outlook says that this event is there already, and does not show it. Somebody may have deleted it.')
  }
  if (rooms.length > 0) parts.note(ROOM_SAYS)
  if (input.isMeeting !== true || event.onlineMeeting?.joinUrl !== undefined) return shown(event)
  event = await eventWith(parts, box, event.id)
  if (event.onlineMeeting?.joinUrl === undefined) parts.note('The event is there. Teams still makes the link for the meeting: read the event again in a moment.')
  return shown(event)
}
/** The event that the try before this one has made. */
async function madeBefore(parts: Pick<FunctionParts, 'ask' | 'run'>, box: Box): Promise<Event | null> {
  const { all } = await listed<Event>(parts, `${box.path}/events`, 1, { values: box.values, query: { $select: SHOWN, $orderby: 'createdDateTime desc' }, page: 50, isSome: true, asFile: MOST_PAGE, stop: (pages) => pages === 4 }, (events) => events.filter(({ transactionId }) => transactionId === parts.run.uuid))
  return all[0] ?? null
}

function mustBeOwn(event: Event, doing: string): void {
  if (event.isOrganizer === false) throw new BadInput(`Only whoever invites can ${doing} this event: ${event.organizer?.emailAddress?.address ?? 'somebody else'}.`)
}
/** What an agent has read may be old. After a try without an answer the newer version can be its own, so then only what is still to be changed is held against it. */
function mustBeAsRead({ run }: Pick<FunctionParts, 'run'>, event: Event): void {
  if (isText(run.version) && event['@odata.etag'] !== run.version) throw new ChangedThere()
}

/** Nobody can see whether a change that got no answer was made, so it is compared with what stands there. */
const changeEvent: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = boxOf(input)
  const [add, away] = [addressesIn(input.addGuests), addressesIn(input.removeGuests)]
  const rooms = Array.isArray(input.rooms) ? addressesIn(input.rooms) : null
  if (['title', 'text', 'where', 'from', 'until'].every((name) => input[name] === undefined || input[name] === null) && add.length + away.length === 0 && rooms === null) throw new BadInput('Say what to change.')
  if (known === null) await writeDown({ begun: true })
  for (let tries = 1; ; tries++) {
    const before = await eventWith(parts, box, input.event!)
    if (before.isCancelled === true) throw new BadInput('This event was cancelled.')
    mustBeOwn(before, 'change')
    if (known === null) mustBeAsRead(parts, before)
    const body = changesOf(before, input, { add, away, rooms })
    if (Object.keys(body).length === 0) return shown(before)
    mustBeAsRead(parts, before)
    const version = before['@odata.etag']
    const { status, value } = await sent(parts, 'PATCH', `${box.path}/events/{event}`, { values: { ...box.values, event: inAnswer(before.id, 'the number of the event') }, query: { $select: SHOWN }, body, how: { ...(version !== undefined && { ifVersion: version }), ...(tries < 3 && { takes: [412] }) } })
    if (status === 412) continue
    if (body.attendees !== undefined && rooms !== null && rooms.length > 0) parts.note(ROOM_SAYS)
    return shown(value as unknown as Event)
  }
}
function changesOf(event: Event, input: JsonObject, { add, away, rooms }: { add: readonly string[]; away: readonly string[]; rooms: readonly string[] | null }): JsonObject {
  const body: JsonObject = {}
  if (typeof input.title === 'string' && input.title !== (event.subject ?? '')) body.subject = input.title
  if (typeof input.text === 'string' && input.text.trim() !== textOf(event)) body.body = { contentType: 'html', content: withMeeting(event, asPage(input.text)) }
  const zone = zoneOf(event)
  if (isText(input.from) || isText(input.until)) {
    const { from: begins, until: ends } = shown(event) as { from: string; until: string }
    const [first, last] = [Date.parse(begins), Date.parse(ends)]
    const [from, until] = movedSpan(input, [first, last])
    const isSeries = event.type === 'seriesMaster'
    if (isSeries) {
      mustKeepDay(first, from, zone)
      if (placeOf(event.originalStartTimeZone) === null) throw new BadInput('This series goes by a clock that somebody has made in Outlook, so its hours can only be changed there.')
    }
    if (from !== first || until !== last) Object.assign(body, times(from, until, event.isAllDay === true, zone, isSeries))
  }
  const there = event.attendees ?? []
  const isAt = (mail: string) => ({ emailAddress }: Attendee): boolean => sameMail(emailAddress?.address, mail)
  const stays = there.filter((one) => !away.some((mail) => isAt(mail)(one)) && (rooms === null || one.type !== 'resource' || rooms.some((mail) => isAt(mail)(one))))
  const come = [...add.filter((mail) => !there.some(isAt(mail))).map((mail) => attendee(mail, 'required')), ...(rooms ?? []).filter((mail) => !there.some(isAt(mail))).map((mail) => attendee(mail, 'resource'))]
  if (stays.length + come.length > MOST_GUESTS) throw new BadInput(`An event has at most ${MOST_GUESTS} guests.`)
  if (stays.length !== there.length || come.length > 0) body.attendees = [...stays.map(({ type = 'required', emailAddress }) => ({ type, emailAddress })), ...come] as unknown as Json
  // another room is another place too, unless the package says a place of its own
  const place = typeof input.where === 'string' ? (placeWith(input.where, rooms ?? []) ?? { displayName: '' }) : rooms !== null && body.attendees !== undefined ? (placeWith(undefined, rooms) ?? { displayName: '' }) : null
  if (place !== null && place.displayName !== (event.location?.displayName ?? '')) body.location = place
  return body
}
/** "Inadvertently removing the meeting blob from the body would disable meeting online": https://learn.microsoft.com/en-us/graph/api/event-update#notes-for-updating-specific-properties */
function withMeeting({ body, isOnlineMeeting }: Event, text: string): string {
  const old = body?.content ?? ''
  if (isOnlineMeeting !== true || body?.contentType?.toLowerCase() !== 'html') return text
  const line = old.search(/_{40,}/)
  if (line === -1) return text
  const begins = old.lastIndexOf('<div', line)
  return `${text}<br>${old.slice(begins === -1 ? line : begins).replace(/<\/body>[\s\S]*$/i, '')}`
}

const cancelEvent: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = boxOf(input)
  const at = { values: { ...box.values, event: input.event! } }
  if (known === null) await writeDown({ begun: true })
  const { status, value } = await sent(parts, 'GET', `${box.path}/events/{event}`, { ...at, query: { $select: SHOWN }, how: known === null ? {} : { takes: [404] } })
  const event = value as unknown as Event
  // the try before this one has done it
  if (status === 404) return {}
  if (event.isCancelled === true) {
    if (known === null) parts.note('This event was cancelled before.')
    return {}
  }
  mustBeOwn(event, 'cancel')
  mustBeAsRead(parts, event)
  // where nobody was invited there is nobody to tell, and "cancel" is only for a meeting
  const asked = (event.attendees ?? []).length === 0 ? await sent(parts, 'DELETE', `${box.path}/events/{event}`, { ...at, how: { mayRepeat: true, takes: [404] } }) : await sent(parts, 'POST', `${box.path}/events/{event}/cancel`, { ...at, body: isText(input.message) ? { comment: input.message } : {}, how: { takes: [404] } })
  if (asked.status === 404) parts.note('This event was not there any more.')
  return {}
}

// ── Rooms and people ─────────────────────────────────────────────────────────────────────────────────

interface Room { id: string; displayName?: string; emailAddress?: string; capacity?: number | null; building?: string | null; floorNumber?: number | null; floorLabel?: string | null; address?: { city?: string } | null; isWheelChairAccessible?: boolean; tags?: string[]; audioDeviceName?: string | null; videoDeviceName?: string | null; displayDeviceName?: string | null; nickname?: string | null; label?: string | null }
const orNull = (text: Json | undefined): string | null => (isText(text) ? text : null)

const findRooms: AppFunction = async (parts) => {
  const { input } = parts
  const words = isText(input.words) ? input.words.toLowerCase().split(/\s+/).filter((word) => word !== '') : []
  const seats = typeof input.seats === 'number' ? input.seats : 0
  const { all } = await listed<Room>(parts, '/places/microsoft.graph.room', parts.limit + 1, { isSome: true }, (rooms) => rooms.filter((room) => {
    const text = [room.displayName, room.nickname, room.label, room.emailAddress, room.building, room.address?.city, ...(room.tags ?? [])].join('\n').toLowerCase()
    return isText(room.emailAddress) && (room.capacity ?? 0) >= seats && words.every((word) => text.includes(word))
  }))
  return {
    rooms: all.map((room) => ({
      room: room.emailAddress!, name: room.displayName ?? room.emailAddress!, seats: room.capacity ?? null, building: orNull(room.building), floor: orNull(room.floorLabel) ?? (typeof room.floorNumber === 'number' ? String(room.floorNumber) : null), city: orNull(room.address?.city),
      isAccessible: room.isWheelChairAccessible === true, equipment: [room.audioDeviceName, room.videoDeviceName, room.displayDeviceName].filter(isText), marks: room.tags ?? [],
    })),
  }
}

interface User { id: string; displayName?: string | null; mail?: string | null; userPrincipalName?: string }
const findPeople: AppFunction = async (parts) => {
  // a quotation mark would end the word, and with "&" this search fails: https://learn.microsoft.com/en-us/graph/known-issues
  const words = String(parts.input.words).replace(/["\\&]+/g, ' ').trim()
  if (words === '') throw new BadInput('Say whom to look for.')
  // the search in the directory is one of the "advanced queries": https://learn.microsoft.com/en-us/graph/aad-advanced-queries
  const { all } = await listed<User>(parts, '/users', parts.limit + 1, {
    headers: { ConsistencyLevel: 'eventual' }, query: { $search: `"displayName:${words}" OR "mail:${words}"`, $select: 'id,displayName,mail,userPrincipalName', $orderby: 'displayName', $count: true },
  })
  return { people: all.map(({ id, displayName, mail, userPrincipalName }) => ({ person: id, name: displayName ?? userPrincipalName ?? '', mail: mail ?? null })) }
}

// ── Whether its time is free ─────────────────────────────────────────────────────────────────────────────────

/** Only the times. */
const TIMES_ONLY = { $select: 'id,start,end,showAs,isCancelled,responseStatus,seriesMasterId,transactionId' }
const spanOf = ({ start, end }: Event): Span => [momentIn(start), momentIn(end)]

/** When somebody is busy in the calendar into which it goes. Null: several may stand there at the same time. */
async function busyThere(parts: AppointmentParts, box: Box, mailbox: string | null, [from, until]: Span, isOwn: (event: Event) => boolean): Promise<Span[] | null> {
  if (mayBeShared(parts, mailbox, mailbox === null)) return null
  const { all } = await listed<Event>(parts, `${box.path}/calendarView`, MOST_ENTRIES, { values: box.values, query: { startDateTime: instant(from), endDateTime: instant(until), ...TIMES_ONLY, $orderby: 'start/dateTime' } })
  return all.filter((event) => event.isCancelled !== true && event.responseStatus?.response !== 'declined' && !IS_FREE.includes(event.showAs ?? '') && !isOwn(event)).map(spanOf)
}
/** No is an answer here: an account of a person for themselves has no colleagues, and nobody knows when a customer is busy. */
const NOT_SEEN = [400, 403, 404, 501]
async function busyOthers(parts: AppointmentParts, people: ReadonlyArray<{ of: string; kind: 'guest' | 'room' }>, [from, until]: Span): Promise<Array<{ of: string; kind: 'guest' | 'room'; busy: Span[] }>> {
  // as in `find-free-times`: a person sees more in their own name
  const box = parts.isProgram ? boxOf(parts.input) : boxOf({})
  const time = (at: number): JsonObject => ({ dateTime: instant(at).slice(0, 19), timeZone: 'UTC' })
  const found = await each(groupsOf(people), async (group) => {
    const { status, value } = await sent(parts, 'POST', `${box.path}/calendar/getSchedule`, {
      values: box.values, body: { schedules: group.map(({ of }) => of), startTime: time(from), endTime: time(until), availabilityViewInterval: SLOT }, how: { takes: NOT_SEEN },
    })
    if (NOT_SEEN.includes(status)) return []
    const { value: all } = value as unknown as { value: Schedule[] }
    return group.flatMap((one) => {
      const there = all.find(({ scheduleId }) => sameMail(scheduleId, one.of))
      return there === undefined || !isSeen(there) ? [] : [{ ...one, busy: busyIn(there, from, until) }]
    })
  }, 2)
  return found.flat()
}

const mailboxOf = ({ mailbox }: JsonObject): string | null => (isText(mailbox) ? mailbox.trim() : null)
const guestsAndRooms = (guests: readonly string[], rooms: readonly string[]): Array<{ of: string; kind: 'guest' | 'room' }> => [
  ...guests.filter((mail) => !rooms.some((room) => sameMail(room, mail))).map((of) => ({ of, kind: 'guest' as const })), ...rooms.map((of) => ({ of, kind: 'room' as const })),
]

const newTime: Appointment = async (parts) => {
  const { input, run } = parts
  // a note for a whole day stands beside what happens on that day
  if (input.isAllDay === true) return null
  const [from, until] = newSpan(input)
  if (until <= from) return null
  const box = boxOf(input)
  const zone = zoneFor(input)
  const dates = datesOf([from, until], { every: isText(input.every) ? input.every : null, lastDay: isText(input.lastDay) ? input.lastDay : null, zone })
  const looked = lookAround(dates, zone)
  // the try before this one may have made it
  const isOwn = (event: Event): boolean => isText(run.uuid) && event.transactionId === run.uuid
  const rooms = addressesIn(input.rooms)
  return appointmentTimes(parts, {
    dates, zone, looked, calendar: mailboxOf(input), busy: await busyThere(parts, box, mailboxOf(input), looked, isOwn), invited: [...addressesIn(input.guests), ...rooms], others: await busyOthers(parts, guestsAndRooms(lookedAt(input, 'guests'), rooms), looked),
  })
}

const movedTime: Appointment = async (parts) => {
  const { input } = parts
  const box = boxOf(input)
  const [add, away] = [addressesIn(input.addGuests), addressesIn(input.removeGuests)]
  const rooms = Array.isArray(input.rooms) ? addressesIn(input.rooms) : null
  if (!isText(input.from) && !isText(input.until) && add.length === 0 && rooms === null) return null
  const event = await eventWith(parts, box, input.event!)
  // what cannot be changed, the change itself says
  if (event.isCancelled === true || event.isOrganizer === false || event.isAllDay === true) return null
  const was = spanOf(event)
  const will = movedSpan(input, was)
  const isSame = will[0] === was[0] && will[1] === was[1]
  const people = (event.attendees ?? []).filter(({ status }) => status?.response !== 'declined').flatMap(({ type, emailAddress }) => (isText(emailAddress?.address) ? [{ of: emailAddress.address, kind: type === 'resource' ? ('room' as const) : ('guest' as const) }] : []))
  const thereAlready = (mail: string): boolean => people.some(({ of }) => sameMail(of, mail))
  const roomsThen = rooms ?? people.filter(({ kind }) => kind === 'room').map(({ of }) => of)
  const guests = withAdded(people.filter(({ kind }) => kind === 'guest').map(({ of }) => of), add, away)
  const come = { guests: isSame ? add.filter((mail) => !thereAlready(mail)) : guests, rooms: isSame ? roomsThen.filter((mail) => !thereAlready(mail)) : roomsThen }
  if (will[1] <= will[0] || (isSame && come.guests.length + come.rooms.length === 0)) return null
  const zone = zoneOf(event)
  const before = event.type === 'seriesMaster' ? await datesThere(parts, box, event.id, was) : [was]
  const dates = movedDates(before, was, will)
  const looked = lookAround(dates, zone)
  const isOwn = (one: Event): boolean => one.id === event.id || one.seriesMasterId === event.id
  const others = await busyOthers(parts, guestsAndRooms(come.guests.length > MOST_OTHERS ? [] : come.guests, come.rooms), looked)
  return appointmentTimes(parts, { dates, before, come: [...come.guests, ...come.rooms].filter((mail) => !thereAlready(mail)), zone, looked, calendar: mailboxOf(input), busy: isSame ? null : await busyThere(parts, box, mailboxOf(input), looked, isOwn), invited: [...come.guests, ...come.rooms], others })
}
/** The next dates of a series that is there. Without one, its first. */
async function datesThere(parts: AppointmentParts, box: Box, event: string, first: Span): Promise<Span[]> {
  const now = parts.now().getTime()
  const { all } = await listed<Event>(parts, `${box.path}/events/{event}/instances`, MOST_DATES, { values: { ...box.values, event }, query: { startDateTime: instant(now), endDateTime: instant(now + DAYS_OF_SERIES * DAY), ...TIMES_ONLY } })
  const dates = all.filter(({ isCancelled }) => isCancelled !== true).map(spanOf)
  return dates.length === 0 ? [first] : dates.sort(([a], [b]) => a - b)
}

export const APPOINTMENTS: Readonly<Record<string, Appointment>> = { 'new-time': newTime, 'moved-time': movedTime }

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-free-times': findFreeTimes, 'find-events': findEvents, 'read-event': readEvent, 'make-event': makeEvent, 'change-event': changeEvent, 'cancel-event': cancelEvent, 'find-rooms': findRooms, 'find-people': findPeople,
}
