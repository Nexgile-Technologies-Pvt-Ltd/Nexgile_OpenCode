/** What comes by itself while somebody outside is asked: the reminder at half of the time, the end, and that people of the area are asked in their place. */
import type { NotAsked } from '../../contracts/index.ts'
import { addOutsideMail, addTrouble, getApproval, getOutside, getQuestion, packageBehind, remindedOutside, type AreaTx, type InboxKind, type OutsideRow } from '../../store/index.ts'
import { askFirst } from '../change.ts'
import type { PeopleDeps } from '../deps.ts'
import { endOne, isOpenOutside, type Known, kindOf, lookWhetherEnough, tellNotAsked, type Waiting, whyNotAsked } from './invite.ts'

export interface Held {
  row: Waiting
  one: OutsideRow
}

/**
 * Holds what an invitation is about, and then the invitation: everybody takes them in this order, so nobody waits for another one who waits for
 * them. `skip`: null when somebody else holds it.
 */
export async function hold(tx: AreaTx, outsideId: string, how: 'wait' | 'skip' = 'wait'): Promise<Held | null> {
  const found = await getOutside(tx, outsideId)
  if (found === null) return null
  const row = await waitingFor(tx, found, how)
  const one = row && (await getOutside(tx, outsideId, { hold: true }))
  return row && one ? { row, one } : null
}

export const waitingFor = async (tx: AreaTx, { about, aboutId }: { about: InboxKind; aboutId: string }, how: 'no' | 'wait' | 'skip' = 'no'): Promise<Waiting | null> =>
  about === 'approval' ? await getApproval(tx, aboutId, how) : await getQuestion(tx, { id: aboutId }, how)

/** People of the area are asked as soon as those outside who can still answer are not enough any more. Who was asked already hears nothing twice. */
export async function askInstead(deps: Pick<PeopleDeps, 'classes' | 'workTimes'>, tx: AreaTx, row: Waiting, now: Date): Promise<void> {
  await lookWhetherEnough(tx, row)
  if (row.state === 'open' && !(await isOpenOutside(tx, row))) await askFirst(deps, tx, kindOf(row), row, now)
}

/** The due step of an invitation. False: there was none. */
export async function stepOutside(deps: PeopleDeps, tx: AreaTx, { row, one }: Held, now: Date): Promise<boolean> {
  if (one.state !== 'asked') return false
  if (one.endsAt <= now) {
    await endOne(deps, tx, row, one, { state: 'over' }, now)
    await askInstead(deps, tx, row, now)
    return true
  }
  if (one.remindedAt !== null) return false
  await remindedOutside(tx, one.id, now)
  await addOutsideMail(tx, { outsideId: one.id, kind: 'remind', linkNumber: one.linkNumber }, now)
  // half of the time is over: a call by somebody who knows them may bring more than one more email. Where several outside have to say yes, one person here
  // would answer for all of them, so nobody is asked before those outside are too few
  if (row.state === 'open' && one.enough === null) await askFirst(deps, tx, kindOf(row), row, now)
  return true
}

/** The rules of the area can change while somebody is asked. Whom they do not allow any more gets no email, no code, and cannot answer. Returns why. */
export async function endUnlessAllowed(deps: PeopleDeps, tx: AreaTx, { row, one }: Held, known: Known, now: Date): Promise<NotAsked | null> {
  const pkg = await packageBehind(tx, row.runId)
  const why = await whyNotAsked(deps, tx, known, row, pkg)
  if (why === null) return null
  await endOne(deps, tx, row, one, { state: 'not_allowed', why }, now)
  await tellNotAsked(tx, pkg, why, known.to?.domain ?? '', now)
  await askInstead(deps, tx, row, now)
  return why
}

/** The email did not reach them, or somebody guesses codes. The operators hear it, and people of the area are asked when nobody outside can settle it. */
export async function failOutside(deps: PeopleDeps, tx: AreaTx, { row, one }: Held, state: 'not_delivered' | 'closed', code: string | null, now: Date): Promise<void> {
  await endOne(deps, tx, row, one, { state }, now)
  const pkg = await packageBehind(tx, row.runId)
  const why = state === 'closed' ? 'too many wrong codes were typed, so the link was closed' : `the mail server says "${code ?? 'no'}" to the email`
  // where several have to say yes, the others can be enough
  const instead = one.enough === null ? 'People of the area are asked in their place.' : 'When too few are left who can still answer, people of the area are asked.'
  await addTrouble(tx, { code: `outside.${state}`, about: { package: pkg, [kindOf(row)]: row.id }, message: `"${pkg}" asks somebody outside the company, and ${why}. ${instead} A new link is on the page of the ${kindOf(row)}.`, at: now })
  await askInstead(deps, tx, row, now)
}
