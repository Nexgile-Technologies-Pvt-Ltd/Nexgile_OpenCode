/** What an expression can refer to at a place: `${steps.look.output.amount}`, with its type. It follows the one list of places (`../places`). */
import { FIELDS_OF_FILE, FUNCTION_NAMES, functionOf, INSIDE_CALL, RUN_PERSON_FIELDS, typeOfData, whyNotInto, type ExprField, type ExprType, type ExprTypes } from '../expr/index.ts'
import { placesOfAction, placesOfAgent, placesOfJudge, placesOfRead, placesOfTest, placesOfWorkflow, type Place } from '../places/index.ts'
import type { Action } from '../schema/actions.ts'
import type { DataSchema } from '../schema/data.ts'
import type { PackageJudge, ProblemPath } from '../schema/index.ts'
import type { Read } from '../schema/reads.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { Here } from './here.ts'
import { fieldNamesAt } from './names.ts'
import { askingOf, dataFilesOf, dataOf, isNamed, objectOf, templatesOf, workflowOf, variantsInTest } from './half-written.ts'
import { isFields } from './json-schema.ts'

export interface Referred {
  /** `steps.look.output.amount` */
  name: string
  type: ExprType
  isOptional: boolean
}
export interface Around {
  form: Place['form']
  references: Referred[]
  /** What this place takes: nothing for a sentence, or when the package does not say it. */
  into: DataSchema | null
  /** The kinds of values that this place can be alone. Null: any, such as in a condition, where a value is one part of it. */
  kinds: ReadonlyArray<ExprType['kind']> | null
}

/** Deeper fields can be written by hand, and a list of thousands helps nobody. */
const DEEPEST = 3
const MOST = 2_000

function referencesOf({ input, output, steps, kept, item, hasNoRun, hasRunPerson, hasDeadline, opensFiles }: ExprTypes): Referred[] {
  const found: Referred[] = []
  const add = (name: string, { type, optional = false }: ExprField, deep = 0) => {
    if (found.length >= MOST) return
    found.push({ name, type, isOptional: optional })
    if (type.kind === 'object' && deep < DEEPEST) for (const [field, inner] of Object.entries(type.fields)) add(`${name}.${field}`, { type: inner.type, optional: optional || inner.optional === true }, deep + 1)
    if (opensFiles && type.kind === 'text' && type.isFile) for (const [field, inner] of Object.entries(FIELDS_OF_FILE)) add(`${name}.${field}`, { type: inner, optional }, deep + 1)
  }
  if (item) {
    add('item', { type: item })
    add('index', { type: { kind: 'whole' } })
  }
  // The step right before is the one that is used most
  for (const [id, step] of Object.entries(steps ?? {}).reverse()) if (isNamed(id)) add(`steps.${id}.output`, step)
  if (output) add('output', { type: output })
  for (const [name, one] of Object.entries(kept ?? {})) add(`kept.${name}`, one)
  // The input as a whole is a way to hand everything on, and is seldom meant
  if (input) add('input', { type: input })
  if (!hasNoRun) for (const [name, kind] of [['run.id', 'text'], ['run.caseId', 'text'], ['run.startedAt', 'time']] as const) add(name, { type: { kind } })
  // a run that a clock or an event starts has nobody
  if (hasRunPerson ?? !hasNoRun) for (const field of RUN_PERSON_FIELDS) add(`run.person.${field}`, { type: { kind: 'text' }, optional: !hasRunPerson })
  if (hasDeadline) for (const name of ['deadline.day', 'deadline.time']) add(name, { type: { kind: 'text' } })
  return found
}

