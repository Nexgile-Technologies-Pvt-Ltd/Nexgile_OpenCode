/**
 * The value of a number for a program or a person, asked now in its sources (USE-9 #2473, `GET …/company-map/numbers/:numberId/value`; docs/cloud/company-map-as-code.md).
 *
 * It is one question over the names of the map (offers.ts), and goes the one way of them: `askAcross`. So the rights, hidden columns, limits and the record of questions are those of the person
 * in whose name it is asked, and what stands there is theirs. For a token it is asked as something that others read: a source in which each person sees their own rows gives it nothing.
 *
 * It is all or nothing. A value that is not whole is none, and neither are more lines than the answer may have.
 */
import type { CompanyMapNumbers, CompanyMapNumbersQuery, CompanyMapNumberValue, CompanyMapValueQuery, CompanyMapValueReason, ErrorCode } from '@nexgile/platform-client'
import { API_TOKEN_NUMBER_LIMITS as L } from '@nexgile/platform-client'
import { fold, sayWords } from '@nexgile/agent-spec/asked'
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { whyNoAnswer } from '../../data-connections/answers.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { ApiError } from '../../http/errors.ts'
import { type AskedAcross, askAcross } from '../across/ask.ts'
import { partWithout } from '../across/asked.ts'
import { openMap } from '../across/map.ts'
import { reportUse } from '../versions/uses.ts'
import { chosenOf, type ChosenNumber, GREW, grew, NOT_THERE, type NumberAsker, numberAsker, PRIVATE, tokensOf } from './chosen.ts'
import { isUnit, type NumberOffer, offersOf, questionFor, wayInWords } from './offers.ts'

/** Who asks: a person who is signed in, or a token, for which a person has chosen the numbers. `isForOthers`: others than this person will hear the value (USE-6), so it may not depend on a person. `isProgram`: nobody sits there and waits for it (data-connections/turns.ts). */
export type Asks = { orgId: string } & ({ userId: string; token: null; isForOthers?: boolean; isProgram?: boolean } | { userId: null; token: { id: string; name: string } })

const CODES: Readonly<Record<CompanyMapValueReason, ErrorCode>> = {
  not_chosen: 'forbidden', nobody: 'forbidden', private_split: 'forbidden', not_there: 'not_found', grew: 'conflict', changed: 'conflict', closed: 'conflict', no_partner: 'conflict', other: 'conflict',
  too_many_lines: 'limit_reached', limit: 'limit_reached', away: 'unavailable',
}
/** There is no value, and why. */
export class NoValue extends ApiError {
  constructor(readonly reason: CompanyMapValueReason, message: string) {
    super(CODES[reason], message, { details: { reason } })
  }
}
/** The same words whether there is such a number or not. */
const NOT_CHOSEN = 'This token may not ask for this number. Whoever looks after the token chooses them, with Numbers beside the token.'
const NOBODY = 'Whoever chose the numbers of this token may not ask the databases any more, or has left. Somebody has to choose them anew, with Numbers beside the token.'
const CHANGED = 'The company map, or what may be seen of a source, was changed while the sources were asked, so there is no value. Ask again.'
/** Less than the route has, so that whoever asks hears why. */
const WITHIN_MS = 100_000
const TOO_LATE = 'It took too long, so there is no value. Ask for fewer days, or without a split.'
/** The map changes while a question runs, and the next one is right. */
const TRIES = 2

/** Who it is and what they may ask at this moment. Throws `NoValue`. */
async function begin(env: DataEnv, tx: OrgTx, { userId, token }: Asks): Promise<{ who: NumberAsker; chosen: readonly ChosenNumber[] | null }> {
  if (token === null) {
    const who = await numberAsker(tx, userId)
    if (!who) throw new ApiError('forbidden')
    return { who, chosen: null }
  }
  const { numbers, chosenBy } = await chosenOf(tx, token.id, env.now())
  const who = chosenBy === null ? null : await numberAsker(tx, chosenBy)
  if (!who) throw chosenBy === null ? new NoValue('not_chosen', NOT_CHOSEN) : new NoValue('nobody', NOBODY)
  return { who, chosen: numbers }
}

