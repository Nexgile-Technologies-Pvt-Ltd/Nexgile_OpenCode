/** The commands on the steps of one workflow. Each one changes the copy that it gets, or throws and leaves the file as it is. */
import type { PackageFiles } from '../files/read.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { fieldNameProblem, ID_PATTERN, idProblem } from '../schema/text.ts'
import { STEP_KINDS } from '../schema/step-kinds.ts'
import type { StepPath } from '../schema/workflows.ts'
import { putIn, takeOut } from './order.ts'
import { EditError } from './problem.ts'
import { at, isFields, listsIn, nameOf, stepsIn, textOf, withInside, type Fields, type Standing, type StepAt } from './raw.ts'
import { alreadyTooEarly, newlyTooEarly, notesAt, renameInStep, renameInWorkflow, sayTooEarly, testsThatAnswer, usesOfSteps } from './references.ts'

/**
 * A list of steps: `{ path: ['steps'] }` or `{ path: ['on_failure', 'steps'] }` of the workflow, and with `step` one that stands in this
 * step: `['branches', 0, 'steps']`, `['otherwise', 'steps']`, `['steps']`, `['on_failure', 'steps']`. A way for failure and an "otherwise"
 * that are not there yet are made.
 */
export interface ListAt {
  step?: StepAt
  path: StepPath
}
export type Where = { before: StepAt } | { after: StepAt } | { startOf: ListAt } | { endOf: ListAt }

/** The file of the workflow, and the package around it. */
export interface Around {
  files: PackageFiles
  file: string
  /** The id of the workflow. */
  id: string
}

export function find(workflow: Fields, step: StepAt): Standing {
  const all = stepsIn(workflow)
  const found = typeof step === 'string' ? all.filter((one) => one.step.id === step) : all.filter(({ path }) => path.length === step.length && path.every((name, index) => name === step[index]))
  if (found.length === 1) return found[0]!
  if (found.length > 1) throw new EditError('bad_id', `The id "${String(step)}" is there twice in this workflow. Give one of the two another id first.`)
  throw new EditError('not_there', typeof step === 'string' ? `There is no step "${step}" in this workflow any more.` : 'This step is not there any more.')
}

const INSIDE: Readonly<Record<string, readonly string[]>> = { branches: ['choose', 'parallel'], otherwise: ['choose'], steps: ['each', 'repeat'] }

/** The list at a place. One that a step can have and does not have yet is made. */
function listFor(workflow: Fields, { step, path }: ListAt): unknown[] {
  const owner = step === undefined ? workflow : find(workflow, step).step
  const there = at(owner, path)
  const [first] = path
  const fits = path.at(-1) === 'steps' && (step === undefined ? first === 'steps' || first === 'on_failure' : first === 'on_failure' ? owner.kind !== 'end' : INSIDE[String(first)]?.includes(textOf(owner.kind)))
  if (!fits) throw new EditError('not_there', step === undefined ? 'A workflow has no such list of steps.' : `${nameOf(owner)} has no such list of steps.`)
  if (Array.isArray(there)) return there
  const list: unknown[] = []
  if (first === 'branches') {
    const branch = at(owner, path.slice(0, -1))
    if (!isFields(branch)) throw new EditError('not_there', `${nameOf(owner)} does not have this branch any more.`)
    branch.steps = list
  } else if (first === 'otherwise') owner.otherwise = { ...(isFields(owner.otherwise) && owner.otherwise), steps: list }
  else if (first === 'steps') owner.steps = list
  // What was said before stays: go on, or stop, now after these steps
  else owner.on_failure = { ...(step !== undefined && { then: owner.on_failure === 'continue' ? 'continue' : 'stop' }), ...(isFields(owner.on_failure) && owner.on_failure), steps: list }
  return list
}

type Target = { list: unknown[]; where: Parameters<typeof putIn>[2] }
function targetOf(workflow: Fields, where: Where): Target {
  if ('startOf' in where) return { list: listFor(workflow, where.startOf), where: 'start' }
  if ('endOf' in where) return { list: listFor(workflow, where.endOf), where: 'end' }
  if ('after' in where) {
    const { list, step } = find(workflow, where.after)
    return { list, where: { after: step } }
  }
  const { list, step } = find(workflow, where.before)
  return { list, where: { before: step } }
}

