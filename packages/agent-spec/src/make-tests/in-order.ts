/**
 * In which order a test comes to what a run waited for: people who were asked, events and days. In the run, the second item of an `each` can have been
 * through both of its questions before the first item came to its first one, because a model took its time, or because somebody answered one item after
 * the other. In a test only the waiting takes time, so there all items stand at their first question together, and get their answers in the order of
 * their list. The answers of a test made of the run have to stand in that order, or one item gets the answer of another.
 */
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { durationMs } from '../schema/values.ts'
import { byPlace, ownWorkflowOf, type Step, walkSteps, type Workflow } from '../schema/workflows.ts'

/** A step of a run: `letters/2>ask` is the step `ask` of the run that the second item of `letters` has started. */
export interface StepInTime {
  place: string
  from: number
  /** Null: it was not over. */
  to: number | null
}
/** Something that a step waited for. */
export interface WaitInTime extends StepInTime {
  /** So long the test waits for it. 0: it is there at once. */
  ms: number
}
/** Between a loop and which of its items it is. No id has it. */
const ITEM = '#'
type Workflows = Readonly<Record<string, Pick<Workflow, 'steps' | 'on_failure'>>>

/**
 * How long an event takes that comes too late for a step with this deadline: `4d` for `3d`. The test names it for a step that waited in vain, when the
 * same step has got another event later: without a line of its own, it would get that one.
 */
export function lateFor(deadline: string): string {
  const late = deadline.replace(/^\d+/, (count) => String(Number(count) + 1))
  return durationMs(late)! > durationMs(`${PACKAGE_LIMITS.days}d`)! ? deadline : late
}

/** `steps`: all of the run, with those of the runs that it started. What stands in no order in the test stays in the order in which it is given. */
export function inTestOrder<T extends WaitInTime>(workflows: Workflows, workflow: string, steps: readonly StepInTime[], waits: readonly T[]): T[] {
  const around = placesAround(workflows, workflow)
  const spans = new Map<string, { from: number; to: number }>()
  for (const { place, from, to } of [...steps, ...waits]) {
    for (const one of around(place)) {
      const known = spans.get(one)
      spans.set(one, { from: Math.min(from, known?.from ?? Infinity), to: Math.max(to ?? Infinity, known?.to ?? -Infinity) })
    }
  }
  // when it begins in the test, and the how manieth it is of those that the test comes to at this moment one behind the other
  const begins: Array<{ wait: T; places: readonly string[]; at: number; nth: number }> = []
  for (const wait of waits.toSorted((a, b) => a.from - b.from)) {
    const places = around(wait.place)
    let [at, nth] = [0, 0]
    for (const before of begins) {
      if (!isBefore(before.places, places, spans, before.wait, wait)) continue
      const [then, place] = before.wait.ms > 0 ? [before.at + before.wait.ms, 0] : [before.at, before.nth + 1]
      if (then > at || (then === at && place > nth)) [at, nth] = [then, place]
    }
    begins.push({ wait, places, at, nth })
  }
  const known = new Map(begins.map((one) => [one.wait, one]))
  const compare = byPlace(workflows, workflow)
  return waits.toSorted((a, b) => {
    const [first, second] = [known.get(a)!, known.get(b)!]
    return first.at - second.at || first.nth - second.nth || compare(a.place, b.place)
  })
}

/** Whether the one was over when the other could begin. Where their ways part, all of the first way has to be over: two items of an `each` side by side have nothing to do with each other. */
function isBefore(one: readonly string[], other: readonly string[], spans: ReadonlyMap<string, { from: number; to: number }>, before: WaitInTime, wait: WaitInTime): boolean {
  const parts = one.findIndex((place, index) => place !== other[index])
  if (parts === -1 || parts >= other.length) return before.to !== null && before.to <= wait.from
  // items and rounds begin in their order, so none waits for a later one, however quick that was
  const [first, second] = [itemOf(one[parts]!), itemOf(other[parts]!)]
  if (first !== null && second !== null && first > second) return false
  return spans.get(one[parts]!)!.to <= spans.get(other[parts]!)!.from
}

/** Of `letters#2/7`: the seventh. Null: it is a step. */
function itemOf(place: string): number | null {
  const [, items] = place.slice(place.lastIndexOf('>') + 1).split(ITEM)
  return items === undefined ? null : Number(items.split('/').at(-1))
}

/** What a place stands in, the outermost first, and the place itself: the `each` and its item, or the step that started its run. */
function placesAround(workflows: Workflows, workflow: string): (place: string) => readonly string[] {
  interface Known { loops: readonly string[]; starts: string | null }
  const known = new Map<string, ReadonlyMap<string, Known>>()
  const stepsOf = (id: string): ReadonlyMap<string, Known> => {
    const [steps, byPath] = [new Map<string, Known>(), new Map<string, Step>()]
    if (Object.hasOwn(workflows, id)) {
      walkSteps(workflows[id]!, (step, path) => {
        byPath.set(path.join('.'), step)
        const loops = path.flatMap((_, index) => {
          const outer = byPath.get(path.slice(0, index).join('.'))
          return outer?.kind === 'each' || outer?.kind === 'repeat' ? [outer.id] : []
        })
        steps.set(step.id, { loops, starts: ownWorkflowOf(step) })
      })
    }
    known.set(id, steps)
    return steps
  }
  const found = new Map<string, readonly string[]>()
  return (place) => {
    const kept = found.get(place)
    if (kept) return kept
    const all: string[] = []
    let inside: string | null = workflow
    let before = ''
    for (const key of place.split('>')) {
      const [id = '', ...items] = key.split('/')
      const step: Known | undefined = inside === null ? undefined : (known.get(inside) ?? stepsOf(inside)).get(id)
      for (const [index, loop] of (step?.loops ?? []).entries()) all.push(before + [loop, ...items.slice(0, index)].join('/'), `${before}${loop}${ITEM}${items.slice(0, index + 1).join('/')}`)
      // behind the items can stand which question of the step it was
      const own = before + [id, ...items.slice(0, step?.loops.length ?? items.length)].join('/')
      all.push(own)
      inside = step?.starts ?? null
      before = `${own}>`
    }
    found.set(place, all)
    return all
  }
}