const same = (one: ChosenNumber | undefined, other: ChosenNumber | undefined): boolean => one !== undefined && other !== undefined && JSON.stringify([one.by, one.adds]) === JSON.stringify([other.by, other.adds])

// ── what can be asked ────────────────────────────────────────────────────────

export async function listNumbers(env: DataEnv, tx: OrgTx, asks: Asks, { search, id: only, after, limit }: z.output<typeof CompanyMapNumbersQuery>): Promise<CompanyMapNumbers> {
  const { who, chosen } = await begin(env, tx, asks).catch((error: unknown) => { if (error instanceof NoValue && error.reason === 'not_chosen') return { who: null, chosen: null }; throw error })
  if (!who) return { numbers: [], next: null, total: 0 }
  const map = await openMap(tx, who, env.now())
  const words = fold(search).split(/\s+/).filter((word) => word !== '')
  const all = [...offersOf(map, only === undefined ? undefined : new Set([only])).values()].filter(({ id, title, also }) => {
    if (chosen && !chosen.some((one) => one.id === id)) return false
    const text = fold([id, title, ...also].join(' '))
    return words.every((word) => text.includes(word))
  }).toSorted((a, b) => (a.id < b.id ? -1 : 1))
  const rest = after === undefined ? all : all.filter(({ id }) => id > after)
  const page = rest.slice(0, limit)
  const whyNot = tokensOf(env, tx, who, map)
  const numbers: CompanyMapNumbers['numbers'] = []
  for (const offer of page) {
    const mine = chosen?.find((one) => one.id === offer.id)
    numbers.push({
      id: offer.id, title: offer.title, description: offer.description, also: offer.also.map((word) => word.slice(0, 300)).slice(0, 100), unit: offer.unit, noDays: offer.noDays,
      splits: offer.splits.filter(({ by, isPrivate }) => !mine || (mine.by.includes(by) && !isPrivate)).map(({ by, title, way, isPrivate }) => ({ by, title, way: [...way], isPrivate })),
      noToken: mine && grew(offer, mine) ? GREW(offer.title) : await whyNot(offer),
    })
  }
  return { numbers, next: rest.length > page.length ? page.at(-1)!.id : null, total: all.length }
}

// ── one value ────────────────────────────────────────────────────────────────

type Wanted = z.output<typeof CompanyMapValueQuery> & { /** Also how many rows of its table are in these days. */ withRows?: boolean }
export interface GivenNumber {
  given: CompanyMapNumberValue
  /** Null: nobody asked for it, or the number is worked out over several tables and has no rows of its own. */
  rows: number | null
}
/** What the audit log says of a token. Never a value. */
export type Tell = (tx: OrgTx, what: { number: string; from: string | null; to: string | null; by: readonly string[]; reason: CompanyMapValueReason | 'not_possible' | null; version: string | null }) => Promise<void>

export const valueOf = async (...asking: Parameters<typeof giveNumber>): Promise<CompanyMapNumberValue> => (await giveNumber(...asking)).given

export async function giveNumber(env: DataEnv, asks: Asks, numberId: string, wanted: Wanted, outside: AbortSignal, tell: Tell, withinMs = WITHIN_MS): Promise<GivenNumber> {
  const late = AbortSignal.timeout(withinMs)
  const signal = AbortSignal.any([outside, late])
  const says = (reason: Parameters<Tell>[1]['reason'], version: string | null) => ({ number: numberId, from: wanted.from ?? null, to: wanted.to ?? null, by: wanted.by, reason, version })
  try {
    for (let time = 1; ; time += 1) {
      const given = await once(env, asks, numberId, wanted, signal, async (tx, version) => { if (asks.token) await tell(tx, says(null, version)) })
      if (given !== null) return given
      if (time === TRIES) throw new NoValue('changed', CHANGED)
    }
  } catch (error) {
    const no = late.aborted && !outside.aborted && !(error instanceof NoValue && error.reason !== 'other') ? new NoValue('limit', TOO_LATE) : error
    // what a token was refused stands in the audit log too: one that asks for other numbers than its own is worth a look
    if (asks.token && no instanceof ApiError && no.code !== 'internal') await env.db.withOrg(asks.orgId, (tx) => tell(tx, says(no instanceof NoValue ? no.reason : 'not_possible', null)), { name: 'company_map.number.refused' })
    throw no
  }
}

