/** What the Runtime knows of a run that somebody wants to repeat: where a step of it stands, how each one ended, and what they rested on. */
import type { KeptEvent } from '../contracts/index.ts'
import { beginsAt, CannotRun, type CheckedWorkflow, checkedWorkflow, keyOfPlace, type Place, placeOfKey } from '../interpreter/index.ts'
import { innerRunId } from '../runs/inner-runs.ts'
import type { StoredRunRecord } from '../record/index.ts'
import type { StartsOptions } from '../triggers/types.ts'
import { type AreaTx, askedFor, getRun, getRunEvent, listRestsOfSteps, listStartsOfRuns, listSteps, type RunRow, type StepRow, type Store } from '../store/index.ts'

/** The id of a step in the run: the last one of a step that the run did more than once. */
export interface LastStep extends StepRow {
  place: Place
}

/** Of each step, how it ended last. A step that a run went back to counts as the last time that it was done. */
export function lastSteps(rows: readonly StepRow[]): Map<string, LastStep> {
  const last = new Map<string, LastStep & { back: number }>()
  for (const row of rows) {
    const place = placeOfKey(row.key)
    if (!place || place.id !== row.step) continue
    const key = keyOfPlace(place)
    const there = last.get(key)
    if (!there || place.back > there.back || (place.back === there.back && row.attempt > there.attempt)) last.set(key, { ...row, place, back: place.back })
  }
  return last
}

/** One of the runs from the outermost one down to the one that has the step. */
export interface Level {
  run: RunRow
  /** In this run: the step around the next level, or the chosen one. */
  key: string
}

/** The way from the run that nobody's step has started down to this step. Null: the run was started for a step that was done anew since then, by another run. */
export async function wayDown(tx: AreaTx, run: RunRow, key: string): Promise<Level[] | null> {
  const levels: Level[] = [{ run, key }]
  for (let at = run; at.parentRunId !== null; ) {
    const parent = (await getRun(tx, at.parentRunId))!
    const starts = (await listStartsOfRuns(tx, parent.id)).flatMap((one) => {
      const place = placeOfKey(one)
      return place ? [{ key: one, place }] : []
    })
    const call = await askedFor(tx, at.id)
    const mine = call === null ? starts.find((one) => innerRunId(parent.id, one.key) === at.id) : { key: call, place: placeOfCall(call) }
    if (!mine || starts.some(({ place }) => keyOfPlace(place) === keyOfPlace(mine.place) && place.back > mine.place.back)) return null
    // what another package has done is done anew as a whole: its release is chosen anew too, and the people who run it answer for its steps
    if (at.releaseId !== parent.releaseId) levels.length = 0
    levels.unshift({ run: parent, key: keyOfPlace(mine.place) })
    at = parent
  }
  return levels
}

/** The step of a workflow in which an agent has called one of another package: `assess/2` of `assess/2/back-1/attempt-2/clerk/1`. */
export function placeOfCall(call: string): Place & { back: number } {
  const [id, ...rest] = call.split('/')
  const isNext = (one: string): boolean => /^(?:\d+|back-\d+)$/.test(one)
  return placeOfKey([id, ...rest.slice(0, rest.findIndex((one) => !isNext(one)))].join('/'))!
}

/** The workflow of a run as its release has it. Null: the release cannot be read any more. */
export async function workflowOf(releases: Pick<StartsOptions['releases'], 'load'>, areaId: string, digest: string, workflow: string): Promise<CheckedWorkflow | null> {
  const pkg = await releases.load(areaId, digest)
  if (!pkg) return null
  try {
    return checkedWorkflow(pkg, workflow)
  } catch (error) {
    if (error instanceof CannotRun) return null
    throw error
  }
}

/** Where a repeat of this step begins, in the run that has it: at the step itself, or at the one whose failure brought it. */
export function beginningOf(checked: CheckedWorkflow, run: Pick<RunRow, 'error'>, last: ReadonlyMap<string, LastStep>, key: string): string | null {
  const place = placeOfKey(key)
  if (!place) return null
  // the run says which step ended it. The one inside of others that failed first says why
  const failed = run.error?.step === undefined ? null : placeOfKey(run.error.step)
  const begins = beginsAt(checked.workflow, place, failed && last.has(keyOfPlace(failed)) ? failed : null)
  return begins && keyOfPlace(begins)
}

type Reads = Pick<StoredRunRecord, 'read'>

/** The last ends of the steps of a run, and what each of them rests on. */
export async function readBefore({ store, record }: { store: Store; record: Reads }, areaId: string, runId: string): Promise<{ last: Map<string, LastStep>; restsOf: (key: string) => string[] }> {
  const { rows, rests, tooLarge } = await store.inArea(areaId, async (tx) => ({ rows: await listSteps(tx, runId), ...(await listRestsOfSteps(tx, runId)) }), 'repeats.steps')
  for (const number of tooLarge) {
    const [kept] = await record.read({ areaId, runId, after: number - 1, limit: 1 })
    if (kept?.event.type === 'step.finished') rests.set(kept.event.step, kept.event.observationIds)
    if (kept?.event.type === 'steps.taken') for (const { step, observationIds } of kept.event.steps) rests.set(step, observationIds)
  }
  return { last: lastSteps(rows), restsOf: (key) => rests.get(key) ?? [] }
}

/** The event of a run with this name, opened. Null: there is none. */
export async function eventOf({ store, record }: { store: Store; record: Reads }, areaId: string, runId: string, eventKey: string): Promise<KeptEvent | null> {
  const row = await store.inArea(areaId, (tx) => getRunEvent(tx, runId, eventKey), 'repeats.event')
  if (!row) return null
  const [kept] = await record.read({ areaId, runId, after: row.number - 1, limit: 1 })
  return kept?.number === row.number ? kept : null
}
