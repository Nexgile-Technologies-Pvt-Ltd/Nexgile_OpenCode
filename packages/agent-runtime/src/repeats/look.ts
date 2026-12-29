/**
 * What a repeat of a run would do, before anybody says so: where it begins, what it takes over, and step by step what is done again, with what the
 * run before had done there. A person reads it, and nothing is changed by it.
 */
import { type AgentPackage, listsInside, type Step } from '@nexgile/agent-spec/schema'
import type { AttemptState, Time } from '../contracts/index.ts'
import { type CheckedWorkflow, keyOfPlace, type Place, placeOfKey, takenOver } from '../interpreter/index.ts'
import { innerRunId } from '../runs/inner-runs.ts'
import { type AreaTx, type AttemptRow, listAskedRequests, listAskedRuns, listAttempts, listBelow, listSameWork, listStartsOfRuns, listSteps, packagesOfRuns } from '../store/index.ts'
import { lastSteps, type LastStep, type Level, placeOfCall } from './before.ts'

/** Something that a business system was asked for, by the run before or by another repeat of it. */
export interface ActionBefore {
  /** Of the attempt in the ledger: the receipt. */
  id: string
  action: string
  title: string
  /** `taken_back`: it was done, and somebody has taken it back since. */
  state: AttemptState | 'taken_back'
  /** When the system had done it, or when that ended which the Runtime knows of. */
  at: Time
  /** It has left, so the business system can say what became of it. */
  canLook: boolean
}

/** A step that the new run does, or may do. */
export interface DoneAgain {
  /** The steps around it in the runs above, from the outside to the inside. */
  inside: string[]
  /** Its id in the workflow, with its title and its kind. */
  step: string
  title: string
  kind: Step['kind']
  /** How the run before came out of it, at each place in loops where the new one does it again: the last of them. Null: it did not come to it. */
  before: LastStep['state'] | null
  /** In how many places of loops the run before was there, and the new one does it again. */
  places: number
  /** A person was asked about it, or always is: the new run asks again. */
  asks: boolean
  actions: ActionBefore[]
  /** There are more than these actions. */
  hasMore: boolean
}

export interface TakenBefore {
  inside: string[]
  /** The key of the step in its run. */
  key: string
  step: string
  title: string
  kind: Step['kind']
  result: 'done' | 'failed' | 'skipped'
}

/** So many actions of one step are named one by one, and so many steps that are taken over. */
const MOST_ACTIONS = 50
const MOST_TAKEN = 500

/** What is known of one of the runs on the way down to the step. */
export interface LevelBefore extends Level {
  checked: CheckedWorkflow
  last: Map<string, LastStep>
}

export async function readLevel(tx: AreaTx, level: Level, checked: CheckedWorkflow): Promise<LevelBefore> {
  return { ...level, checked, last: lastSteps(await listSteps(tx, level.run.id)) }
}

export async function lookAhead(tx: AreaTx, levels: readonly LevelBefore[]): Promise<{ taken: TakenBefore[]; takenCount: number; again: DoneAgain[] }> {
  const again: DoneAgain[] = []
  const taken: TakenBefore[] = []
  let takenCount = 0
  const goThrough = async (index: number): Promise<void> => {
    const { run, key, checked, last } = levels[index]!
    const inside = levels.slice(0, index).map((level) => level.key)
    const over = takenOver(checked, placeOfKey(key)!, last.values())
    const steps = new Map(everyStep(checked.workflow.steps).map((step) => [step.id, step]))
    takenCount += over.whole.length
    for (const one of over.whole) {
      const row = last.get(one)!
      const step = steps.get(row.step)
      if (taken.length < MOST_TAKEN && step) taken.push({ inside, key: one, step: step.id, title: step.title, kind: step.kind, result: row.state as TakenBefore['result'] })
    }
    const runs = await listSameWork(tx, run.id)
    const asked = new Set((await listAskedRequests(tx, runs)).map(({ requestKey }) => placeOfRequest(requestKey, checked)))
    const known = standing(await listAttempts(tx, { list: 'runs', runIds: runs }), checked.pkg).map(({ requestKey, action }) => ({ place: placeOfRequest(requestKey, checked), action }))
    /** It has the result, or a loop around it that is through has it. */
    const isTaken = (id: string, loops: readonly number[]): boolean =>
      over.steps.has(keyOfPlace({ id, loops })) || loopsAround(checked, id).some((loop, depth) => over.steps.has(keyOfPlace({ id: loop, loops: loops.slice(0, depth) })))
    const isAgain = (place: Place | null, id: string): boolean => place?.id === id && !isTaken(id, place.loops)
    const calls = (await Promise.all(runs.map((runId) => listAskedRuns(tx, runId)))).flat()
    const starts = (await Promise.all(runs.map(async (runId) => (await listStartsOfRuns(tx, runId)).map((one) => ({ runId, key: one }))))).flat()
    /** What the runs have asked for that the steps with this id, or their agents, have started. */
    const below = async (id: string): Promise<ActionBefore[]> => {
      const inner = [...starts.flatMap((one) => (isAgain(placeOfKey(one.key), id) ? [innerRunId(one.runId, one.key)] : [])), ...calls.flatMap((one) => (isAgain(placeOfCall(one.key), id) ? [one.runId] : []))]
      if (inner.length === 0) return []
      const all = await listBelow(tx, inner)
      const others = new Map([...(await packagesOfRuns(tx, all))].filter(([, name]) => name !== run.package))
      return standing(await listAttempts(tx, { list: 'runs', runIds: all }), checked.pkg, others).map(({ action }) => action)
    }
    const rows = Map.groupBy([...last].filter(([, { step, place }]) => !isTaken(step, place.loops)), ([, row]) => row.step)
    for (const step of steps.values()) {
      if (index + 1 < levels.length && step.id === placeOfKey(key)!.id) {
        await goThrough(index + 1)
        continue
      }
      const places = rows.get(step.id) ?? []
      if (places.length === 0 && (isTaken(step.id, []) || [...over.steps.values()].some((row) => row.step === step.id))) continue
      // what only reads, thinks or waits is done again without a word: nobody has to decide anything about it
      if (step.kind !== 'ask' && !checked.acts(step)) continue
      const actions = [...known.flatMap(({ place, action }) => (isAgain(placeOfKey(place), step.id) ? [action] : [])), ...(await below(step.id))]
      again.push({
        inside, step: step.id, title: step.title, kind: step.kind, before: places.at(-1)?.[1].state ?? null, places: places.length,
        asks: step.kind === 'ask' || [...asked].some((place) => isAgain(placeOfKey(place), step.id)), actions: actions.slice(0, MOST_ACTIONS), hasMore: actions.length > MOST_ACTIONS,
      })
    }
  }
  await goThrough(0)
  return { taken, takenCount, again }
}

