/**
 * The days, the numbers and the moments that stand in what the writer of a letter was given. Most of it are records of systems, so they are read as such: there
 * "2027-04-02T22:00:00Z" is no day, and `dateTime` goes by the `timeZone` beside it.
 */
import { clockTimesIn, momentBy } from '../claims/clock-times.ts'
import { factsIn } from '../claims/facts.ts'
import { startOf } from '../cut/index.ts'

const EXACT = /^-?(\d{1,15})(?:\.(\d{1,10}))?$/u
/** What nobody puts into a letter is not read: a record can be as long as a book. */
const MOST_READ = 400_000
const DEEPEST = 20

/** `1250.00` and `1250` are one. */
const plain = (whole: string, part = ''): string => {
  const rest = part.replace(/0+$/u, '')
  return `${whole.replace(/^0+(?=\d)/u, '')}${rest === '' ? '' : `.${rest}`}`
}

/** A moment that a system has written by the clock of Greenwich, as most of them do. */
export interface Moment {
  /** As it stands there. */
  written: string
  at: number
  /** What it says itself: `2027-01-08` and `14:00`. */
  day: string
  time: string
  /** What the clock of this place shows then. */
  here: { day: string; time: string }
}

/** `DTSTART:20270108T140000Z`: the form of a calendar file, which comes with each invitation. */
const COMPACT = /(?<![\p{L}\d])(\d{4})(0\d|1[0-2])([0-2]\d|3[01])T([01]\d|2[0-3])([0-5]\d)([0-5]\d)?(Z?)(?![\p{L}\d])/gu
const MOMENT = /(?<![\d-])(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(?:[.,]\d{1,9})?)?(?:\s?(Z|UTC|GMT)(?![\p{L}\d])|([+-]\d{2})(?::?(\d{2}))?(?![\d:]))?/giu
const ZONE = /(?<![\p{L}/])(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)\/[A-Za-z_-]+(?:\/[A-Za-z_-]+)?/gu
const IS_GREENWICH = /^(?:(?:Etc\/)?(?:UTC|GMT|UCT|Zulu|Greenwich)|Z|Coordinated Universal Time|[+-]?00:?00)$/iu
/** `start_utc`, `createdAtUTC` */
const SAYS_GREENWICH = /(?:^|[_\s.-])(?:utc|gmt)(?:$|[_\s.-])|(?<=\p{Ll})(?:UTC|Utc|GMT)(?!\p{Ll})/u
/** `"dateTime": "2027-01-08T14:00:00", "timeZone": "UTC"` in a record that nobody can read as one, because it was cut off. */
const BESIDE = /^["'\\,\s]*(?:time_?zone|tz)["'\\:\s]+(?:Etc\/)?(?:UTC|GMT)(?![\p{L}/])/iu
const ZONE_FIELD = /^(?:time|tz|zeit)[_\s-]?(?:zone)?(?:[_\s-]?(?:id|name))?$|time_?zone/iu

export class SaidThere {
  /** By the day, as it stands there. */
  private readonly days = new Map<string, string>()
  /** By the number, as it stands there. */
  private readonly numbers = new Map<string, string>()
  private readonly byGreenwich = new Map<string, Moment>()
  /** What a clock shows somewhere, such as `2027-01-08T15:00`: of a moment that says by how much it is ahead, and of one that says nothing. */
  private readonly shown = new Set<string>()
  private readonly places = new Set<string>()
  /** Of these the times of day are read when somebody asks for them. */
  private readonly texts: string[] = []
  private times: ReadonlySet<string> | null = null
  /** `timeZone`: by whose clock everybody here reads a time. Left out: nobody knows, and then a moment is on the day that it says itself. */
  private readonly timeZone: string | undefined

  constructor(texts: readonly string[], timeZone?: string) {
    this.timeZone = timeZone
    for (const text of texts) {
      this.readWhole(startOf(text, MOST_READ))
    }
  }

  /** And what stands in the other fields of an action, beside the letter itself. */
  with(beside: unknown): SaidThere {
    const both = new SaidThere([], this.timeZone)
    for (const [day, written] of this.days) both.days.set(day, written)
    for (const [number, written] of this.numbers) both.numbers.set(number, written)
    for (const [written, moment] of this.byGreenwich) both.byGreenwich.set(written, moment)
    for (const one of this.shown) both.shown.add(one)
    for (const one of this.places) both.places.add(one)
    both.texts.push(...this.texts)
    both.readRecord(beside)
    return both
  }

  day(day: string): string | null {
    // a letter of theirs says "3 April", and no year
    return this.days.get(day) ?? this.days.get(day.slice(5)) ?? null
  }
  number(value: string): string | null {
    return this.numbers.get(value) ?? null
  }
  /** Those that another clock shows here than they say themselves. */
  get moments(): readonly Moment[] {
    return [...this.byGreenwich.values()]
  }
  /** The places whose clocks are named there, such as `Europe/London` beside an appointment. */
  get zones(): ReadonlySet<string> {
    return this.places
  }
  /** Somebody's clock shows it on this day. */
  isShown(day: string, time: string): boolean {
    return this.shown.has(`${day}T${time}`)
  }
  /** A person has written it, or a system that says no day beside it: "We are here from 9:00 to 14:00". */
  isSaid(time: string): boolean {
    return (this.times ??= new Set(this.texts.flatMap((text) => clockTimesIn(text).flatMap(({ at }) => at)))).has(time)
  }

  /** A text with a record in it, or without one. Many servers give their record as a text inside of another one. */
  private readWhole(text: string, isOfGreenwich = false, depth = 0): void {
    const from = text.search(/[{[]\s*["{[\d\]}]/u)
    const to = from < 0 ? -1 : Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))
    const record = to > from ? recordIn(text.slice(from, to + 1)) : undefined
    if (record === undefined) return this.readText(text, isOfGreenwich)
    this.readText(`${text.slice(0, from)}\n${text.slice(to + 1)}`, isOfGreenwich)
    this.readRecord(record, '', null, depth + 1)
  }

  private readText(written: string, isOfGreenwich = false): void {
    for (const [zone] of written.matchAll(ZONE)) this.places.add(zone)
    const text = written.replace(COMPACT, (whole, year: string, month: string, day: string, hour: string, minute: string, seconds: string | undefined, greenwich: string) => {
      this.addMoment(whole, { day: `${year}-${month}-${day}`, time: `${hour}:${minute}`, seconds, ahead: greenwich !== '' || isOfGreenwich ? 0 : null })
      return ' '.repeat(whole.length)
    }).replace(MOMENT, (whole, day: string, time: string, seconds: string | undefined, greenwich: string | undefined, hours: string | undefined, minutes: string | undefined, at: number) => {
      const isSo = isOfGreenwich || BESIDE.test(written.slice(at + whole.length, at + whole.length + 60))
      this.addMoment(whole, { day, time, seconds, ahead: greenwich !== undefined ? 0 : hours !== undefined ? Number(`${hours[0]}1`) * (Math.abs(Number(hours)) * 60 + Number(minutes ?? 0)) : isSo ? 0 : null })
      return ' '.repeat(whole.length)
    })
    if (/\d/u.test(text)) {
      this.texts.push(text)
      this.times = null
    }
    for (const fact of factsIn(text, { hasNames: false })) {
      if (fact.readings.length !== 1) continue
      const [reading] = fact.readings as [string]
      // "04/15/2027" is one day only, and so is "03.04.2027"
      if (fact.kind === 'date') this.add(this.days, fact.year === undefined ? reading : `${fact.year}-${reading}`, fact.text)
      if (fact.kind === 'number') this.add(this.numbers, reading, fact.text)
    }
  }

  /** `ahead`: by how many minutes its clock is ahead of the one of Greenwich. Null: nothing says it. */
  private addMoment(written: string, { day, time, seconds = '00', ahead }: { day: string; time: string; seconds?: string | undefined; ahead: number | null }): void {
    const at = Date.parse(`${day}T${time}:${seconds}Z`) - (ahead ?? 0) * 60_000
    if (Number.isNaN(at)) return
    const local = ahead === null || this.timeZone === undefined ? `${day}T${time}` : momentBy(at, this.timeZone).slice(0, 16)
    const here = { day: local.slice(0, 10), time: local.slice(11, 16) }
    this.add(this.days, here.day, written)
    // many systems keep a day as the midnight of Greenwich at which it begins, wherever they are, or as its last minute there
    const isDay = ahead === 0 && ((time === '00:00' && seconds === '00') || time === '23:59')
    if (ahead === 0 && !isDay) {
      if (local === `${day}T${time}`) this.shown.add(local)
      else if (!this.byGreenwich.has(written)) this.byGreenwich.set(written, { written, at, day, time, here })
      return
    }
    this.shown.add(local)
    this.add(this.days, day, written)
    this.shown.add(`${day}T${time}`)
  }

  private readRecord(value: unknown, name = '', zone: string | null = null, depth = 0): void {
    if (depth > DEEPEST || value === null || value === undefined) return
    if (Array.isArray(value)) return value.forEach((one) => this.readRecord(one, name, zone, depth + 1))
    if (typeof value === 'object') {
      const fields = Object.entries(value)
      const own = fields.find(([field, one]) => typeof one === 'string' && ZONE_FIELD.test(field) && /\p{L}{2}|^Z$|\d{2}:?\d{2}$/u.test(one))?.[1] as string | undefined
      for (const [field, one] of fields) this.readRecord(one, field, own ?? zone, depth + 1)
      return
    }
    const written = String(value)
    const [, whole, part] = (typeof value === 'number' || typeof value === 'string' ? EXACT.exec(written) : null) ?? []
    if (whole === undefined) return typeof value === 'string' ? this.readWhole(written, SAYS_GREENWICH.test(name) || (zone !== null && IS_GREENWICH.test(zone)), depth) : undefined
    this.add(this.numbers, plain(whole, part), written)
    // 20270403
    if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/u.test(written)) this.add(this.days, written.replace(/^(\d{4})(\d{2})(\d{2})$/u, '$1-$2-$3'), written)
  }

  private add(all: Map<string, string>, key: string, written: string): void {
    if (!all.has(key)) all.set(key, written)
  }
}
/** A record that was cut off is read as a text: then nobody knows what stands beside what. */
function recordIn(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