/** A way for failure without a step says only what comes after it. */
function withoutEmptyWays(workflow: Fields): void {
  const isEmpty = (way: unknown): way is Fields => isFields(way) && Array.isArray(way.steps) && way.steps.length === 0
  if (isEmpty(workflow.on_failure)) delete workflow.on_failure
  for (const { step } of stepsIn(workflow)) {
    if (!isEmpty(step.on_failure)) continue
    step.on_failure = step.on_failure.then === 'continue' ? 'continue' : 'stop'
  }
}

const idsOf = (workflow: Fields): Set<string> => new Set(stepsIn(workflow).map(({ step }) => textOf(step.id)).filter((id) => id !== ''))

/** An id that is still free: `book-refund`, `book-refund-2`, … */
export function freeId(wish: string, taken: ReadonlySet<string>): string {
  const base = wish.replace(/-\d{1,3}$/, '') || wish
  if (!taken.has(wish) && idProblem(wish) === null) return wish
  for (let number = 2; ; number++) {
    const end = `-${number}`
    const id = base.slice(0, PACKAGE_LIMITS.id - end.length).replace(/-+$/, '') + end
    if (!taken.has(id)) return id
  }
}
/** `Prüfe die Rechnung` becomes `prufe-die-rechnung`. A title in another script gives `instead`. */
export function idFrom(title: string, instead: string, taken: ReadonlySet<string>): string {
  const words = title.normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '')
  return freeId(ID_PATTERN.test(words) && idProblem(words) === null ? words : instead, taken)
}

/** The name of a field: `Invoice amount` is `invoiceAmount`. A title without a letter from a to z gives `field`, `field2` and so on. */
export function fieldNameFrom(title: string, taken: ReadonlySet<string>): string {
  const camel = (id: string) => id.replaceAll(/-+([a-z0-9])/g, (_, first: string) => first.toUpperCase())
  const plain = camel(idFrom(title.replaceAll(/(\p{Ll})(\p{Lu})/gu, '$1 $2'), 'field', new Set()))
  const base = fieldNameProblem(plain) === null ? plain : 'field'
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : `${base}${count}`
    if (!taken.has(name)) return name
  }
}

function checkId(id: string, taken: ReadonlySet<string>): void {
  const problem = idProblem(id)
  if (problem) throw new EditError('bad_id', problem)
  if (taken.has(id)) throw new EditError('id_taken', `There is already a step "${id}" in this workflow. Every step has its own id, also inside other steps.`)
}
function checkNumber(workflow: Fields): void {
  const count = stepsIn(workflow).length
  if (count > PACKAGE_LIMITS.steps) throw new EditError('too_large', `A workflow has at most ${PACKAGE_LIMITS.steps} steps, with those inside other steps. This would be ${count}. Move some of them into a workflow of their own.`)
}

/** Every step in it gets an id that is free here, and what it says about its own steps goes along. */
export function withOwnIds(step: Fields, taken: ReadonlySet<string>): void {
  const all = new Set(taken)
  const names = new Map<string, string>()
  const steps = withInside(step)
  for (const one of steps) {
    const id = textOf(one.id)
    const next = idProblem(id) === null ? freeId(id, all) : idFrom(id || textOf(one.title), textOf(one.kind) || 'step', all)
    all.add(next)
    if (id !== '' && id !== next) names.set(id, next)
    one.id = next
  }
  if (names.size === 0) return
  for (const one of steps) if (Array.isArray(one.after)) one.after = one.after.map((id) => names.get(textOf(id)) ?? id)
  renameInStep(step, names)
}

/** Where a step stands now, for the page that opens it. */
const placeOf = (workflow: Fields, step: Fields): StepPath => stepsIn(workflow).find((one) => one.step === step)!.path

