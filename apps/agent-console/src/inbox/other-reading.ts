/**
 * What somebody can give the agent in place of what it took, with one press: of a day or a number that can be read in two ways the other one ("No, take
 * 4 March 2027"), of a time by the clock of somebody else the one that the text means, and of an address that the agent has read nowhere one that it did
 * read and that is nearly the same, of a mailbox that nobody opens the address of whoever waits, and of a telephone number the one that is meant most likely.
 */
import { decimalIn } from '@nexgile/agent-spec/values'
import type { Language } from '../i18n/index.ts'
import { asWrittenIn, longDayIn } from '../ui/time.ts'
import type { Approval } from './words.ts'

export interface OtherReading {
  kind: 'reading' | 'address' | 'phone' | 'nobody' | 'colleague' | 'came'
  written: string
  /** As people read it. */
  value: string
  /** The ways to what moves along with it, such as the end of an event whose start is moved. */
  along: string[][]
  wanted: Record<string, unknown>
}

type Reading = Approval['twoWays'][number]

/** Without an agent nobody could take another value. */
export function otherReadings({ agent, takesBack, input, twoWays, unread, nobodyReads, cameIn }: Pick<Approval, 'agent' | 'takesBack' | 'input' | 'twoWays' | 'unread' | 'nobodyReads' | 'cameIn'>, language: Language): OtherReading[] {
  if (agent === null || takesBack) return []
  return [
    // only of a field of its own: one in a list is changed below, where all of it stands
    ...twoWays.flatMap(({ path: [name = '', ...inside], kind, written, took, other }): OtherReading[] => {
      const now = input[name]
      const sign = typeof now === 'string' && /^[-+]/.exec(now)?.[0] || ''
      if (kind === 'moment' || inside.length > 0 || String(now) !== sign + took) return []
      return [{ kind: 'reading', written, value: kind === 'day' ? longDayIn(language, other) : sign + decimalIn(language, other), along: [], wanted: { ...input, [name]: typeof now === 'number' ? Number(other) : sign + other } }]
    }),
    ...otherTimes(input, twoWays.filter(({ kind, took, other }) => kind === 'moment' && took !== other), language),
    ...unread.flatMap(({ path, address, near, phone }) =>
      near.flatMap((one): OtherReading[] => {
        const wanted = changedAt(input, path, (now) => withAnother(now, address, one))
        return wanted === undefined ? [] : [{ kind: phone === null ? 'address' : 'phone', written: address, value: one, along: [], wanted: wanted as Record<string, unknown> }]
      }),
    ),
    ...nobodyReads.flatMap(({ path, address, why, near }) =>
      near.flatMap((one): OtherReading[] => {
        // the name that stands before the address is the one of the form
        const wanted = path && changedAt(input, path, (now) => (typeof now === 'string' && !/[,;]/u.test(now) && now.trim().endsWith('>') ? withAnother(now, now, one) : withAnother(now, address, one)))
        return wanted ? [{ kind: why === 'colleague' ? 'colleague' : 'nobody', written: address, value: one, along: [], wanted: wanted as Record<string, unknown> }] : []
      }),
    ),
    ...dayItCameIn(input, cameIn, language),
  ]
}

/** Undefined: it does not stand there. */
function withAnother(now: unknown, address: string, other: string): string | undefined {
  const at = typeof now === 'string' ? now.toLowerCase().indexOf(address.toLowerCase()) : -1
  return at < 0 ? undefined : (now as string).slice(0, at) + other + (now as string).slice(at + address.length)
}

/** One for all fields that say when it came in. Of two days on which something came nobody knows which one is meant, and a sentence is written anew below. */
function dayItCameIn(input: Record<string, unknown>, cameIn: Approval['cameIn'], language: Language): OtherReading[] {
  const [came, ...more] = cameIn?.came ?? []
  const fields = cameIn?.says.filter(({ written }) => written === null) ?? []
  if (came === undefined || more.length > 0 || fields.length === 0 || fields.length < cameIn!.says.length) return []
  const wanted = fields.reduce<unknown>((now, { path, day }) => now && changedAt(now, path, (one) => (one === day ? came : undefined)), input)
  return wanted === undefined ? [] : [{ kind: 'came', written: longDayIn(language, fields[0]!.day), value: longDayIn(language, came), along: [], wanted: wanted as Record<string, unknown> }]
}

/** `value` with another one at `path`. Undefined when nothing like that stands there. */
export function changedAt(value: unknown, [name, ...inside]: readonly string[], change: (now: unknown) => unknown): unknown {
  if (name === undefined) return change(value)
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, name)) return undefined
  const now = changedAt((value as Record<string, unknown>)[name], inside, change)
  if (now === undefined) return undefined
  return Array.isArray(value) ? value.with(Number(name), now) : { ...value, [name]: now }
}

const DAY_MS = 86_400_000
const IN_FULL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i

/** One for all times that are wrong by the same hours. What begins later on the same day goes along: an hour stays an hour long. */
function otherTimes(input: Record<string, unknown>, readings: readonly Reading[], language: Language): OtherReading[] {
  const by = (one: Reading): number => Date.parse(one.other) - Date.parse(one.took)
  return [...new Set(readings.map(by))].flatMap((moved) => {
    const [first, ...more] = readings.filter((one) => by(one) === moved)
    if (!first) return []
    const from = Date.parse(first.took)
    const named = new Set(readings.map(({ path }) => path.join('/')))
    const those = new Set([first, ...more].map(({ path }) => path.join('/')))
    const zone = first.other.slice(19)
    const along: string[][] = []
    let isThere = false
    const change = (value: unknown, path: string[]): unknown => {
      if (Array.isArray(value)) return value.map((one, at) => change(one, [...path, String(at)]))
      if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, change(one, [...path, name])]))
      const at = typeof value === 'string' && IN_FULL.test(value) ? Date.parse(value) : Number.NaN
      const way = path.join('/')
      const isOne = those.has(way)
      if (Number.isNaN(at) || (!isOne && (named.has(way) || at <= from || at - from > DAY_MS))) return value
      if (way === first.path.join('/')) isThere = at === from
      else along.push(path)
      return inZone(at + moved, zone)
    }
    const wanted = change(input, []) as Record<string, unknown>
    return isThere ? [{ kind: 'reading', written: first.written, value: asWrittenIn(language, first.other, 'long'), along, wanted }] : []
  })
}

/** `2027-01-08T15:00:00+01:00`, so many hours and minutes from the clock of Greenwich as `zone` says. */
function inZone(at: number, zone: string): string {
  const ahead = (zone.startsWith('-') ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6))) * 60_000
  return `${new Date(at + ahead).toISOString().slice(0, 19)}${zone}`
}
