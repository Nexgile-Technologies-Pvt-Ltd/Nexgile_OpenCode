/**
 * What does this change? A number of the map before and after a change, for the last whole month and the last whole year (CMP-7 #2439; docs/cloud/company-map-versions.md).
 *
 * Both values are asked now in the source, with the rights of the person who looks (numbers/value.ts), and nothing of them is kept. A side without a value says why, so that nobody takes a part
 * for the whole. Whoever approves decides what it means: a source that is away keeps nobody from approving.
 */
import type { OrgTx } from '@nexgile/db'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { type Days, periodOf } from '@nexgile/agent-spec/asked'
import type { CompanyMapKey, CompanyMapValue, CompanyMapValueOf, CompanyMapValues, CompanyMapValuesAsk } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { openSources, type Viewer } from '../access.ts'
import type { Reader } from '../across/source.ts'
import { seenEntry } from '../counting.ts'
import { nameOf } from '../needs.ts'
import { askNumber, NoNumber, type NumberEnv, type NumberPlace, numberStatement, type NumberTexts, onlyPart, placeOfNumber, type ReadNumber, readNumber, type WrittenNumber } from '../numbers/value.ts'
import { MapRefused } from '../service.ts'
import { readHead } from '../store.ts'
import { versionAt } from './store.ts'
import { textsOf } from './versions.ts'

/** All of them together: the page waits this long, and a browser a little longer. */
export const VALUES_MS = 40_000

/** The texts of one side. `at`: what counted then, whether or not it still holds today. `revision`: as it is written now. */
async function textsFor(tx: OrgTx, viewer: Viewer, id: string, of: CompanyMapValueOf): Promise<NumberTexts> {
  const open = await openSources(tx, viewer)
  const version = 'at' in of ? ((await versionAt(tx, of.at))?.version ?? 0) : (await readHead(tx)).version
  const counted = async (key: CompanyMapKey): Promise<EntryContent | null> => {
    const row = (await textsOf(tx, open, version, [key])).get(nameOf(key))
    return row?.state === 'approved' ? row.shown : null
  }
  const key: CompanyMapKey = { kind: 'number', id }
  let number: EntryContent | null
  if ('at' in of) number = await counted(key)
  else {
    const seen = await seenEntry(tx, viewer, key)
    // the value of another text than the one on their page would be taken for the value of this one
    if (seen && seen.revision !== of.revision) throw new MapRefused('changed', { reason: 'changed' })
    number = seen?.content ?? null
  }
  /** A number that nobody has approved can be about something that nobody has approved either, but not about what somebody stopped. */
  const named = async (kind: 'object' | 'thing', named: unknown): Promise<EntryContent | null> => {
    if (typeof named !== 'string') return null
    const counts = await counted({ kind, id: named })
    if (counts || 'at' in of) return counts
    const written = await seenEntry(tx, viewer, { kind, id: named })
    return written && written.state !== 'outdated' ? written.content : null
  }
  if (number?.thing === undefined) return { number, object: await named('object', number?.object) }
  const thing = await named('thing', number.thing)
  // a thing that is not complete is said where it is read
  const part = thing && (await orNo(() => onlyPart(thing)))
  return { number, thing, object: part && !isNo(part) ? await named('object', part.object) : null }
}

type Side = { read: ReadNumber; place: NumberPlace } | { no: NoNumber }
const orNo = async <T>(run: () => T | Promise<T>): Promise<T | { no: NoNumber }> => {
  try {
    return await run()
  } catch (error) {
    if (error instanceof NoNumber) return { no: error }
    throw error
  }
}

const todayIn = (now: number, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

const isNo = <T>(one: T | { no: NoNumber }): one is { no: NoNumber } => typeof one === 'object' && one !== null && 'no' in one
const hasDay = (side: Side): boolean => !isNo(side) && side.read.number.day !== undefined

export interface ValuesAsked {
  reader: Reader
  viewer: Viewer
  signal: AbortSignal
  withinMs?: number
}
export async function valuesOf(env: NumberEnv, { reader, viewer, signal, withinMs = VALUES_MS }: ValuesAsked, { id, before, after }: z.output<typeof CompanyMapValuesAsk>): Promise<CompanyMapValues> {
  const [old, next] = await env.db.withOrg(reader.orgId, async (tx) => {
    const both = [await textsFor(tx, viewer, id, before), await textsFor(tx, viewer, id, after)] as const
    // not there on both sides: no such number, or none for them, which is the same for them
    if (both.every(({ number }) => number === null)) throw new ApiError('not_found')
    const side = (texts: NumberTexts): Promise<Side> => orNo(async () => { const read = readNumber(texts); return { read, place: await placeOfNumber(env, tx, reader, read) } })
    return [await side(both[0]), await side(both[1])] as const
  }, { name: 'company_map.values', userId: reader.userId })

  const late = AbortSignal.timeout(withinMs)
  const all = AbortSignal.any([signal, late])
  /** The same statement on both sides, as when only the words of a number changed, is asked once. */
  const asked = new Map<string, Promise<string | null>>()
  /** A source that did not answer for the month is not asked for the year: each try takes its time. */
  const away = new Map<string, NoNumber>()
  const askOnce = (written: WrittenNumber, title: string): Promise<string | null> => {
    const silent = away.get(written.connection.id)
    if (silent) throw silent
    const key = `${written.connection.id}\n${written.statement}`
    const known = asked.get(key) ?? askNumber(env, reader, written, { title, signal: all, isLate: () => late.aborted && !signal.aborted }).catch((error: unknown) => {
      if (error instanceof NoNumber && error.why === 'away') away.set(written.connection.id, error)
      throw error
    })
    asked.set(key, known)
    return known
  }
  const valueOf = async (side: Side, days: Days | null): Promise<CompanyMapValue> => {
    const unit = isNo(side) ? null : side.read.number.unit ?? null
    const found = await orNo(async () => {
      if (isNo(side)) throw side.no
      const { read, place } = side
      if (days && read.number.day === undefined) throw new NoNumber('no_day', 'This text does not say on which day a row counts, so nobody knows its value for these days.')
      return askOnce(numberStatement(read, place, days, todayIn(env.now(), read.timeZone)), `Before and after: ${read.title}`)
    })
    return isNo(found) ? { value: null, unit, why: found.no.why, message: found.no.message.slice(0, 1_000) } : { value: found, unit, why: null, message: null }
  }

  const clock = [next, old].flatMap((side) => (isNo(side) ? [] : [side.read.timeZone]))[0] ?? 'UTC'
  const today = todayIn(env.now(), clock)
  const periods: Array<{ period: 'month' | 'year' | 'all'; days: Days | null }> = [old, next].some(hasDay)
    ? (['month', 'year'] as const).map((period) => ({ period, days: periodOf(`last ${period}`, today) })) : [{ period: 'all', days: null }]
  const result: CompanyMapValues['periods'] = []
  // one after the other: a person has only a few places at a connection, and their own questions want one too
  for (const { period, days } of periods) {
    const [one, other] = await Promise.all([valueOf(old, days), valueOf(next, days)])
    result.push({ period, from: days?.from ?? null, until: days?.to ?? null, before: one, after: other })
  }
  signal.throwIfAborted()
  return { periods: result, isOwnRows: [old, next].some((side) => !isNo(side) && side.place.isOwnRows), askedAt: new Date(env.now()).toISOString() }
}
