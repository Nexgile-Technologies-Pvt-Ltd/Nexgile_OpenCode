/** What an invitation says, in words that stand above the text of its mail. */
import { clockAt, isZone, momentOf } from '../expr/index.ts'
import type { CalendarSpan, CalendarTime, Invitation, Invited } from './read.ts'
import { placeOf } from './windows-zones.ts'

const [DAY_MS, MINUTE_NS] = [86_400_000, 60_000_000_000n]
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const dayNumber = (day: string): number => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS)
const dateOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)
/** "Thursday 2027-01-14": a model counts the days of a week wrongly now and then. */
const named = (day: string): string => `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]!} ${day}`

/**
 * The place whose clock a name means. Calendars write `Europe/Berlin`, a name of Windows, or a path that ends with a place. Null: nobody can tell, such as
 * "Customized Time Zone".
 */
export function zoneNamed(name: string): string | null {
  const known = placeOf(name)
  if (known !== null) return /^(?:Etc\/)?(?:UTC|GMT)$/i.test(known) ? 'UTC' : known
  const end = /(?:^|\/)((?:Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific)(?:\/[\w+-]+){1,2})$/.exec(name.trim())?.[1]
  return end !== undefined && isZone(end) ? end : null
}

interface Clock { day: string; time: string }
function inZone({ day, time }: CalendarTime & { time: string }, from: string, to: string): Clock {
  const [hour, minute] = time.split(':').map(Number) as [number, number]
  const { moment } = momentOf({ day: dayNumber(day), time: BigInt(hour * 60 + minute) * MINUTE_NS }, from)
  const there = clockAt(moment, to)
  const at = Number(there.time / MINUTE_NS)
  return { day: dateOf(there.day), time: `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}` }
}
/** The same moment by the clock of another place, for a system that says each time in UTC. As it is when one of the two places is not known. */
export function timeThere(at: CalendarTime, zone: string): CalendarTime {
  const [from, to] = [zoneNamed(at.zone), zoneNamed(zone)]
  return at.time === null || from === null || to === null ? at : { ...inZone({ ...at, time: at.time }, from, to), zone: to }
}
/** "Thursday 2027-01-14, 10:00 to 11:30" */
function between(start: Clock, end: Clock | null): string {
  const from = `${named(start.day)}, ${start.time}`
  if (end === null || (end.day === start.day && end.time === start.time)) return from
  return `${from} to ${end.day === start.day ? '' : `${named(end.day)}, `}${end.time}`
}

/** `zone`: the one of whoever reads it. With it, a time stands there by their own clock, and beside it the one of the sender when that shows another. */
export function spanInWords({ start, end }: CalendarSpan, zone: string | null): string {
  if (start.time === null) {
    // the end is the day after the last one
    const last = end !== null && end.day > start.day ? dateOf(dayNumber(end.day) - 1) : start.day
    return last > start.day ? `${named(start.day)} to ${named(last)}, whole days` : `${named(start.day)}, the whole day`
  }
  const begins = { ...start, time: start.time }
  const ends = end === null || end.time === null ? null : { ...end, time: end.time }
  const theirs = zoneNamed(start.zone)
  if (theirs === null) {
    const as = between(begins, ends !== null && ends.zone === start.zone ? ends : null)
    return start.zone === '' ? `${as} (it does not say by which time zone)` : `${as} (by a clock that is called “${oneLine(start.zone, 60)}” there)`
  }
  const endsBy = ends === null ? null : zoneNamed(ends.zone)
  const by = (to: string): string => between(inZone(begins, theirs, to), ends === null || endsBy === null ? null : inZone(ends, endsBy, to))
  const [own, sent] = [by(zone ?? theirs), by(theirs)]
  // no person lives by the clock of UTC: Google writes each time so
  return `${own} (${zone ?? theirs})${own === sent || theirs === 'UTC' ? '' : `, which is ${sent} (${theirs}) for whoever sent it`}`
}

