/**
 * An invitation as it goes through a mail (iCalendar, RFC 5545, and iTIP, RFC 5546): what it asks for or answers, the day, the time and the place. They
 * stand only in a part for calendars. A person sees them as a box with buttons in the mail program, and a program that reads the text sees nothing.
 */

/** `brings`: it only carries an appointment along, and asks nobody. `stays`: whoever invites does not take the other time. */
export type InvitationDoes = 'invites' | 'brings' | 'cancels' | 'accepts' | 'declines' | 'maybe' | 'passes_on' | 'proposes' | 'stays'

export interface CalendarTime {
  day: string
  /** Null: the whole day. */
  time: string | null
  /** As the calendar calls it: `Europe/Berlin`, `W. Europe Standard Time`, `UTC`. Empty: it says none. */
  zone: string
}
export interface CalendarSpan {
  start: CalendarTime
  /** Of whole days the one behind the last one. */
  end: CalendarTime | null
}
export interface Invited { name: string | null; address: string | null }

export interface Invitation {
  does: InvitationDoes
  title: string
  /** Of an answer that proposes another time: this other one. Null: an answer that does not say what it is about. */
  when: CalendarSpan | null
  /** Of an answer that proposes another time: the one that it was. */
  before: CalendarSpan | null
  where: string
  about: string
  /** Whoever answers, and what they have written to it. */
  who: Invited | null
  comment: string
  /** To whom somebody has passed it on. */
  to: Invited | null
  isRepeated: boolean
  /** Only one day of a series. */
  isOneOfSeries: boolean
  /** Whoever invites has changed it since they made it. */
  isChanged: boolean
}

interface Line {
  name: string
  of: Map<string, string>
  value: string
}

/** A long line goes on in the next one, which begins with a space. */
const linesIn = (text: string): Line[] =>
  text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n').flatMap((line) => {
    // a value of a parameter can have a colon in quotes
    const [, head, value] = /^((?:[^":]|"[^"]*")+):(.*)$/.exec(line) ?? []
    if (head === undefined) return []
    const [name, ...rest] = head.match(/(?:[^";]|"[^"]*")+/g) ?? []
    const of = rest.map((part): [string, string] => [part.slice(0, part.indexOf('=')).toUpperCase(), part.slice(part.indexOf('=') + 1).replaceAll('"', '')])
    return [{ name: name!.toUpperCase(), of: new Map(of), value: value! }]
  })

const plain = (value: string | undefined): string => (value ?? '').replace(/\\([\\;,nN])/g, (_, sign: string) => (sign.toLowerCase() === 'n' ? '\n' : sign)).trim()
const wordOf = (line: Line | undefined): string => line?.value.trim().toUpperCase() ?? ''

function timeOf(line: Line | undefined): CalendarTime | null {
  if (!line) return null
  const value = line.value.trim()
  const [, year, month, day, time] = /^(\d{4})(\d\d)(\d\d)(?:T(\d{4})\d\d)?/.exec(value) ?? []
  if (year === undefined || Number.isNaN(Date.parse(`${year}-${month}-${day}T00:00:00Z`))) return null
  return { day: `${year}-${month}-${day}`, time: time === undefined ? null : `${time.slice(0, 2)}:${time.slice(2)}`, zone: time === undefined ? '' : value.endsWith('Z') ? 'UTC' : plain(line.of.get('TZID')) }
}
/** `PT1H30M`, `P1D`: how long it takes, where no end stands. */
function endBehind(start: CalendarTime, line: Line | undefined): CalendarTime | null {
  const [, weeks = 0, days = 0, hours = 0, minutes = 0] = (/^\+?P(?:(\d{1,3})W)?(?:(\d{1,4})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,5})M)?(?:\d+S)?)?$/i.exec(line?.value.trim() ?? '') ?? []).map(Number).map((one) => one || 0)
  const long = ((weeks * 7 + days) * 24 + hours) * 60 + minutes
  if (long === 0) return null
  const [day, time] = new Date(Date.parse(`${start.day}T${start.time ?? '00:00'}:00Z`) + long * 60_000).toISOString().split('T') as [string, string]
  return { ...start, day, time: start.time === null ? null : time.slice(0, 5) }
}
function spanOf(start: CalendarTime | null, end: CalendarTime | null, long?: Line): CalendarSpan | null {
  return start && { start, end: end ?? endBehind(start, long) }
}

