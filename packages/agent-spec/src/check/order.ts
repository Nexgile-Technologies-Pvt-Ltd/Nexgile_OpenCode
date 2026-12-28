/** The order of the steps: circles, steps that wait for nothing that exists, steps that nothing reaches, choices without an answer. */
import { orderOfResults } from '../data-step/index.ts'
import { closest } from '../expr/problem.ts'
import { filePath, listsInside, stepsBefore, type Step, type StepPath, type Workflow } from '../schema/index.ts'
import { MAX_WORKFLOWS } from '../places/index.ts'
import type { Truths } from './conditions.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** Goes through every list of steps of a workflow, those inside others too. */
export function eachList(workflow: Pick<Workflow, 'steps' | 'on_failure'>, visit: (list: readonly Step[], path: StepPath) => void): void {
  const walk = (list: readonly Step[], path: StepPath) => {
    visit(list, path)
    list.forEach((step, index) => {
      for (const inside of listsInside(step)) walk(inside.steps, [...path, index, ...inside.path])
    })
  }
  walk(workflow.steps, ['steps'])
  if (workflow.on_failure) walk(workflow.on_failure.steps, ['on_failure', 'steps'])
}

/** The groups of names that can be reached from each other and back: every circle is inside one of them (Tarjan). */
function circles(next: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const open: string[] = []
  const isOpen = new Set<string>()
  const found: string[][] = []
  const visit = (name: string): void => {
    index.set(name, index.size)
    low.set(name, index.get(name)!)
    open.push(name)
    isOpen.add(name)
    for (const other of next.get(name) ?? []) {
      if (!next.has(other)) continue
      if (!index.has(other)) {
        visit(other)
        low.set(name, Math.min(low.get(name)!, low.get(other)!))
      } else if (isOpen.has(other)) low.set(name, Math.min(low.get(name)!, index.get(other)!))
    }
    if (low.get(name) !== index.get(name)) return
    const group: string[] = []
    for (;;) {
      const last = open.pop()!
      isOpen.delete(last)
      group.push(last)
      if (last === name) break
    }
    if (group.length > 1 || next.get(name)!.includes(name)) found.push(group)
  }
  for (const name of next.keys()) if (!index.has(name)) visit(name)
  return found
}

/** The shortest way from `start` back to itself, inside one group: `['a', 'b', 'a']`. */
function wayRound(start: string, group: readonly string[], next: ReadonlyMap<string, readonly string[]>): string[] {
  const inside = new Set(group)
  const cameFrom = new Map<string, string>()
  const line = [start]
  for (let name = line.shift(); name !== undefined; name = line.shift()) {
    for (const other of next.get(name) ?? []) {
      if (other === start) {
        const way = [start]
        for (let at = name; at !== start; at = cameFrom.get(at)!) way.push(at)
        return [start, ...way.slice(1).reverse(), start]
      }
      if (!inside.has(other) || cameFrom.has(other)) continue
      cameFrom.set(other, name)
      line.push(other)
    }
  }
  return [start]
}

const arrow = (way: readonly string[]) => way.map((name) => `"${name}"`).join(' → ')

/** The steps whose order is broken. A mistake in an expression about them follows from it. */
export type BrokenOrder = ReadonlySet<string>