/** From outside: on one line, not too long, and without the signs in which these words stand. */
function oneLine(text: string, most: number): string {
  const line = text.replace(/\s+/gu, ' ').replaceAll('[', '(').replaceAll(']', ')').replace(/["“”„]/gu, "'").trim()
  return line.length <= most ? line : `${line.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/u, '')}…`
}
const MOST_LINE = 200
/** The address of a meeting on the net is long, and half of one is none. */
const MOST_PLACE = 600
const nameOf = (who: Invited | null, otherwise: string): string =>
  who === null ? otherwise : [who.name === null ? '' : oneLine(who.name, MOST_LINE), who.address === null ? '' : who.name === null ? oneLine(who.address, MOST_LINE) : `(${oneLine(who.address, MOST_LINE)})`].filter((part) => part !== '').join(' ')

const SAYS = { accepts: 'comes', declines: 'does not come', maybe: 'may come, and does not know it yet' } as const
/** Who answers what: `Anna Miller (anna@hill.test) does not come.` Null: it is no answer of somebody who was invited. `say`: how a time stands there. */
export function answerInWords({ does, who, to, when, comment }: Invitation, say: (span: CalendarSpan) => string): { says: string; wrote: string } | null {
  const name = nameOf(who, 'whoever wrote it')
  const wrote = comment === '' ? '' : `They write: “${oneLine(comment, 1_000)}”`
  if (does === 'proposes') return { says: `${name} proposes another time, ${when === null ? 'and does not say which' : say(when)}. Nobody has agreed to it yet.`, wrote }
  if (does === 'passes_on') return { says: `${name} does not come, and has passed it on to ${nameOf(to, 'somebody else')}.`, wrote }
  return does === 'accepts' || does === 'declines' || does === 'maybe' ? { says: `${name} ${SAYS[does]}.`, wrote } : null
}

const BEGINS = { invites: 'is an invitation', brings: 'brings an appointment along', cancels: 'calls an appointment off', stays: 'says no to another time that was proposed', answers: 'answers an invitation' } as const

/**
 * One line in square brackets, such as `[This mail answers an invitation: Anna Miller (anna@hill.test) does not come. It is about “Lamp repair”, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin).]`
 * `zone`: of whoever reads it. `in`: where it stands.
 */
export function invitationInWords(one: Invitation, { zone = null, in: place = 'mail' }: { zone?: string | null; in?: 'mail' | 'file' } = {}): string {
  const { does, title, when, before, where, isRepeated, isOneOfSeries, isChanged } = one
  const begins = (how: keyof typeof BEGINS): string => `This ${place} ${BEGINS[how]}`
  const called = title === '' ? '' : `“${oneLine(title, MOST_LINE)}”`
  const what = [called, when === null ? '' : spanInWords(when, zone), where === '' ? '' : `at “${oneLine(where, MOST_PLACE)}”`].filter((part) => part !== '').join(', ')
  const more = [isOneOfSeries ? 'This is one day of a series, and not all of it.' : '', isRepeated ? 'It comes again after that.' : '', isChanged ? 'Whoever invites has changed it since, so a mail before this one can say something else.' : '']
  const say = (...all: string[]): string => `[${[...all, ...more].filter((part) => part !== '').join(' ')}]`
  const answer = answerInWords(one, (span) => spanInWords(span, zone))
  if (answer === null) {
    if (does === 'cancels') return say(`${begins('cancels')}. It does not take place: ${what}.`)
    if (does === 'stays') return say(`${begins('stays')}. It stays as it was${what === '' ? '' : `: ${what}`}.`)
    return say(`${begins(does === 'invites' ? 'invites' : 'brings')}: ${what}.`)
  }
  const about = does === 'proposes' ? `${called === '' ? 'the appointment' : called}${before === null ? '' : `, which was ${spanInWords(before, zone)}`}` : what
  return say(`${begins('answers')}: ${answer.says}`, about === '' ? '' : `It is about ${about}.`, answer.wrote)
}

/** The text of a mail without these words: they are ours, and say nothing of how its sender writes. */
export const withoutInvitation = (text: string): string => text.replace(OURS, '')
const OURS = new RegExp(`^\\s*\\[This mail (?:${Object.values(BEGINS).join('|')})[^\\]]*\\]\\s*`, 'u')
