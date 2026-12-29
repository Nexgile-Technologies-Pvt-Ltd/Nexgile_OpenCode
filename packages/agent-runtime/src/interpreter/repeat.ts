/**
 * What a run takes over that repeats another one from a step (FLW-10): every step that ended there and does not come after the chosen one, also
 * in loops and in branches beside it. It follows from the workflow and from how the steps of the earlier run ended, and asks nobody.
 *
 * The new run goes through its workflow from the beginning, as every run. Where it comes to a step that was taken over, it has the result and
 * does nothing. So a loop, a branch or a condition around the chosen step needs no place of its own here: it is decided again, with the same
 * values.
 */
import { type AgentPackage, listsInside, type Step, type Workflow } from '@nexgile/agent-spec/schema'
import type { CheckedWorkflow } from './checked.ts'
import type { Repeats } from './services.ts'
import { endsIn, isLoop, listsSeenFrom } from './work.ts'

/** A step in a run: its id, and its places in the loops around it from the outside to the inside. */
export interface Place {
  id: string
  loops: readonly number[]
}
export const keyOfPlace = ({ id, loops }: Place): string => [id, ...loops].join('/')

/** `book/3/back-1`: the second time that the run did this step. Null: the key is none of a step of a workflow. */
export function placeOfKey(key: string): (Place & { back: number }) | null {
  const [id = '', ...rest] = key.split('/')
  const last = /^back-(\d+)$/.exec(rest.at(-1) ?? '')
  const loops = (last ? rest.slice(0, -1) : rest).map(Number)
  return id === '' || loops.some((one) => !Number.isInteger(one) || one < 1) ? null : { id, loops, back: Number(last?.[1] ?? 0) }
}

/** How a step of the earlier run ended. */
export interface StepBefore {
  key: string
  /** Its id. */
  step: string
  attempt: number
  state: 'done' | 'failed' | 'skipped' | string
}

/** The way to a step: the steps around it from the outside to the inside, and itself, each with the list in which it stands. `answers`: the step that failed, when the list is done because of that. */
interface Stop {
  step: Step
  list: readonly Step[]
  answers: Step | 'workflow' | null
}

export function wayTo(workflow: Pick<Workflow, 'steps' | 'on_failure'>, id: string): Stop[] | null {
  const look = (list: readonly Step[], answers: Stop['answers']): Stop[] | null => {
    for (const step of list) {
      const here: Stop = { step, list, answers }
      if (step.id === id) return [here]
      for (const { steps, path } of listsInside(step)) {
        const inside = look(steps, path[0] === 'on_failure' ? step : null)
        if (inside) return [here, ...inside]
      }
    }
    return null
  }
  return look(workflow.steps, null) ?? (workflow.on_failure ? look(workflow.on_failure.steps, 'workflow') : null)
}

/**
 * Where a run begins that is to repeat this step. What was done because a step failed is not done without that failure, so such a run begins with
 * the step that failed. Null: the workflow has no such step, or not in such loops, or nobody knows which one failed (`failedAt`).
 */
export function beginsAt(workflow: Pick<Workflow, 'steps' | 'on_failure'>, chosen: Place, failedAt: Place | null): Place | null {
  const way = wayTo(workflow, chosen.id)
  if (!way) return null
  const first = way.findIndex(({ answers }) => answers !== null)
  // a run fails in one of its steps, never in what it does after that
  if (first === 0) return failedAt && wayTo({ steps: workflow.steps }, failedAt.id) ? beginsAt(workflow, failedAt, null) : null
  const until = first === -1 ? way : way.slice(0, first)
  const { step } = until.at(-1)!
  const depth = until.slice(0, -1).filter((one) => isLoop(one.step)).length
  if (chosen.loops.length < depth || (first === -1 && chosen.loops.length !== depth)) return null
  return { id: step.id, loops: chosen.loops.slice(0, depth) }
}

/** The steps of a list that do not wait for this one, and are not it. */
export function notAfter(checked: Pick<CheckedWorkflow, 'orderIn'>, list: readonly Step[], id: string): Step[] {
  const order = checked.orderIn(list)
  const after = new Set([id])
  for (let size = -1; size < after.size; ) {
    size = after.size
    for (const [other, before] of order) if (before.some((one) => after.has(one))) after.add(other)
  }
  return list.filter((step) => !after.has(step.id))
}

export interface Taken<T> {
  /** By the keys of the steps: the whole ones, with everything inside of them that others can see. */
  steps: Map<string, T>
  /** Those of them that no other one holds, in the order of the file. A person reads them. */
  whole: string[]
}