export function checkOrder(known: Known, truths: Truths, add: Add): ReadonlyMap<string, BrokenOrder> {
  const brokenOrders = new Map<string, BrokenOrder>()
  for (const workflow of Object.values(known.pkg.workflows)) {
    const file = filePath('workflows', workflow.id)
    const all = known.stepsOf(workflow).map(({ step }) => step.id)
    const broken = new Set<string>()
    eachList(workflow, (list, path) => {
      const here = new Set(list.map(({ id }) => id))
      let isBroken = false
      list.forEach((step, index) => {
        step.after?.forEach((other, place) => {
          if (here.has(other)) return
          isBroken = true
          const near = closest(other, [...here].filter((id) => id !== step.id))
          const isElsewhere = all.includes(other)
          add({
            code: 'UNKNOWN_STEP', file, path: [...path, index, 'after', place],
            message: isElsewhere
              ? `The step "${other}" stands in another list, inside or outside of a step such as "choose". "after" names steps of the same list.`
              : `There is no step "${other}" in this list.${near === null ? '' : ` Did you mean "${near}"?`}`,
            fix: near === null || isElsewhere ? `Name the step of the same list that comes before "${step.id}", or take "${other}" out of "after".` : `Write "${near}" ${HERE}.`,
          })
        })
      })

      const before = stepsBefore(list)
      const inCircles = new Set<string>()
      for (const group of circles(before)) {
        for (const id of group) inCircles.add(id)
        isBroken = true
        const first = list.findIndex(({ id }) => group.includes(id))
        const step = list[first]!
        const way = wayRound(step.id, group, before)
        add({
          code: 'STEP_CIRCLE', file, path: [...path, first, ...(step.after ? ['after'] : [])],
          message: way.length === 2 ? `The step "${step.id}" waits for itself.` : `These steps wait for each other, so none of them begins: ${arrow(way)}. Each one waits for the next.`,
          fix: way.length === 2 ? `Take "${step.id}" out of its own "after".` : `Take one of these names out of the "after" of the step that waits for it, so that one of them can begin.`,
        })
      }
      if (isBroken) for (const id of here) broken.add(id)
      else notReached(list, path, before)
    })
    brokenOrders.set(workflow.id, broken)

    for (const { step, path } of known.stepsOf(workflow)) {
      if (step.kind !== 'data') continue
      const { circle } = orderOfResults(step)
      if (circle === null) continue
      const [first] = circle as [string]
      add({
        code: 'RESULT_CIRCLE', file, path: [...path, 'results', first],
        message: circle.length === 2 ? `The result "${first}" of the step "${step.id}" uses itself, or the whole output of its own step.` : `These results of the step "${step.id}" need each other, so none of them can be calculated: ${arrow(circle)}. Each one uses the next.`,
        fix: circle.length === 2 ? `Take "\${steps.${step.id}.output…}" out of "${first}", or name another result of the step in it.` : `Take one of these names out of the expression that uses it, so that one of them can be calculated first.`,
      })
    }

    for (const { step, path } of known.stepsOf(workflow)) {
      if (step.kind !== 'choose' || step.otherwise) continue
      if (step.branches.some((_, index) => truths.isAlways(file, [...path, 'branches', index, 'when']))) continue
      add({
        code: 'CHOOSE_WITHOUT_OTHERWISE', file, path,
        message: `The choice "${step.id}" does not say what happens when no branch fits.`,
        fix: `Add "otherwise" to the step "${step.id}" with the steps for all other cases. When nothing has to be done, write "otherwise: { steps: [] }".`,
      })
    }

    /** The first step after an end of the run. Those behind it follow from it. */
    function notReached(list: readonly Step[], path: StepPath, before: ReadonlyMap<string, readonly string[]>): void {
      const ends = new Set(list.filter((step, index) => alwaysEnds(step, [...path, index], file, truths)).map(({ id }) => id))
      if (ends.size === 0) return
      const isDead = (id: string): string | undefined => {
        const open = [...before.get(id)!]
        const seen = new Set<string>()
        for (let other = open.pop(); other !== undefined; other = open.pop()) {
          if (ends.has(other)) return other
          if (seen.has(other)) continue
          seen.add(other)
          open.push(...before.get(other)!)
        }
        return undefined
      }
      const dead = list.map((step, index) => ({ step, index, end: isDead(step.id) })).filter(({ end }) => end !== undefined)
      const [first] = dead
      if (!first) return
      add({
        code: 'STEP_NOT_REACHED', file, path: [...path, first.index],
        message: `The step "${first.step.id}" is never reached, because the run always ends in "${first.end}" before it.${dead.length > 1 ? ` The same holds for ${listed(dead.slice(1).map(({ step }) => step.id), 5)}.` : ''}`,
        fix: `Put "${first.step.id}" before the end of the run, or take it out. An "end" ends the whole run, also inside of a branch.`,
      })
    }
  }
  checkCalls(known, add)
  return brokenOrders
}

