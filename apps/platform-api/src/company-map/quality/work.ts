/**
 * PRV-2 (#2477): the questions of a measurement, asked while nobody waits (docs/cloud/company-map-quality.md).
 *
 * - `company_map.measure` asks for some minutes, two questions at a time, hands the rest on, and so leaves its place to other work.
 * - `company_map.measure_due`, once a minute, hands on what waits for another try, and what a worker that was stopped has left behind.
 *
 * **The same way.** Each question goes through `askTheMap`, as if its person had typed it, with the rights that the person has at this moment and out of their money. Before each one it is looked
 * whether they may still ask.
 * **Once.** A question has its id before it is asked, and its result is written in one transaction with its end, by the worker that holds the measurement. So a worker that is stopped is followed by
 * one that goes on with the same question, and the model is not asked again for what was counted already.
 * **No number.** What came out is judged here and forgotten. Kept are the verdict and how it was counted.
 */
import { randomUUID } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { MapAnswer, MapAskLine, MapKnownAnswer, MapVerdictWhy } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { isOpen, openSources } from '../access.ts'
import type { QualityEnv } from './env.ts'
import { asksAgain, type Before, beforeOf, decides, lookAtGates } from './gate.ts'
import { lockGate } from './gate-store.ts'
import { type Judged, judge } from './judge.ts'
import { Away, type Asker, countAgain, knownOfPage } from './known.ts'
import { enqueue, mayMeasure } from './order.ts'
import * as store from './store.ts'

export const MEASURE_DUE_JOB = 'company_map.measure_due'
const AT_ONCE = 2
/** So long one job asks. Then the next one goes on. */
const PASS_MS = 180_000
/** A worker says so often that it is still at it. Another one takes the measurement when it was silent for so long. */
const SEEN_EVERY_MS = 10_000
const HELD_MS = 60_000
/** When a model or a source is away, what is left is asked again after so many minutes. After the last one nobody can say. */
const PAUSES_MIN = [1, 5, 15] as const
/** So many in a row that were not answered: the rest waits too. */
const AWAY_IN_A_ROW = 4
/** A measurement that ended its program so often without one result is not tried again. */
const MOST_LOST = 6
export const KEPT_MS = 400 * 86_400_000
const IN_A_LOOK = 100

type End = NonNullable<store.MeasureRow['ended']>
/** The measurement ends here, whatever is left. `off`: a switch was turned off, and it goes on when it is on again. */
class Ends extends Error {
  constructor(readonly why: End | 'off') { super(why) }
}

// ── one measurement ──────────────────────────────────────────────────────────

interface Taken { measure: store.MeasureRow; asker: Asker; holder: string; tries: number; before: Before | null }

async function take(env: QualityEnv, orgId: string, id: string): Promise<Taken | End | null> {
  return env.db.withOrg(orgId, async (tx) => {
    await lockGate(tx)
    const measure = await store.measureById(tx, id, { lock: true })
    const at = new Date(env.now())
    if (!measure || measure.state !== 'waiting' || measure.nextTryAt! > at || (measure.heldUntil !== null && measure.heldUntil > at)) return null
    const holder = `measure:${randomUUID()}`
    await store.holdMeasure(tx, id, holder, new Date(at.getTime() + (env.heldMs ?? HELD_MS)))
    const standing = measure.person === null ? null : await memberNow(tx, measure.person.id)
    const why: End | null = measure.tries >= MOST_LOST && measure.heldBy !== null ? 'broken' : mayMeasure(standing) ? null : 'right'
    if (why) {
      await ends(env, tx, id, holder, { state: 'failed', ended: why, at })
      return why
    }
    return { measure, holder, before: await beforeOf(tx, measure), tries: measure.tries + 1, asker: { orgId, userId: measure.person!.id, manages: memberAllows(standing!, 'data.manage'), isProgram: true } }
  }, { name: 'map_quality.take' })
}