export function takenOver<T extends StepBefore>(checked: Pick<CheckedWorkflow, 'orderIn' | 'workflow'>, from: Place, rows: Iterable<T>): Taken<T> {
  const last = new Map<string, T & { back: number }>()
  /** For each step, the places of its loops in which it was. */
  const places = new Map<string, Place[]>()
  for (const row of rows) {
    const place = placeOfKey(row.key)
    if (!place || place.id !== row.step) continue
    const key = keyOfPlace(place)
    const there = last.get(key)
    if (!there) {
      const all = places.get(row.step)
      if (all) all.push(place)
      else places.set(row.step, [place])
    }
    if (!there || place.back > there.back || (place.back === there.back && row.attempt > there.attempt)) last.set(key, { ...row, back: place.back })
  }
  const rowOf = (id: string, loops: readonly number[]) => last.get(keyOfPlace({ id, loops }))
  /** It ended, and the run went on after it. */
  const wentOn = (step: Step, loops: readonly number[]): boolean => {
    const row = rowOf(step.id, loops)
    if (!row) return false
    if (row.state === 'skipped') return true
    // Nothing behind an `end` was done, and whoever begins beside it comes to it again
    if (endsIn(step).some((id) => places.get(id)?.some((one) => loops.every((place, index) => one.loops[index] === place) && rowOf(id, one.loops)!.state === 'done'))) return false
    if (row.state === 'done') return true
    if (row.state !== 'failed' || step.kind === 'end') return false
    const { on_failure: how } = step
    return how === 'continue' || (typeof how === 'object' && how.then !== 'stop' && how.steps.every((one) => wentOn(one, loops)))
  }

  const found: Taken<T> = { steps: new Map(), whole: [] }
  const take = (step: Step, loops: readonly number[]): void => {
    found.whole.push(keyOfPlace({ id: step.id, loops }))
    takeWith(step, loops)
  }
  const takeWith = (step: Step, loops: readonly number[]): void => {
    const row = rowOf(step.id, loops)
    if (row) found.steps.set(keyOfPlace({ id: step.id, loops }), row)
    // what was done because it had failed counts no more once it was repaired
    const answers = step.kind !== 'end' && typeof step.on_failure === 'object' && row?.state !== 'failed' ? step.on_failure.steps : null
    for (const list of listsSeenFrom(step)) if (list !== answers) for (const one of list) takeWith(one, loops)
  }
  /** `way`: what is left of the way to the step with which the new run begins. Empty: it stands somewhere else. */
  const walk = (list: readonly Step[], loops: readonly number[], way: readonly Stop[]): void => {
    const [next, ...rest] = way
    const candidates = next ? notAfter(checked, list, next.step.id) : list
    const order = checked.orderIn(list)
    const known = new Map<string, boolean>()
    // a step that comes after one that is done now is done now too
    const isTaken = (id: string): boolean => {
      if (!known.has(id)) {
        const step = candidates.find((one) => one.id === id)
        known.set(id, step !== undefined && wentOn(step, loops) && order.get(id)!.every(isTaken))
      }
      return known.get(id)!
    }
    for (const step of list) {
      if (next && step.id === next.step.id) {
        if (rest.length > 0) inside(step, loops, rest)
      } else if (candidates.includes(step)) {
        if (isTaken(step.id)) take(step, loops)
        // of one that did not come to its end, what is done inside of it is not done again
        else if (order.get(step.id)!.every(isTaken)) inside(step, loops, [])
      }
    }
  }
  const inside = (step: Step, loops: readonly number[], way: readonly Stop[]): void => {
    if (step.kind === 'end') return
    if (!isLoop(step)) {
      for (const { steps, path } of listsInside(step)) if (path[0] !== 'on_failure') walk(steps, loops, way[0]?.list === steps ? way : [])
      return
    }
    const { steps } = step as Extract<Step, { kind: 'each' | 'repeat' }>
    const here = way.length > 0 ? from.loops[loops.length]! : null
    const rounds = [...new Set(steps.flatMap(({ id }) => (places.get(id) ?? []).filter((one) => loops.every((place, index) => one.loops[index] === place)).map((one) => one.loops[loops.length]!)))].sort((a, b) => a - b)
    for (const round of rounds) {
      // the items of a list do not know of each other, and a round comes after the one before it
      if (step.kind === 'repeat' && here !== null && round > here) continue
      walk(steps, [...loops, round], round === here ? way : [])
    }
  }
  walk(checked.workflow.steps, [], wayTo(checked.workflow, from.id) ?? [])
  return found
}