/** A new step. Without an id it gets one from its title. */
export function addStep(workflow: Fields, step: Fields, where: Where): StepPath {
  if (!(STEP_KINDS as readonly unknown[]).includes(step.kind)) throw new EditError('not_there', `The kind of a step is one of ${STEP_KINDS.map((kind) => `"${kind}"`).join(', ')}.`)
  const taken = idsOf(workflow)
  if (textOf(step.id) === '') step.id = idFrom(textOf(step.title), textOf(step.kind), taken)
  else checkId(textOf(step.id), taken)
  // The fields in the order in which a person reads them
  const added: Fields = { id: step.id, ...step }
  const { list, where: place } = targetOf(workflow, where)
  putIn(list, added, place)
  checkNumber(workflow)
  return placeOf(workflow, added)
}

/** The same step with everything in it once more, with ids of its own. */
export function copyStep(workflow: Fields, from: StepAt, where: Where = { after: from }): StepPath {
  const copy = structuredClone(find(workflow, from).step)
  return putCopy(workflow, copy, where)
}
export function putCopy(workflow: Fields, copy: Fields, where: Where): StepPath {
  withOwnIds(copy, idsOf(workflow))
  const { list, where: place } = targetOf(workflow, where)
  putIn(list, copy, place)
  checkNumber(workflow)
  return placeOf(workflow, copy)
}

/** Another place for a step with everything in it. What would use a result too early is refused, unless it did so `before`. */
export function moveStep(workflow: Fields, from: StepAt, where: Where, { files, file }: Around, before = alreadyTooEarly(files, file, workflow)): StepPath {
  const { step, list } = find(workflow, from)
  const target = targetOf(workflow, where)
  if (typeof target.where === 'object' && Object.values(target.where)[0] === step) return placeOf(workflow, step)
  if (withInside(step).some((one) => listsIn(one).some((inside) => inside.list === target.list))) throw new EditError('into_itself', `${nameOf(step)} cannot stand inside itself.`)
  takeOut(list, step)
  putIn(target.list, step, target.where)
  withoutEmptyWays(workflow)
  const places = newlyTooEarly(files, file, before, workflow)
  if (places.length > 0) throw new EditError('too_early', sayTooEarly(workflow, places), places)
  return placeOf(workflow, step)
}

/** Takes a step away with everything in it. When others use its result, it says who, and does it only with `anyway`. */
export function removeStep(workflow: Fields, which: StepAt, anyway: boolean, { files, file, id }: Around): void {
  const { step, list, path } = find(workflow, which)
  const ids = new Set(withInside(step).map((one) => textOf(one.id)).filter((one) => one !== ''))
  const places = [...usesOfSteps(files, file, workflow, ids, path), ...testsThatAnswer(files, id, ids).flatMap((test) => test.places)]
  if (places.length > 0 && !anyway) {
    const times = places.length === 1 ? 'in one place' : `in ${places.length} places`
    throw new EditError('is_used', `${nameOf(step)} is used ${times}. Without it, these places have nothing to work with.`, places)
  }
  takeOut(list, step)
  withoutEmptyWays(workflow)
}

/** Another id for a step, here and in every place that uses it. Gives the other files that changed with it: tests, and the notes at the step. */
export function renameStep(workflow: Fields, which: StepAt, to: string, { files, file, id: workflowId }: Around): { others: Map<string, Fields> } {
  const { step, list } = find(workflow, which)
  const changed = new Map<string, Fields>()
  const id = textOf(step.id)
  if (id === to) return { others: changed }
  const others = stepsIn(workflow).filter((one) => one.step !== step)
  checkId(to, new Set(others.map((one) => textOf(one.step.id))))
  // With two steps of one name nobody knows which of them a reference means
  if (id !== '' && !others.some((one) => one.step.id === id)) {
    renameInWorkflow(files, file, workflow, new Map([[id, to]]))
    for (const other of list) if (isFields(other) && Array.isArray(other.after)) other.after = other.after.map((one) => (one === id ? to : one))
    for (const { file: test, value, places } of testsThatAnswer(files, workflowId, new Set([id]))) {
      const next = structuredClone(value)
      for (const { path } of places) (at(next, path.slice(0, -1)) as Fields).step = to
      changed.set(test, next)
    }
    for (const { file: note, value } of notesAt(files, workflowId, id)) changed.set(note, { ...value, at: { workflow: workflowId, step: to } })
  }
  step.id = to
  return { others: changed }
}