/** `waiting`: another job goes on with it. */
export async function workOnMeasure(env: QualityEnv, orgId: string, id: string, signal: AbortSignal): Promise<'nothing' | store.MeasureState> {
  const taken = await take(env, orgId, id)
  if (taken === null) return 'nothing'
  if (typeof taken === 'string') return 'failed'
  const { holder, tries } = taken
  const put = (one: store.ToAsk, result: Result) => inOrg('result', (tx) => store.putResult(tx, { measureId: id, by: holder, ...one }, { ...result, revision: one.revision, at: new Date(env.now()) }))
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, run, { name: `map_quality.${name}` })
  const lost = new AbortController()
  const seen = setInterval(() => {
    inOrg('seen', (tx) => store.goesOn(tx, id, holder, new Date(env.now() + (env.heldMs ?? HELD_MS))))
      .then((goesOn) => { if (!goesOn) lost.abort(new Error('Another worker has this measurement, or somebody stopped it.')) })
      // the database of the platform is away for a moment: the questions go on
      .catch(() => undefined)
  }, env.seenMs ?? SEEN_EVERY_MS)
  const until = performance.now() + (env.passMs ?? PASS_MS)
  const both = AbortSignal.any([signal, lost.signal])
  let [done, away, stops] = [0, 0, null as End | 'off' | null]
  const passEnds = (before: number) => inOrg('pass_ends', async (tx): Promise<'nothing' | 'again' | store.MeasureState> => {
    const at = new Date(env.now())
    if (stops === 'off') {
      await store.measureWaits(tx, id, holder, new Date(at.getTime() + 60_000), done > 0 ? 0 : tries - 1)
      return 'waiting'
    }
    if (stops) return (await ends(env, tx, id, holder, { state: 'failed', ended: stops, at })) ? 'failed' : 'nothing'
    if ((await store.stillToAsk(tx, id)).length === 0) {
      if (await asksAgain(tx, taken.measure)) return 'again'
      return (await ends(env, tx, id, holder, { state: 'done', ended: null, at })) ? 'done' : 'nothing'
    }
    // the second look at a question was not right either: the third one
    if (done > before && away === 0 && !signal.aborted && performance.now() < until) return 'again'
    // the program is being stopped, or its time is over: the next one goes on at once. Else something was away, and it waits
    const isAway = away > 0 && !signal.aborted
    const now = isAway ? (done > 0 ? 1 : tries) : done > 0 ? 0 : tries - 1
    const next = new Date(at.getTime() + (isAway ? PAUSES_MIN[Math.min(now, PAUSES_MIN.length) - 1]! * 60_000 : 0))
    await store.measureWaits(tx, id, holder, next, now)
    await enqueue(env, tx, id, at, next)
    return 'waiting'
  })
  const isLastTry = tries > PAUSES_MIN.length
  try {
    for (;;) {
      const before = done
      const left = await inOrg('to_ask', (tx) => store.stillToAsk(tx, id))
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let one = left.shift(); one && !stops && !both.aborted && away < AWAY_IN_A_ROW && performance.now() < until; one = left.shift()) {
          try {
            if (await put(one, await resultOf(env, taken, one, both))) done += 1
            away = 0
          } catch (error) {
            if (both.aborted) return
            if (error instanceof Ends) stops ??= error.why
            else if (!(error instanceof Away)) throw error
            else if (isLastTry) await put(one, { ...NOBODY_KNOWS, why: 'away', plan: null })
            else away += 1
          }
        }
      }))
      if (lost.signal.aborted) return 'nothing'
      const ended = await passEnds(before)
      if (ended !== 'again') return ended
    }
  } finally {
    clearInterval(seen)
  }
}

/** A measurement ends, and with it, in one transaction, what it decides (gate.ts). False: it had ended already, or somebody else has it. */
async function ends(env: QualityEnv, tx: OrgTx, id: string, by: string | null, to: { state: Exclude<store.MeasureState, 'waiting'>; ended: End | null; at: Date }): Promise<boolean> {
  await lockGate(tx)
  if (!(await store.endMeasure(tx, id, by, to))) return false
  await decides(env, tx, (await store.measureById(tx, id))!, to)
  return true
}
/** Somebody stops it. What was found stays. */
export const endsByPerson = (env: QualityEnv, tx: OrgTx, id: string): Promise<boolean> => ends(env, tx, id, null, { state: 'stopped', ended: 'person', at: new Date(env.now()) })

const NOBODY_KNOWS: Judged = { verdict: 'failed', isWarned: false }
/** What ends a measurement: nothing that is asked after it would come out differently. */
const ENDS: Readonly<Record<string, End | 'off'>> = { access: 'right', off: 'off', no_model: 'model', model: 'model', credentials: 'model', balance: 'model', budget: 'limit' }
/** What a question alone stumbles over. */
const ITS_OWN: ReadonlySet<string> = new Set(['steps', 'too_long', 'filtered', 'rules'])

type Result = Pick<store.NewResult, 'verdict' | 'isWarned' | 'why' | 'plan'>

