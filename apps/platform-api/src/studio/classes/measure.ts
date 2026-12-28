/**
 * Lets a connected Runtime say how sure its model is of the cases that people have marked (FLW-6). It is an order like the tests of a draft
 * (`../runtimes/orders.ts`): Studio has no model, and the key for one stays in the customer's network. The cases go to the Runtime, the marks do
 * not. One measurement of a step at a time.
 */
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import { type Classes, ClassesSchema } from '@nexgile/agent-spec/schema'
import { digestOfClasses } from '@nexgile/agent-spec/scores'
import { StudioLinkClassified } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_CLASS_LIMITS as L, type StudioClassMeasure, type StudioClassMeasurement } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { Writer } from '../judges/library.ts'
import { placesOf } from '../judges/measure-view.ts'
import { openProject } from '../projects/service.ts'
import { type ProjectRow, readFiles } from '../projects/store.ts'
import { makeOrder, stopOrder, type OrderKeeper } from '../runtimes/orders.ts'
import { CASE_LABEL, CASE_REASONS_LABEL, type ClassEnv, conflict, type Reasons, record, seal, unseal } from './cases.ts'
import { measurementJson } from './measure-view.ts'
import * as db from './store.ts'

const noStep = () => new ApiError('not_found', 'The newest version has no step with this name that decides between classes.')

/** The step in a file of `workflows/`, on whatever level it stands. A file that is not right yet can be read all the same. */
function stepIn(value: unknown, id: string): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object') return null
  if ('kind' in value && value.kind === 'classify' && 'id' in value && value.id === id) return value as Record<string, unknown>
  for (const one of Object.values(value)) {
    const found = stepIn(one, id)
    if (found) return found
  }
  return null
}

async function classesOf(tx: OrgTx, project: ProjectRow, { workflow, step }: db.At): Promise<Classes> {
  const path = `workflows/${workflow}.yaml`
  const [file] = await readFiles(tx, project.id, project.version, [path])
  if (!file) throw noStep()
  let value: unknown
  try {
    value = valueOfFile(path, bytesOfWords(file.content))
  } catch {
    throw conflict('not_ready', `The file "${path}" cannot be read. Repair it first.`)
  }
  const found = stepIn(value, step)
  if (!found) throw noStep()
  const { data, error } = ClassesSchema.safeParse(found)
  if (error) throw conflict('not_ready', `This step is not ready: ${error.issues[0]!.path.join('.')}: ${error.issues[0]!.message}`)
  return data
}

export async function startMeasuring(env: ClassEnv, tx: OrgTx, by: Writer, at: db.At, { of, runtimeId, area }: z.output<typeof StudioClassMeasure>): Promise<StudioClassMeasurement> {
  const project = await openProject(tx, at.projectId)
  const classes = await classesOf(tx, project, at)
  // held alone: of two people who start at once, the second one finds the first
  await db.holdStep(tx, at)
  if (digestOfClasses(classes) !== of) throw conflict('newer_version', 'The classes of this step are other ones in the newest version. Load the page again, then measure them.', { currentVersion: project.version })
  if (await db.isMeasured(tx, at)) throw conflict('measuring', 'A Runtime looks at these cases already. Wait for the result, or stop it.')
  const cases = await Promise.all((await db.contentsOf(tx, at, null)).map(async ({ id, content }) => ({ id, of: await unseal<unknown>(env, tx, CASE_LABEL, id, content) })))
  if (cases.length === 0) throw conflict('nothing_marked', 'Nobody has said for a case which class is right. Mark some first: the scores are compared with these marks.')
  const place = (await placesOf(env, tx, 'classify')).find((one) => one.runtimeId === runtimeId && one.area === area)
  if (place?.roles && !place.roles.includes(classes.model)) throw conflict('model_unknown', `This area has no model for the role "${classes.model}", which decides here. Its administrator names one in the settings of the Runtime.`, { role: classes.model })
  const { orderId } = await makeOrder(env, tx, by, { do: 'classify', runtimeId, projectId: at.projectId, version: project.version, area, step: classes as unknown as Record<string, unknown>, cases })
  await db.insertMeasurement(tx, at, { id: orderId, of, runtime: place?.name ?? '-', area, cases: cases.length, userId: by.userId, at: new Date(env.now()) }, L.measurements)
  await record(env, tx, by, 'studio.classes.measured', at.projectId, { workflow: at.workflow, step: at.step, measurementId: orderId, version: project.version, cases: cases.length })
  return measurementJson(env, tx, (await db.findMeasurement(tx, orderId))!)
}

export async function stopMeasuring(env: ClassEnv, tx: OrgTx, by: Writer, at: db.At, id: string): Promise<StudioClassMeasurement> {
  await openProject(tx, at.projectId)
  const found = await db.findMeasurement(tx, id)
  if (!found || found.projectId !== at.projectId || found.workflow !== at.workflow || found.step !== at.step) throw new ApiError('not_found', 'There is no such measurement.')
  await stopOrder(env, tx, by, id)
  const stopped = (await db.findMeasurement(tx, id))!
  // the order goes after 30 days, and then nobody could say any more that somebody stopped it
  if (stopped.state === null && stopped.order === 'stopped') await db.endMeasurement(tx, id, { state: 'stopped', message: null, at: new Date(env.now()) })
  return measurementJson(env, tx, (await db.findMeasurement(tx, id))!)
}

/**
 * Keeps what the model said. The stored answer of the order names only how many cases there were: the classes, the scores and the reasons stand
 * with the measurement, also after the order is gone. What it said about a case that was deleted meanwhile is left out.
 */
export const classesKeeper = (env: ClassEnv): OrderKeeper => async (tx, order, answer) => {
  const found = await db.findMeasurement(tx, order.id)
  // the project was deleted meanwhile, or somebody measured twenty times since then
  if (!found) return { failed: 'could_not_run', message: 'Nobody needs this result any more.' }
  const at = new Date(env.now())
  const failed = async (message: string) => {
    await db.endMeasurement(tx, order.id, { state: 'failed', message: message.slice(0, 2_000), at })
    return { failed: 'could_not_run' as const, message }
  }
  if ('failed' in answer) {
    await db.endMeasurement(tx, order.id, { state: 'failed', message: answer.message.slice(0, 2_000), at })
    return answer
  }
  const read = StudioLinkClassified.safeParse(answer.result)
  if (!read.success) return failed('The Runtime asked the model and sent no result that Studio can read.')
  await db.holdStep(tx, found)
  const known = new Set((await db.listCases(tx, found)).map(({ id }) => id))
  const said = read.data.cases.filter(({ id }) => known.has(id))
  const results: db.Results = Object.fromEntries(said.map(({ id, said: one }) => [id, one && [one.class, one.score]]))
  const reasons: Reasons = Object.fromEntries(said.map(({ id, reason }) => [id, reason]))
  await db.endMeasurement(tx, order.id, { state: 'done', at, model: read.data.model, costUsd: read.data.cost_usd, results, reasons: await seal(env, tx, CASE_REASONS_LABEL, order.id, reasons) })
  return { result: { cases: said.length } }
}
