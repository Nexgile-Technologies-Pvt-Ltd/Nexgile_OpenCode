/**
 * The calendars and rooms of the made-up Microsoft 365 (BAS-3, #1982): what the calendar part of Microsoft Graph does.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/event and the pages of its methods
 * - https://learn.microsoft.com/en-us/graph/api/calendar-getschedule and https://learn.microsoft.com/en-us/graph/outlook-get-free-busy-schedule
 * - https://learn.microsoft.com/en-us/graph/api/user-list-calendarview
 * - https://learn.microsoft.com/en-us/graph/api/place-list
 *
 * Each person has an event of their own, with an id of its own; `iCalUId` is the same for all of them.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { formatOf, momentOf, wall } from '../clock.ts'
import { BadCommand, isRecord, onlyFields, textIn, type Answer, type Refusal } from '../core.ts'
import { GRAPH } from './entra.ts'
import { DOCS, GraphError, OWNERS, ownerIn, ownerOf, ROOMS, type Area, type GraphBase, type GraphCall, type Owner, type Route } from './graph.ts'
import { escaped, type Address, type MailArea } from './mail.ts'
import { preferences, wantsImmutable, type Subscriptions } from './subscriptions.ts'

type Response = 'none' | 'organizer' | 'tentativelyAccepted' | 'accepted' | 'declined' | 'notResponded'
interface Attendee { address: Address; type: string; response: Response; at: string }
interface Pattern { type: 'daily' | 'weekly' | 'absoluteMonthly' | 'absoluteYearly'; interval: number; days: string[]; dayOfMonth: number; month: number; until: string | null; count: number | null }
/** What one date of a series has of its own; null: it does not take place. */
type Own = Partial<Pick<Meeting, 'subject' | 'body' | 'start' | 'end' | 'location' | 'room' | 'showAs'>> | null
interface Meeting {
  id: string
  immutable: string
  version: number
  uid: string
  subject: string
  body: { contentType: 'text' | 'html'; content: string }
  /** Moments, in milliseconds. A whole day begins at midnight UTC. */
  start: number
  end: number
  startZone: string
  endZone: string
  allDay: boolean
  location: string
  room: string | null
  attendees: Attendee[]
  organizer: Address
  showAs: string
  sensitivity: string
  importance: string
  categories: string[]
  reminder: number
  online: boolean
  transaction: string | null
  created: string
  modified: string
  cancelled: boolean
  response: { response: Response; time: string }
  pattern: Pattern | null
  own: Map<string, Own>
  marks: { id: string; value: string }[]
}
/** One date: the event itself, or one of a series. */
interface Date1 { of: Meeting; key: string | null; start: number; end: number; own: Exclude<Own, null> }

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** Names of Windows for the zones that the made-up company uses; an IANA name is taken too. */
const WINDOWS: Record<string, string> = {
  'UTC': 'UTC', 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest', 'E. Europe Standard Time': 'Europe/Chisinau', 'Turkey Standard Time': 'Europe/Istanbul',
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles', 'E. South America Standard Time': 'America/Sao_Paulo',
  'India Standard Time': 'Asia/Kolkata', 'China Standard Time': 'Asia/Shanghai', 'Tokyo Standard Time': 'Asia/Tokyo', 'Singapore Standard Time': 'Asia/Singapore', 'AUS Eastern Standard Time': 'Australia/Sydney', 'Arabian Standard Time': 'Asia/Dubai',
}
/** The IANA name of a zone, or null. */
function zoneOf(name: unknown): string | null {
  if (typeof name !== 'string') return null
  const known = Object.entries(WINDOWS).find(([windows]) => windows.toLowerCase() === name.toLowerCase())?.[1]
  if (known !== undefined) return known
  try {
    return name.includes('/') ? (formatOf(name), name) : null
  } catch {
    return null
  }
}
const clockText = (moment: number, zone: string) => `${new Date(wall(moment, zone)).toISOString().slice(0, 19)}.0000000`

const bad = (code: string, message: string, status = 400) => new GraphError(status, code, message)
/** How to join a meeting of Teams, below its text: https://learn.microsoft.com/en-us/graph/outlook-calendar-online-meetings */
const joinAddress = (uid: string) => `https://teams.microsoft.com/l/meetup-join/${encodeURIComponent(uid.slice(-32))}`
const JOIN = /<div class="me-email-text"[\s\S]*https:\/\/teams\.microsoft\.com\/l\/meetup-join\//
const withJoin = (m: Meeting): Meeting['body'] => {
  const text = m.body.contentType === 'html' ? m.body.content : escaped(m.body.content).replaceAll('\n', '<br>')
  const line = `<div style="width:100%; height:20px"><span style="white-space:nowrap; color:gray; opacity:.36">${'_'.repeat(80)}</span>\r\n</div>`
  return { contentType: 'html', content: `<html>\r\n<head>\r\n<meta http-equiv="Content-Type" content="text/html; charset=utf-8">\r\n</head>\r\n<body>\r\n${text}\r\n${line}\r\n<div class="me-email-text" lang="en-US" style="color:#252424"><div style="margin-top:24px"><span style="font-size:24px">Microsoft Teams meeting</span>\r\n</div>\r\n<div><a class="me-email-headline" href="${joinAddress(m.uid)}" target="_blank">Click here to join the meeting</a>\r\n</div>\r\n</div>\r\n${line}\r\n</body>\r\n</html>\r\n` }
}
const hashed = (of: string) => createHash('sha256').update(of).digest('base64url')
const ANSWERS: Record<string, { response: Response; mail: string; word: string }> = {
  accept: { response: 'accepted', mail: 'meetingAccepted', word: 'Accepted' },
  tentativelyAccept: { response: 'tentativelyAccepted', mail: 'meetingTenativelyAccepted', word: 'Tentative' },
  decline: { response: 'declined', mail: 'meetingDeclined', word: 'Declined' },
}
const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

export interface CalendarArea extends Area {
  /** The meetings of a mailbox, for a test of another part. */
  count(owner: Owner): number
}

