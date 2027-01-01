/**
 * DFT-1: what a person does with a difference: answer it, give it to somebody, open it again. Each under the row's lock, so
 * that of two people at one moment the first one's answer stays: the same answer again changes nothing, another one is
 * refused with who decided.
 *
 * The right depends on the answer: "the code is wrong" makes work (`workItem.write`), "a text is wrong" and "no difference"
 * are about the documents (`suggestion.decide`), and for all else either is enough. What follows from an answer (work.ts) is
 * started, and taken back, in the same transaction.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { eventActor } from '../../specs/activity.ts'
import type { SpecsAction } from '../../specs/authz.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import { mayOnTests } from '../../testing/authz.ts'
import type { DifferencesEnv } from './env.ts'
import { askToTell, askToWithdraw } from './queue.ts'
import { keepAsItIs, type MustStayEnv } from './must-stay.ts'
import { lockDocuments } from './record.ts'
import { EITHER, refuseUnlessMayDecide, RIGHT_FOR, type Answer } from './rights.ts'
import { changed, openAgain, recordOf, type Who } from './states.ts'
import { placesOf, readDifference, type DifferenceRow } from './store.ts'
import { reportOf, sayingOf, takeTest } from './changes.ts'
import { rightPlaceOf } from './sides.ts'
import { stillRightByAnswer } from './still-right.ts'
import { beginDays, setPerson, whoFits } from './who.ts'
import { askSomebodyToStart, startWork, takeWorkBack, type DifferenceWorkEnv } from './work.ts'

async function lockFor(tx: OrgTx, actions: ReadonlySet<SpecsAction>, projectId: string, number: number, needs: readonly SpecsAction[]): Promise<DifferenceRow> {
  const row = await readDifference(tx, projectId, number, { lock: true })
  if (!row) throw new ApiError('not_found')
  if (!needs.some((action) => actions.has(action))) throw new ApiError('forbidden')
  return row
}

/** The bugs of a difference before it: whoever deletes one holds it, and asks for its difference next. */
async function lockItems(tx: OrgTx, projectId: string, number: number): Promise<void> {
  await tx.named('drift.differences.item_lock')`
    select w.id from work_items w where w.org_id = ${tx.orgId}
      and w.id in (select unnest(array[d.work_item_id, d.made_item_id]) from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.number = ${number})
    order by w.id for no key update`
}

/** The documents of a difference before it: whoever saves one comes to it next. */
async function lockTexts(tx: OrgTx, projectId: string, number: number): Promise<void> {
  const seen = await readDifference(tx, projectId, number)
  if (!seen) return
  await lockDocuments(tx, projectId, ((await placesOf(tx, [seen.id])).get(seen.id) ?? []).flatMap((p) => p.documentId ?? []))
}