/** True when nothing can come after this step, because the run ends in it whatever happens. */
function alwaysEnds(step: Step, path: StepPath, file: string, truths: Truths): boolean {
  if (step.when !== undefined && !truths.isAlways(file, [...path, 'when'])) return false
  const inList = (steps: readonly Step[], at: StepPath) => steps.some((inner, index) => alwaysEnds(inner, [...path, ...at, index], file, truths))
  switch (step.kind) {
    case 'end': return true
    case 'choose': {
      const isCovered = step.otherwise !== undefined || step.branches.some((_, index) => truths.isAlways(file, [...path, 'branches', index, 'when']))
      return isCovered && step.branches.every((branch, index) => inList(branch.steps, ['branches', index, 'steps'])) && (step.otherwise === undefined || inList(step.otherwise.steps, ['otherwise', 'steps']))
    }
    case 'parallel': return step.branches.some((branch, index) => inList(branch.steps, ['branches', index, 'steps']))
    case 'repeat': return inList(step.steps, ['steps'])
    default: return false
  }
}

/** Workflows that start each other in a circle, and those that stand too deep. */
function checkCalls(known: Known, add: Add): void {
  const { workflows } = known.pkg
  const next = new Map(Object.values(workflows).map((workflow) => [workflow.id, [...new Set(known.stepsOf(workflow).flatMap(({ step }) => (step.kind === 'workflow' ? [step.workflow] : [])))].filter((id) => Object.hasOwn(workflows, id))]))
  const inCircles = new Set<string>()
  const stepTo = (from: string, to: string) => known.stepsOf(workflows[from]!).find(({ step }) => step.kind === 'workflow' && step.workflow === to)!
  for (const group of circles(next)) {
    for (const id of group) inCircles.add(id)
    const start = [...group].sort()[0]!
    const way = wayRound(start, group, next)
    add({
      code: 'WORKFLOW_CIRCLE', file: filePath('workflows', start), path: [...stepTo(start, way[1]!).path, 'workflow'],
      message: way.length === 2 ? `The workflow "${start}" starts itself.` : `These workflows start each other in a circle: ${arrow(way)}.`,
      fix: way.length === 2 ? `Use a step of the kind "repeat" or "each" for work that is done several times, or start another workflow ${HERE}.` : `Take one of these steps out, such as the one ${HERE}. For work that is done several times, use a step of the kind "repeat" or "each".`,
    })
  }

  // Each way is as long as the longest one behind it. A circle was said already.
  const depths = new Map<string, string[]>()
  const longest = (id: string): string[] => {
    const known = depths.get(id)
    if (known) return known
    let way: string[] = []
    for (const other of inCircles.has(id) ? [] : next.get(id)!) {
      const behind = inCircles.has(other) ? [other] : longest(other)
      if (behind.length > way.length) way = behind
    }
    way = [id, ...way]
    depths.set(id, way)
    return way
  }
  const started = new Set([...next.values()].flat())
  for (const id of next.keys()) {
    if (started.has(id)) continue
    const way = longest(id)
    if (way.length <= MAX_WORKFLOWS) continue
    add({
      code: 'WORKFLOW_TOO_DEEP', file: filePath('workflows', id), path: [...stepTo(id, way[1]!).path, 'workflow'],
      message: `From here ${way.length} workflows start each other: ${arrow(way)}. At most ${MAX_WORKFLOWS} are possible, with the first one.`,
      fix: `Write the steps of "${way.at(-1)}" into "${way.at(-2)}", or let one of these workflows be started by an event.`,
    })
  }
}