/** `ATTENDEE;CN=Anna Miller;PARTSTAT=DECLINED:mailto:anna@hill.test` */
function personOf(line: Line | undefined): Invited | null {
  if (!line) return null
  const address = /^mailto:\s*(\S+@\S+)$/i.exec(line.value.trim())?.[1] ?? null
  const name = plain(line.of.get('CN')).replace(/^'(.*)'$/, '$1')
  return address === null && name === '' ? null : { name: name === '' || name.toLowerCase() === address?.toLowerCase() ? null : name, address }
}
/** What they say, by `PARTSTAT`. */
const ANSWERS: Readonly<Record<string, InvitationDoes>> = { ACCEPTED: 'accepts', DECLINED: 'declines', TENTATIVE: 'maybe', DELEGATED: 'passes_on' }
const answerOf = ({ of }: Line): InvitationDoes | undefined => ANSWERS[of.get('PARTSTAT')?.toUpperCase() ?? '']

/** What a part for calendars says. Null: no appointment is in it, or several ones, which are no invitation, or it says no time and no answer. */
export function invitationIn(text: string): Invitation | null {
  if (!/BEGIN:VCALENDAR/i.test(text)) return null
  const lines = linesIn(text)
  const events: Line[][] = []
  let depth = 0
  for (const line of lines) {
    const what = wordOf(line)
    if (line.name === 'BEGIN' && (depth > 0 || what === 'VEVENT')) {
      if (depth === 0) events.push([])
      depth++
    } else if (line.name === 'END' && depth > 0) depth--
    // an alarm in it has words and times of its own
    else if (depth === 1) events.at(-1)!.push(line)
  }
  const [event] = events
  if (!event) return null
  const of = (name: string, from: readonly Line[] = event): Line | undefined => from.find((line) => line.name === name)
  if (events.some((other) => plain(of('UID', other)?.value) !== plain(of('UID')?.value))) return null
  const method = wordOf(lines.find(({ name }) => name === 'METHOD'))
  const guests = event.filter(({ name }) => name === 'ATTENDEE')
  const answered = method === 'REPLY' || method === 'COUNTER' ? (guests.find((one) => answerOf(one) !== undefined) ?? guests[0]) : undefined
  const does = doesIn(method, wordOf(of('STATUS')), answered)
  const when = spanOf(timeOf(of('DTSTART')), timeOf(of('DTEND')), of('DURATION'))
  if (does === null || (when === null && answered === undefined)) return null
  return {
    does, when, title: plain(of('SUMMARY')?.value), where: plain(of('LOCATION')?.value), about: plain(of('DESCRIPTION')?.value),
    // Outlook says so in lines of its own: https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxcical
    before: does === 'proposes' ? spanOf(timeOf(of('X-MS-OLK-ORIGINALSTART')), timeOf(of('X-MS-OLK-ORIGINALEND'))) : null,
    who: personOf(answered), comment: answered ? plain(of('COMMENT')?.value) : '', to: does === 'passes_on' ? personOf(asPerson(answered?.of.get('DELEGATED-TO'))) : null,
    isRepeated: of('RRULE') !== undefined, isOneOfSeries: of('RECURRENCE-ID') !== undefined, isChanged: method === 'REQUEST' && Number(of('SEQUENCE')?.value ?? 0) > 0,
  }
}
const asPerson = (value: string | undefined): Line | undefined => (value === undefined ? undefined : { name: '', of: new Map(), value })
function doesIn(method: string, status: string, answered: Line | undefined): InvitationDoes | null {
  if (method === 'CANCEL' || status === 'CANCELLED') return 'cancels'
  if (method === 'COUNTER') return 'proposes'
  if (method === 'DECLINECOUNTER') return 'stays'
  if (method === 'REPLY') return (answered && answerOf(answered)) ?? null
  // somebody has lost it, and asks for it once more
  if (method === 'REFRESH') return null
  return method === 'REQUEST' ? 'invites' : 'brings'
}