/** Null: the map, or what was chosen for the token, is another one than in the beginning. */
async function once(env: DataEnv, asks: Asks, numberId: string, wanted: Wanted, signal: AbortSignal, told: (tx: OrgTx, version: string | null) => Promise<void>): Promise<GivenNumber | null> {
  const { orgId, token } = asks
  const { who, offer, version, mine, ways } = await env.db.withOrg(orgId, async (tx) => {
    const { who, chosen } = await begin(env, tx, asks)
    const mine = chosen?.find(({ id }) => id === numberId)
    if (chosen && !mine) throw new NoValue('not_chosen', NOT_CHOSEN)
    const map = await openMap(tx, who, env.now())
    const offer = offersOf(map).get(numberId)
    if (!offer) throw new NoValue('not_there', mine ? NOT_THERE : 'There is no such number in the company map, or it does not count now.')
    check(offer, mine, wanted)
    const ways = wanted.by.flatMap((one) => { const split = offer.splits.find(({ by }) => by === one); return (split && wayInWords(map, offer, split, { isProgram: token !== null })) ?? [] })
    return { who, offer, version: map.version, mine, ways }
  }, { name: 'company_map.number' })

  const withRows = wanted.withRows === true && offer.table !== null && wanted.by.length === 0
  const question = questionFor(offer, { from: wanted.from ?? null, to: wanted.to ?? null, by: wanted.by, withRows })
  const askedAt = new Date(env.now())
  const title = token ? `Asked by the API token "${token.name}": ${offer.title}` : offer.title
  const asked = await askAcross(env, { orgId, id: Bun.randomUUIDv7(), userId: who.userId, workspaceId: null, sessionId: null, title, question, isForOthers: token !== null || asks.isForOthers === true, isProgram: token !== null || asks.isProgram === true, lines: L.lines }, signal)
  // somebody changed what it is made of while it was worked out
  if (asked.answer === null && asked.question.reason === 'map_changed') return null
  const answer = asked.answer ?? noAnswer(asked)
  if (answer.isCut) throw new NoValue('too_many_lines', `This is split into more than ${answer.rows.length} lines, and one answer has no more here. Ask for fewer days, or split it by something with fewer values, such as month.`)
  // other texts counted when it was worked out than when it was looked at
  if ((asked.question.mapVersionAt?.toISOString() ?? null) !== (version?.at ?? null)) return null
  const isSame = await env.db.withOrg(orgId, async (tx) => {
    if (token === null) return true
    // somebody took the number away from the token, or the token from the program, while the sources were asked
    const { numbers, chosenBy } = await chosenOf(tx, token.id, env.now())
    if (chosenBy !== who.userId || !same(numbers.find(({ id }) => id === numberId), mine)) return false
    await reportUse(tx, { part: 'program', id: token.id, entries: [{ kind: 'number', id: numberId }], version: null, at: askedAt, adds: true })
    await told(tx, version?.at ?? null)
    return true
  }, { name: 'company_map.number.given' })
  if (!isSame) return null
  const size = wanted.by.length
  const given: CompanyMapNumberValue = {
    number: { id: offer.id, title: offer.title, unit: offer.unit }, from: wanted.from ?? null, to: wanted.to ?? null, by: wanted.by,
    value: size === 0 ? (answer.rows[0]?.[0] ?? null) : null,
    lines: size === 0 ? null : answer.rows.map((row) => ({ of: row.slice(0, size), value: row[size] ?? null })),
    sources: [...new Set(asked.question.parts.map(({ name }) => name))], notes: [...ways, ...sayWords(answer.columns.slice(0, size), answer.rows), ...answer.notes, ...unmatched(offer, wanted.by, answer.rows)], cameFrom: answer.from, ...answer.partners, version, askedAt: askedAt.toISOString(),
  }
  const rows = withRows ? Number(answer.rows[0]?.[1] ?? 0) : null
  return { given, rows }
}