/** The places of a file that somebody still writes. It never throws, whatever the file holds. */
export function placesIn({ part, file, known }: Here): Place[] {
  if (!isFields(file)) return []
  // What is half-written is made whole enough for the list of places. A shape that nobody thought of gives no references, and no error.
  try {
    switch (part) {
      case 'workflows': return placesOfWorkflow(workflowOf(file), known)
      case 'reads': return placesOfRead({ ...file, input: objectOf(file.input), output: dataOf(file.output) ?? objectOf(null), call: isFields(file.call) ? file.call : {} } as unknown as Read)
      case 'actions': {
        const { approval, check, key, limit } = file
        return placesOfAction({
          ...file, input: objectOf(file.input), output: dataOf(file.output) ?? undefined, call: isFields(file.call) ? file.call : {},
          approval: isFields(approval) ? { ...approval, ...askingOf(approval) } : { when: 'never' }, check: { expect: '', read: '', ...(isFields(check) && check) }, key: Array.isArray(key) ? key : [], limit: isFields(limit) || Array.isArray(limit) ? limit : { max: 'none', reason: '' },
        } as unknown as Action, known)
      }
      case 'tests': return placesOfTest({ ...file, expect: isFields(file.expect) ? file.expect : {}, variants: variantsInTest(file.variants) } as unknown as PackageTest, known)
      case 'agents': {
        const prompts = (Array.isArray(file.prompts) ? file.prompts : []).map((prompt) => ({ read: '', with: isFields(prompt) && isFields(prompt.with) ? (prompt.with as Record<string, string>) : {} }))
        return placesOfAgent({ prompts, write_files: { templates: templatesOf(file.write_files), data: dataFilesOf(file.write_files) }, input: objectOf(file.input) })
      }
      case 'judges': return placesOfJudge(file as unknown as PackageJudge, known)
      case 'rules': {
        const types = { input: typeOfData(objectOf(file.input)) }
        return Object.keys(isFields(file.expressions) ? file.expressions : {}).map((name): Place => ({ form: 'expression', path: ['expressions', name], text: '', types, result: [] }))
      }
      default: return []
    }
  } catch {
    return []
  }
}

const known = new WeakMap<Here, Place[]>()
/** The place of an expression or a value that this path is, or stands in. A form asks for each of its fields, so the list is made once. */
export function placeFor(here: Here, path: ProblemPath): Place | undefined {
  const places = known.get(here) ?? placesIn(here)
  known.set(here, places)
  return places.filter(({ form, path: of }) => (form === 'value' ? of.length <= path.length : of.length === path.length) && of.every((name, index) => name === path[index])).sort((a, b) => b.path.length - a.path.length)[0]
}

/** What the package says about the value at this path, when it stands in a place for a value. */
export function dataFor(place: Place, path: ProblemPath): DataSchema | null {
  let into: DataSchema | undefined = place.form === 'value' ? place.into : undefined
  for (const name of path.slice(place.path.length)) into = typeof name === 'number' ? (into?.type === 'array' ? into.items : undefined) : into?.type === 'object' ? into.properties[name] : undefined
  return into ?? null
}

/**
 * What the one who gets the value takes. What a system of the catalogue takes, or a workflow from a start in such a system, stands in no place
 * of the list: the check of the package looks at them (`../check/apps.ts`).
 */
export function wantedAt(here: Here, place: Place, path: ProblemPath): DataSchema | null {
  const said = dataFor(place, path)
  if (said || place.form !== 'value' || place.into || !here.systems || path.length !== place.path.length + 1) return said
  return dataOf(fieldNamesAt(here, place.path)?.find(({ name }) => name === path.at(-1))?.shape)
}

/** Null when no expression and no reference can stand here. */
export function around(here: Here, path: ProblemPath): Around | null {
  const place = placeFor(here, path)
  if (!place) {
    // A condition in a cell of a decision table
    if (here.part === 'rules' && path.at(-1) === 'expr') return { form: 'expression', references: referencesOf({ input: typeOfData(objectOf((here.file as { input?: unknown }).input)), ...INSIDE_CALL }), into: null, kinds: null }
    return null
  }
  return { form: place.form, references: referencesOf(place.offers ?? place.types), into: wantedAt(here, place, path), kinds: kindsFor(place) }
}

function kindsFor(place: Place): Around['kinds'] {
  if (place.form === 'xml') return null
  if (place.form === 'value') return place.kinds ?? null
  if (place.result.length === 0 || place.result.includes('boolean')) return null
  // A text can hold an amount, but nobody knows whether this one does
  return place.path.at(-1) === 'sum_of' ? place.result.filter((kind) => kind !== 'text') : place.result
}

export const fits = ({ type }: Referred, into: DataSchema): boolean => whyNotInto(type, into) === null

export const FUNCTIONS = [...FUNCTION_NAMES].map((name) => {
  const { usage, help } = functionOf(name)!
  return { name, usage, help }
})
