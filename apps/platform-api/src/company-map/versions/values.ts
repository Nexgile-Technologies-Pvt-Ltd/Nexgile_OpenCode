/**
 * What does this change? A number of the map before and after a change, for the last whole month and the last whole year (CMP-7 #2439; docs/cloud/company-map-versions.md).
 *
 * Both values are asked now in the source, with the rights of the person who looks (numbers/value.ts), and nothing of them is kept. A side without a value says why, so that nobody takes a part
 * for the whole. Whoever approves decides what it means: a source that is away keeps nobody from approving.
 */
import type { OrgTx } from '@nexgile/db'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { comparedWith } from '@nexgile/agent-ontology/checks'
import { exactOf } from '@nexgile/agent-ontology/questions'
import { type Days, periodOf } from '@nexgile/agent-spec/asked'
import type { PackageNumber } from '@nexgile/agent-spec/schema'
import { DATA_LIMITS, type CompanyMapKey, type CompanyMapValue, type CompanyMapValueOf, type CompanyMapValues, type CompanyMapValuesAsk } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { openSources, type Viewer } from '../access.ts'
import type { Reader } from '../across/source.ts'
import { seenEntry } from '../counting.ts'
import { nameOf } from '../needs.ts'
import { daysFor } from '../numbers/days.ts'
import { askNumber, NoNumber, type NumberEnv, type NumberPlace, numberStatement, type NumberTexts, placeOfNumber, type ReadNumber, readNumber, type WrittenNumber } from '../numbers/value.ts'
import { MapRefused } from '../service.ts'
import { readHead } from '../store.ts'
import { type AcrossSide, askSide, sideOf } from './side.ts'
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
  const named = async (name: unknown): Promise<EntryContent | null> => {
    if (typeof name !== 'string') return null
    const object = { kind: 'object', id: name } as const
    const counts = await counted(object)
    if (counts || 'at' in of) return counts
    const written = await seenEntry(tx, viewer, object)
    return written && written.state !== 'outdated' ? written.content : null
  }
  return { number, object: await named(number?.object), days: await daysFor(tx, open, number, { version, isWritten: 'revision' in of }) }
}

/** Over the rows of one object it is counted in the table there, and over things it is asked of all their sources. */
type Side = { read: ReadNumber; place: NumberPlace } | { across: AcrossSide } | { no: NoNumber }
const orNo = async <T>(run: () => T | Promise<T>): Promise<T | { no: NoNumber }> => {
  try {
    return await run()
  } catch (error) {
    if (error instanceof NoNumber) return { no: error }
    throw error
  }
}