/**
 * What the same step had started in an earlier run, for a step of a repeat that starts a run: in the nearest of the runs that has started one there,
 * and of several the last one, when that run went back. `from`: where the new one begins, when the repeat begins inside of it.
 */
export function startedBefore({ from }: Pick<Repeats, 'from'>, key: string, earlier: Iterable<{ runId: string; keys: readonly string[] }>): { runId: string; key: string; from?: readonly string[] } | null {
  const place = placeOfKey(key)
  if (!place) return null
  const here = keyOfPlace(place)
  for (const { runId, keys } of earlier) {
    const last = keys.flatMap((one) => (keyOfPlace(placeOfKey(one)!) === here ? [{ key: one, back: placeOfKey(one)!.back }] : [])).toSorted((a, b) => b.back - a.back)[0]
    // a run that goes back has met other data than before, and then nothing inside of the step is taken over
    if (last) return { runId, key: last.key, ...(place.back === 0 && from !== undefined && from.length > 1 && from[0] === here && { from: from.slice(1) }) }
  }
  return null
}

/**
 * The first step that another release does otherwise, of those that a run has done or can have done before it comes to this place, and of those
 * around it: what they gave says nothing about that release then. Inside a loop every step counts, because other items and rounds are through with
 * all of them. Null: they are the same.
 */
export function differsBefore(old: Pick<CheckedWorkflow, 'orderIn' | 'workflow' | 'pkg'>, now: Pick<CheckedWorkflow, 'orderIn' | 'workflow' | 'pkg'>, from: Place): { step: string } | { field: 'time_zone' } | null {
  if (old.workflow.time_zone !== now.workflow.time_zone) return { field: 'time_zone' }
  const [way, wayNow] = [wayTo(old.workflow, from.id), wayTo(now.workflow, from.id)]
  if (!way || !wayNow || way.length !== wayNow.length) return { step: from.id }
  let isInLoop = false
  for (const [index, { step, list }] of way.entries()) {
    const other = wayNow[index]!
    if (other.step.id !== step.id) return { step: step.id }
    const [before, beforeNow] = isInLoop ? [list.filter((one) => one !== step), other.list.filter((one) => one !== other.step)] : [notAfter(old, list, step.id), notAfter(now, other.list, step.id)]
    const known = new Map(before.map((one) => [one.id, one]))
    for (const one of beforeNow) {
      const there = known.get(one.id)
      known.delete(one.id)
      if (!there || !Bun.deepEquals(there, one, true) || !stepsAndInside(one).every((each) => Bun.deepEquals(givenBy(old.pkg, each), givenBy(now.pkg, each), true))) return { step: one.id }
    }
    for (const id of known.keys()) return { step: id }
    if (index < way.length - 1 && !Bun.deepEquals(withoutLists(step), withoutLists(other.step), true)) return { step: step.id }
    isInLoop ||= isLoop(step)
  }
  return null
}

const stepsAndInside = (step: Step): Step[] => [step, ...listsInside(step).flatMap(({ steps }) => steps.flatMap(stepsAndInside))]

/** What the package says about the result of a step, as far as it does not stand in the step. */
function givenBy(pkg: AgentPackage, step: Step): unknown {
  switch (step.kind) {
    case 'agent':
    case 'improve':
    case 'plan':
      return pkg.agents[step.agent]?.output ?? null
    case 'read':
      return pkg.reads[step.read]?.output ?? null
    case 'action':
      return pkg.actions[step.action]?.output ?? null
    case 'rule':
      return pkg.rules[step.rule]?.output ?? null
    case 'workflow':
      return step.package === undefined ? (pkg.workflows[step.workflow]?.output ?? null) : (step.expects.output ?? null)
    default:
      return null
  }
}

/** What a step says by itself: which way a `choose` goes, over what an `each` goes. The steps inside of it are looked at one by one. */
function withoutLists(step: Step): unknown {
  const { on_failure: _, ...own } = step as Step & { on_failure?: unknown }
  if (own.kind === 'each' || own.kind === 'repeat') return { ...own, steps: null }
  if (own.kind !== 'choose' && own.kind !== 'parallel') return own
  return { ...own, branches: own.branches.map((branch) => ({ ...branch, steps: null })), ...(own.kind === 'choose' && own.otherwise && { otherwise: null }) }
}