/** The steps of a list in the order of the file, and those inside of them. Not what is done only because one failed. */
function everyStep(list: readonly Step[]): Step[] {
  return list.flatMap((step) => [step, ...listsInside(step).flatMap(({ steps, path }) => (path[0] === 'on_failure' ? [] : everyStep(steps)))])
}

/** The step that asked for something, in its place: `book/3` of the request `book/3@2` or `book/3/attempt-2/call-4`. */
function placeOfRequest(requestKey: string, checked: Pick<CheckedWorkflow, 'workflow'>): string {
  const [id = '', ...rest] = requestKey.split('@')[0]!.split(' ')[0]!.split('/')
  const loops: number[] = []
  for (const part of rest) {
    if (!/^\d+$/.test(part) || loops.length === loopsAround(checked, id).length) break
    loops.push(Number(part))
  }
  return keyOfPlace({ id, loops })
}

const loopsOf = new WeakMap<object, Map<string, readonly string[]>>()
/** The loops in which a step stands, from the outside to the inside. */
function loopsAround({ workflow }: Pick<CheckedWorkflow, 'workflow'>, id: string): readonly string[] {
  let all = loopsOf.get(workflow)
  if (!all) {
    const found = (all = new Map<string, readonly string[]>())
    const walk = (list: readonly Step[], loops: readonly string[]): void => {
      for (const step of list) {
        found.set(step.id, loops)
        for (const { steps, path } of listsInside(step)) walk(steps, path[0] !== 'on_failure' && (step.kind === 'each' || step.kind === 'repeat') ? [...loops, step.id] : loops)
      }
    }
    walk(workflow.steps, [])
    if (workflow.on_failure) walk(workflow.on_failure.steps, [])
    loopsOf.set(workflow, all)
  }
  return all.get(id) ?? []
}

/** What these attempts have come to: of each action, by its key in the ledger, how it stands since the last one. In the order in which they began. */
function standing(attempts: readonly AttemptRow[], pkg: AgentPackage, others: ReadonlyMap<string, string> = new Map()): Array<{ requestKey: string; action: ActionBefore }> {
  const takenBack = new Set(attempts.flatMap(({ undoes, state }) => (undoes !== null && state === 'done' ? [undoes] : [])))
  const last = new Map<string, AttemptRow>()
  for (const attempt of attempts.filter(({ undoes }) => undoes === null).toSorted((a, b) => a.claimedAt.getTime() - b.claimedAt.getTime())) last.set(attempt.key, attempt)
  return [...last.values()].map((attempt) => ({ requestKey: attempt.requestKey, action: actionOf(attempt, takenBack.has(attempt.id), pkg, others.get(attempt.runId)) }))
}

/** `other`: the package whose run has asked for it, when it is not this one. Its titles stand in its own release. */
const actionOf = (attempt: AttemptRow, isTakenBack: boolean, pkg: AgentPackage, other?: string): ActionBefore => ({
  id: attempt.id, action: attempt.action, title: other === undefined ? (pkg.actions[attempt.action]?.title ?? attempt.action) : `${other}/${attempt.action}`, state: isTakenBack ? 'taken_back' : attempt.state,
  at: (attempt.answeredAt ?? attempt.changedAt).toISOString(), canLook: attempt.sentAt !== null,
})