export function createCalendar(base: GraphBase, mail: MailArea, subscriptions: Subscriptions): CalendarArea {
  const { around } = base
  const calendars = new Map<Owner, Meeting[]>()
  let toOutside: { at: string; from: string; to: string; subject: string; what: string }[] = []
  const nowText = () => around.now().toISOString()
  const calendarOf = (owner: Owner): Meeting[] => {
    const found = calendars.get(owner) ?? []
    calendars.set(owner, found)
    return found
  }
  const inside = (address: string) => OWNERS.find(o => o.mail === address.toLowerCase() && !o.person?.outside)
  const me = (owner: Owner) => mail.addressOf(owner)

  // ── Dates of a series ─────────────────────────────────────────────────────────────────────────────────────────────

  /** The dates of a meeting that touch a time. `now` leaves out nothing. */
  function datesOf(m: Meeting, from: number, until: number): Date1[] {
    if (!m.pattern) return m.start < until && m.end > from ? [{ of: m, key: null, start: m.start, end: m.end, own: {} }] : []
    const zone = zoneOf(m.startZone)!
    const first = wall(m.start, zone)
    const long = m.end - m.start
    const out: Date1[] = []
    const { type, interval, days, dayOfMonth, month, until: last, count } = m.pattern
    const monthOf = (clock: number) => new Date(clock).getUTCFullYear() * 12 + new Date(clock).getUTCMonth()
    // The 31st is the last day of a month that has no such day
    const isDay = (clock: number) => new Date(clock).getUTCDate() === Math.min(dayOfMonth, new Date(Date.UTC(new Date(clock).getUTCFullYear(), new Date(clock).getUTCMonth() + 1, 0)).getUTCDate())
    const week = Math.floor((Math.floor(first / DAY) + 3) / 7)
    let found = 0
    for (let day = 0; day < 3700; day++) {
      const clock = first + day * DAY
      const key = new Date(clock).toISOString().slice(0, 10)
      if ((last !== null && key > last) || (count !== null && found >= count)) break
      const number = Math.floor(clock / DAY)
      const fits = type === 'daily' ? day % interval === 0
        : type === 'weekly' ? days.includes(WEEK[new Date(clock).getUTCDay()]!) && (Math.floor((number + 3) / 7) - week) % interval === 0
          : isDay(clock) && (type === 'absoluteMonthly' ? (monthOf(clock) - monthOf(first)) % interval === 0 : new Date(clock).getUTCMonth() + 1 === month && (monthOf(clock) - monthOf(first)) % (12 * interval) < 12)
      if (!fits) continue
      found++
      const own = m.own.get(key)
      if (own === null) continue
      const start = own?.start ?? momentOf(clock, zone)
      const end = own?.end ?? start + long
      if (own === undefined && start >= until) break
      if (start < until && end > from) out.push({ of: m, key, start, end, own: own ?? {} })
    }
    return out
  }
  const busyAt = (owner: Owner, from: number, until: number, but?: string) => calendarOf(owner).filter(m => m.uid !== but && !m.cancelled).flatMap(m => datesOf(m, from, until)).filter(d => ['busy', 'tentative', 'oof'].includes(d.own.showAs ?? d.of.showAs))
  /** A name for one date of a series: `<id of the series>_20270104`. */
  const dateId = (id: string, key: string) => `${id.replace(/=+$/, '')}_${key.replaceAll('-', '')}`

  // ── How an event looks ────────────────────────────────────────────────────────────────────────────────────────────

  const etag = (m: Meeting) => `W/"${hashed(`${m.immutable}/${m.version}`).slice(0, 28)}"`
  interface How { zone: string; name: string; immutable: boolean; basic: boolean; text: boolean }
  function how(c: GraphCall): How {
    const asked = preferences(c.call.headers.prefer)
    const name = asked['outlook.timezone']
    const zone = name === undefined ? 'UTC' : zoneOf(name)
    if (zone === null) throw bad('TimeZoneNotSupportedException', `A valid TimeZone value must be specified. The following TimeZone value is not supported: '${name!.slice(0, 60)}'.`)
    return { zone, name: name === undefined ? 'UTC' : (Object.keys(WINDOWS).find(w => w.toLowerCase() === name) ?? zone), immutable: wantsImmutable(c), basic: !c.permissions.some(p => /^Calendars\.Read(Write)?(\.Shared)?$/.test(p)), text: asked['outlook.body-content-type'] === 'text' }
  }
  function shown(owner: Owner, m: Meeting, h: How, date: Date1 | null = null): Record<string, unknown> {
    const now = { ...m, ...(date?.own ?? {}), start: date?.start ?? m.start, end: date?.end ?? m.end }
    const id = h.immutable ? m.immutable : m.id
    const own = m.organizer.address === owner.mail
    const time = (at: number) => (m.allDay ? { dateTime: `${new Date(at).toISOString().slice(0, 19)}.0000000`, timeZone: 'UTC' } : { dateTime: clockText(at, h.zone), timeZone: h.name })
    const place = (name: string, room: string | null) => ({ displayName: name, locationType: room ? 'conferenceRoom' : 'default', uniqueId: name, uniqueIdType: 'private', ...(room ? { locationEmailAddress: room, locationUri: room } : {}) })
    const plain = now.body.contentType === 'html' ? now.body.content.replace(/<[^>]*>/g, '') : now.body.content
    return {
      '@odata.etag': etag(m),
      id: date?.key ? dateId(id, date.key) : id,
      createdDateTime: m.created, lastModifiedDateTime: m.modified, changeKey: hashed(`${m.immutable}/${m.version}`).slice(0, 28), categories: m.categories, transactionId: own ? m.transaction : null,
      originalStartTimeZone: m.startZone, originalEndTimeZone: m.endZone, iCalUId: date?.key ? `${m.uid}${date.key.replaceAll('-', '')}` : m.uid,
      reminderMinutesBeforeStart: m.reminder, isReminderOn: m.reminder > 0, hasAttachments: false, subject: now.subject,
      ...(h.basic ? {} : { bodyPreview: plain.slice(0, 255) }),
      importance: m.importance, sensitivity: m.sensitivity, isAllDay: m.allDay, isCancelled: m.cancelled, isOrganizer: own, responseRequested: true, seriesMasterId: date?.key ? id : null, showAs: now.showAs,
      type: date?.key ? (m.own.has(date.key) ? 'exception' : 'occurrence') : m.pattern ? 'seriesMaster' : 'singleInstance',
      webLink: `https://outlook.office365.com/owa/?itemid=${encodeURIComponent(id)}&exvsurl=1&path=/calendar/item`,
      onlineMeetingUrl: null, isOnlineMeeting: m.online, onlineMeetingProvider: m.online ? 'teamsForBusiness' : 'unknown', allowNewTimeProposals: true, isDraft: false, hideAttendees: false,
      onlineMeeting: m.online ? { joinUrl: joinAddress(m.uid) } : null,
      responseStatus: m.response,
      ...(h.basic ? {} : { body: h.text ? { contentType: 'text', content: plain } : now.body }),
      start: time(now.start), end: time(now.end),
      location: now.location === '' ? { displayName: '', locationType: 'default', uniqueIdType: 'unknown', address: {}, coordinates: {} } : place(now.location, now.room),
      locations: now.location === '' ? [] : [place(now.location, now.room)],
      recurrence: m.pattern && !date?.key ? { pattern: { type: m.pattern.type, interval: m.pattern.interval, month: m.pattern.month, dayOfMonth: m.pattern.dayOfMonth, ...(m.pattern.type === 'weekly' ? { daysOfWeek: m.pattern.days } : {}), firstDayOfWeek: 'monday', index: 'first' }, range: { type: m.pattern.until ? 'endDate' : m.pattern.count ? 'numbered' : 'noEnd', startDate: new Date(wall(m.start, zoneOf(m.startZone)!)).toISOString().slice(0, 10), endDate: m.pattern.until ?? '0001-01-01', recurrenceTimeZone: m.startZone, numberOfOccurrences: m.pattern.count ?? 0 } } : null,
      attendees: m.attendees.map(a => ({ type: a.type, status: { response: a.response === 'notResponded' ? 'none' : a.response, time: a.at }, emailAddress: a.address })),
      organizer: { emailAddress: m.organizer },
    }
  }
  const usual: How = { zone: 'UTC', name: 'UTC', immutable: false, basic: false, text: false }

  // ── What an app writes ────────────────────────────────────────────────────────────────────────────────────────────

  function timeIn(value: unknown, field: string): { at: number; zone: string } {
    if (!isRecord(value) || typeof value.dateTime !== 'string') throw bad('RequestBodyRead', `'${field}' is { "dateTime": "2027-01-04T10:00:00", "timeZone": "W. Europe Standard Time" }.`)
    const zoneName = value.timeZone ?? 'UTC'
    const zone = zoneOf(zoneName)
    if (zone === null) throw bad('TimeZoneNotSupportedException', `A valid TimeZone value must be specified. The following TimeZone value is not supported: '${String(zoneName).slice(0, 60)}'.`)
    const found = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d(?::\d\d)?)(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/.exec(value.dateTime)
    const clock = found ? Date.parse(`${found[1]}T${found[2] ?? '00:00'}Z`) : Number.NaN
    if (Number.isNaN(clock)) throw bad('ErrorInvalidRequest', `The value '${value.dateTime.slice(0, 60)}' of '${field}' is no date and time.`)
    // A time that says its own distance from UTC is that moment, whatever zone stands beside it
    return { at: found![3] ? Date.parse(`${found![1]}T${found![2] ?? '00:00'}${found![3]}`) : momentOf(clock, zone), zone: String(zoneName) }
  }
  /** `day`: the day of `start`. */
  function patternIn(value: unknown, day: string | null): Pattern | null {
    if (value === undefined || value === null) return null
    const [pattern, range] = isRecord(value) ? [value.pattern, value.range] : [null, null]
    if (!isRecord(pattern) || !isRecord(range) || typeof pattern.interval !== 'number' || pattern.interval < 1) throw bad('ErrorInvalidRequest', "'recurrence' is { pattern, range }.")
    if (pattern.type !== 'daily' && pattern.type !== 'weekly' && pattern.type !== 'absoluteMonthly' && pattern.type !== 'absoluteYearly') throw bad('ErrorInvalidRequest', 'The made-up service knows no series such as "the first Monday of a month".', 501)
    const [dayOfMonth, month] = [Number(pattern.dayOfMonth ?? 0), Number(pattern.month ?? 0)]
    if (pattern.type.startsWith('absolute') && !(Number.isInteger(dayOfMonth) && dayOfMonth >= 1 && dayOfMonth <= 31)) throw bad('ErrorPropertyValidationFailure', "'dayOfMonth' is required for a series of months or years.")
    if (pattern.type === 'absoluteYearly' && !(Number.isInteger(month) && month >= 1 && month <= 12)) throw bad('ErrorPropertyValidationFailure', "'month' is required for a series of years.")
    // "The value of startDate MUST correspond to the date value of the start property"
    if (!/^\d{4}-\d\d-\d\d$/.test(String(range.startDate)) || (day !== null && range.startDate !== day)) throw bad('ErrorPropertyValidationFailure', "'startDate' of the range is the day of 'start'.")
    if (range.recurrenceTimeZone !== undefined && zoneOf(range.recurrenceTimeZone) === null) throw bad('TimeZoneNotSupportedException', `A valid TimeZone value must be specified. The following TimeZone value is not supported: '${String(range.recurrenceTimeZone).slice(0, 60)}'.`)
    const days = Array.isArray(pattern.daysOfWeek) ? pattern.daysOfWeek.map(day => String(day).toLowerCase()) : []
    if (pattern.type === 'weekly' && (days.length === 0 || days.some(day => !WEEK.includes(day)))) throw bad('ErrorInvalidRequest', "'daysOfWeek' is required for a weekly series.")
    if (range.type === 'endDate' && !/^\d{4}-\d\d-\d\d$/.test(String(range.endDate))) throw bad('ErrorInvalidRequest', "'endDate' is a date.")
    return { type: pattern.type, interval: pattern.interval, days, dayOfMonth, month, until: range.type === 'endDate' ? String(range.endDate) : null, count: range.type === 'numbered' ? Number(range.numberOfOccurrences) : null }
  }
  function attendeesIn(value: unknown): Attendee[] {
    if (!Array.isArray(value)) throw bad('RequestBodyRead', "'attendees' is a list.")
    if (value.length > 500) throw bad('ErrorExceededMessageLimit', 'A meeting has at most 500 attendees.')
    return value.map((entry: unknown) => {
      const given = isRecord(entry) && isRecord(entry.emailAddress) ? entry.emailAddress : null
      const address = typeof given?.address === 'string' ? given.address.trim() : ''
      if (!/^[^\s@]+@[^\s@]+$/.test(address)) throw bad('ErrorInvalidRecipients', 'At least one recipient is not valid.')
      const type = String((entry as Record<string, unknown>).type ?? 'required')
      if (!['required', 'optional', 'resource'].includes(type)) throw bad('RequestBodyRead', "Requested value was not found: 'type' is required, optional or resource.")
      return { address: { name: typeof given!.name === 'string' && given!.name !== '' ? given!.name : (inside(address)?.name ?? address), address }, type, response: 'notResponded' as const, at: '0001-01-01T00:00:00Z' }
    })
  }
  const WRITABLE = ['subject', 'body', 'start', 'end', 'location', 'locations', 'attendees', 'isAllDay', 'showAs', 'sensitivity', 'importance', 'categories', 'reminderMinutesBeforeStart', 'isReminderOn', 'isOnlineMeeting', 'onlineMeetingProvider', 'recurrence', 'transactionId', 'allowNewTimeProposals', 'responseRequested', 'hideAttendees', 'singleValueExtendedProperties', 'originalStartTimeZone', 'originalEndTimeZone']
  /** The fields of a call. Nothing is changed when one of them is wrong. */
  function read(body: Record<string, unknown>, now: Partial<Meeting>): Partial<Meeting> {
    const unknown = Object.keys(body).find(key => !key.startsWith('@') && !WRITABLE.includes(key))
    if (unknown) throw bad('RequestBodyRead', `The property '${unknown.slice(0, 60)}' does not exist on type 'microsoft.graph.event'. Make sure to only use property names that are defined by the type.`)
    const out: Partial<Meeting> = {}
    if (body.subject !== undefined) out.subject = String(body.subject ?? '').slice(0, 255)
    if (body.body !== undefined) {
      if (!isRecord(body.body) || typeof body.body.content !== 'string') throw bad('RequestBodyRead', "'body' is { \"contentType\": \"text\" or \"html\", \"content\": \"…\" }.")
      out.body = { contentType: String(body.body.contentType ?? 'text').toLowerCase() === 'html' ? 'html' : 'text', content: body.body.content }
    }
    if (body.start !== undefined) {
      const { at, zone } = timeIn(body.start, 'start')
      Object.assign(out, { start: at, startZone: zone })
    }
    if (body.end !== undefined) {
      const { at, zone } = timeIn(body.end, 'end')
      Object.assign(out, { end: at, endZone: zone })
    }
    if (body.isAllDay !== undefined) out.allDay = body.isAllDay === true
    const place = isRecord(body.location) ? body.location : Array.isArray(body.locations) && isRecord(body.locations[0]) ? body.locations[0] : null
    if (place) Object.assign(out, { location: String(place.displayName ?? ''), room: typeof place.locationEmailAddress === 'string' ? place.locationEmailAddress : null })
    if (body.attendees !== undefined) out.attendees = attendeesIn(body.attendees)
    if (body.showAs !== undefined) {
      if (!['free', 'tentative', 'busy', 'oof', 'workingElsewhere', 'unknown'].includes(String(body.showAs))) throw bad('RequestBodyRead', "Requested value was not found: 'showAs' is free, tentative, busy, oof or workingElsewhere.")
      out.showAs = String(body.showAs)
    }
    if (body.sensitivity !== undefined) out.sensitivity = String(body.sensitivity)
    if (body.importance !== undefined) out.importance = String(body.importance)
    if (Array.isArray(body.categories)) out.categories = body.categories.map(String)
    if (typeof body.reminderMinutesBeforeStart === 'number') out.reminder = body.reminderMinutesBeforeStart
    if (body.isReminderOn === false) out.reminder = 0
    if (body.isOnlineMeeting === true) out.online = true
    // "Inadvertently removing the meeting blob from the body would disable meeting online"
    else if (now.online && out.body && !JOIN.test(out.body.content)) out.online = false
    if (body.recurrence !== undefined) out.pattern = patternIn(body.recurrence, isRecord(body.start) ? String(body.start.dateTime).slice(0, 10) : null)
    if (Array.isArray(body.singleValueExtendedProperties)) out.marks = body.singleValueExtendedProperties.filter(isRecord).map(p => ({ id: String(p.id), value: String(p.value) }))
    const [start, end] = [out.start ?? now.start, out.end ?? now.end]
    if (start !== undefined && end !== undefined && end < start) throw bad('ErrorCalendarEndDateIsEarlierThanStartDate', 'The end date is earlier than the start date.')
    // "start, and endtime must be set to midnight and be in the same time zone"
    if ((out.allDay ?? now.allDay) && (out.start !== undefined || out.end !== undefined || out.allDay !== undefined)) {
      const [from, until] = [isRecord(body.start) ? String(body.start.dateTime) : null, isRecord(body.end) ? String(body.end.dateTime) : null]
      if ([from, until].some(text => text !== null && !/^\d{4}-\d\d-\d\d(T00:00(:00(\.0+)?)?)?$/.test(text)) || from === until || (out.startZone ?? now.startZone) !== (out.endZone ?? now.endZone)) throw bad('ErrorInvalidRequest', 'The event is all day: start and end are midnight in the same time zone, and the end is a later day.')
      if (from) out.start = Date.parse(`${from.slice(0, 10)}T00:00:00Z`)
      if (until) out.end = Date.parse(`${until.slice(0, 10)}T00:00:00Z`)
    }
    return out
  }

  // ── What happens to an event ──────────────────────────────────────────────────────────────────────────────────────

  const moment = (owner: Owner, m: Meeting) => ({ part: 'calendar', item: shown(owner, m, usual) })
  const tell = (owner: Owner, m: Meeting, before: ReturnType<typeof moment> | null, after: ReturnType<typeof moment> | null) => subscriptions.changed({ what: 'event', owner, before, after, id: m.id, immutable: m.immutable, resource: `Users/${owner.id}/Events/{id}` })
  function put(owner: Owner, m: Meeting): void {
    calendarOf(owner).push(m)
    tell(owner, m, null, moment(owner, m))
  }
  function change(owner: Owner, m: Meeting, fields: Partial<Meeting>): void {
    const before = moment(owner, m)
    Object.assign(m, fields)
    m.version++
    m.modified = nowText()
    tell(owner, m, before, moment(owner, m))
  }
  function drop(owner: Owner, m: Meeting): void {
    const all = calendarOf(owner)
    if (!all.includes(m)) return
    all.splice(all.indexOf(m), 1)
    tell(owner, m, moment(owner, m), null)
  }
  const copyOf = (owner: Owner, uid: string) => calendarOf(owner).find(m => m.uid === uid)

  /** Another time that somebody proposes with their answer. */
  interface Other { start: number; end: number }
  function post(from: Address, to: Address, m: Meeting, subject: string, type: string, kind: string, text = '', other: Other | null = null): void {
    const owner = inside(to.address)
    if (!owner) {
      toOutside.push({ at: nowText(), from: from.address, to: to.address, subject, what: kind })
      return
    }
    if (owner.kind === 'room') return
    // by the clock of UTC, as the event does: https://learn.microsoft.com/en-us/graph/api/eventmessage-get
    const when = (at: number) => ({ dateTime: clockText(at, 'UTC'), timeZone: 'UTC' })
    mail.arrive(owner, {
      subject, from, type,
      body: { contentType: 'html', content: `<html><body>${text === '' ? '' : `<p>${escaped(text)}</p>`}${m.body.contentType === 'html' ? m.body.content : escaped(m.body.content)}</body></html>` },
      more: { meetingMessageType: kind, startDateTime: when(m.start), endDateTime: when(m.end), isOutOfDate: false, isAllDay: m.allDay, isDelegated: false, type: m.pattern ? 'seriesMaster' : 'singleInstance', ...(m.location === '' ? {} : { location: { displayName: m.location } }), ...(other && { proposedNewTime: { start: when(other.start), end: when(other.end) } }) },
      event: () => { const theirs = copyOf(owner, m.uid); return theirs ? shown(owner, theirs, usual) : null },
    })
  }
  /** Tells the organizer what somebody said. */
  function said(m: Meeting, who: Address, response: Response, kind: string, word: string, comment = '', sends = true, other: Other | null = null): void {
    const organizer = inside(m.organizer.address)
    const theirs = organizer ? copyOf(organizer, m.uid) : undefined
    if (organizer && theirs) change(organizer, theirs, { attendees: theirs.attendees.map(a => (a.address.address.toLowerCase() === who.address.toLowerCase() ? { ...a, response, at: nowText() } : a)) })
    if (sends) post(who, m.organizer, m, `${word}: ${m.subject}`, 'eventMessageResponse', kind, comment, other)
  }
  /** "the server accepts or rejects the meeting request based on the free/busy schedule of the resource" */
  function askRoom(room: Owner, m: Meeting): void {
    const free = datesOf(m, m.start, m.start + 180 * DAY).every(d => busyAt(room, d.start, d.end, m.uid).length === 0)
    const held = copyOf(room, m.uid)
    if (!free) {
      if (held) drop(room, held)
      said(m, me(room), 'declined', 'meetingDeclined', 'Declined', 'The room is not free at this time.')
      return
    }
    const copy = { ...m, response: { response: 'accepted' as const, time: nowText() }, showAs: 'busy', attendees: m.attendees, own: new Map(m.own) }
    if (held) change(room, held, { ...copy, id: held.id, immutable: held.immutable, version: held.version })
    else put(room, { ...copy, id: newId(), immutable: newImmutable(), version: 1, transaction: null })
    said(m, me(room), 'accepted', 'meetingAccepted', 'Accepted')
  }
  /** The invitations, to all attendees or to some. */
  function invite(m: Meeting, who: readonly Attendee[], updated: boolean): void {
    for (const attendee of who) {
      const owner = inside(attendee.address.address)
      if (owner && owner.kind !== 'room') {
        const held = copyOf(owner, m.uid)
        const fields = { subject: m.subject, body: m.body, start: m.start, end: m.end, startZone: m.startZone, endZone: m.endZone, allDay: m.allDay, location: m.location, room: m.room, attendees: m.attendees, sensitivity: m.sensitivity, importance: m.importance, online: m.online, pattern: m.pattern, own: new Map(m.own) }
        if (held) change(owner, held, fields)
        else put(owner, { ...m, ...fields, id: newId(), immutable: newImmutable(), version: 1, transaction: null, marks: [], categories: [], showAs: 'tentative', response: { response: 'notResponded', time: '0001-01-01T00:00:00Z' } })
      }
      post(m.organizer, attendee.address, m, `${updated ? 'Updated: ' : ''}${m.subject}`, 'eventMessageRequest', 'meetingRequest')
      if (owner?.kind === 'room') askRoom(owner, m)
    }
  }
  function callOff(m: Meeting, who: readonly Attendee[], comment = ''): void {
    for (const { address } of who) {
      const owner = inside(address.address)
      const held = owner ? copyOf(owner, m.uid) : undefined
      if (owner && held) {
        if (owner.kind === 'room') drop(owner, held)
        else change(owner, held, { cancelled: true, subject: `Canceled: ${m.subject}`, showAs: 'free' })
      }
      post(m.organizer, address, m, `Canceled: ${m.subject}`, 'eventMessage', 'meetingCancelled', comment)
    }
  }

  const newId = () => `AAMkAE${randomBytes(48).toString('base64url')}AAA=`
  const newImmutable = () => `AAkALh${randomBytes(48).toString('base64url')}=`
  const fresh = (owner: Owner): Meeting => ({
    id: newId(), immutable: newImmutable(), version: 1, uid: `040000008200E00074C5B7101A82E008${randomUUID().replaceAll('-', '').toUpperCase()}`, subject: '', body: { contentType: 'html', content: '' }, start: 0, end: 0, startZone: 'UTC', endZone: 'UTC', allDay: false, location: '', room: null, attendees: [], organizer: me(owner),
    showAs: 'busy', sensitivity: 'normal', importance: 'normal', categories: [], reminder: 15, online: false, transaction: null, created: nowText(), modified: nowText(), cancelled: false, response: { response: 'organizer', time: '0001-01-01T00:00:00Z' }, pattern: null, own: new Map(), marks: [],
  })
  function make(owner: Owner, body: Record<string, unknown>): { made: Meeting; again: boolean } {
    // The same transactionId once more: the meeting that is there is the answer
    const transaction = typeof body.transactionId === 'string' ? body.transactionId : null
    const there = transaction === null ? undefined : calendarOf(owner).find(m => m.transaction === transaction)
    if (there) return { made: there, again: true }
    if (body.start === undefined || body.end === undefined) throw bad('ErrorPropertyValidationFailure', "At least one property failed validation., Property 'start' and 'end' are required.")
    const made: Meeting = { ...fresh(owner), ...read(body, {}), transaction }
    // The organizer is no attendee of their own meeting
    if (made.online) made.body = withJoin(made)
    made.attendees = made.attendees.filter(a => a.address.address.toLowerCase() !== owner.mail)
    put(owner, made)
    invite(made, made.attendees, false)
    return { made, again: false }
  }

  // ── The addresses ─────────────────────────────────────────────────────────────────────────────────────────────────

  const gone = () => bad('ErrorItemNotFound', 'The specified object was not found in the store.', 404)
  function eventIn(c: GraphCall): { m: Meeting; date: Date1 | null } {
    const [id, key] = [c.at.event!.replace(/_\d{8}$/, ''), /_(\d{4})(\d\d)(\d\d)$/.exec(c.at.event!)]
    if (!/^AA[A-Za-z0-9_-]+=*$/.test(id)) throw bad('ErrorInvalidIdMalformed', 'Id is malformed.')
    const same = (held: string) => held === c.at.event || held.replace(/=+$/, '') === id
    const m = calendarOf(c.owner).find(one => same(one.id) || same(one.immutable))
    if (!m) throw gone()
    if (!key || !m.pattern) return { m, date: null }
    const day = `${key[1]}-${key[2]}-${key[3]}`
    const date = datesOf(m, 0, Number.MAX_SAFE_INTEGER).find(d => d.key === day)
    if (!date) throw gone()
    return { m, date }
  }
  const isMine = (c: GraphCall, m: Meeting) => m.organizer.address === c.owner.mail
  const one = (c: GraphCall, m: Meeting, date: Date1 | null, status = 200): Answer => {
    const answer = base.one(c, { '@odata.context': `${GRAPH}/v1.0/$metadata#users('${c.owner.id}')/events/$entity`, ...shown(c.owner, m, how(c), date), ...(/singleValueExtendedProperties/i.test(c.query.get('$expand') ?? '') ? { singleValueExtendedProperties: m.marks } : {}) }, status)
    return { ...answer, headers: { ...answer.headers, ...(c.call.headers.prefer ? { 'preference-applied': c.call.headers.prefer } : {}) } }
  }
  const list = (c: GraphCall, items: { m: Meeting; date: Date1 | null }[], done: readonly string[] = []) => {
    const h = how(c)
    return base.list(c, items.map(({ m, date }) => ({ ...shown(c.owner, m, h, date), ...(/singleValueExtendedProperties/i.test(c.query.get('$filter') ?? '') ? { singleValueExtendedProperties: m.marks } : {}) })), { usual: 10, most: 1000, context: `users('${c.owner.id}')/events`, done })
  }
  function view(c: GraphCall): Answer {
    const [from, until] = ['startDateTime', 'endDateTime'].map((name) => {
      const text = c.query.get(name)
      if (!text) throw bad('ErrorInvalidParameter', "This request requires a time window specified by the query string parameters StartDateTime and EndDateTime.")
      // "If the timezone is not included … UTC is assumed". A plus in an address that was not written as %2B comes as a space
      const at = Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(text) ? text : `${text}${text.includes('T') ? '' : 'T00:00:00'}Z`)
      if (Number.isNaN(at)) throw bad('ErrorInvalidParameter', `The value of the parameter '${name}' is no date and time.`)
      return at
    }) as [number, number]
    if (until - from > 1825 * DAY) throw bad('ErrorCalendarViewRangeTooBig', 'The specified view range exceeds the maximum range of 1825 days.')
    const dates = calendarOf(c.owner).flatMap(m => datesOf(m, from, until).map(date => ({ m, date }))).sort((a, b) => a.date.start - b.date.start)
    return list(c, dates)
  }
  const HOURS = (zone: string) => ({ daysOfWeek: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'], startTime: '08:00:00.0000000', endTime: '17:00:00.0000000', timeZone: { name: zone } })

  function schedule(c: GraphCall): Answer {
    const { schedules, availabilityViewInterval: slot = 30 } = c.body
    if (!Array.isArray(schedules) || schedules.length === 0 || schedules.some(s => typeof s !== 'string')) throw bad('ErrorInvalidRequest', "'schedules' is a list of addresses.")
    // "up to 20 entities at once", "less than 62 days"
    if (schedules.length > 20) throw bad('ErrorInvalidRequest', 'At most 20 schedules can be asked for in one call.')
    if (typeof slot !== 'number' || slot < 5 || slot > 1440) throw bad('ErrorInvalidMergedFreeBusyInterval', 'The interval is from 5 to 1440 minutes.')
    const [from, until] = [timeIn(c.body.startTime ?? c.body.StartTime, 'startTime').at, timeIn(c.body.endTime ?? c.body.EndTime, 'endTime').at]
    if (until <= from || until - from >= 62 * DAY) throw bad('ErrorFreeBusyTimeWindowTooBig', 'The requested time duration specified for FreeBusyViewOptions.TimeWindow is not within the allowed limits: less than 62 days.')
    const h = how(c)
    const value = (schedules as string[]).map((address) => {
      const owner = inside(address)
      if (!owner) return { scheduleId: address, availabilityView: '', error: { message: `Unable to resolve e-mail address ${address} to an Active Directory object.`, responseCode: 'ErrorMailRecipientNotFound' } }
      const dates = calendarOf(owner).filter(m => !m.cancelled).flatMap(m => datesOf(m, from, until)).sort((a, b) => a.start - b.start)
      const degree = (d: Date1) => ({ tentative: 1, busy: 2, oof: 3 } as Record<string, number>)[d.own.showAs ?? d.of.showAs] ?? 0
      let availabilityView = ''
      for (let at = from; at < until; at += slot * MINUTE) availabilityView += Math.max(0, ...dates.filter(d => d.start < at + slot * MINUTE && d.end > at).map(degree))
      // Others see that somebody is busy, not with what: "the requested user controls which event data, if any, that getSchedule returns"
      const open = c.person === null || owner.person?.key === c.person.key || owner.open.includes(c.person.key) || owner.kind === 'room'
      return {
        scheduleId: address, availabilityView,
        scheduleItems: dates.map(d => ({ isPrivate: d.of.sensitivity === 'private', status: d.own.showAs ?? d.of.showAs, ...(open && d.of.sensitivity !== 'private' ? { subject: d.own.subject ?? d.of.subject, location: d.own.location ?? d.of.location } : {}), isMeeting: d.of.attendees.length > 0, isRecurring: d.of.pattern !== null, isException: d.key !== null && d.of.own.has(d.key), isReminderSet: d.of.reminder > 0, start: { dateTime: clockText(d.start, h.zone), timeZone: h.name }, end: { dateTime: clockText(d.end, h.zone), timeZone: h.name } })),
        workingHours: HOURS(owner.zone),
      }
    })
    return { status: 200, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#Collection(microsoft.graph.scheduleInformation)`, value } }
  }

  const ALL_READ = ['Calendars.ReadBasic', 'Calendars.Read', 'Calendars.ReadWrite']
  const READ = { person: ALL_READ, app: ['Calendars.ReadBasic.All', ...ALL_READ], shared: ['Calendars.Read.Shared', 'Calendars.ReadWrite.Shared'] }
  const WRITE = { person: ['Calendars.ReadWrite'], app: ['Calendars.ReadWrite'], shared: ['Calendars.ReadWrite.Shared'] }
  /** `~/events` is `~/calendar/events` too. */
  const both = (route: Route): Route[] => [route, { ...route, on: route.on.replace('~/', '~/calendar/') }]

  /** Changes the meeting of the organizer, and tells the others. Only the subject, the time, the place, the text and the people make an update. */
  function update(c: GraphCall): Answer {
    const { m, date } = eventIn(c)
    const match = c.call.headers['if-match']
    if (match !== undefined && match !== '*' && match !== etag(m)) throw bad('ErrorIrresolvableConflict', 'The send or update operation could not be performed because the change key passed in the request does not match the current change key for the item.', 412)
    if (!isMine(c, m)) {
      // An attendee has a calendar of their own: what everybody sees belongs to the organizer
      const held = ['subject', 'start', 'end', 'location', 'attendees', 'recurrence'].find(field => c.body[field] !== undefined)
      if (held) throw bad('ErrorInvalidRequest', `Your request can't be completed. You need to be an organizer to change '${held}' of a meeting.`)
    }
    const fields = read(c.body, date ? { ...m, start: date.start, end: date.end } : m)
    if (date?.key) {
      const own = { ...(m.own.get(date.key) ?? {}), ...Object.fromEntries(Object.entries(fields).filter(([key]) => ['subject', 'body', 'start', 'end', 'location', 'room', 'showAs'].includes(key))) }
      own.end ??= date.end
      const other = datesOf(m, 0, Number.MAX_SAFE_INTEGER).filter(d => d.key !== date.key)
      // "an occurrence … cannot be moved to or before the day of the occurrence before it" and not on or after the next
      if (own.start !== undefined && other.some(d => (d.start < date.start) !== (d.start < own.start!))) throw bad('ErrorOccurrenceCrossingBoundary', 'Modified occurrence is crossing or overlapping adjacent occurrence.')
      const next = new Map(m.own).set(date.key, own)
      change(c.owner, m, { own: next })
      invite(m, m.attendees, true)
      return one(c, m, datesOf(m, 0, Number.MAX_SAFE_INTEGER).find(d => d.key === date.key)!)
    }
    const before = m.attendees
    if (fields.attendees) fields.attendees = fields.attendees.filter(a => a.address.address.toLowerCase() !== c.owner.mail).map(a => before.find(b => b.address.address.toLowerCase() === a.address.address.toLowerCase()) ?? a)
    if (fields.online && !m.online) fields.body = withJoin({ ...m, ...fields })
    change(c.owner, m, fields)
    if (isMine(c, m)) {
      const left = before.filter(a => !m.attendees.includes(a))
      callOff(m, left)
      const seen = ['subject', 'body', 'start', 'end', 'location', 'locations', 'recurrence', 'isAllDay'].some(field => c.body[field] !== undefined)
      invite(m, seen ? m.attendees : m.attendees.filter(a => !before.includes(a)), seen)
    }
    return one(c, m, null)
  }
  function cancelDate(c: GraphCall, m: Meeting, key: string, comment: string): void {
    change(c.owner, m, { own: new Map(m.own).set(key, null) })
    for (const { address } of m.attendees) {
      const owner = inside(address.address)
      const held = owner ? copyOf(owner, m.uid) : undefined
      if (owner && held) change(owner, held, { own: new Map(held.own).set(key, null) })
      post(m.organizer, address, m, `Canceled: ${m.subject}`, 'eventMessage', 'meetingCancelled', comment)
    }
  }

  subscriptions.watch('event', { type: '#Microsoft.Graph.Event', resources: ['~/events', '~/calendar/events'], person: ['Calendars.Read', 'Calendars.ReadWrite'], app: ['Calendars.Read', 'Calendars.ReadWrite'], longest: 10_080, changes: ['created', 'updated', 'deleted'] })
  const PLACES = ['Place.Read.All', 'Place.ReadWrite.All']
  const placeShown = (room: (typeof ROOMS)[number]) => ({ '@odata.type': '#microsoft.graph.room', id: room.id, displayName: room.name, emailAddress: room.mail, capacity: room.capacity, bookingType: 'standard', building: `House ${room.city}`, floorNumber: 1, floorLabel: '1', isWheelChairAccessible: true, tags: [], audioDeviceName: null, videoDeviceName: null, displayDeviceName: null, label: null, nickname: room.name, phone: '', address: { street: '', city: room.city, state: '', postalCode: '', countryOrRegion: '' }, geoCoordinates: null })

  return {
    speaks: 'outlook',
    count: owner => calendarOf(owner).length,
    limit: c => (c.owner ? around.limits.take(`outlook/${c.owner.id}`, 10_000, 10_000 / 600) : null),
    routes: [
      ...both({ on: 'GET ~/events', ...READ, run: c => list(c, [...calendarOf(c.owner)].reverse().map(m => ({ m, date: null }))) }),
      ...both({ on: 'POST ~/events', ...WRITE, run(c) {
        const { made, again } = make(c.owner, c.body)
        return one(c, made, null, again ? 200 : 201)
      } }),
      ...both({ on: 'GET ~/calendarView', ...READ, run: view }),
      ...both({ on: 'GET ~/events/{event}', ...READ, run(c) {
        const { m, date } = eventIn(c)
        return one(c, m, date)
      } }),
      { on: 'GET ~/events/{event}/instances', ...READ, run(c) {
        const { m } = eventIn(c)
        const [from, until] = ['startDateTime', 'endDateTime'].map(name => Date.parse(c.query.get(name) ?? ''))
        if (Number.isNaN(from) || Number.isNaN(until)) throw bad('ErrorInvalidParameter', 'startDateTime and endDateTime are required.')
        return list(c, m.pattern ? datesOf(m, from!, until!).map(date => ({ m, date })) : [])
      } },
      ...both({ on: 'PATCH ~/events/{event}', ...WRITE, run: update }),
      ...both({ on: 'DELETE ~/events/{event}', ...WRITE, run(c) {
        const { m, date } = eventIn(c)
        if (date?.key) cancelDate(c, m, date.key, '')
        else {
          if (isMine(c, m) && !m.cancelled) callOff(m, m.attendees)
          drop(c.owner, m)
        }
        return { status: 204 }
      } }),
      ...both({ on: 'POST ~/events/{event}/cancel', ...WRITE, run(c) {
        const { m, date } = eventIn(c)
        if (!isMine(c, m)) throw bad('ErrorInvalidRequest', "Your request can't be completed. You need to be an organizer to cancel a meeting.")
        const comment = String(c.body.Comment ?? c.body.comment ?? '')
        if (date?.key) cancelDate(c, m, date.key, comment)
        else {
          callOff(m, m.attendees, comment)
          drop(c.owner, m)
        }
        return { status: 202 }
      } }),
      ...Object.keys(ANSWERS).flatMap(name => both({ on: `POST ~/events/{event}/${name}`, ...WRITE, run(c) {
        const { m } = eventIn(c)
        if (isMine(c, m)) throw bad('ErrorInvalidRequest', "Your request can't be completed. You can't respond to this meeting because you're the meeting organizer.")
        respond(c.owner, m, name, String(c.body.comment ?? ''), c.body.sendResponse !== false)
        return { status: 202 }
      } })),
      { on: 'POST ~/calendar/getSchedule', person: READ.person, app: READ.app, run: schedule },
      { on: 'GET ~/calendar', ...READ, run: c => base.one(c, { id: `AAMkCA${hashed(c.owner.id)}=`, name: 'Calendar', color: 'auto', isDefaultCalendar: true, canShare: true, canViewPrivateItems: true, canEdit: true, allowedOnlineMeetingProviders: ['teamsForBusiness'], defaultOnlineMeetingProvider: 'teamsForBusiness', owner: me(c.owner) }) },
      { on: 'GET ~/mailboxSettings', person: ['MailboxSettings.Read', 'MailboxSettings.ReadWrite'], app: ['MailboxSettings.Read', 'MailboxSettings.ReadWrite'], run: c => base.one(c, { archiveFolder: null, timeZone: c.owner.zone, dateFormat: 'dd.MM.yyyy', timeFormat: 'HH:mm', language: { locale: 'en-US', displayName: 'English (United States)' }, workingHours: HOURS(c.owner.zone), userPurpose: c.owner.kind === 'person' ? 'user' : c.owner.kind }) },
      { on: 'GET /places/microsoft.graph.room', person: PLACES, app: PLACES, run: c => base.list(c, ROOMS.map(placeShown), { context: 'places/microsoft.graph.room' }) },
      { on: 'GET /places/{place}', person: PLACES, app: PLACES, run(c) {
        const room = ROOMS.find(r => r.id === c.at.place || r.mail === c.at.place)
        if (!room) throw new GraphError(404, 'NotFound', 'The requested place does not exist.')
        return base.one(c, placeShown(room))
      } },
    ],
    commands: {
      meeting: {
        takes: '`{ person, subject, start, end, zone?: "W. Europe Standard Time", attendees?: ["adam", "room-berlin@fabrikam.test"], show_as?, private?, weekly?: ["monday"], all_day? }` a person makes a meeting in Outlook. `person` is also the address of a room',
        run(input) {
          onlyFields(input, 'person', 'subject', 'start', 'end', 'zone', 'attendees', 'show_as', 'private', 'weekly', 'all_day')
          const owner = ownerIn(input.person)
          const zone = textIn(input, 'zone', owner.zone)
          const attendees = (Array.isArray(input.attendees) ? input.attendees : []).map(a => ({ emailAddress: { address: ownerOf(a)?.mail ?? String(a) }, type: ownerOf(a)?.kind === 'room' ? 'resource' : 'required' }))
          try {
            const { made } = make(owner, {
              subject: textIn(input, 'subject'), start: { dateTime: textIn(input, 'start'), timeZone: zone }, end: { dateTime: textIn(input, 'end'), timeZone: zone }, attendees, showAs: input.show_as ?? 'busy', sensitivity: input.private === true ? 'private' : 'normal', isAllDay: input.all_day === true,
              ...(Array.isArray(input.weekly) ? { recurrence: { pattern: { type: 'weekly', interval: 1, daysOfWeek: input.weekly }, range: { type: 'noEnd', startDate: textIn(input, 'start').slice(0, 10) } } } : {}),
            })
            return { id: made.id, immutable_id: made.immutable, ical: made.uid }
          } catch (error) {
            if (error instanceof GraphError) throw new BadCommand(error.message)
            throw error
          }
        },
      },
      respond: {
        takes: '`{ person, ical, answer: "accept" \\| "decline" \\| "tentativelyAccept", comment?, other_start?, other_end? }` a person who was invited answers in Outlook, or proposes another time with the answer',
        run(input) {
          onlyFields(input, 'person', 'ical', 'answer', 'comment', 'other_start', 'other_end')
          const owner = ownerIn(input.person)
          const m = copyOf(owner, textIn(input, 'ical'))
          const answer = textIn(input, 'answer')
          if (!m || m.organizer.address === owner.mail) throw new BadCommand('this person was not invited to such a meeting')
          if (!ANSWERS[answer]) throw new BadCommand(`answer is one of ${Object.keys(ANSWERS).join(', ')}`)
          const other = input.other_start === undefined ? null : { start: Date.parse(textIn(input, 'other_start')), end: Date.parse(textIn(input, 'other_end')) }
          if (other && (!(other.end > other.start) || answer === 'accept')) throw new BadCommand('other_start and other_end are two moments such as 2027-01-15T09:00:00Z, and nobody accepts and proposes another time')
          respond(owner, m, answer, textIn(input, 'comment', ''), true, other)
          return { answered: answer }
        },
      },
    },
    state: () => ({
      calendars: Object.fromEntries([...calendars].filter(([, all]) => all.length > 0).map(([owner, all]) => [owner.person?.key ?? owner.mail, all.map(m => ({ id: m.id, ical: m.uid, subject: m.subject, start: new Date(m.start).toISOString(), end: new Date(m.end).toISOString(), zone: m.startZone, organizer: m.organizer.address, show_as: m.showAs, cancelled: m.cancelled, location: m.location, attendees: m.attendees.map(a => ({ address: a.address.address, type: a.type, response: a.response })), series: m.pattern !== null, changed_dates: [...m.own].map(([key, own]) => ({ date: key, takes_place: own !== null })), marks: m.marks }))])),
      invitations_to_outside: toOutside,
    }),
    reset() {
      calendars.clear()
      toOutside = []
    },
  }

  function respond(owner: Owner, m: Meeting, name: string, comment: string, sends: boolean, other: Other | null = null): void {
    const { response, mail: kind, word } = ANSWERS[name]!
    said(m, me(owner), response, kind, word, comment, sends, other)
    if (name === 'decline') drop(owner, m)
    else change(owner, m, { response: { response, time: nowText() }, showAs: name === 'accept' ? 'busy' : 'tentative' })
  }
}

export const CALENDAR_FOLLOWS = [`${DOCS}/api/resources/event`, `${DOCS}/api/user-post-events`, `${DOCS}/api/calendar-getschedule`, `${DOCS}/outlook-get-free-busy-schedule`, `${DOCS}/api/user-list-calendarview`, `${DOCS}/api/place-list`]
export const CALENDAR_REFUSALS: readonly Refusal[] = [
  { what: "Somebody else's calendar with the rights of a person", answer: '403 ErrorAccessDenied', document: `${DOCS}/outlook-get-shared-events-calendars` },
  { what: 'Free times of more than 20 people, or of 62 days or more', answer: '400', document: `${DOCS}/outlook-get-free-busy-schedule#limits-and-error-conditions` },
  { what: 'Free times of an address that nobody has', answer: '200, with an error in the entry of that address', document: `${DOCS}/outlook-get-free-busy-schedule#limits-and-error-conditions` },
  { what: 'A time zone that is not known', answer: '400 TimeZoneNotSupportedException', document: `${DOCS}/api/resources/datetimetimezone` },
  { what: 'An end before the start; a whole day that does not begin at midnight', answer: '400', document: `${DOCS}/api/resources/event#properties` },
  { what: 'An attendee who cancels the meeting or moves it', answer: '400 ErrorInvalidRequest', document: `${DOCS}/api/event-cancel` },
  { what: 'A date of a series that is moved over the next one', answer: '400 ErrorOccurrenceCrossingBoundary', document: `${DOCS}/api/event-update` },
  { what: 'A list of dates without its time window', answer: '400 ErrorInvalidParameter', document: `${DOCS}/api/user-list-calendarview` },
  { what: "A series without the day of its start, or with another one", answer: '400 ErrorPropertyValidationFailure', document: `${DOCS}/outlook-schedule-recurring-events` },
  { what: 'A text without the part that says how to join the meeting', answer: 'the event is written, and is no online meeting any more', document: `${DOCS}/api/event-update` },
  { what: 'A room that is taken', answer: 'the meeting is made, and the room declines', document: `${DOCS}/api/user-post-events` },
]