const conflict = (reason: string, message: string, more: object = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const whoOf = (actor: SpecsChangeActor): Who => ({ ...eventActor(actor), ...(actor.meta ? { meta: actor.meta } : {}) })
const kept = (text: string | null | undefined): string | null => (text ? redactSecretsInText(text).slice(0, 1000) : null)

function refuseChanged(row: DifferenceRow, version: number | undefined): void {
  if (version !== undefined && version !== row.version) throw conflict('changed', 'The difference has changed since you opened it. Look at it again.', { version: row.version })
}

function refuseGone(row: DifferenceRow): void {
  if (row.state === 'gone') throw conflict('gone', row.endedWhy === 'agree' ? 'The sides agree again, so there is nothing to decide.' : 'This difference has ended.')
}

/** The side that somebody named is one of its places, and one that the answer can be about. */
async function refuseUnlessASide(tx: OrgTx, row: DifferenceRow, answer: 'code_wrong' | 'text_wrong', right: number): Promise<void> {
  const place = ((await placesOf(tx, [row.id])).get(row.id) ?? []).find((p) => p.position === right)
  if (!place || (answer === 'code_wrong' && place.kind === 'code')) {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.right', message: place ? 'is the code, which is wrong by this answer' : 'is no side of this difference' }] })
  }
}

/** Keeps an answer. The state is as it was when the same answer is there already. `stay`: what "it must stay" (MAP-5) needs. */
export async function decide(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, actions: ReadonlySet<SpecsAction>, projectId: string, number: number, body: Answer, stay: MustStayEnv | null = null): Promise<void> {
  if (body.answer === 'not_a_difference') await lockTexts(tx, projectId, number)
  else if (body.answer === 'code_wrong') await lockItems(tx, projectId, number)
  const row = await lockFor(tx, actions, projectId, number, RIGHT_FOR[body.answer])
  const at = new Date(env.now())
  if (body.answer === 'asked') {
    if (row.state === 'asked' && row.askedId === body.userId.toLowerCase() && row.askedWords === kept(body.words)) return
  } else if (row.state === body.answer && (!('right' in body) || body.right === undefined || body.right === row.rightPosition)) return
  refuseGone(row)
  if (row.state !== 'open' && row.state !== 'asked') {
    const [person] = await tx.named('drift.differences.decided_by')<{ name: string | null }>`select left(display_name, 200) as name from users where id = ${row.decidedBy}::uuid`
    throw conflict('decided', 'Somebody decided this already. Open it again to decide otherwise.', { state: row.state, by: person?.name ?? null, at: row.decidedAt?.toISOString() ?? null })
  }
  refuseChanged(row, body.version)
  if (body.answer === 'asked') {
    await refuseUnlessMayDecide(tx, projectId, body.userId)
    await tx.named('drift.differences.ask')`
      update drift_differences set state = 'asked', asked_user_id = ${body.userId}, asked_by = ${actor.userId}, asked_at = ${at}, asked_words = ${kept(body.words)}, ${changed(tx, at)}
      where org_id = ${tx.orgId} and id = ${row.id}`
    await beginDays(tx, [row.id], at, actor.userId)
    await recordOf(tx, env.events, whoOf(actor), row, 'specs.difference.asked', { asked_user_id: body.userId.toLowerCase() })
    await tellNow(tx, env, row, body.userId, actor.userId)
    return
  }
  const right = body.answer === 'not_a_difference' ? null : (body.right ?? null)
  if (right !== null && body.answer !== 'not_a_difference') await refuseUnlessASide(tx, row, body.answer, right)
  const openPointId = body.answer === 'not_a_difference' && body.mustStay && stay ? await keepAsItIs(tx, stay, actor, row, body.mustStay, body.reason) : null
  await tx.named('drift.differences.decide')`
    update drift_differences set state = ${body.answer}, decided_by = ${actor.userId}, decided_at = ${at}, decide_reason = ${kept(body.reason)}, right_position = ${right}, open_point_id = ${openPointId}::uuid, ${changed(tx, at)}
    where org_id = ${tx.orgId} and id = ${row.id}`
  await recordOf(tx, env.events, whoOf(actor), row, 'specs.difference.decided', { was: row.state, answer: body.answer, ...(right === null ? {} : { right }), ...(openPointId ? { must_stay: true } : {}) })
  if (body.answer === 'not_a_difference') {
    await stillRightByAnswer(tx, env, actor, row, kept(body.reason))
    return
  }
  await startWork(tx, env, actor, row)
  if (body.answer === 'code_wrong' && body.askToStart) {
    const now = await readDifference(tx, projectId, number)
    if (now) await askSomebodyToStart(tx, env, actor, now)
  }
}

/** Whom somebody asks or gives one to hears of it at once, unless they had their message of the day already (tell.ts). */
async function tellNow(tx: OrgTx, env: DifferencesEnv, row: DifferenceRow, to: string | null, by: string): Promise<void> {
  if (!row.beforeMerge && to?.toLowerCase() !== by) await askToTell(tx, row.projectId, `asked:${row.id}:${row.version + 1}`, env.now(), { isAtOnce: true })
}

/**
 * "Ask Mia instead": somebody else looks after it from now on, with the line they are given. It waits for them, whomever somebody
 * had asked, and for nobody who was asked too. Null: whoever fits by the rule.
 */
export async function handOver(tx: OrgTx, env: DifferencesEnv, actor: SpecsChangeActor, actions: ReadonlySet<SpecsAction>, projectId: string, number: number, body: { userId: string | null; words?: string | undefined }): Promise<void> {
  const row = await lockFor(tx, actions, projectId, number, EITHER)
  const words = kept(body.words)
  const chosen = body.userId?.toLowerCase() ?? null
  if (chosen && row.state !== 'asked' && row.responsibleWhy === 'person' && row.responsibleId === chosen && row.responsibleWords === words) return
  refuseGone(row)
  if (row.state === 'not_a_difference') throw conflict('decided', 'Somebody said that this is no difference. Open it again first.', { state: row.state })
  if (chosen) await refuseUnlessMayDecide(tx, projectId, chosen)
  const at = new Date(env.now())
  const fit = chosen ? null : ((await whoFits(tx, projectId, [row.id])).of.get(row.id)?.[0] ?? null)
  const to = chosen ?? fit?.userId ?? null
  const from = row.state === 'asked' ? row.askedId : row.responsibleId
  if (chosen === null && row.responsibleWhy !== 'person' && row.state !== 'asked' && row.responsibleId === to) return
  await tx.named('drift.differences.hand_over')`
    update drift_differences set state = case when state = 'asked' then 'open' else state end, asked_user_id = null, asked_by = null, asked_at = null, asked_words = null, ${changed(tx, at)}
    where org_id = ${tx.orgId} and id = ${row.id}`
  if (chosen) {
    await tx.named('drift.differences.give')`
      update drift_differences set responsible_user_id = ${chosen}, responsible_why = 'person', responsible_document_id = null, responsible_at = ${at}, responsible_by = ${actor.userId}, responsible_words = ${words}
      where org_id = ${tx.orgId} and id = ${row.id}`
  } else await setPerson(tx, row.id, fit)
  // it stays with whom it was, by the rule from now on
  if (from === to && !words) return
  await beginDays(tx, [row.id], at, actor.userId)
  await recordOf(tx, env.events, whoOf(actor), row, 'specs.difference.handed_over', { from, to })
  await tellNow(tx, env, row, to, actor.userId)
}

/** Takes an answer back, or says that one that ended is still there. */
export async function reopen(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, actions: ReadonlySet<SpecsAction>, projectId: string, number: number): Promise<void> {
  await lockItems(tx, projectId, number)
  const row = await lockFor(tx, actions, projectId, number, EITHER)
  if (row.state === 'open') return
  if (row.state === 'gone' && row.endedWhy !== 'agree') refuseGone(row)
  if (row.state === 'code_wrong') await takeWorkBack(tx, env, actor, row)
  const at = new Date(env.now())
  await openAgain(tx, env.events, whoOf(actor), row, 'person', at, { knows: actor.userId })
  if (!row.beforeMerge) await askToTell(tx, projectId, `opened:${row.id}:${row.version + 1}`, env.now())
}

/** Starts what follows from an answer again: the agent could not suggest anything, what it suggested is out of date, or no bug could be made. */
export async function workAgain(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, actions: ReadonlySet<SpecsAction>, projectId: string, number: number): Promise<void> {
  const seen = await readDifference(tx, projectId, number)
  if (!seen) throw new ApiError('not_found')
  await lockItems(tx, projectId, number)
  const row = await lockFor(tx, actions, projectId, number, seen.state === 'code_wrong' ? RIGHT_FOR.code_wrong : seen.state === 'text_wrong' ? RIGHT_FOR.text_wrong : EITHER)
  const nothing = () => conflict('nothing_to_do', 'Nothing has to be started for this difference now.')
  if ((row.state !== 'code_wrong' && row.state !== 'text_wrong') || row.beforeMerge) throw nothing()
  // the bug is there: only the documents beside it can be asked for again
  if (row.state === 'code_wrong' && row.workItemId && !row.changesJobId && !row.changesProblem) throw nothing()
  if (row.changesJobId) {
    const [job] = await tx.named('drift.differences.job_state')<{ isFinished: boolean; status: string; result: Record<string, unknown> | null; pending: boolean }>`
      select finished_at is not null as "isFinished", status, result,
        exists (select 1 from spec_suggestions s where s.org_id = j.org_id and s.id = any(${uuidArray(row.suggestionIds)}::uuid[]) and s.status = 'pending') as pending
      from agent_jobs j where org_id = ${tx.orgId} and id = ${row.changesJobId}`
    if (job && !job.isFinished) throw conflict('at_work', 'The agent is writing the suggestions now.')
    const right = rightPlaceOf(row, (await placesOf(tx, [row.id])).get(row.id) ?? [])
    const was = reportOf(job?.result ?? null).differences?.find((d) => d.id === row.id)
    const isOutdated = right !== null && was !== undefined && sayingOf(right) !== was.right
    if (job?.status === 'succeeded' && job.pending && !isOutdated) throw nothing()
    await askToWithdraw(tx, { differenceId: row.id, jobId: row.changesJobId })
  }
  await tx.named('drift.differences.work_again')`update drift_differences set ${changed(tx, new Date(env.now()))} where org_id = ${tx.orgId} and id = ${row.id}`
  await startWork(tx, env, actor, row)
}

/** Takes over what the agent would change in a test case: who may change tests may. */
export async function takeOverTest(tx: OrgTx, env: DifferenceWorkEnv, actor: SpecsChangeActor, projectId: string, number: number, testId: string): Promise<void> {
  const row = await readDifference(tx, projectId, number, { lock: true })
  if (!row) throw new ApiError('not_found')
  if (!env.testsOn(tx.orgId, actor.userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.tests' } })
  if (!(await mayOnTests(tx, actor.userId, projectId, 'tests.write'))) throw new ApiError('forbidden')
  if (row.state !== 'text_wrong' && row.state !== 'code_wrong' && row.state !== 'gone') throw conflict('nothing_to_do', 'The answer that this change follows from does not count any more.')
  await takeTest(tx, env, actor, row, testId.toLowerCase())
}
