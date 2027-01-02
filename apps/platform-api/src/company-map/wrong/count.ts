/**
 * DRF-5 (#2450): the same question counted again, with the map as it counts and with one that is only tried. Each of them goes the one way that every question goes (ask/with-map.ts, ask/answer.ts):
 * with the rights, the limits and the record of the person in whose name the agent looks. What comes out is held against what somebody knows, and forgotten.
 */
import type { MapText } from '@nexgile/agent-ontology/repairs'
import { checkQuestion } from '@nexgile/agent-spec/asked'
import type { OrgTx } from '@nexgile/db'
import { type CompanyMapKey, type DataAnswerCard, DATA_LIMITS, type DataNoAnswer, type MapAnswer, type MapAskLine, type MapRightNumber } from '@nexgile/platform-client'
import { namesOfLine } from '@nexgile/shared/databases/answer-words'
import { memberNow } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'
import type { Viewer } from '../access.ts'
import { mapOf, objectsOf, type OpenMap, restsOn } from '../across/map.ts'
import type { Plan } from '../ask/store.ts'
import { askMapForAnswer } from '../ask/with-map.ts'
import { countingEntries, type CountingEntry } from '../counting.ts'
import { nameOf } from '../needs.ts'
import { isNumber, plain } from '../quality/judge.ts'
import { type Asker, Away, countAgain } from '../quality/known.ts'
import type { MapAt } from '../tried.ts'
import type { WrongEnv } from './env.ts'

/** What ends a look before its time: `limit`: money, questions or time. `right`: whoever it is done for may not ask any more. */
export class Ends extends Error {
  constructor(readonly why: 'limit' | 'right' | 'model') { super(why) }
}

/** The map for somebody, as it is read for a look: all of it, and what of it can be asked. */
export interface MapHere {
  /** Entries that they see whole and that name only what counts for them too. Nothing else is ever changed. */
  texts: MapText[]
  entries: ReadonlyMap<string, CountingEntry>
  open: OpenMap
}
export async function mapHere(env: Pick<WrongEnv, 'now'>, tx: OrgTx, viewer: Viewer): Promise<MapHere> {
  const { version, entries } = await countingEntries(tx, viewer, { now: env.now() })
  const whole = entries.filter(({ more, missing }) => !more && missing.length === 0)
  return { texts: whole.map(({ kind, id, content }) => ({ kind, id, content })), entries: new Map(whole.map((one) => [nameOf(one), one])), open: mapOf(viewer, { version, entries: entries.filter(({ kind }) => ASKED.has(kind)) }) }
}
const ASKED: ReadonlySet<string> = new Set(['object', 'link', 'number', 'example', 'thing'])
export const viewerNow = async (tx: OrgTx, userId: string): Promise<(Viewer & { userId: string; standing: Standing }) | null> => {
  const standing = await memberNow(tx, userId)
  return standing && { userId, standing, isPerson: false }
}

/** What a question over the map rests on, and the sources that are asked for it. Null: with this map it is no question. */
export function restsOf(query: string, open: Pick<OpenMap, 'askable' | 'entries'>, now: number): { rests: CompanyMapKey[]; sources: string[] } | null {
  const checked = checkQuestion(query, open.askable, { today: new Date(now).toISOString().slice(0, 10), limit: 100, overLines: 100 })
  if (!checked.ok) return null
  const objects = objectsOf(open.askable, checked.question)
  return { rests: restsOn(open, checked.question, objects.map(({ id }) => id)).map(({ kind, id }) => ({ kind, id })), sources: [...new Set(objects.map(({ connection }) => connection))].sort() }
}

/** The number of an answer, or the one beside this name. Null: it has none there. */
export function numberIn(card: DataAnswerCard, row: string | null): string | null {
  if (!card.points) return row === null || plain(row) === plain(card.period) ? card.value : null
  if (row === null) return card.points.labels.length === 1 ? (card.points.series[0]?.values[0] ?? null) : card.value
  const at = card.points.labels.findIndex((label) => namesOfLine(label, card.points!.of).some((name) => plain(name) === plain(row)))
  return at < 0 || card.points.series.length !== 1 ? null : (card.points.series[0]!.values[at] ?? null)
}
export const isRight = (card: DataAnswerCard, { is, row }: MapRightNumber): boolean => isNumber(numberIn(card, row), card.unit, is)

