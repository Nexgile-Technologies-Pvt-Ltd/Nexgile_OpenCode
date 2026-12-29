/** Where a workflow uses the result of a step, `${steps.<id>.output…}`: to give a step another name, and to see what a change would break. */
import type { PackageFiles } from '../files/read.ts'
import { lookAt } from '../files/look.ts'
import { Here } from '../hints/here.ts'
import { placesIn } from '../hints/references.ts'
import { isNotePath, partOfPath } from '../schema/package.ts'
import { walkSteps, workflowsOf, type StepPath } from '../schema/workflows.ts'
import type { PlaceOfUse } from './problem.ts'
import { at, changeTexts, isFields, nameOf, stepAround, stepsIn, textOf, type Fields } from './raw.ts'

const REFERENCE = /\$\{([^}]*)\}/g
/** `steps.look` of `${ steps.look.output.amount }`: what stands before the id, and the id. */
const OF_STEP = /^(\s*steps\.)([^.}\s]+)/

/** A text of the workflow with references in it, and what can be used there. */
interface Written {
  path: StepPath
  text: string
  finished: ReadonlySet<string>
  hasItem: boolean
}

/** Only where the format takes a reference: a title with "${…}" in it is a title. */
export function writtenIn(files: PackageFiles, file: string, workflow: Fields): Written[] {
  const { part, id } = partOfPath(file)!
  const found: Written[] = []
  for (const place of placesIn(new Here(files, part, id, workflow))) {
    const finished = new Set(Object.keys(place.types.steps ?? {}))
    const look = (value: unknown, path: StepPath): void => {
      if (typeof value === 'string') {
        if (value.includes('${')) found.push({ path, text: value, finished, hasItem: place.types.item !== undefined })
      } else if (Array.isArray(value)) value.forEach((item, index) => look(item, [...path, index]))
      else if (isFields(value)) for (const [name, item] of Object.entries(value)) look(item, [...path, name])
    }
    look(at(workflow, place.path), place.path)
  }
  return found
}

/** The item of a loop, and its place in the list. No step can have this name. */
export const ITEM = '${item}'

/** The ids of the steps that a text uses, and `ITEM`. */
function usedIn(text: string): Set<string> {
  const used = new Set<string>()
  for (const [, inside = ''] of text.matchAll(REFERENCE)) {
    const step = OF_STEP.exec(inside)?.[2]
    if (step !== undefined) used.add(step)
    else if (/^\s*(?:item\b|index\s*$)/.test(inside)) used.add(ITEM)
  }
  return used
}

export const placeOf = (file: string, workflow: Fields, path: StepPath, uses: string): PlaceOfUse => {
  const around = stepAround(path)
  const step = around && at(workflow, around)
  return { file, path, uses, ...(isFields(step) && { step: { id: textOf(step.id), title: textOf(step.title) } }) }
}

/** Every place outside of a step that uses the result of it, or of one inside it. */
export function usesOfSteps(files: PackageFiles, file: string, workflow: Fields, ids: ReadonlySet<string>, except: StepPath): PlaceOfUse[] {
  const isInside = (path: StepPath) => except.every((name, index) => path[index] === name)
  return writtenIn(files, file, workflow).flatMap(({ path, text }) => (isInside(path) ? [] : [...usedIn(text)].filter((id) => ids.has(id)).map((id) => placeOf(file, workflow, path, id))))
}

/** The tests that say what a person answers at one of these steps, or what an event brings there: those of the workflow, and those of the workflows that start it. */
export function testsThatAnswer(files: PackageFiles, workflow: string, ids: ReadonlySet<string>): { file: string; value: Fields; places: PlaceOfUse[] }[] {
  const workflows = new Here(files, 'workflows', undefined, undefined).known.workflows!
  const meant = new Map<string, ReadonlySet<string>>([[workflow, ids]])
  /** Of these steps those that a test of this workflow means. When another workflow in the same run has a step of that name too, it can mean either. */
  const meantIn = (tested: string): ReadonlySet<string> => {
    const kept = meant.get(tested)
    if (kept) return kept
    const all = workflowsOf(workflows, tested)
    const others = new Set<string>()
    for (const [name, one] of all) if (name !== workflow) walkSteps(one, ({ id }) => void others.add(id))
    const found = new Set(all.has(workflow) ? [...ids].filter((id) => !others.has(id)) : [])
    meant.set(tested, found)
    return found
  }
  return [...files.keys()].flatMap((file) => {
    if (partOfPath(file)?.part !== 'tests') return []
    const value = lookAt(files, file)?.value
    if (!isFields(value) || textOf(value.workflow) === '') return []
    const asked = meantIn(textOf(value.workflow))
    const places = ['answers', 'events'].flatMap((list) => {
      const entries = value[list]
      return Array.isArray(entries) ? entries.flatMap((one, index): PlaceOfUse[] => (isFields(one) && asked.has(textOf(one.step)) ? [{ file, path: [list, index, 'step'], uses: textOf(one.step) }] : [])) : []
    })
    return places.length > 0 ? [{ file, value, places }] : []
  })
}

