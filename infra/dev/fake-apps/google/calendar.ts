/**
 * The calendars of the made-up Google Workspace (BAS-3, #1982): what the Calendar API v3 does.
 *
 * - https://developers.google.com/workspace/calendar/api/v3/reference and the guides beside it
 * - https://developers.google.com/workspace/calendar/api/guides/recurringevents
 * - https://developers.google.com/workspace/calendar/api/guides/sync
 * - https://developers.google.com/workspace/calendar/api/guides/errors
 *
 * An event is one thing with one id in the calendars of everybody who is invited; only its organizer changes what they share.
 */
import { createHash, randomBytes } from 'node:crypto'
import { formatOf, momentOf, wall } from '../clock.ts'
import { BadCommand, isRecord, listIn, onlyFields, textIn, type Input, type Refusal } from '../core.ts'
import { accountIn, accountOf, inCompany, ofCompany, ROOMS, type Account } from './accounts.ts'
import { API_HOST, GOOGLE_DOCS, GoogleError, rateLimit, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { CHANNEL_BODY, CHANNEL_REFUSALS, createChannels } from './channels.ts'
import type { Gmail } from './gmail.ts'
import { scopesOf } from './scopes.ts'

const DOCS = `${GOOGLE_DOCS}/calendar/api`
const DAY = 86_400_000
const WEEK = 7 * DAY
/** "10,000 per minute per project" and "600 per minute per user per project" */
const MOST = { project: 10_000, person: 600 }

/** A moment with the zone in which it was given, or a whole day. */
interface When { at: number; zone: string | null; day: boolean }
interface Guest { email: string; displayName?: string; optional?: boolean; resource?: boolean; responseStatus: string; comment?: string; additionalGuests?: number }
/** What the organizer says and everybody sees. */
interface Shared {
  summary?: string
  description?: string
  location?: string
  start: When
  end: When
  guests: Guest[]
  visibility?: string
  colorId?: string
  attachments?: unknown[]
  conference?: Record<string, unknown>
  guestsCanModify?: boolean
  guestsCanInviteOthers?: boolean
  guestsCanSeeOtherGuests?: boolean
  marks: Record<string, string>
  source?: unknown
  status: string
}
/** What each calendar has of its own. */
interface Own { gone: boolean; transparency?: string; marks: Record<string, string>; reminders?: unknown }
interface Event {
  id: string
  /** The calendar of the organizer. */
  home: string
  creator: string
  shared: Shared
  recurrence: string[] | null
  /** Single dates of a series that are other than the rest, by the time at which they would have been. */
  dates: Map<number, Partial<Shared>>
  own: Map<string, Own>
  created: string
  updated: string
  sequence: number
  type: string
  /** The number of the last change, for `syncToken`. */
  change: number
  version: number
}
interface Calendar { id: string; owner: Account; summary: string; zone: string; primary: boolean; description?: string; shares: Map<string, string> }
/** A date in a list: the event itself, or one of a series. */
interface Seen { of: Event; key: number | null; shared: Shared }

const ROLES = ['none', 'freeBusyReader', 'reader', 'writer', 'owner']
const EVENT = ['kind', 'etag', 'id', 'status', 'htmlLink', 'created', 'updated', 'summary', 'description', 'location', 'colorId', 'creator', 'organizer', 'start', 'end', 'endTimeUnspecified', 'recurrence', 'recurringEventId', 'originalStartTime', 'transparency', 'visibility', 'iCalUID', 'sequence', 'attendees', 'attendeesOmitted', 'extendedProperties', 'hangoutLink', 'conferenceData', 'gadget', 'anyoneCanAddSelf', 'guestsCanInviteOthers', 'guestsCanModify', 'guestsCanSeeOtherGuests', 'privateCopy', 'locked', 'reminders', 'source', 'workingLocationProperties', 'outOfOfficeProperties', 'focusTimeProperties', 'attachments', 'birthdayProperties', 'eventType', 'eventLabelId']

const wrong = (message: string, reason = 'invalid', location?: string) => new GoogleError(400, reason, message, location ? { location, locationType: 'parameter' } : {})
const missing = (message = 'Not Found') => new GoogleError(404, 'notFound', message)
const zoneKnown = (zone: unknown): zone is string => {
  try {
    return typeof zone === 'string' && zone !== '' && (formatOf(zone), true)
  } catch {
    return false
  }
}
/** `2026-12-28T10:00:00+01:00` on the clock of a zone. */
function written(moment: number, zone: string): string {
  const clock = wall(moment, zone)
  const minutes = Math.round((clock - Math.floor(moment / 1000) * 1000) / 60_000)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${new Date(clock).toISOString().slice(0, 19)}${minutes === 0 ? 'Z' : `${minutes < 0 ? '-' : '+'}${two(Math.floor(Math.abs(minutes) / 60))}:${two(Math.abs(minutes) % 60)}`}`
}
const RFC3339 = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/i
/** A bound in the query: "with mandatory time zone offset". */
function boundIn(query: URLSearchParams, name: string): number | null {
  const text = query.get(name)
  if (text === null) return null
  if (!RFC3339.test(text) || !/(Z|[+-]\d\d:\d\d)$/i.test(text) || Number.isNaN(Date.parse(text))) throw new GoogleError(400, 'badRequest', 'Bad Request')
  return Date.parse(text)
}
const instanceId = (id: string, key: number, day: boolean) => `${id}_${new Date(key).toISOString().replace(/[-:]/g, '').slice(0, day ? 8 : 15)}${day ? '' : 'Z'}`

// ── Series ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
interface Rule { freq: string; interval: number; count: number | null; until: number | null; byDay: { nth: number; day: number }[]; byMonthDay: number[]; byMonth: number[] }
const stamp = (text: string, zone: string, day: boolean): number => {
  const found = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/.exec(text)
  if (!found) throw wrong(`Invalid value for: ${text.slice(0, 60)} is no date of RFC 5545.`)
  const [, y, m, d, h = '0', min = '0', s = '0', utc] = found
  const clock = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(min), Number(s))
  return utc || day ? clock : momentOf(clock, zone)
}
function ruleOf(line: string, zone: string, day: boolean): Rule {
  const parts = Object.fromEntries(line.slice(6).split(';').filter(Boolean).map(p => p.split('=') as [string, string]))
  const odd = Object.keys(parts).find(name => !['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'WKST'].includes(name))
  const numbers = (text: string | undefined) => (text ?? '').split(',').filter(Boolean).map(Number)
  const byDay = (parts.BYDAY ?? '').split(',').filter(Boolean).map(text => /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(text)).map(m => ({ nth: Number(m?.[1] ?? 0), day: WEEKDAYS.indexOf(m?.[2] ?? '') }))
  const rule: Rule = { freq: parts.FREQ ?? '', interval: Number(parts.INTERVAL ?? 1), count: parts.COUNT === undefined ? null : Number(parts.COUNT), until: parts.UNTIL === undefined ? null : stamp(parts.UNTIL, zone, day) + (parts.UNTIL.includes('T') || day ? 0 : DAY - 1000), byDay, byMonthDay: numbers(parts.BYMONTHDAY), byMonth: numbers(parts.BYMONTH) }
  const bad = odd !== undefined || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(rule.freq) || !Number.isInteger(rule.interval) || rule.interval < 1 || (rule.count !== null && (!Number.isInteger(rule.count) || rule.count < 1)) || (rule.count !== null && rule.until !== null) || byDay.some(d => d.day < 0) || [...rule.byMonthDay, ...rule.byMonth].some(n => !Number.isInteger(n) || n === 0)
  if (bad) throw wrong('Invalid recurrence rule.')
  return rule
}
/** The days of a rule from the first one on, as midnights in UTC of the clock on the wall. At most ten years, or 5,000 dates. */
function* daysOf(rule: Rule, first: number): Generator<number> {
  const start = new Date(first)
  const [startWeek, startMonth] = [Math.floor((first / DAY + 3) / 7), start.getUTCFullYear() * 12 + start.getUTCMonth()]
  for (let i = 0; i < 3700; i++) {
    const date = new Date(first + i * DAY)
    const [weekday, monthDay, month] = [date.getUTCDay(), date.getUTCDate(), date.getUTCMonth()]
    const last = new Date(Date.UTC(date.getUTCFullYear(), month + 1, 0)).getUTCDate()
    const fits = {
      DAILY: () => i % rule.interval === 0 && (rule.byDay.length === 0 || rule.byDay.some(d => d.day === weekday)),
      WEEKLY: () => (Math.floor((date.getTime() / DAY + 3) / 7) - startWeek) % rule.interval === 0 && (rule.byDay.length === 0 ? weekday === start.getUTCDay() : rule.byDay.some(d => d.day === weekday)),
      MONTHLY: () => (date.getUTCFullYear() * 12 + month - startMonth) % rule.interval === 0 && onDay(),
      YEARLY: () => (date.getUTCFullYear() - start.getUTCFullYear()) % rule.interval === 0 && (rule.byMonth.length > 0 || month === start.getUTCMonth()) && onDay(),
    }[rule.freq as 'DAILY']
    const onDay = (): boolean => {
      if (rule.byDay.length > 0) return rule.byDay.some(d => d.day === weekday && (d.nth === 0 || (d.nth > 0 ? Math.ceil(monthDay / 7) === d.nth : Math.ceil((last - monthDay + 1) / 7) === -d.nth))) && (rule.byMonthDay.length === 0 || rule.byMonthDay.includes(monthDay))
      return rule.byMonthDay.length > 0 ? rule.byMonthDay.some(n => (n > 0 ? n === monthDay : last + n + 1 === monthDay)) : monthDay === start.getUTCDate()
    }
    if ((rule.byMonth.length === 0 || rule.byMonth.includes(month + 1)) && fits()) yield date.getTime()
  }
}

export interface CalendarArea extends Api {
  readonly calendars: () => readonly Calendar[]
}

export function createCalendar(base: Base, gmail: Gmail): CalendarArea {
  const { around, identity } = base
  const channels = createChannels(base, 'calendar')
  let calendars = new Map<string, Calendar>()
  let events = new Map<string, Event>()
  let counter = 1
  let forgotten = 0
  let told: { at: string; to: string; what: string; summary: string; event: string }[] = []
  /** What everybody in the company sees of the calendar of everybody else. */
  let company = 'freeBusyReader'
  const now = () => around.now().getTime()

  // ── Calendars, and who may do what with them ──────────────────────────────────────────────────────────────────────

  function calendarOf(id: string): Calendar | undefined {
    const known = calendars.get(id.toLowerCase())
    if (known) return known
    const account = accountOf(id)
    if (!account || account.kind === 'group' || account.mail !== id.toLowerCase() || !identity.isThere(account)) return undefined
    const made: Calendar = { id: account.mail, owner: account, summary: account.kind === 'room' ? account.name : account.mail, zone: account.zone, primary: true, shares: new Map() }
    calendars.set(made.id, made)
    return made
  }
  function roleOf(calendar: Calendar, account: Account): string {
    if (calendar.owner === account) return 'owner'
    const given = [calendar.shares.get(account.mail), ...[...calendar.shares].filter(([who]) => accountOf(who)?.members.includes(account.mail)).map(([, role]) => role), inCompany(account) && inCompany(calendar.owner) ? (calendar.shares.get('domain') ?? (calendar.primary ? company : 'none')) : 'none']
    return ROLES[Math.max(...given.map(role => ROLES.indexOf(role ?? 'none')))]!
  }
  const holds = (role: string, needed: string) => ROLES.indexOf(role) >= ROLES.indexOf(needed)
  function calendarIn(c: GoogleCall, needed: string, id = c.at.calendar!): { calendar: Calendar; role: string } {
    const calendar = calendarOf(id === 'primary' ? c.account.mail : id)
    const role = calendar ? roleOf(calendar, c.account) : 'none'
    // Who may not even see when somebody is busy does not hear that the calendar is there
    if (!calendar || role === 'none') throw missing()
    if (!holds(role, needed)) throw new GoogleError(403, needed === 'writer' ? 'requiredAccessLevel' : 'forbidden', needed === 'writer' ? 'You need to have writer access to this calendar.' : 'Forbidden', { domain: 'calendar' })
    return { calendar, role }
  }

  // ── Dates ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  function whenIn(value: unknown, field: 'start' | 'end', zone: string, series: boolean): When {
    if (!isRecord(value) || (value.date === undefined && value.dateTime === undefined)) throw wrong(`Missing ${field} time.`, 'required')
    if (value.timeZone !== undefined && value.timeZone !== null && !zoneKnown(value.timeZone)) throw wrong(`Invalid time zone definition for ${field} time.`)
    if (value.date !== undefined && value.date !== null) {
      if (value.dateTime) throw wrong('Invalid start time: date and dateTime cannot both be given.')
      if (typeof value.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value.date) || Number.isNaN(Date.parse(value.date))) throw wrong(`Invalid value for: Invalid format: "${String(value.date).slice(0, 40)}"`)
      return { at: Date.parse(value.date), zone: null, day: true }
    }
    const text = value.dateTime
    if (typeof text !== 'string' || !RFC3339.test(text) || Number.isNaN(Date.parse(text))) throw wrong(`Invalid value for: Invalid format: "${String(text).slice(0, 40)}"`)
    const offset = /(Z|[+-]\d\d:\d\d)$/i.test(text)
    const named = value.timeZone as string | undefined
    // "A time zone offset is required unless a time zone is explicitly specified in timeZone"
    if (!offset && !named) throw wrong(`Missing time zone definition for ${field} time.`, 'required')
    if (series && !named) throw wrong(`Missing time zone definition for ${field} time.`, 'required')
    return { at: offset ? Date.parse(text) : momentOf(Date.parse(`${text}Z`), named!), zone: named ?? zone, day: false }
  }
  const shownWhen = (w: When, zone: string): Record<string, string> => (w.day ? { date: new Date(w.at).toISOString().slice(0, 10) } : { dateTime: written(w.at, zone), timeZone: w.zone ?? zone })
  /** Where a time stands on the line of moments; a whole day begins at midnight where the calendar is. */
  const moment = (w: When, zone: string) => (w.day ? momentOf(w.at, zone) : w.at)

  function recurrenceIn(value: unknown, start: When): string[] | null {
    if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) return null
    if (!Array.isArray(value) || value.some(line => typeof line !== 'string' || !/^(RRULE:|EXDATE[;:]|RDATE[;:])/.test(line))) throw wrong('Invalid recurrence rule.')
    const lines = value as string[]
    const zone = start.zone ?? 'UTC'
    if (!lines.some(line => line.startsWith('RRULE:') || line.startsWith('RDATE'))) throw wrong('Invalid recurrence rule.')
    for (const line of lines) if (line.startsWith('RRULE:')) ruleOf(line, zone, start.day)
    else stamps(line, zone, start.day)
    return lines
  }
  const stamps = (line: string, zone: string, day: boolean): number[] => {
    const [head = '', list = ''] = line.split(':')
    return list.split(',').map(text => stamp(text, /TZID=([^;:]+)/.exec(head)?.[1] ?? zone, day))
  }
  /** The dates of a series between two moments, by the time at which the rule puts them. */
  function keysOf(e: Event, until: number): number[] {
    const { start } = e.shared
    const zone = start.zone ?? 'UTC'
    const lines = e.recurrence!
    const first = start.day ? start.at : wall(start.at, zone)
    const clock = first % DAY
    const out = new Set<number>()
    for (const line of lines.filter(l => l.startsWith('RRULE:'))) {
      const rule = ruleOf(line, zone, start.day)
      let found = 0
      for (const day of daysOf(rule, first - clock)) {
        const key = start.day ? day : momentOf(day + clock, zone)
        if (key < start.at) continue
        if ((rule.until !== null && key > rule.until) || (rule.count !== null && found >= rule.count) || key > until + 400 * DAY || found > 5000) break
        found++
        out.add(key)
      }
    }
    for (const line of lines.filter(l => l.startsWith('RDATE'))) for (const key of stamps(line, zone, start.day)) out.add(key)
    for (const line of lines.filter(l => l.startsWith('EXDATE'))) for (const key of stamps(line, zone, start.day)) out.delete(key)
    return [...out].sort((a, b) => a - b)
  }
  function dateOf(e: Event, key: number): Seen {
    const long = e.shared.end.at - e.shared.start.at
    const plain: Shared = { ...e.shared, start: { ...e.shared.start, at: key }, end: { ...e.shared.end, at: key + long } }
    return { of: e, key, shared: { ...plain, ...e.dates.get(key) } }
  }
  /** `abc` is an event, `abc_20261228T090000Z` one date of it. */
  function seenOf(id: string): Seen | undefined {
    const event = events.get(id)
    if (event) return { of: event, key: null, shared: event.shared }
    const found = /^(.+)_(\d{8}(?:T\d{6}Z)?)$/.exec(id)
    const series = found ? events.get(found[1]!) : undefined
    if (!found || !series?.recurrence) return undefined
    const key = stamp(found[2]!, 'UTC', series.shared.start.day)
    return keysOf(series, key).includes(key) || series.dates.has(key) ? dateOf(series, key) : undefined
  }

  // ── How an event looks ────────────────────────────────────────────────────────────────────────────────────────────

  const guestOf = (calendar: Calendar, shared: Shared) => shared.guests.find(g => g.email.toLowerCase() === calendar.id)
  const goneFrom = (seen: Seen, calendar: Calendar) => {
    const { of: e, shared } = seen
    if (e.shared.status === 'cancelled' || shared.status === 'cancelled') return true
    return e.own.get(calendar.id)?.gone === true || (e.home !== calendar.id && !guestOf(calendar, shared))
  }
  const idOf = (seen: Seen) => (seen.key === null ? seen.of.id : instanceId(seen.of.id, seen.key, seen.of.shared.start.day))
  const etag = (seen: Seen) => `"${3_500_000_000_000 + seen.of.version * 2}"`
  const nameOf = (mail: string) => accountOf(mail)?.name ?? calendars.get(mail)?.summary
  function shown(seen: Seen, calendar: Calendar, role: string, zone: string, most: number | null = null): Record<string, unknown> {
    const { of: e, key, shared } = seen
    const own = e.own.get(calendar.id)
    const inSeries = key === null ? {} : { recurringEventId: e.id, originalStartTime: shownWhen({ ...e.shared.start, at: key }, zone) }
    if (goneFrom(seen, calendar)) return { kind: 'calendar#event', etag: etag(seen), id: idOf(seen), status: 'cancelled', ...inSeries }
    const about = { kind: 'calendar#event', etag: etag(seen), id: idOf(seen) }
    const times = { start: shownWhen(shared.start, zone), end: shownWhen(shared.end, zone), ...(e.recurrence && key === null ? { recurrence: e.recurrence } : {}), ...inSeries }
    // "Provides read access to free/busy information", and a private event is no more than that to a reader
    if (!holds(role, 'reader') || (shared.visibility === 'private' && !holds(role, 'writer'))) return { ...about, status: shared.status, ...times, visibility: 'private', ...(own?.transparency === 'transparent' ? { transparency: 'transparent' } : {}), iCalUID: `${e.id}@google.com` }
    const self = (mail: string) => (mail === calendar.id ? { self: true } : {})
    const person = (mail: string) => ({ email: mail, ...(nameOf(mail) && nameOf(mail) !== mail ? { displayName: nameOf(mail) } : {}), ...self(mail) })
    const hidden = shared.guestsCanSeeOtherGuests === false && e.home !== calendar.id
    const guests = shared.guests.filter(g => !hidden || g.email.toLowerCase() === calendar.id).map(g => ({ ...g, ...(g.email.toLowerCase() === e.home ? { organizer: true } : {}), ...self(g.email.toLowerCase()) }))
    const omitted = most !== null && guests.length > most
    return {
      ...about, status: shared.status, htmlLink: `https://www.google.com/calendar/event?eid=${Buffer.from(`${idOf(seen)} ${calendar.id}`).toString('base64url')}`, created: e.created, updated: e.updated,
      ...(shared.summary === undefined ? {} : { summary: shared.summary }), ...(shared.description === undefined ? {} : { description: shared.description }), ...(shared.location === undefined ? {} : { location: shared.location }), ...(shared.colorId === undefined ? {} : { colorId: shared.colorId }),
      creator: person(e.creator), organizer: person(e.home), ...times, ...(own?.transparency === 'transparent' ? { transparency: 'transparent' } : {}), ...(shared.visibility && shared.visibility !== 'default' ? { visibility: shared.visibility } : {}),
      iCalUID: `${e.id}@google.com`, sequence: e.sequence, ...(shared.guests.length > 0 ? { attendees: omitted ? guests.filter(g => 'self' in g) : guests, ...(omitted ? { attendeesOmitted: true } : {}) } : {}),
      ...(Object.keys(shared.marks).length + Object.keys(own?.marks ?? {}).length > 0 ? { extendedProperties: { ...(Object.keys(own?.marks ?? {}).length > 0 ? { private: own!.marks } : {}), ...(Object.keys(shared.marks).length > 0 ? { shared: shared.marks } : {}) } } : {}),
      ...(shared.conference ? { hangoutLink: (shared.conference.entryPoints as { uri: string }[])[0]!.uri, conferenceData: shared.conference } : {}),
      ...(shared.guestsCanModify ? { guestsCanModify: true } : {}), ...(shared.guestsCanInviteOthers === false ? { guestsCanInviteOthers: false } : {}), ...(shared.guestsCanSeeOtherGuests === false ? { guestsCanSeeOtherGuests: false } : {}),
      reminders: own?.reminders ?? { useDefault: true }, ...(shared.source ? { source: shared.source } : {}), ...(shared.attachments?.length ? { attachments: shared.attachments } : {}), eventType: e.type,
    }
  }

  // ── What is in an event ───────────────────────────────────────────────────────────────────────────────────────────

  function guestsIn(value: unknown, before: readonly Guest[]): Guest[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw wrong('Invalid value for: attendees is a list.')
    if (value.length > 200) throw new GoogleError(403, 'calendarUsageLimitsExceeded', 'An event has at most 200 guests.', { domain: 'usageLimits' })
    const out: Guest[] = []
    for (const entry of value) {
      if (!isRecord(entry) || typeof entry.email !== 'string') throw wrong('Missing attendee email.', 'required')
      if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(entry.email)) throw wrong('Invalid attendee email.')
      const status = entry.responseStatus ?? before.find(g => g.email.toLowerCase() === (entry.email as string).toLowerCase())?.responseStatus ?? 'needsAction'
      if (!['needsAction', 'declined', 'tentative', 'accepted'].includes(status as string)) throw wrong(`Invalid value for: responseStatus ${String(status).slice(0, 40)}`)
      if (out.some(g => g.email.toLowerCase() === (entry.email as string).toLowerCase())) continue
      const room = ROOMS.some(r => r.mail === (entry.email as string).toLowerCase())
      const name = typeof entry.displayName === 'string' ? entry.displayName : nameOf(entry.email.toLowerCase())
      out.push({ email: entry.email, ...(name ? { displayName: name } : {}), ...(entry.optional === true ? { optional: true } : {}), ...(room || entry.resource === true ? { resource: true } : {}), responseStatus: status as string, ...(typeof entry.comment === 'string' ? { comment: entry.comment } : {}) })
    }
    return out
  }
  const marksIn = (value: unknown, kind: 'private' | 'shared'): Record<string, string> | undefined => {
    const held = isRecord(value) ? value[kind] : undefined
    if (held === undefined || held === null) return undefined
    if (!isRecord(held) || Object.entries(held).some(([key, v]) => (typeof v !== 'string' && v !== null) || key.length > 44 || String(v).length > 1024) || Object.keys(held).length > 300) throw wrong('Invalid extended properties: a name has at most 44 characters and a value at most 1024.')
    return Object.fromEntries(Object.entries(held).filter((entry): entry is [string, string] => entry[1] !== null))
  }
  function meet(): Record<string, unknown> {
    const letters = [...randomBytes(10)].map(b => 'abcdefghijkmnopqrstuvwxyz'[b % 25]!).join('')
    const id = `${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7)}`
    return { createRequest: { requestId: id, conferenceSolutionKey: { type: 'hangoutsMeet' }, status: { statusCode: 'success' } }, entryPoints: [{ entryPointType: 'video', uri: `https://meet.google.com/${id}`, label: `meet.google.com/${id}` }], conferenceSolution: { key: { type: 'hangoutsMeet' }, name: 'Google Meet' }, conferenceId: id }
  }
  /** The fields of the body over those of before. With PUT nothing of before stays but what only Google writes. */
  function sharedIn(c: GoogleCall, before: Shared | null, zone: string, series: boolean): Shared {
    const b = c.body
    const kept = c.call.method === 'PATCH' && before ? before : null
    const text = (field: 'summary' | 'description' | 'location' | 'colorId'): string | undefined => {
      const value = b[field]
      if (value === null) return undefined
      if (value === undefined) return kept?.[field]
      if (typeof value !== 'string') throw wrong(`Invalid value for: ${field}`)
      if (field === 'description' && value.length > 8192) throw wrong('Invalid value for: description has at most 8192 characters.')
      return value
    }
    const start = b.start === undefined && kept ? kept.start : whenIn(b.start, 'start', zone, series)
    const end = b.end === undefined && kept ? kept.end : whenIn(b.end, 'end', zone, series)
    if (start.day !== end.day) throw wrong('Invalid start time: the start and the end are both days or both times.')
    if (end.at < start.at || (start.day && end.at === start.at)) throw wrong('The specified time range is empty.', 'timeRangeEmpty', 'timeMax')
    const oneOf = (field: 'visibility' | 'status', values: readonly string[]): string | undefined => {
      const value = b[field] ?? kept?.[field]
      if (value !== undefined && !values.includes(value as string)) throw wrong(`Invalid value for: ${field}`)
      return value as string | undefined
    }
    const yes = (field: 'guestsCanModify' | 'guestsCanInviteOthers' | 'guestsCanSeeOtherGuests') => (b[field] === undefined ? kept?.[field] : b[field] === true)
    let conference = before?.conference
    // "Version 0 assumes no conference data support and ignores conference data in the event's body"
    if (c.query.get('conferenceDataVersion') === '1' && b.conferenceData !== undefined) {
      if (b.conferenceData === null) conference = undefined
      else if (isRecord(b.conferenceData) && isRecord(b.conferenceData.createRequest)) {
        const request = b.conferenceData.createRequest
        if (typeof request.requestId !== 'string' || request.requestId === '') throw wrong('Invalid conference data: createRequest has a requestId.')
        // The same requestId once more makes no second one
        if ((conference?.createRequest as { requestId?: string } | undefined)?.requestId !== request.requestId) conference = { ...meet(), createRequest: { requestId: request.requestId, conferenceSolutionKey: { type: 'hangoutsMeet' }, status: { statusCode: 'success' } } }
      }
    }
    const attachments = c.query.get('supportsAttachments') === 'true' && b.attachments !== undefined ? b.attachments : before?.attachments
    if (Array.isArray(attachments) && attachments.length > 25) throw wrong('Invalid value for: an event has at most 25 attachments.')
    const summary = text('summary'), description = text('description'), location = text('location'), colorId = text('colorId')
    const visibility = oneOf('visibility', ['default', 'public', 'private', 'confidential'])
    return {
      ...(summary === undefined ? {} : { summary }), ...(description === undefined ? {} : { description }), ...(location === undefined ? {} : { location }), ...(colorId === undefined ? {} : { colorId }),
      start, end, guests: b.attendees === undefined && kept ? kept.guests : guestsIn(b.attendees, before?.guests ?? []), ...(visibility ? { visibility } : {}), ...(Array.isArray(attachments) ? { attachments } : {}), ...(conference ? { conference } : {}),
      ...(yes('guestsCanModify') === undefined ? {} : { guestsCanModify: yes('guestsCanModify')! }), ...(yes('guestsCanInviteOthers') === undefined ? {} : { guestsCanInviteOthers: yes('guestsCanInviteOthers')! }), ...(yes('guestsCanSeeOtherGuests') === undefined ? {} : { guestsCanSeeOtherGuests: yes('guestsCanSeeOtherGuests')! }),
      marks: marksIn(b.extendedProperties, 'shared') ?? kept?.marks ?? {}, ...(b.source ?? kept?.source ? { source: b.source ?? kept?.source } : {}), status: oneOf('status', ['confirmed', 'tentative', 'cancelled']) ?? 'confirmed',
    }
  }
  function ownIn(c: GoogleCall, e: Event, calendar: Calendar): void {
    const own = e.own.get(calendar.id) ?? { gone: false, marks: {} }
    const { transparency, reminders } = c.body
    if (transparency !== undefined && !['opaque', 'transparent'].includes(transparency as string)) throw wrong('Invalid value for: transparency')
    e.own.set(calendar.id, { ...own, ...(transparency === undefined ? {} : { transparency: transparency as string }), ...(reminders === undefined ? {} : { reminders }), marks: marksIn(c.body.extendedProperties, 'private') ?? own.marks })
  }

  // ── Everybody hears of it ─────────────────────────────────────────────────────────────────────────────────────────

  const onCalendars = (e: Event, shared = e.shared) => [...new Set([e.home, ...e.shared.guests.map(g => g.email.toLowerCase()), ...shared.guests.map(g => g.email.toLowerCase())])]
  function changed(e: Event, also: readonly string[] = []): void {
    e.change = ++counter
    e.version++
    e.updated = around.now().toISOString()
    for (const id of new Set([...onCalendars(e), ...[...e.dates.values()].flatMap(d => (d.guests ?? []).map(g => g.email.toLowerCase())), ...also])) if (calendarOf(id)) channels.tell(`calendars/${id}/events`, 'exists')
  }
  /** Rooms say at once whether they are free. */
  function rooms(e: Event, shared: Shared): void {
    for (const guest of shared.guests.filter(g => g.resource && g.responseStatus === 'needsAction')) {
      const calendar = calendarOf(guest.email)
      if (!calendar) continue
      const [from, until] = [moment(shared.start, calendar.zone), moment(shared.end, calendar.zone)]
      guest.responseStatus = busyOf(calendar, from, until, e).length > 0 ? 'declined' : 'accepted'
    }
  }
  /** "all", "externalOnly" (so when nothing is said) or "none". */
  function updatesIn(c: GoogleCall): string {
    const asked = c.query.get('sendUpdates') ?? (c.query.get('sendNotifications') === 'true' ? 'all' : c.query.get('sendNotifications') === 'false' ? 'none' : 'externalOnly')
    if (!['all', 'externalOnly', 'none'].includes(asked)) throw wrong(`Invalid value for: sendUpdates ${asked.slice(0, 40)}`)
    return asked
  }
  function tell(how: string, e: Event, shared: Shared, to: readonly string[], what: 'invitation' | 'update' | 'cancellation'): void {
    const word = { invitation: 'Invitation', update: 'Updated invitation', cancellation: 'Canceled event' }[what]
    for (const mail of to) {
      const inside = ofCompany(mail) || accountOf(mail)?.kind === 'room'
      if (how === 'none' || mail === e.home || accountOf(mail)?.kind === 'room' || (how === 'externalOnly' && inside)) continue
      told.push({ at: around.now().toISOString(), to: mail, what, summary: shared.summary ?? '', event: e.id })
      const organizer = accountOf(e.home)
      const at = new Date(shared.start.at).toISOString()
      const stampOf = (w: When) => new Date(w.at).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
      const ics = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:${what === 'cancellation' ? 'CANCEL' : 'REQUEST'}\r\nBEGIN:VEVENT\r\nUID:${e.id}@google.com\r\nSEQUENCE:${e.sequence}\r\nDTSTART:${stampOf(shared.start)}\r\nDTEND:${stampOf(shared.end)}\r\nSUMMARY:${(shared.summary ?? '').replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n')}\r\nORGANIZER:mailto:${e.home}\r\nATTENDEE:mailto:${mail}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
      if (inside && accountOf(mail)) gmail.arrive(mail, { from: { name: organizer?.name ?? '', mail: e.home }, subject: `${word}: ${shared.summary ?? '(No title)'} @ ${at}`, text: `${shared.summary ?? '(No title)'}\n${at}\n${shared.location ?? ''}`, files: [{ name: 'invite.ics', type: 'text/calendar', bytes: Buffer.from(ics) }] })
    }
  }

  // ── Free times ────────────────────────────────────────────────────────────────────────────────────────────────────

  function onCalendar(calendar: Calendar, from: number, until: number, singles: boolean): Seen[] {
    const out: Seen[] = []
    for (const e of events.values()) {
      const all: Seen[] = !e.recurrence ? [{ of: e, key: null, shared: e.shared }] : singles ? [...new Set([...keysOf(e, until), ...e.dates.keys()])].sort((a, b) => a - b).map(key => dateOf(e, key)) : [{ of: e, key: null, shared: e.shared }, ...[...e.dates.keys()].map(key => dateOf(e, key))]
      for (const seen of all) {
        const mine = e.home === calendar.id || guestOf(calendar, seen.shared) !== undefined || e.own.has(calendar.id)
        // A series is there as long as one of its dates may be
        const ends = e.recurrence && seen.key === null ? Infinity : moment(seen.shared.end, calendar.zone)
        if (mine && moment(seen.shared.start, calendar.zone) < until && ends > from) out.push(seen)
      }
    }
    return out
  }
  function busyOf(calendar: Calendar, from: number, until: number, except?: Event): { start: number; end: number }[] {
    const spans = onCalendar(calendar, from, until, true)
      .filter(s => s.of !== except && !goneFrom(s, calendar) && s.of.own.get(calendar.id)?.transparency !== 'transparent' && (s.of.home === calendar.id || guestOf(calendar, s.shared)?.responseStatus !== 'declined'))
      .map(s => ({ start: Math.max(from, moment(s.shared.start, calendar.zone)), end: Math.min(until, moment(s.shared.end, calendar.zone)) }))
      .sort((a, b) => a.start - b.start)
    const out: { start: number; end: number }[] = []
    for (const span of spans) {
      const last = out.at(-1)
      if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
      else out.push({ ...span })
    }
    return out
  }
  function freeBusy(c: GoogleCall): Record<string, unknown> {
    const { timeMin, timeMax, timeZone = 'UTC', items, groupExpansionMax = 100, calendarExpansionMax = 50 } = c.body
    const query = new URLSearchParams({ ...(typeof timeMin === 'string' ? { timeMin } : {}), ...(typeof timeMax === 'string' ? { timeMax } : {}) })
    const [from, until] = [boundIn(query, 'timeMin'), boundIn(query, 'timeMax')]
    if (from === null || until === null) throw wrong(`Missing ${from === null ? 'timeMin' : 'timeMax'} parameter.`, 'required')
    if (until <= from) throw wrong('The specified time range is empty.', 'timeRangeEmpty', 'timeMax')
    if (until - from > 92 * DAY) throw wrong('The requested time range is too long.', 'timeRangeTooLong', 'timeMax')
    if (!zoneKnown(timeZone)) throw wrong('Invalid value for: timeZone')
    if (!Array.isArray(items) || items.some(i => !isRecord(i) || typeof i.id !== 'string')) throw wrong('Invalid value for: items is a list of { id }.')
    const groups: Record<string, unknown> = {}
    const ids: string[] = []
    for (const { id } of items as { id: string }[]) {
      const group = accountOf(id)
      if (group?.kind !== 'group') ids.push(id)
      else if (group.members.length > Number(groupExpansionMax)) groups[id] = { errors: [{ domain: 'calendar', reason: 'groupTooBig' }] }
      else {
        groups[id] = { calendars: [...group.members] }
        ids.push(...group.members)
      }
    }
    const found = Object.fromEntries([...new Set(ids)].map((id, i) => {
      if (i >= Math.min(Number(calendarExpansionMax), 50)) return [id, { errors: [{ domain: 'calendar', reason: 'tooManyCalendarsRequested' }], busy: [] }]
      const calendar = calendarOf(id === 'primary' ? c.account.mail : id)
      // Whoever may not see it is told that it is not there, and the others are answered all the same
      if (!calendar || !holds(roleOf(calendar, c.account), 'freeBusyReader')) return [id, { errors: [{ domain: 'global', reason: 'notFound' }], busy: [] }]
      return [id, { busy: busyOf(calendar, from, until).map(span => ({ start: written(span.start, timeZone), end: written(span.end, timeZone) })) }]
    }))
    return { kind: 'calendar#freeBusy', timeMin: new Date(from).toISOString(), timeMax: new Date(until).toISOString(), ...(Object.keys(groups).length > 0 ? { groups } : {}), calendars: found }
  }

  // ── Lists and what changed since ──────────────────────────────────────────────────────────────────────────────────

  /** "There are several query parameters that cannot be specified together with nextSyncToken" */
  const NOT_WITH_SYNC = ['iCalUID', 'orderBy', 'privateExtendedProperty', 'q', 'sharedExtendedProperty', 'timeMin', 'timeMax', 'updatedMin']
  function list(c: GoogleCall): Record<string, unknown> {
    const { calendar, role } = calendarIn(c, 'freeBusyReader')
    const q = c.query
    const singles = q.get('singleEvents') === 'true'
    const token = q.get('syncToken')
    const odd = token === null ? undefined : NOT_WITH_SYNC.find(name => q.has(name))
    if (odd) throw wrong(`Sync token cannot be used with a parameter ${odd}.`, 'invalidParameterCombination', odd)
    if (token !== null && q.get('showDeleted') === 'false') throw wrong('Sync token cannot be used with showDeleted=false.', 'invalidParameterCombination', 'showDeleted')
    if (q.get('orderBy') === 'startTime' && !singles) throw wrong('The requested ordering is not available for the particular query.')
    if (!['startTime', 'updated', null].includes(q.get('orderBy'))) throw wrong('Invalid value for: orderBy')
    const zone = q.get('timeZone') ?? calendar.zone
    if (!zoneKnown(zone)) throw wrong('Invalid value for: timeZone')
    const [from, until, updated] = [boundIn(q, 'timeMin'), boundIn(q, 'timeMax'), boundIn(q, 'updatedMin')]
    if (from !== null && until !== null && until <= from) throw wrong('The specified time range is empty.', 'timeRangeEmpty', 'timeMax')
    const since = token === null ? null : /^sync-(\d+)-(.+)$/.exec(Buffer.from(token, 'base64url').toString())
    const filter = createHash('sha256').update(`${calendar.id}/${singles}/${q.getAll('eventTypes').join()}`).digest('hex').slice(0, 8)
    if (token !== null && (!since || since[2] !== filter || Number(since[1]) < forgotten)) throw new GoogleError(410, 'fullSyncRequired', 'Sync token is no longer valid, a full sync is required.', { domain: 'calendar', location: 'syncToken', locationType: 'parameter' })
    const at = counter

    const words = (q.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const deleted = since !== null || updated !== null || q.get('showDeleted') === 'true'
    const fits = (seen: Seen): boolean => {
      const gone = goneFrom(seen, calendar)
      // "Cancelled instances of recurring events will still be included if showDeleted and singleEvents are both False"
      if (gone && !deleted && !(seen.key !== null && !singles && !goneFrom({ of: seen.of, key: null, shared: seen.of.shared }, calendar))) return false
      if (since && seen.of.change <= Number(since[1])) return false
      if (updated !== null && Date.parse(seen.of.updated) < updated) return false
      if (q.has('iCalUID') && `${seen.of.id}@google.com` !== q.get('iCalUID')) return false
      const types = q.getAll('eventTypes')
      if (types.length > 0 && !types.includes(seen.of.type)) return false
      const marks = (name: string, held: Record<string, string>) => q.getAll(name).every(text => held[text.slice(0, text.indexOf('='))] === text.slice(text.indexOf('=') + 1))
      if (!marks('privateExtendedProperty', seen.of.own.get(calendar.id)?.marks ?? {}) || !marks('sharedExtendedProperty', seen.shared.marks)) return false
      const s = seen.shared
      const text = holds(role, 'reader') ? [s.summary, s.description, s.location, nameOf(seen.of.home), seen.of.home, ...s.guests.flatMap(g => [g.email, g.displayName])].join('\n').toLowerCase() : ''
      return words.every(word => text.includes(word))
    }
    // Without an end a series would go on for ever
    const found = onCalendar(calendar, from ?? -Infinity, until ?? (singles ? now() + 730 * DAY : Infinity), singles).filter(fits)
    if (q.get('orderBy') === 'startTime') found.sort((a, b) => moment(a.shared.start, calendar.zone) - moment(b.shared.start, calendar.zone))
    if (q.get('orderBy') === 'updated') found.sort((a, b) => Date.parse(a.of.updated) - Date.parse(b.of.updated))
    const { items, next } = base.page(c, found, { usual: 250, most: 2500 })
    const most = q.get('maxAttendees') === null ? null : Number(q.get('maxAttendees'))
    const syncs = next.nextPageToken === undefined && !NOT_WITH_SYNC.some(name => !['timeMin', 'timeMax'].includes(name) && q.has(name))
    return {
      kind: 'calendar#events', etag: `"p${counter}"`, summary: calendar.summary, ...(calendar.description ? { description: calendar.description } : {}), updated: around.now().toISOString(), timeZone: calendar.zone, accessRole: role, defaultReminders: role === 'owner' ? [{ method: 'popup', minutes: 10 }] : [],
      ...next, ...(syncs ? { nextSyncToken: Buffer.from(`sync-${at}-${filter}`).toString('base64url') } : {}), items: items.map(seen => shown(seen, calendar, role, zone, most)),
    }
  }

  // ── Changing ──────────────────────────────────────────────────────────────────────────────────────────────────────

  function eventIn(c: GoogleCall, needed: string): { seen: Seen; calendar: Calendar; role: string; zone: string } {
    const { calendar, role } = calendarIn(c, needed)
    const seen = seenOf(c.at.event!)
    if (!seen || (seen.of.home !== calendar.id && !seen.of.own.has(calendar.id) && !guestOf(calendar, seen.shared) && !guestOf(calendar, seen.of.shared))) throw missing()
    const zone = c.query.get('timeZone') ?? calendar.zone
    if (!zoneKnown(zone)) throw wrong('Invalid value for: timeZone')
    return { seen, calendar, role, zone }
  }
  const asked = (c: GoogleCall, seen: Seen) => {
    const wanted = c.call.headers['if-match']
    if (wanted !== undefined && wanted !== '*' && wanted !== etag(seen)) throw new GoogleError(412, 'conditionNotMet', 'Precondition Failed', { location: 'If-Match', locationType: 'header' })
  }
  const mayInvite = (c: GoogleCall, guests: unknown) => {
    if (c.account.kind === 'service' && Array.isArray(guests) && guests.length > 0) throw new GoogleError(403, 'forbiddenForServiceAccounts', 'Service accounts cannot invite attendees without Domain-Wide Delegation of Authority.', { domain: 'calendar' })
  }
  /** Copies of people who are new or no longer there. */
  function spread(e: Event, shared: Shared): void {
    for (const guest of shared.guests) {
      const id = guest.email.toLowerCase()
      const own = e.own.get(id)
      if (calendarOf(id)) e.own.set(id, own ? { ...own, gone: false } : { gone: false, marks: {} })
    }
  }
  function insert(c: GoogleCall): Record<string, unknown> {
    const { calendar, role } = calendarIn(c, 'writer')
    mayInvite(c, c.body.attendees)
    const how = updatesIn(c)
    const { id } = c.body
    if (id !== undefined && (typeof id !== 'string' || !/^[a-v0-9]{5,1024}$/.test(id))) throw wrong('Invalid resource id value.')
    // An id is used up for ever, even when its event was deleted
    if (typeof id === 'string' && events.has(id)) throw new GoogleError(409, 'duplicate', 'The requested identifier already exists.')
    const series = Array.isArray(c.body.recurrence) && c.body.recurrence.length > 0
    const shared = sharedIn(c, null, calendar.zone, series && !(isRecord(c.body.start) && c.body.start.date !== undefined))
    const type = c.body.eventType ?? 'default'
    if (!['default', 'focusTime', 'outOfOffice', 'workingLocation'].includes(type as string)) throw wrong('Invalid value for: eventType')
    const at = around.now().toISOString()
    const e: Event = {
      id: typeof id === 'string' ? id : [...randomBytes(26)].map(b => '0123456789abcdefghijklmnopqrstuv'[b % 32]).join(''), home: calendar.id, creator: c.account.mail, shared, recurrence: recurrenceIn(c.body.recurrence, shared.start), dates: new Map(), own: new Map([[calendar.id, { gone: false, marks: {} }]]), created: at, updated: at, sequence: 0, type: type as string, change: 0, version: around.next(),
    }
    for (const guest of e.shared.guests) if (guest.email.toLowerCase() === calendar.id && !isRecord((c.body.attendees as unknown[]).find(a => isRecord(a) && a.email === guest.email && a.responseStatus !== undefined))) guest.responseStatus = 'accepted'
    ownIn(c, e, calendar)
    spread(e, e.shared)
    rooms(e, e.shared)
    events.set(e.id, e)
    changed(e)
    tell(how, e, e.shared, e.shared.guests.map(g => g.email.toLowerCase()), 'invitation')
    return shown({ of: e, key: null, shared: e.shared }, calendar, role, calendar.zone)
  }
  function change(c: GoogleCall): Record<string, unknown> {
    const { seen, calendar, role, zone } = eventIn(c, 'writer')
    const { of: e, key } = seen
    const how = updatesIn(c)
    asked(c, seen)
    if (goneFrom(seen, calendar) && c.body.status !== 'confirmed') throw c.call.method === 'PATCH' || e.shared.status !== 'cancelled' ? new GoogleError(403, 'forbidden', 'The event was deleted.') : missing()
    mayInvite(c, c.body.attendees)
    const organizes = e.home === calendar.id
    if (!organizes) {
      // A guest answers, and keeps some things for themselves. The rest belongs to the organizer
      const next = c.body.attendees === undefined ? seen.shared.guests : guestsIn(c.body.attendees, seen.shared.guests)
      const mine = next.find(g => g.email.toLowerCase() === calendar.id)
      const others = (guests: readonly Guest[]) => guests.filter(g => g.email.toLowerCase() !== calendar.id).map(g => g.email.toLowerCase()).sort().join()
      const touched = Object.keys(c.body).filter(name => !['attendees', 'attendeesOmitted', 'reminders', 'transparency', 'colorId', 'extendedProperties', 'id', 'kind', 'etag'].includes(name))
      const same = c.call.method === 'PUT' ? touched.every(name => JSON.stringify(c.body[name]) === JSON.stringify(shown(seen, calendar, role, zone)[name])) : touched.length === 0
      if (seen.shared.guestsCanModify !== true && (!same || (c.body.attendeesOmitted !== true && c.body.attendees !== undefined && others(next) !== others(seen.shared.guests)))) throw new GoogleError(403, 'forbiddenForNonOrganizer', 'Shared properties can only be changed by the organizer of the event.', { domain: 'calendar' })
      if (seen.shared.guestsCanModify !== true) {
        if (mine) answer(e, key, calendar.id, mine.responseStatus, mine.comment)
        ownIn(c, e, calendar)
        changed(e)
        return shown(seenOf(idOf(seen))!, calendar, role, zone)
      }
    }
    const series = c.body.recurrence === undefined ? e.recurrence !== null && c.call.method === 'PATCH' : Array.isArray(c.body.recurrence) && c.body.recurrence.length > 0
    const next = sharedIn(c, seen.shared, calendar.zone, key === null && series && !(isRecord(c.body.start) ? c.body.start.date !== undefined : seen.shared.start.day))
    const before = seen.shared.guests.map(g => g.email.toLowerCase())
    const moved = next.start.at !== seen.shared.start.at || next.end.at !== seen.shared.end.at
    // Another time asks everybody again
    if (moved) next.guests = next.guests.map(g => (g.email.toLowerCase() === e.home ? g : { ...g, responseStatus: 'needsAction' }))
    if (key === null) {
      const recurrence = c.body.recurrence === undefined && c.call.method === 'PATCH' ? e.recurrence : recurrenceIn(c.body.recurrence, next.start)
      // Dates of their own do not fit another rule any more
      if (moved || JSON.stringify(recurrence) !== JSON.stringify(e.recurrence)) e.dates.clear()
      e.recurrence = recurrence
      e.shared = next
    } else e.dates.set(key, next)
    if (moved || next.location !== seen.shared.location) e.sequence++
    ownIn(c, e, calendar)
    spread(e, next)
    rooms(e, next)
    const after = next.guests.map(g => g.email.toLowerCase())
    if (next.status === 'cancelled') return cancel(e, key, how, seen.shared), shown({ of: e, key, shared: next }, calendar, role, zone)
    changed(e, before)
    tell(how, e, next, after.filter(m => !before.includes(m)), 'invitation')
    tell(how, e, next, after.filter(m => before.includes(m)), 'update')
    tell(how, e, next, before.filter(m => !after.includes(m)), 'cancellation')
    return shown(seenOf(idOf(seen))!, calendar, role, zone)
  }
  function answer(e: Event, key: number | null, id: string, response: string, comment?: string): void {
    const set = (guests: readonly Guest[]) => guests.map(g => (g.email.toLowerCase() === id ? { ...g, responseStatus: response, ...(comment === undefined ? {} : { comment }) } : g))
    if (key === null) {
      e.shared = { ...e.shared, guests: set(e.shared.guests) }
      for (const [date, own] of e.dates) if (own.guests) e.dates.set(date, { ...own, guests: set(own.guests) })
    } else e.dates.set(key, { ...e.dates.get(key), guests: set(dateOf(e, key).shared.guests) })
  }
  function cancel(e: Event, key: number | null, how: string, shared: Shared): void {
    const guests = shared.guests.map(g => g.email.toLowerCase())
    if (key === null) e.shared = { ...e.shared, status: 'cancelled' }
    else e.dates.set(key, { ...e.dates.get(key), status: 'cancelled' })
    changed(e)
    tell(how, e, shared, guests, 'cancellation')
  }
  function remove(c: GoogleCall): void {
    const { seen, calendar } = eventIn(c, 'writer')
    const how = updatesIn(c)
    asked(c, seen)
    if (goneFrom(seen, calendar)) throw new GoogleError(410, 'deleted', 'Resource has been deleted')
    if (seen.of.home === calendar.id) return cancel(seen.of, seen.key, how, seen.shared)
    // A guest takes it out of their own calendar, which says no
    answer(seen.of, seen.key, calendar.id, 'declined')
    if (seen.key === null) seen.of.own.set(calendar.id, { marks: {}, ...seen.of.own.get(calendar.id), gone: true })
    changed(seen.of)
  }

  const listEntry = (calendar: Calendar, account: Account) => {
    const role = roleOf(calendar, account)
    return { kind: 'calendar#calendarListEntry', etag: '"p1"', id: calendar.id, summary: calendar.summary, ...(calendar.description ? { description: calendar.description } : {}), timeZone: calendar.zone, colorId: '14', backgroundColor: '#9fe1e7', foregroundColor: '#000000', selected: true, accessRole: role, defaultReminders: role === 'owner' ? [{ method: 'popup', minutes: 10 }] : [], ...(calendar.primary && calendar.owner === account ? { primary: true } : {}), conferenceProperties: { allowedConferenceSolutionTypes: ['hangoutsMeet'] } }
  }
  const subscribed = new Map<string, Set<string>>()

  const ALL = ['calendar', 'calendar.app.created', 'calendar.events', 'calendar.events.owned']
  const WRITE = scopesOf(...ALL)
  const READ = scopesOf(...ALL, 'calendar.events.freebusy', 'calendar.events.owned.readonly', 'calendar.events.public.readonly', 'calendar.events.readonly', 'calendar.readonly')
  const BASE = '/calendar/v3'
  const EVENTS = `${BASE}/calendars/{calendar}/events`
  const LIST = ['pageToken', 'syncToken', 'timeZone', 'sharedExtendedProperty', 'showHiddenInvitations', 'iCalUID', 'updatedMin', 'timeMax', 'maxAttendees', 'timeMin', 'singleEvents', 'showDeleted', 'q', 'alwaysIncludeEmail', 'eventTypes', 'maxResults', 'orderBy', 'privateExtendedProperty']
  const SENDS = ['sendUpdates', 'sendNotifications', 'maxAttendees', 'conferenceDataVersion', 'supportsAttachments', 'eventLabelVersion', 'alwaysIncludeEmail']
  const ok = (body: unknown) => ({ status: 200, body })
  const LISTS = scopesOf('calendar', 'calendar.readonly', 'calendar.calendarlist', 'calendar.calendarlist.readonly')
  const CALENDARS = scopesOf('calendar', 'calendar.app.created', 'calendar.calendars')
  const ACLS = scopesOf('calendar', 'calendar.acls')
  const rule = (who: string, role: string) => ({ kind: 'calendar#aclRule', etag: '"00001"', id: who === 'domain' ? 'domain:fabrikam.test' : `${accountOf(who)?.kind === 'group' ? 'group' : 'user'}:${who}`, scope: who === 'domain' ? { type: 'domain', value: 'fabrikam.test' } : { type: accountOf(who)?.kind === 'group' ? 'group' : 'user', value: who }, role })

  const routes: Route[] = [
    { on: `GET ${EVENTS}`, scopes: READ, query: LIST, run: c => ok(list(c)) },
    { on: `POST ${EVENTS}`, scopes: WRITE, query: SENDS, body: EVENT, run: c => ok(insert(c)) },
    {
      on: `POST ${EVENTS}/watch`, scopes: READ, query: LIST, body: CHANNEL_BODY,
      run(c) {
        const { calendar } = calendarIn(c, 'freeBusyReader')
        return ok(channels.open(c, `calendars/${calendar.id}/events`, `https://${API_HOST}${BASE}/calendars/${encodeURIComponent(calendar.id)}/events?alt=json`, { usual: WEEK, longest: 30 * DAY }))
      },
    },
    { on: `POST ${BASE}/channels/stop`, scopes: [...READ, ...LISTS], body: CHANNEL_BODY, run: c => (channels.stop(c), { status: 204 }) },
    {
      on: `GET ${EVENTS}/{event}`, scopes: READ, query: ['maxAttendees', 'alwaysIncludeEmail', 'timeZone'],
      run(c) {
        const { seen, calendar, role, zone } = eventIn(c, 'freeBusyReader')
        return { ...ok(shown(seen, calendar, role, zone, c.query.get('maxAttendees') === null ? null : Number(c.query.get('maxAttendees')))), headers: { etag: etag(seen) } }
      },
    },
    { on: `PUT ${EVENTS}/{event}`, scopes: WRITE, query: SENDS, body: EVENT, run: c => ok(change(c)) },
    { on: `PATCH ${EVENTS}/{event}`, scopes: WRITE, query: SENDS, body: EVENT, run: c => ok(change(c)) },
    { on: `DELETE ${EVENTS}/{event}`, scopes: WRITE, query: ['sendUpdates', 'sendNotifications'], run: c => (remove(c), { status: 204 }) },
    {
      on: `GET ${EVENTS}/{event}/instances`, scopes: READ, query: ['originalStart', 'maxAttendees', 'showDeleted', 'timeZone', 'alwaysIncludeEmail', 'pageToken', 'timeMin', 'maxResults', 'timeMax'],
      run(c) {
        const { seen, calendar, role, zone } = eventIn(c, 'freeBusyReader')
        if (!seen.of.recurrence || seen.key !== null) throw wrong('The event is not a series.')
        const [from, until] = [boundIn(c.query, 'timeMin') ?? -Infinity, boundIn(c.query, 'timeMax') ?? now() + 730 * DAY]
        const original = c.query.get('originalStart')
        const all = onCalendar(calendar, from, until, true).filter(s => s.of === seen.of && (c.query.get('showDeleted') === 'true' || !goneFrom(s, calendar)) && (original === null || s.key === Date.parse(original)))
        const { items, next } = base.page(c, all, { usual: 250, most: 2500 })
        return ok({ kind: 'calendar#events', etag: `"p${counter}"`, summary: calendar.summary, updated: around.now().toISOString(), timeZone: calendar.zone, accessRole: role, defaultReminders: [], ...next, items: items.map(s => shown(s, calendar, role, zone)) })
      },
    },
    {
      on: `POST ${EVENTS}/{event}/move`, scopes: scopesOf('calendar', 'calendar.events', 'calendar.events.owned'), query: ['destination', 'sendUpdates', 'sendNotifications'],
      run(c) {
        const { seen, calendar } = eventIn(c, 'writer')
        const to = c.query.get('destination')
        if (!to) throw wrong('Missing destination parameter.', 'required')
        const target = calendarIn(c, 'writer', to)
        if (seen.of.home !== calendar.id) throw new GoogleError(403, 'forbiddenForNonOrganizer', 'Shared properties can only be changed by the organizer of the event.', { domain: 'calendar' })
        seen.of.own.set(target.calendar.id, seen.of.own.get(calendar.id) ?? { gone: false, marks: {} })
        seen.of.own.set(calendar.id, { gone: true, marks: {} })
        seen.of.home = target.calendar.id
        changed(seen.of, [calendar.id])
        return ok(shown({ of: seen.of, key: null, shared: seen.of.shared }, target.calendar, target.role, target.calendar.zone))
      },
    },
    { on: `POST ${BASE}/freeBusy`, scopes: scopesOf('calendar', 'calendar.events.freebusy', 'calendar.freebusy', 'calendar.readonly'), body: ['timeMin', 'timeMax', 'timeZone', 'groupExpansionMax', 'calendarExpansionMax', 'items'], run: c => ok(freeBusy(c)) },
    {
      on: `GET ${BASE}/users/me/calendarList`, scopes: LISTS, query: ['pageToken', 'showHidden', 'syncToken', 'showOwnOrganizationOnly', 'showDeleted', 'minAccessRole', 'maxResults'],
      run(c) {
        const own = calendarOf(c.account.mail)
        if (!own) throw missing()
        const least = c.query.get('minAccessRole') ?? 'freeBusyReader'
        const mine = [...calendars.values()].filter(k => k === own || (k.owner === c.account && !k.primary) || subscribed.get(c.account.mail)?.has(k.id)).filter(k => holds(roleOf(k, c.account), least))
        const { items, next } = base.page(c, mine, { usual: 100, most: 250 })
        return ok({ kind: 'calendar#calendarList', etag: '"p1"', ...next, items: items.map(k => listEntry(k, c.account)) })
      },
    },
    { on: `GET ${BASE}/users/me/calendarList/{calendar}`, scopes: [...LISTS, ...scopesOf('calendar.app.created')], run: c => ok(listEntry(calendarIn(c, 'freeBusyReader').calendar, c.account)) },
    {
      on: `POST ${BASE}/users/me/calendarList`, scopes: scopesOf('calendar', 'calendar.calendarlist'), query: ['colorRgbFormat'],
      run(c) {
        const { calendar } = calendarIn(c, 'freeBusyReader', String(c.body.id ?? ''))
        subscribed.set(c.account.mail, (subscribed.get(c.account.mail) ?? new Set()).add(calendar.id))
        return ok(listEntry(calendar, c.account))
      },
    },
    {
      on: `GET ${BASE}/calendars/{calendar}`, scopes: [...CALENDARS, ...scopesOf('calendar.readonly', 'calendar.calendars.readonly')],
      run(c) {
        const { calendar } = calendarIn(c, 'freeBusyReader')
        return ok({ kind: 'calendar#calendar', etag: '"p1"', id: calendar.id, summary: calendar.summary, ...(calendar.description ? { description: calendar.description } : {}), timeZone: calendar.zone, conferenceProperties: { allowedConferenceSolutionTypes: ['hangoutsMeet'] } })
      },
    },
    {
      on: `POST ${BASE}/calendars`, scopes: CALENDARS, body: ['summary', 'description', 'location', 'timeZone', 'kind', 'id', 'etag'],
      run(c) {
        const { summary, timeZone = c.account.zone, description } = c.body
        if (typeof summary !== 'string' || summary === '') throw wrong('Missing title.', 'required')
        if (!zoneKnown(timeZone)) throw wrong('Invalid value for: timeZone')
        const made: Calendar = { id: `c_${randomBytes(20).toString('hex')}@group.calendar.google.com`, owner: c.account, summary, zone: timeZone, primary: false, shares: new Map(), ...(typeof description === 'string' ? { description } : {}) }
        calendars.set(made.id, made)
        return ok({ kind: 'calendar#calendar', etag: '"p1"', id: made.id, summary, ...(made.description ? { description: made.description } : {}), timeZone })
      },
    },
    { on: `GET ${BASE}/calendars/{calendar}/acl`, scopes: [...ACLS, ...scopesOf('calendar.acls.readonly')], query: ['maxResults', 'pageToken', 'showDeleted', 'syncToken'], run: c => { const { calendar } = calendarIn(c, 'owner'); return ok({ kind: 'calendar#acl', etag: '"p1"', items: [rule(calendar.owner.mail, 'owner'), ...[...calendar.shares].map(([who, role]) => rule(who, role))] }) } },
    {
      on: `POST ${BASE}/calendars/{calendar}/acl`, scopes: ACLS, query: ['sendNotifications'], body: ['scope', 'role', 'id', 'kind', 'etag'],
      run(c) {
        const { calendar } = calendarIn(c, 'owner')
        const { scope, role } = c.body
        if (!isRecord(scope) || typeof role !== 'string' || !ROLES.includes(role)) throw wrong('Invalid scope or role.')
        const who = scope.type === 'domain' ? 'domain' : typeof scope.value === 'string' ? scope.value.toLowerCase() : ''
        if (scope.type !== 'domain' && (!['user', 'group'].includes(String(scope.type)) || !who.includes('@'))) throw wrong('Invalid scope value.')
        // "External sharing options" of the company
        if (who !== 'domain' && !ofCompany(who) && holds(role, 'reader')) throw new GoogleError(403, 'cannotShareOutsideDomain', 'The policy of the company does not allow to share this outside.', { domain: 'calendar' })
        calendar.shares.set(who, role)
        return ok(rule(who, role))
      },
    },
    { on: `GET ${BASE}/users/me/settings/{setting}`, scopes: scopesOf('calendar', 'calendar.readonly', 'calendar.settings', 'calendar.settings.readonly'), run: c => { const value = settings(c.account)[c.at.setting!]; if (value === undefined) throw missing(); return ok({ kind: 'calendar#setting', etag: '"0"', id: c.at.setting, value }) } },
    { on: `GET ${BASE}/users/me/settings`, scopes: scopesOf('calendar', 'calendar.readonly', 'calendar.settings', 'calendar.settings.readonly'), query: ['syncToken', 'maxResults', 'pageToken'], run: c => ok({ kind: 'calendar#settings', etag: '"p1"', items: Object.entries(settings(c.account)).map(([id, value]) => ({ kind: 'calendar#setting', etag: '"0"', id, value })) }) },
  ]
  const settings = (a: Account): Record<string, string> => ({ timezone: calendarOf(a.mail)?.zone ?? a.zone, locale: 'en', format24HourTime: 'true', weekStart: '1' })

  const eventFor = (input: Input): Seen => {
    const seen = seenOf(textIn(input, 'event'))
    if (!seen) throw new BadCommand('event is the id of an event')
    return seen
  }
  const call = (person: Account, method: string, at: Record<string, string>, body: Record<string, unknown>, query: Record<string, string> = {}): GoogleCall => ({ call: { service: 'google', host: API_HOST, method, path: '/', query: new URLSearchParams(), headers: {}, body: new Uint8Array(), pageSize: null }, at, query: new URLSearchParams(query), body, account: person, person: person.person, service: false, scopes: [], media: null })
  /** A made-up person does what the interface would do, and hears its refusals as a wrong command. */
  const asPerson = <T>(run: () => T): T => {
    try {
      return run()
    } catch (error) {
      throw error instanceof GoogleError ? new BadCommand(error.message) : error
    }
  }
  return {
    name: 'calendar',
    hosts: [API_HOST],
    errors: 'reasons',
    routes,
    calendars: () => [...calendars.values()],
    limit(c) {
      const who = base.pay('calendar', c, 1, MOST)
      return who === null ? null : rateLimit(who)
    },
    commands: {
      event: {
        takes: '{ "person": "eddie", "summary"?: "Customer", "start": "2026-12-28T10:00:00" | "2026-12-28", "end": …, "zone"?: "Europe/Berlin", "guests"?: ["mia"], "repeats"?: "RRULE:FREQ=WEEKLY", "private"?: true, "free"?: true, "location"? }: a person writes something into their calendar',
        run(input) {
          onlyFields(input, 'person', 'summary', 'start', 'end', 'zone', 'guests', 'repeats', 'private', 'free', 'location')
          const person = accountIn(input.person)
          const zone = textIn(input, 'zone', person.zone)
          const when = (text: string) => (text.length === 10 ? { date: text } : { dateTime: text, timeZone: zone })
          const guests = input.guests === undefined ? [] : listIn(input, 'guests').map(g => accountOf(g)?.mail ?? g)
          const made = asPerson(() => insert(call(person, 'POST', { calendar: 'primary' }, {
            summary: textIn(input, 'summary', 'Busy'), start: when(textIn(input, 'start')), end: when(textIn(input, 'end')), ...(guests.length > 0 ? { attendees: guests.map(email => ({ email })) } : {}), ...(input.repeats === undefined ? {} : { recurrence: [textIn(input, 'repeats')] }), ...(input.private === true ? { visibility: 'private' } : {}), ...(input.free === true ? { transparency: 'transparent' } : {}), ...(input.location === undefined ? {} : { location: textIn(input, 'location') }),
          }, { sendUpdates: 'all' })))
          return { id: made.id }
        },
      },
      answer_event: {
        takes: '{ "person": "mia", "event": "<id>", "answer": "accepted" | "declined" | "tentative", "comment"? }: somebody who is invited answers, from outside the company too',
        run(input) {
          onlyFields(input, 'person', 'event', 'answer', 'comment')
          const seen = eventFor(input)
          const person = accountIn(input.person)
          const say = textIn(input, 'answer')
          if (!['accepted', 'declined', 'tentative'].includes(say)) throw new BadCommand('answer is accepted, declined or tentative')
          if (!seen.shared.guests.some(g => g.email.toLowerCase() === person.mail)) throw new BadCommand(`${person.name} is not invited`)
          answer(seen.of, seen.key, person.mail, say, input.comment === undefined ? undefined : textIn(input, 'comment'))
          changed(seen.of)
        },
      },
      change_event: {
        takes: '{ "event": "<id>", "start"?, "end"?, "summary"?, "cancel"?: true }: the organizer changes or cancels it in the calendar',
        run(input) {
          onlyFields(input, 'event', 'start', 'end', 'summary', 'cancel')
          const { of: e } = eventFor(input)
          const person = calendarOf(e.home)!.owner
          const at = { calendar: e.home, event: textIn(input, 'event') }
          if (input.cancel === true) return asPerson(() => remove(call(person, 'DELETE', at, {}, { sendUpdates: 'all' })))
          const when = (field: 'start' | 'end') => (input[field] === undefined ? {} : { [field]: textIn(input, field).length === 10 ? { date: textIn(input, field) } : { dateTime: textIn(input, field), timeZone: person.zone } })
          asPerson(() => change(call(person, 'PATCH', at, { ...when('start'), ...when('end'), ...(input.summary === undefined ? {} : { summary: textIn(input, 'summary') }) }, { sendUpdates: 'all' })))
        },
      },
      share_calendar: {
        takes: '{ "person"?: "eddie", "with"?: "mia", "role": "none" | "freeBusyReader" | "reader" | "writer" | "owner" }: without `person` what the whole company sees of every calendar (freeBusyReader at the start)',
        run(input) {
          onlyFields(input, 'person', 'with', 'role')
          const role = textIn(input, 'role')
          if (!ROLES.includes(role)) throw new BadCommand(`role is one of ${ROLES.join(', ')}`)
          if (input.person === undefined) company = role
          else calendarOf(accountIn(input.person).mail)!.shares.set(input.with === undefined ? 'domain' : accountIn(input.with).mail, role)
        },
      },
      forget_calendar_sync: {
        takes: 'nothing: every syncToken of before answers 410 fullSyncRequired, and the app reads everything once',
        run() {
          forgotten = ++counter
        },
      },
    },
    state: () => ({
      events: [...events.values()].map(e => ({ id: e.id, organizer: e.home, summary: e.shared.summary ?? null, start: new Date(e.shared.start.at).toISOString(), end: new Date(e.shared.end.at).toISOString(), repeats: e.recurrence, status: e.shared.status, guests: Object.fromEntries(e.shared.guests.map(g => [g.email, g.responseStatus])), dates_of_their_own: e.dates.size })),
      calendar_mails: told,
      calendar_channels: channels.state(),
    }),
    gone(account) {
      calendars.delete(account.mail)
      for (const e of events.values()) if (e.home === account.mail) e.shared = { ...e.shared, status: 'cancelled' }
    },
    reset() {
      calendars = new Map()
      events = new Map()
      subscribed.clear()
      counter = 1
      forgotten = 0
      told = []
      company = 'freeBusyReader'
      channels.reset()
    },
  }
}
export const CALENDAR_FOLLOWS = [`${DOCS}/v3/reference`, `${DOCS}/guides/create-events`, `${DOCS}/guides/recurringevents`, `${DOCS}/guides/sync`, `${DOCS}/guides/push`, `${DOCS}/guides/errors`, `${DOCS}/guides/quota`]
export const CALENDAR_REFUSALS: readonly Refusal[] = [
  { what: 'A calendar that is not there, or of which the person sees nothing', answer: '404 notFound; in freeBusy an error beside the other calendars', document: `${DOCS}/guides/errors#404_not_found` },
  { what: 'Writing into a calendar that one can only read', answer: '403 requiredAccessLevel', document: `${DOCS}/v3/reference/events/insert` },
  { what: 'An event without a start or an end, one that ends before it begins, a time without a zone', answer: '400 required, timeRangeEmpty, invalid', document: `${DOCS}/guides/errors#400_bad_request` },
  { what: 'An id that was used before, also by an event that is deleted', answer: '409 duplicate', document: `${DOCS}/guides/errors#409_the_requested_identifier_already_exists` },
  { what: 'A guest who changes what belongs to the organizer', answer: '403 forbiddenForNonOrganizer', document: `${DOCS}/guides/errors#403_forbidden_for_non-organizer` },
  { what: 'The service account that invites somebody in its own name', answer: '403 forbiddenForServiceAccounts', document: `${DOCS}/v3/reference/events` },
  { what: 'An event that was deleted already', answer: '410 deleted', document: `${DOCS}/guides/errors#410_gone` },
  { what: 'A change with an etag that is old', answer: '412 conditionNotMet', document: `${DOCS}/guides/version-resources` },
  { what: 'A syncToken that ran out, or with a filter', answer: '410 fullSyncRequired and 400 invalidParameterCombination', document: `${DOCS}/guides/sync` },
  { what: 'orderBy=startTime without singleEvents=true', answer: '400 invalid', document: `${DOCS}/v3/reference/events/list` },
  { what: 'An invitation without `sendUpdates`', answer: 'only guests from outside get a mail', document: `${DOCS}/v3/reference/events/insert` },
  { what: 'More than 600 calls a minute for one person', answer: '403 userRateLimitExceeded', document: `${DOCS}/guides/quota` },
  ...CHANNEL_REFUSALS,
]