/** Whether somebody would read the same in both. */
export const isSameAnswer = (a: DataAnswerCard | null, b: DataAnswerCard | null): boolean =>
  a !== null && b !== null && a.value === b.value && a.unit === b.unit && Bun.deepEquals(a.points && [a.points.labels, a.points.series.map(({ values }) => values)], b.points && [b.points.labels, b.points.series.map(({ values }) => values)])

export type Counted = { card: DataAnswerCard; outcome?: undefined } | { card: null; no: DataNoAnswer }
/** Throws `Away` when a source does not answer at this moment, and `Ends` when a limit is reached: then nobody can say, and no other try would tell more. */
function held(answered: { card: DataAnswerCard } | { no: DataNoAnswer }): Counted {
  if ('card' in answered) return { card: answered.card }
  if (answered.no.why === 'away') throw new Away()
  if (answered.no.why === 'limit') throw new Ends('limit')
  return { card: null, no: answered.no }
}
export const countNow = async (env: WrongEnv, asker: Asker, of: { connectionId: string | null; plan: Plan }, signal: AbortSignal): Promise<Counted> => held(await countAgain(env, asker, of, signal))
/** One question with the names of the map, with a map that is only tried. Its second way is not asked: it is no answer for anybody. */
export const countWith = async (env: WrongEnv, asker: Asker, { query, plan, mapAt }: { query: string; plan: Pick<Plan, 'look' | 'isCount'>; mapAt: MapAt | undefined }, signal: AbortSignal): Promise<Counted> =>
  held(await askMapForAnswer(env, { orgId: asker.orgId, userId: asker.userId, manages: asker.manages, isProgram: asker.isProgram, mapAt }, {
    title: `A change of the map is tried: ${plan.look.question}`.slice(0, DATA_LIMITS.titleChars), query, checkQuery: null, look: plan.look, noteIds: [], isCount: plan.isCount, isAgain: true,
  }, signal))

/** How a question over the map is read when nobody has said which of its columns is the number. */
export const plainLook = (question: string): Plan['look'] => ({
  question: question.slice(0, 300), unit: null, period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'all', checkColumn: null, checkedHow: null, because: null,
})

/** Whether a model would end differently is all the same: a question asked with its model, from its words, as if nobody had asked it before. */
const ENDS: Readonly<Record<string, Ends['why']>> = { access: 'right', off: 'right', no_model: 'model', model: 'model', credentials: 'model', balance: 'model', budget: 'limit' }
export interface AskedAnew { answer: MapAnswer | null; usd: number | null }
export async function askAnew(env: WrongEnv, asker: Asker, { question, timeZone, mapAt }: { question: string; timeZone: string; mapAt: MapAt | undefined }, { mayGoOn, signal }: { mayGoOn: () => Promise<boolean>; signal: AbortSignal }): Promise<AskedAnew> {
  const id = Bun.randomUUIDv7()
  let last = null as MapAskLine | null
  try {
    await env.ask(env.deps, env, {
      orgId: asker.orgId, userId: asker.userId, manages: asker.manages, id, question, follows: null, timeZone, mapAt, isMeasured: true, mayGoOn, signal, emit: (line) => { if ('answer' in line || 'error' in line) last = line },
    })
  } finally {
    await env.db.withOrg(asker.orgId, (tx) => tx.named('map_wrong.asked_out')`delete from company_map_asked where org_id = ${tx.orgId} and id = ${id} and measured`, { name: 'map_wrong.asked_out' })
  }
  signal.throwIfAborted()
  const line = last as MapAskLine | null
  if (line && 'answer' in line) {
    if (line.answer.result === 'no') held({ no: line.answer.no! })
    return { answer: line.answer, usd: line.answer.usd }
  }
  const error = line && 'error' in line ? line.error : 'rules'
  if (ENDS[error]) throw new Ends(ENDS[error])
  if (['limited', 'provider', 'timeout', 'unavailable'].includes(error)) throw new Away()
  return { answer: null, usd: null }
}