/** The notes of people at one step. One that cannot be read stays as it is. */
export const notesAt = (files: PackageFiles, workflow: string, step: string): { file: string; value: Fields }[] =>
  [...files.keys()].filter(isNotePath).flatMap((file) => {
    const value = lookAt(files, file)?.value
    return isFields(value) && isFields(value.at) && textOf(value.at.workflow) === workflow && textOf(value.at.step) === step ? [{ file, value }] : []
  })

/** Every use of a step that is not surely finished at that place, and of an item outside of its loop. */
function tooEarlyIn(files: PackageFiles, file: string, workflow: Fields): PlaceOfUse[] {
  const known = new Set(stepsIn(workflow).map(({ step }) => textOf(step.id)))
  return writtenIn(files, file, workflow).flatMap(({ path, text, finished, hasItem }) =>
    [...usedIn(text)].filter((id) => (id === ITEM ? !hasItem : known.has(id) && !finished.has(id))).map((id) => placeOf(file, workflow, path, id)))
}

/** The place in the file is another one after a move, and the place in the step is the same. */
const nameOfPlace = ({ path, step, uses }: PlaceOfUse) => JSON.stringify([step?.id ?? null, path.slice(stepAround(path)?.length ?? 0), uses])

/** The uses that are too early already, by their names: a move does not have to answer for them. */
export const alreadyTooEarly = (files: PackageFiles, file: string, workflow: Fields): ReadonlySet<string> => new Set(tooEarlyIn(files, file, workflow).map(nameOfPlace))

/** What a change of the order would break: the uses that were right `before` (`alreadyTooEarly`) and are too early now. */
export const newlyTooEarly = (files: PackageFiles, file: string, before: ReadonlySet<string>, after: Fields): PlaceOfUse[] =>
  tooEarlyIn(files, file, after).filter((place) => !before.has(nameOfPlace(place)))

/** The sentence for a move that would break something. */
export function sayTooEarly(workflow: Fields, places: readonly PlaceOfUse[]): string {
  const [first] = places
  const who = first!.step ? nameOf(first!.step) : 'The workflow'
  const others = new Set(places.map(({ step }) => step?.id)).size - 1
  const more = others > 0 ? ` The same goes for ${others} more ${others === 1 ? 'step' : 'steps'}.` : ''
  if (first!.uses === ITEM) return `${who} uses "\${item}" or "\${index}", which are only known inside the loop around it.${more} Take them out of it first.`
  const used = nameOf(stepsIn(workflow).find(({ step }) => step.id === first!.uses)?.step, first!.uses)
  return `${who} uses the result of ${used}, which would not be finished at that place.${more} Move the other step first, or take its result out of ${who}.`
}

/** Writes the new names of steps into every reference of a text. */
export const withNewSteps = (text: string, names: ReadonlyMap<string, string>): string =>
  text.replace(REFERENCE, (_, inside: string) => `\${${inside.replace(OF_STEP, (all, start: string, id: string) => (names.has(id) ? `${start}${names.get(id)}` : all))}}`)

/** The same in every place of a workflow that takes a reference. */
export function renameInWorkflow(files: PackageFiles, file: string, workflow: Fields, names: ReadonlyMap<string, string>): void {
  for (const { path, text } of writtenIn(files, file, workflow)) {
    const holder = at(workflow, path.slice(0, -1)) as Record<string | number, unknown>
    holder[path.at(-1)!] = withNewSteps(text, names)
  }
}
/** And in a step that is copied, where all of it is new. */
export function renameInStep(step: Fields, names: ReadonlyMap<string, string>): void {
  changeTexts(step, (text) => (text.includes('${') ? withNewSteps(text, names) : text))
}
