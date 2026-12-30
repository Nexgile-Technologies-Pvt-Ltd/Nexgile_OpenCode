/**
 * Lets a connected Runtime ask a judge about the answers that people have marked (QUA-1). It is an order like the tests of a draft
 * (`../runtimes/orders.ts`): Studio has no model, and the key for one stays in the customer's network. The answers go to the Runtime, the
 * marks do not. One measurement of a judge at a time.
 */
import { judgeOf } from '@nexgile/agent-spec/judges'
import { StudioLinkJudged } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_JUDGE_LIMITS as L, type StudioJudgeMeasure, type StudioJudgeMeasurement } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { openProject } from '../projects/service.ts'
import { makeOrder, stopOrder, type OrderKeeper } from '../runtimes/orders.ts'
import { answersToJudge, compare, countsByVersion, marksOn, measured, REASONS_LABEL, seal, splitSaid, type JudgeEnv } from './answers.ts'
import { conflict, noJudge, record, type Writer } from './library.ts'
import { measurementJson, placesOf } from './measure-view.ts'
import * as db from './store.ts'

const noMeasurement = () => new ApiError('not_found', 'There is no such measurement.')
const sameJudge = (a: db.Of, b: db.Of): boolean => a.judgeId === b.judgeId && a.ready === b.ready

export async function startMeasuring(env: JudgeEnv, tx: OrgTx, by: Writer, projectId: string, id: string, { version, runtimeId, area, times }: z.output<typeof StudioJudgeMeasure>): Promise<StudioJudgeMeasurement> {
  const project = await openProject(tx, projectId)
  const judge = await measured(tx, id)
  const { of, counts, file } = judge
  // held alone: of two people who start at once, the second one finds the first
  if (of.judgeId !== null && !(await db.lockJudge(tx, of.judgeId, 'change'))) throw noJudge()
  await db.holdAnswers(tx, of)
  if (version !== judge.version) throw conflict('newer_version', 'Somebody wrote a newer version of this judge. Look at it, then measure it.', { currentVersion: judge.version })
  if ((await db.openMeasurements(tx, of)).length > 0) throw conflict('measuring', 'This judge is being measured already. Wait for the result, or stop it.')
  const answers = await answersToJudge(env, tx, of, version, counts)
  if (answers.length === 0) throw conflict('nothing_marked', 'Nobody has marked an answer yet. Mark some first: the judge is compared with these marks.')
  const asked = judgeOf(file)!
  const role = asked.kind === 'model' ? asked.role : null
  const place = (await placesOf(env, tx)).find((one) => one.runtimeId === runtimeId && one.area === area)
  if (role !== null && place?.roles && !place.roles.includes(role)) throw conflict('model_unknown', `This area has no model for the role "${role}", which judges here. Its administrator names one in the settings of the Runtime.`, { role })
  const { orderId } = await makeOrder(env, tx, by, {
    do: 'judge', runtimeId, projectId, version: project.version, area, judge: file, times, answers: answers.map(({ id: answerId, text, facts, talk, calls, searches, ...more }) => {
      const seen = Object.fromEntries(Object.entries({ facts, talk, calls, searches }).filter(([, one]) => one !== undefined))
      return { id: answerId, answer: text, ...more, ...(Object.keys(seen).length > 0 && { seen }) }
    }),
  })
  await db.insertMeasurement(tx, of, { id: orderId, version, projectId, runtime: place?.name ?? '-', area, times, answers: answers.length, userId: by.userId, at: new Date(env.now()) }, L.measurements)
  await record(env, tx, by, 'studio.judge.measured', id, { measurementId: orderId, projectId, version, answers: answers.length, times })
  return measurementJson(env, tx, (await db.findMeasurement(tx, orderId))!)
}

export async function stopMeasuring(env: JudgeEnv, tx: OrgTx, by: Writer, projectId: string, id: string, measurementId: string): Promise<StudioJudgeMeasurement> {
  await openProject(tx, projectId)
  const { of } = await measured(tx, id)
  const found = await db.findMeasurement(tx, measurementId)
  if (!found || found.projectId !== projectId || !sameJudge(found, of)) throw noMeasurement()
  await stopOrder(env, tx, by, measurementId)
  return measurementJson(env, tx, (await db.findMeasurement(tx, measurementId))!)
}

/**
 * Keeps what the judge said. The stored answer of the order names only how many answers there were: the numbers and the reasons stand with the
 * measurement, also after the order is gone. What the judge said about an answer that was deleted meanwhile is left out.
 */
export const measurementKeeper = (env: JudgeEnv): OrderKeeper => async (tx, order, answer) => {
  const found = await db.findMeasurement(tx, order.id)
  // the judge was deleted meanwhile
  if (!found) return { failed: 'could_not_run', message: 'The judge was deleted before the result came.' }
  const at = new Date(env.now())
  const failed = async (message: string) => {
    await db.endMeasurement(tx, order.id, { state: 'failed', message: message.slice(0, 2_000), at })
    return { failed: 'could_not_run' as const, message }
  }
  if ('failed' in answer) {
    await db.endMeasurement(tx, order.id, { state: 'failed', message: answer.message.slice(0, 2_000), at })
    return answer
  }
  const judged = StudioLinkJudged.safeParse(answer.result)
  if (!judged.success) return failed('The Runtime asked the judge and sent no result that Studio can read.')
  const counts = (await countsByVersion(tx, found))(found.version)
  if (!counts) return failed('This version of the judge is not kept any more.')
  const { results, reasons } = splitSaid(judged.data)
  const outside = Object.values(results).flat().find((result) => result !== null && (result < counts.least || result > counts.most))
  if (outside !== undefined) return failed(`The Runtime sent the result ${outside}, which is not on the scale of this judge.`)
  await db.holdAnswers(tx, found)
  const marks = await marksOn(tx, found, found.version, counts)
  const known = Object.fromEntries(Object.entries(results).filter(([id]) => marks.has(id)))
  await db.endMeasurement(tx, order.id, {
    state: 'done', at, model: judged.data.model, costUsd: judged.data.cost_usd, results: known, reasons: await seal(env, tx, REASONS_LABEL, order.id, Object.fromEntries(Object.entries(reasons).filter(([id]) => marks.has(id)))),
    ...compare(counts, marks, known),
  })
  return { result: { judged: Object.keys(known).length } }
}
