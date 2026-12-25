/**
 * The steps of a workflow as its file says them. Somebody may still be writing it, so nothing is taken for granted: a step may lack its id,
 * its kind or its list, and may have fields that this version does not know. They all stay.
 */
import type { StepPath } from '../schema/workflows.ts'

/** A group of fields that is changed here. Every command works on a copy of its own. */
export type Fields = Record<string, unknown>
export const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A step: by its id, or by its place, for one that has no id of its own. */
export type StepAt = string | StepPath

/** One step where it stands. */
export interface Standing {
  step: Fields
  list: unknown[]
  path: StepPath
  /** The steps around it, from the outside to the inside. */
  around: readonly Fields[]
}

/** The lists of steps in a workflow or in a step, each with its place under it. */
export function listsIn(of: Fields, isWorkflow = false): { list: unknown[]; path: StepPath }[] {
  const found: { list: unknown[]; path: StepPath }[] = []
  const add = (list: unknown, ...path: StepPath) => {
    if (Array.isArray(list)) found.push({ list, path })
  }
  if (!isWorkflow && Array.isArray(of.branches)) of.branches.forEach((branch, index) => isFields(branch) && add(branch.steps, 'branches', index, 'steps'))
  if (!isWorkflow && isFields(of.otherwise)) add(of.otherwise.steps, 'otherwise', 'steps')
  add(of.steps, 'steps')
  if (isFields(of.on_failure)) add(of.on_failure.steps, 'on_failure', 'steps')
  return found
}

/** Every step of a workflow, those inside others too, in the order of the file. */
export function stepsIn(workflow: Fields): Standing[] {
  const found: Standing[] = []
  const walk = (list: unknown[], path: StepPath, around: readonly Fields[]) => {
    list.forEach((step, index) => {
      if (!isFields(step)) return
      const at = [...path, index]
      found.push({ step, list, path: at, around })
      for (const inside of listsIn(step)) walk(inside.list, [...at, ...inside.path], [...around, step])
    })
  }
  for (const { list, path } of listsIn(workflow, true)) walk(list, path, [])
  return found
}
/** The same for one step and what is inside it. */
export const withInside = (step: Fields): Fields[] => stepsIn({ steps: [step] }).map((one) => one.step)

/** The place of the innermost step around a place in the file. Null for a place that is in no step. */
export function stepAround(path: StepPath): StepPath | null {
  let end = 0
  let at = path[0] === 'on_failure' ? 1 : 0
  while (path[at] === 'steps' && typeof path[at + 1] === 'number') {
    end = at + 2
    at = end
    if (path[at] === 'branches' && typeof path[at + 1] === 'number') at += 2
    else if (path[at] === 'otherwise' || path[at] === 'on_failure') at += 1
  }
  return end === 0 ? null : path.slice(0, end)
}

export const at = (value: unknown, path: StepPath): unknown =>
  path.reduce<unknown>((now, name) => (Array.isArray(now) ? now[name as number] : isFields(now) && Object.hasOwn(now, name) ? now[name] : undefined), value)

/** Changes every text in a value, in its place. */
export function changeTexts(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) value.forEach((item, index) => { value[index] = changeTexts(item, change) })
  else if (isFields(value)) for (const [name, item] of Object.entries(value)) value[name] = changeTexts(item, change)
  return value
}

/** What a person calls a step: its title, or else its id. */
export const nameOf = (step: Fields | undefined, id = ''): string => `"${textOf(step?.title) || textOf(step?.id) || id}"`

