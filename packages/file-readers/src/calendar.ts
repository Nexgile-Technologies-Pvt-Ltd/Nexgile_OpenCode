/** A meeting in an email: the day, the time and the place of an invitation stand only in a part for calendars (iCalendar, RFC 5545), and a person sees them as buttons of the mail program. */

export interface Meeting {
  title: string
  /** As a person writes it: `2027-01-14 10:00 to 11:30 (Europe/Berlin)`. */
  when: string
  where: string
  about: string
  isCancelled: boolean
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

export interface Time {
  day: string
  /** Null: the whole day. */
  time: string | null
  zone: string
}

function timeOf({ of, value }: Line): Time | null {
  const [, year, month, day, time] = /^(\d{4})(\d\d)(\d\d)(?:T(\d{4})\d\d)?/.exec(value.trim()) ?? []
  if (year === undefined) return null
  return { day: `${year}-${month}-${day}`, time: time === undefined ? null : `${time.slice(0, 2)}:${time.slice(2)}`, zone: time === undefined ? '' : value.trim().endsWith('Z') ? 'UTC' : plain(of.get('TZID')) }
}

const before = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/** `2027-01-14`, `2027-01-14 to 2027-01-16`, `2027-01-14 10:00 to 11:30 (UTC)`. */
export function timeInWords(start: Time, end: Time | null): string {
  if (start.time === null) {
    // the end is the day after the last one
    const last = end && end.day > start.day ? before(end.day) : start.day
    return last > start.day ? `${start.day} to ${last}` : start.day
  }
  const zone = ({ zone: name }: Time): string => (name === '' ? '' : ` (${name})`)
  const from = `${start.day} ${start.time}`
  if (!end?.time || (end.day === start.day && end.time === start.time)) return `${from}${zone(start)}`
  const until = `${end.day === start.day ? '' : `${end.day} `}${end.time}${zone(end)}`
  return end.zone === start.zone ? `${from} to ${until}` : `${from}${zone(start)} to ${until}`
}

/** Null: there is none in it, or several ones, which are no invitation. */
export function meetingIn(text: string): Meeting | null {
  const lines = linesIn(text)
  const events: Line[][] = []
  let depth = 0
  for (const line of lines) {
    const what = line.value.trim().toUpperCase()
    if (line.name === 'BEGIN' && (depth > 0 || what === 'VEVENT')) {
      if (depth === 0) events.push([])
      depth++
    } else if (line.name === 'END' && depth > 0) depth--
    // an alarm in it has words and times of its own
    else if (depth === 1) events.at(-1)!.push(line)
  }
  const of = (event: readonly Line[], name: string): Line | undefined => event.find((line) => line.name === name)
  const [event] = events
  if (!event || events.some((other) => plain(of(other, 'UID')?.value) !== plain(of(event, 'UID')?.value))) return null
  const start = timeOf(of(event, 'DTSTART') ?? { name: '', of: new Map(), value: '' })
  if (!start) return null
  const end = of(event, 'DTEND')
  const method = lines.find(({ name }) => name === 'METHOD')?.value.trim().toUpperCase()
  return {
    title: plain(of(event, 'SUMMARY')?.value),
    when: `${timeInWords(start, end ? timeOf(end) : null)}${of(event, 'RRULE') ? ', and again after that' : ''}`,
    where: plain(of(event, 'LOCATION')?.value),
    about: plain(of(event, 'DESCRIPTION')?.value),
    isCancelled: method === 'CANCEL' || of(event, 'STATUS')?.value.trim().toUpperCase() === 'CANCELLED',
  }
}
