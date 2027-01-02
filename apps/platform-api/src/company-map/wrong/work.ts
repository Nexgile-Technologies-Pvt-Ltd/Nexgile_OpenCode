/**
 * DRF-5 (#2450): the looking itself (look.ts), while nobody waits for it.
 *
 * - `company_map.wrong_look` looks at one. It ends with a change, with the reason why the answer was right, or with "nobody knows yet".
 * - `company_map.wrong_due`, once a minute, hands on what waits for another try and what a worker that was stopped has left behind, and sees what became of the changes that were proposed.
 *
 * **Once.** A worker holds the row while it looks, says every few seconds that it is still at it, and writes what it found in one transaction, only while it still holds it. So one that is stopped is
 * followed by another that begins anew, and nothing stands there twice. The same change found for another question joins the one that is there.
 */
import { randomUUID } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { MAP_WRONG_LIMITS, type MapWrongState } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import type { Asker } from '../quality/known.ts'
import { Away } from '../quality/known.ts'
import { Ends } from './count.ts'
import type { WrongEnv } from './env.ts'
import { lookWhy } from './look.ts'
import { enqueue, lookerOf, maySay } from './order.ts'
import { settle } from './settle.ts'
import * as store from './store.ts'
import { tellKeepers, tellPeople } from './tell.ts'

export const WRONG_DUE_JOB = 'company_map.wrong_due'
const SEEN_EVERY_MS = 10_000
const HELD_MS = 60_000
/** When a source or the model is away, it is looked at again after so many minutes. After the last one it says so. */
const PAUSES_MIN = [1, 5, 15] as const
/** One that ended its program so often is not tried again. */
const MOST_LOST = 5
const IN_A_LOOK = 100
/** So long one look may take. */
const LONGEST_MS = 20 * 60_000

interface Taken { wrong: store.WrongRow; holder: string; voice: store.SaidRow; asker: Asker; tries: number }
const nobody = (reason: NonNullable<store.Outcome['reason']>): store.Outcome => ({ state: 'unsure', cause: null, reason, sentence: null, entry: null, change: null })

async function take(env: WrongEnv, orgId: string, id: string): Promise<Taken | MapWrongState | null> {
  return env.db.withOrg(orgId, async (tx) => {
    const wrong = await store.wrongById(tx, id, { lock: true })
    const at = new Date(env.now())
    if (!wrong || wrong.state !== 'looking' || wrong.nextTryAt! > at || (wrong.heldUntil !== null && wrong.heldUntil > at)) return null
    const looker = await lookerOf(tx, wrong)
    const why = !looker ? 'gone' : wrong.tries >= MOST_LOST && wrong.heldBy !== null ? 'limit' : null
    if (why) {
      await store.putOutcome(tx, id, null, nobody(why), at)
      await tellKeepers(env, tx, { ...wrong, state: 'unsure' })
      return 'unsure'
    }
    const holder = `wrong:${randomUUID()}`
    await store.hold(tx, id, holder, new Date(at.getTime() + (env.heldMs ?? HELD_MS)), looker!.asker.userId)
    return { wrong, holder, ...looker!, tries: wrong.tries + 1 }
  }, { name: 'map_wrong.take' })
}