/** Asks one question, and holds what came against what is known. Throws `Ends` and `Away`. */
async function resultOf(env: QualityEnv, { measure, asker, holder, before }: Taken, one: store.ToAsk, signal: AbortSignal): Promise<Result> {
  // whoever started it may not ask one of the sources any more: nothing is asked for them, and nothing is said about it
  const open = await openNow(env, asker)
  if (open === null) throw new Ends('right')
  if (!isOpen(open, one.needs)) return { ...NOBODY_KNOWS, why: 'no_right', plan: null }
  const known = one.known.kind === 'page' ? (one.pageId === null ? null : await knownOfPage(env, asker, one.pageId, signal)) : one.known
  if (known === null) return { ...NOBODY_KNOWS, why: 'known', plan: null }
  if (measure.model === null) {
    // the programs alone: how it was counted the last time, counted once more
    if (!one.before) return { ...NOBODY_KNOWS, why: 'known', plan: null }
    const counted = await countAgain(env, asker, one.before, signal)
    if ('no' in counted && counted.no.why === 'away') throw new Away()
    const came = 'card' in counted ? { result: 'card' as const, card: counted.card } : { result: 'no' as const, card: null, no: counted.no }
    return { ...judge(came, known), why: whyOf(came, known), plan: one.before }
  }

  const goesOn = (tx: OrgTx): Promise<boolean> => store.goesOn(tx, measure.id, holder, new Date(env.now() + (env.heldMs ?? HELD_MS)))
  let last = null as MapAskLine | null
  // the third look at a question, with what counted before (gate.ts)
  const was = one.again === 2 ? before : null
  await env.ask(env.deps, env, {
    orgId: asker.orgId, userId: asker.userId, manages: asker.manages, id: one.askId, question: one.question, follows: null, timeZone: measure.timeZone, modelId: was?.model ?? measure.model, mapAt: was?.at ?? measure.versionAt?.toISOString(), isMeasured: true, signal,
    mayGoOn: () => env.db.withOrg(asker.orgId, async (tx) => mayMeasure(await memberNow(tx, asker.userId)) && (await goesOn(tx)), { name: 'map_quality.may_go_on' }),
    // whoever stops it takes away what is being asked (endMeasure), so nothing may be written down after that
    isStillWanted: goesOn,
    emit: (line) => { if ('answer' in line || 'error' in line) last = line },
  })
  signal.throwIfAborted()
  const line = last as MapAskLine | null
  if (line && 'answer' in line) {
    const { answer } = line
    if (answer.result === 'no' && answer.no?.why === 'away') throw new Away()
    return { ...judge(answer, known), why: whyOf(answer, known), plan: 'asked' }
  }
  // without a line the rules for messages did not let it through
  const error = line && 'error' in line ? line.error : 'rules'
  if (ENDS[error]) throw new Ends(ENDS[error])
  if (error === 'source') return { ...NOBODY_KNOWS, why: 'no_right', plan: null }
  if (ITS_OWN.has(error)) return { ...NOBODY_KNOWS, why: 'limit', plan: 'asked' }
  throw new Away()
}

/** Why it is not right, as far as the answer says so itself. */
function whyOf(came: Pick<MapAnswer, 'result' | 'card'> & Partial<Pick<MapAnswer, 'reasons' | 'no'>>, known: MapKnownAnswer): MapVerdictWhy | null {
  const { verdict } = judge(came, known)
  if (verdict === 'right' || verdict === 'wrong') return null
  if (came.result === 'which') return 'which'
  if (came.result === 'none') return came.reasons?.[0]?.why ?? null
  if (came.no?.why === 'stopped') return 'stopped'
  return came.result === 'no' && verdict === 'failed' ? (came.no?.why === 'closed' ? 'no_right' : 'limit') : null
}

const openNow = (env: QualityEnv, { orgId, userId }: Asker) => env.db.withOrg(orgId, async (tx) => {
  const standing = await memberNow(tx, userId)
  return mayMeasure(standing) ? openSources(tx, { userId, standing }) : null
}, { name: 'map_quality.open_now' })

// ── by the clock ─────────────────────────────────────────────────────────────

/** Hands on what waits, begins with what is new in the map, and drops what is old. */
export async function lookForMeasures(env: QualityEnv, most = IN_A_LOOK): Promise<{ again: number; begun: number; dropped: number }> {
  const begun = await lookAtGates(env, most)
  const at = new Date(env.now())
  const { due, dropped } = await env.db.system('company_map.measure_due', async (tx) => {
    // what waits in an organisation without the map waits on: it must not stand before the others
    const on = (await store.organisationsWithMeasures(tx)).filter((orgId) => env.isOn(orgId) && env.mapOn(orgId))
    return { due: on.length === 0 ? [] : await store.waitingMeasures(tx, on, at, most), dropped: await store.dropOldMeasured(tx, new Date(at.getTime() - KEPT_MS), 5_000) }
  }, { name: 'map_quality.clock' })
  for (const { orgId, id } of due) await env.db.withOrg(orgId, (tx) => enqueue(env, tx, id, at), { name: 'map_quality.again' })
  return { again: due.length, begun, dropped }
}