const TITLE = (number: string): string => `Before and after: ${number}`.slice(0, DATA_LIMITS.titleChars)
const todayIn = (now: number, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

const isNo = <T>(one: T | { no: NoNumber }): one is { no: NoNumber } => typeof one === 'object' && one !== null && 'no' in one
const hasDay = (side: Side): boolean => !isNo(side) && whyNoDays(side) === null
const whyNoDays = (side: Exclude<Side, { no: NoNumber }>): string | null =>
  'across' in side ? side.across.noDays : side.read.number.day === undefined ? 'Name the field with the day, and there is a value for a month and for a year.' : null

/** What somebody knows to be right of the number. One that is about some of its rows only is for the check of the map, which can ask for these rows. */
function knownIn({ number }: NumberTexts): { is: string; days: Days | null } | null {
  const { known } = (number ?? {}) as Partial<Pick<PackageNumber, 'known'>>
  if (!known || known.where !== undefined) return null
  return { is: String(known.is), days: known.from !== undefined && known.to !== undefined ? { from: known.from, to: known.to } : null }
}

export interface ValuesAsked {
  reader: Reader
  viewer: Viewer
  signal: AbortSignal
  withinMs?: number
}
export async function valuesOf(env: NumberEnv, { reader, viewer, signal, withinMs = VALUES_MS }: ValuesAsked, { id, before, after }: z.output<typeof CompanyMapValuesAsk>): Promise<CompanyMapValues> {
  const [old, next, known] = await env.db.withOrg(reader.orgId, async (tx) => {
    const both = [await textsFor(tx, viewer, id, before), await textsFor(tx, viewer, id, after)] as const
    // not there on both sides: no such number, or none for them, which is the same for them
    if (both.every(({ number }) => number === null)) throw new ApiError('not_found')
    const side = (texts: NumberTexts, of: CompanyMapValueOf): Promise<Side> => orNo(async () => {
      if (texts.number?.thing !== undefined && texts.number.object === undefined) return { across: await sideOf(env, tx, { reader, viewer }, id, of) }
      const read = readNumber(texts)
      return { read, place: await placeOfNumber(env, tx, reader, read) }
    })
    // what counted once is held against nothing: nobody decides about it any more
    return [await side(both[0], before), await side(both[1], after), 'revision' in after ? knownIn(both[1]) : null] as const
  }, { name: 'company_map.values', userId: reader.userId })

  const late = AbortSignal.timeout(withinMs)
  const all = AbortSignal.any([signal, late])
  /** The same statement on both sides, as when only the words of a number changed, is asked once. */
  const asked = new Map<string, Promise<string | null>>()
  /** A source that did not answer for the month is not asked for the year: each try takes its time. */
  const away = new Map<string, NoNumber>()
  const isLate = (): boolean => late.aborted && !signal.aborted
  const askOnce = (key: string, connections: readonly string[], ask: () => Promise<string | null>): Promise<string | null> => {
    const silent = connections.map((id) => away.get(id)).find((no) => no !== undefined)
    if (silent) throw silent
    const known = asked.get(key) ?? ask()
    asked.set(key, known)
    return known
  }
  const askOne = (written: WrittenNumber, title: string): Promise<string | null> => askOnce(`${written.connection.id}\n${written.statement}`, [written.connection.id], () => askNumber(env, reader, written, { title, signal: all, isLate }).catch((error: unknown) => {
    if (error instanceof NoNumber && error.why === 'away') away.set(written.connection.id, error)
    throw error
  }))
  const valueOf = async (side: Side, days: Days | null): Promise<CompanyMapValue> => {
    const unit = isNo(side) ? null : 'across' in side ? side.across.unit : side.read.number.unit ?? null
    const found = await orNo(async () => {
      if (isNo(side)) throw side.no
      const noDays = days && whyNoDays(side)
      if (noDays) throw new NoNumber('no_day', noDays)
      if (!('across' in side)) return askOne(numberStatement(side.read, side.place, days, todayIn(env.now(), side.read.timeZone)), TITLE(side.read.title))
      const { across } = side
      return askOnce(`${across.says}\n${days?.from} ${days?.to}`, across.connections, () => askSide(env, reader, { ...across, title: TITLE(across.title) }, days, { signal: all, isLate, isAway: (connection, no) => away.set(connection, no) }))
    })
    return isNo(found) ? { value: null, unit, why: found.no.why, message: found.no.message.slice(0, 1_000) } : { value: found, unit, why: null, message: null }
  }

  const clock = [next, old].flatMap((side) => (isNo(side) ? [] : ['across' in side ? side.across.timeZone : side.read.timeZone]))[0] ?? 'UTC'
  const today = todayIn(env.now(), clock)
  const periods: Array<{ period: 'month' | 'year' | 'all'; days: Days | null }> = [old, next].some(hasDay)
    ? (['month', 'year'] as const).map((period) => ({ period, days: periodOf(`last ${period}`, today) })) : [{ period: 'all', days: null }]
  const result: CompanyMapValues['periods'] = []
  // one after the other: a person has only a few places at a connection, and their own questions want one too
  for (const { period, days } of periods) {
    const [one, other] = await Promise.all([valueOf(old, days), valueOf(next, days)])
    result.push({ period, from: days?.from ?? null, until: days?.to ?? null, before: one, after: other })
  }
  const isOwnRows = [old, next].some((side) => !isNo(side) && ('across' in side ? side.across : side.place).isOwnRows)
  // over the rows of one person it comes to something else, and nothing is wrong with that
  const held = known && !isOwnRows && !isNo(next) ? heldAgainst(known, await valueOf(next, known.days)) : null
  signal.throwIfAborted()
  return { periods: result, known: held, isOwnRows, askedAt: new Date(env.now()).toISOString() }
}

function heldAgainst({ is, days }: { is: string; days: Days | null }, comesTo: CompanyMapValue): CompanyMapValues['known'] {
  const value = comesTo.value === null ? null : exactOf(comesTo.value)
  const isRight = comesTo.why !== null ? null : comparedWith({ is }, value, { unit: comesTo.unit, isShown: false }).results.every(({ outcome }) => outcome === 'passed')
  return { from: days?.from ?? null, until: days?.to ?? null, is, comesTo, isRight }
}