/** Its state afterwards: `looking`: another job goes on with it. */
export async function workOnWrong(env: WrongEnv, orgId: string, id: string, signal: AbortSignal): Promise<'nothing' | MapWrongState> {
  const taken = await take(env, orgId, id)
  if (taken === null) return 'nothing'
  if (typeof taken === 'string') return taken
  const { wrong, holder, voice, asker, tries } = taken
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, run, { name: `map_wrong.${name}` })
  const until = () => new Date(env.now() + (env.heldMs ?? HELD_MS))
  const lost = new AbortController()
  const seen = setInterval(() => {
    inOrg('seen', (tx) => store.goesOn(tx, id, holder, until()))
      .then((goesOn) => { if (!goesOn) lost.abort(new Error('Another worker has it, or nobody says it any more.')) })
      // the database of the platform is away for a moment: the look goes on
      .catch(() => undefined)
  }, env.seenMs ?? SEEN_EVERY_MS)
  const both = AbortSignal.any([signal, lost.signal, AbortSignal.timeout(LONGEST_MS)])
  let outcome: store.Outcome | null = null
  let isAway = false
  try {
    outcome = await lookWhy({
      env, wrong, voice, asker, signal: both, cost: (of) => inOrg('cost', (tx) => store.addCost(tx, id, of)),
      mayGoOn: () => inOrg('may_go_on', async (tx) => maySay(await memberNow(tx, asker.userId)) && (await store.goesOn(tx, id, holder, until()))),
    })
  } catch (error) {
    if (lost.signal.aborted) return 'nothing'
    if (error instanceof Ends) outcome = error.why === 'right' ? null : nobody(error.why === 'limit' ? 'limit' : 'no_model')
    else if (error instanceof Away) { isAway = true; if (tries > PAUSES_MIN.length) outcome = nobody('away') }
    else if (!both.aborted) throw error
    else if (!signal.aborted) outcome = nobody('limit')
  } finally {
    clearInterval(seen)
  }
  return inOrg('ends', async (tx) => {
    const at = new Date(env.now())
    if (outcome) return ends(env, tx, { id, holder, needs: wrong.needs }, outcome, at)
    // somebody else who said it looks at it next, or the same one after a while; a program that is being stopped leaves it to the next one at once
    const next = new Date(at.getTime() + (isAway ? PAUSES_MIN[Math.min(tries, PAUSES_MIN.length) - 1]! * 60_000 : 0))
    await store.waits(tx, id, holder, next, isAway ? tries : tries - 1)
    await enqueue(env, tx, id, at, next)
    return 'looking'
  })
}

async function ends(env: WrongEnv, tx: OrgTx, { id, holder, needs }: { id: string; holder: string; needs: string[] }, outcome: store.Outcome, at: Date): Promise<'nothing' | MapWrongState> {
  // somebody who says something more at this moment waits until this is written, and the other way round
  await store.lockWrong(tx)
  if (!(await store.goesOn(tx, id, holder, at))) return 'nothing'
  const same = outcome.change && (await store.withSameChange(tx, store.keyOfChange(outcome.change)))
  if (same && same.id !== id) {
    await store.joinInto(tx, id, same, needs)
    return same.state
  }
  if (!(await store.putOutcome(tx, id, holder, outcome, at))) return 'nothing'
  const row = (await store.wrongById(tx, id))!
  await tellKeepers(env, tx, row)
  await tellPeople(env, tx, id)
  // somebody can have made the same change by hand meanwhile
  return (await settle(env, tx, id)) ?? row.state
}

// ── by the clock ─────────────────────────────────────────────────────────────

/** Brings every change of an organisation up to what the map says now: each minute, and as soon as a measurement is done, so that whoever said it hears at once that it is better. */
export async function settleAll(env: WrongEnv, orgId: string): Promise<number> {
  let settled = 0
  for (const { id, state } of await env.db.withOrg(orgId, (tx) => store.withChange(tx, 500), { name: 'map_wrong.with_change' })) {
    if ((await env.db.withOrg(orgId, (tx) => settle(env, tx, id), { name: 'map_wrong.settle' })) !== state) settled += 1
  }
  return settled
}

export async function lookForWrong(env: WrongEnv, most = IN_A_LOOK): Promise<{ again: number; settled: number; dropped: number }> {
  const at = new Date(env.now())
  const isOn = (orgId: string): boolean => env.isOn(orgId) && env.mapOn(orgId)
  const { due, orgs, dropped } = await env.db.system('company_map.wrong_due', async (tx) => {
    const { waiting, withChange } = await store.orgsAtWork(tx)
    // what waits in an organisation without the map waits on: it must not stand before the others
    const on = waiting.filter(isOn)
    return {
      due: on.length === 0 ? [] : await store.waiting(tx, on, at, most), orgs: withChange.filter(isOn),
      dropped: await store.dropOld(tx, new Date(at.getTime() - MAP_WRONG_LIMITS.keptDays * 86_400_000), 1_000),
    }
  }, { name: 'map_wrong.clock' })
  for (const { orgId, id } of due) await env.db.withOrg(orgId, (tx) => enqueue(env, tx, id, at), { name: 'map_wrong.again' })
  let settled = 0
  for (const orgId of orgs) settled += await settleAll(env, orgId)
  return { again: due.length, settled, dropped }
}