/** What belongs to none of the others is a line of its own, and whoever reads it wants to know what it is. */
const unmatched = (offer: NumberOffer, by: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | null>>): string[] => by.flatMap((one, at) => {
  if (!rows.some((row) => row[at] === null)) return []
  if (isUnit(one)) return [`Some of "${offer.title}" has no day, so it belongs to no ${one}. It is the line with null in the place of the ${one}.`]
  const { title, joins } = offer.splits.find((split) => split.by === one)!
  return [`Some of "${offer.title}" belongs to no "${title}": ${joins.length > 0 || offer.table === null ? 'it has no partner there, or nothing stands in that field' : 'nothing stands in that field'}. It is the line with null in the place of it.`]
})

const DAYS = { day: 1, week: 7, month: 31, quarter: 92, year: 366 } as const
const invalid = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path: `query.${path}`, message }] })

/** Before anything is asked. */
function check(offer: NumberOffer, mine: ChosenNumber | undefined, { from, to, by }: Wanted): void {
  if (mine && grew(offer, mine)) throw new NoValue('grew', GREW(offer.title))
  if (from !== undefined && offer.noDays !== null) throw invalid('from', `does not fit this number. ${offer.noDays}`)
  for (const one of by) {
    if (isUnit(one)) {
      if (offer.noDays !== null) throw invalid('by', `names ${one}, and this number has none. ${offer.noDays}`)
      const lines = from === undefined || to === undefined ? 0 : Math.ceil((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1) / DAYS[one]
      if (lines > L.lines) throw new NoValue('too_many_lines', `From ${from} to ${to} there are more than ${L.lines} lines by ${one}, and one answer has no more. Ask for fewer days, or by ${one === 'day' ? 'month' : 'year'}.`)
      continue
    }
    if (mine && !mine.by.includes(one)) throw new NoValue('not_chosen', `This token may not split "${offer.title}" by ${one}. ${mine.by.length > 0 ? `It may by ${mine.by.join(', ')}` : 'It may by nothing but time'}. Whoever looks after the token chooses that, with Numbers beside the token.`)
    const split = offer.splits.find((known) => known.by === one)
    if (!split) throw invalid('by', `names ${one}, by which "${offer.title}" cannot be split. ${offer.splits.length > 0 ? `It can by ${offer.splits.slice(0, 20).map((known) => known.by).join(', ')}.` : ''}`.trim())
    if (mine && split.isPrivate) throw new NoValue('private_split', PRIVATE(one))
  }
}

/** Why the sources gave nothing. */
function noAnswer({ question: { reason, message, parts } }: AskedAcross): never {
  const text = message ?? 'The sources were asked, and the answer was lost on the way. Ask once more.'
  const part = partWithout(parts)
  switch (reason) {
    case 'rights': throw new NoValue('closed', text)
    case 'too_much': throw new NoValue('limit', text)
    case 'no_partner': throw new NoValue('no_partner', text)
    case 'no_room': case 'lost': case 'stopped': throw new NoValue('away', text)
    case 'part': { const why = part ? whyNoAnswer(part.reason) : 'away'; throw new NoValue(why === 'away' || why === 'limit' || why === 'closed' ? why : 'other', text) }
    default: throw new NoValue('other', text)
  }
}
