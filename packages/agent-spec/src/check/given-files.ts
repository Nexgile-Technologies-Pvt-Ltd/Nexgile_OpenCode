/**
 * FILE_NOT_OPENED: a file that a person gave with an answer goes into a field that does not say so. What goes there is the number of the
 * file: a model reads "3f0a…" and nothing of the letter, and no other system can open it either.
 */
import { typeOfData, type CheckedValue, type ExprType } from '../expr/index.ts'
import type { Place, PlaceCheck } from '../places/index.ts'
import { filePath, partOfPath, pathText, type DataSchema, type ProblemPath, type Step } from '../schema/index.ts'
import { HERE, type Add } from './finding.ts'
import type { Known } from './known.ts'
import { usedBy } from './names.ts'

type Receiver = Pick<NonNullable<ReturnType<typeof usedBy>>, 'part' | 'id'>

/** A place that gets the number of a file. */
interface Lost {
  /** The field that receives it, by its names from the outside to the inside. */
  field: readonly string[]
  path: ProblemPath
  /** Words stand around it, so it is no file for anybody, whatever the field says. */
  isInText: boolean
}

/** Takes each place of the package, as `checkExpressions` finds them. */
export function checkGivenFiles(known: Known, { file, ...place }: Place & { file: string }, { checked }: PlaceCheck, add: Add): void {
  if (place.form !== 'value' || checked?.form !== 'value' || place.path.at(-1) !== 'with') return
  const step = stepAt(known, file, place.path)
  const receiver = step ? usedBy(step) : readBehind(known, file)
  if (receiver && place.into) {
    const said = new Set<string>()
    for (const { field: names, path, isInText } of lostIn(checked.checked, place.into, [], place.path)) {
      const field = names.join('.')
      if (said.has(field)) continue
      said.add(field)
      add({ code: 'FILE_NOT_OPENED', file, path, ...sentences(receiver, field, isInText) })
    }
  }
  // code that only hands the number on says so in its output
  if ((step?.kind !== 'code' && step?.kind !== 'script') || holdsFile(typeOfData(step.output))) return
  const [first] = lostIn(checked.checked, undefined, [], place.path)
  if (!first) return
  add({
    code: 'FILE_NOT_OPENED', file, path: first.path,
    message: 'The code gets the number of a file here, and not what is in it. It cannot open the file.',
    fix: `Let an agent read the file in a step before, and give the code its answer ${HERE}. Or write "format: file" for a field of "output", when the code only hands the number on.`,
  })
}

function sentences({ part, id }: Receiver, field: string, isInText: boolean): { message: string; fix: string } {
  const who = `the ${part.slice(0, -1)} "${id}"`
  const declare = `"format: file" for "${field}" in the "input" of ${filePath(part, id)}`
  const gets = `The field "${field}" of ${who} gets the number of a file here, and not what is in it.`
  if (isInText) return {
    message: `${gets} Between other words nobody finds the file again.`,
    fix: `Write the reference alone into a field ${HERE}, without words around it, and ${declare}.`,
  }
  switch (part) {
    case 'agents': return { message: `${gets} The model never sees the text of the file.`, fix: `Write ${declare}. Then the agent reads the text of the file.` }
    case 'workflows': return { message: `${gets} No agent in it can read the file.`, fix: `Write ${declare}, and for the field of the agent that gets it there.` }
    case 'rules': return { message: `${gets} A rule cannot open it.`, fix: `Let an agent read the file in a step before, and give the rule its answer ${HERE}. Or write ${declare}, when the rule only looks whether there is a file.` }
    case 'reads':
    case 'actions': return { message: `${gets} The system that is called cannot open it.`, fix: `Write ${declare}. Then its call can send the file itself: over HTTP with "as: multipart", "as: file" or "${'$'}{input.${field}.base64}", and to ServiceNow, SharePoint or a server over SFTP with "put". Or let an agent read the file, and give its answer ${HERE}.` }
  }
}

function stepAt(known: Known, file: string, place: ProblemPath): Step | undefined {
  const { part, id } = partOfPath(file)!
  const workflow = part === 'workflows' && id !== undefined ? known.workflow(id) : undefined
  const at = pathText(place.slice(0, -1))
  return workflow && known.stepsOf(workflow).find(({ path }) => pathText(path) === at)?.step
}

/** The read with which an action looks at what it has done. */
function readBehind(known: Known, file: string): Receiver | null {
  const { part, id } = partOfPath(file)!
  const action = part === 'actions' && id !== undefined ? known.action(id) : undefined
  return action ? { part: 'reads', id: action.check.read } : null
}

/** Without `into` nobody says what the values are, as in front of code. */
function* lostIn(value: CheckedValue, into: DataSchema | undefined, field: readonly string[], path: ProblemPath): Generator<Lost> {
  switch (value.kind) {
    case 'fixed': return
    case 'object':
      for (const [name, inner] of value.fields) yield* lostIn(inner, into?.type === 'object' ? into.properties[name] : undefined, [...field, name], [...path, name])
      return
    case 'list':
      for (const [index, inner] of value.items.entries()) yield* lostIn(inner, into?.type === 'array' ? into.items : undefined, field, [...path, index])
      return
    case 'template': {
      const { parts } = value.template
      const [first] = parts
      if (parts.length === 1 && typeof first === 'object') for (const names of notSaid(first.type, into, field)) yield { field: names, path, isInText: false }
      else if (parts.some((part) => typeof part === 'object' && isFile(part.type))) yield { field, path, isInText: true }
    }
  }
}

/** The fields of a value that is handed on as a whole, which hold a file, and whose schema does not say it. */
function* notSaid(type: ExprType, into: DataSchema | undefined, field: readonly string[]): Generator<readonly string[]> {
  if (!holdsFile(type)) return
  if (type.kind === 'list') yield* notSaid(type.of, into?.type === 'array' ? into.items : undefined, field)
  else if (type.kind === 'object') for (const [name, inner] of Object.entries(type.fields)) yield* notSaid(inner.type, into?.type === 'object' ? into.properties[name] : undefined, [...field, name])
  else if (into?.type !== 'string' || into.format !== 'file') yield field
}

const isFile = (type: ExprType): boolean => type.kind === 'text' && type.isFile === true

/** The same type can stand in many places of another one, so each is looked at once. */
const holding = new WeakMap<ExprType, boolean>()
function holdsFile(type: ExprType): boolean {
  if (type.kind !== 'list' && type.kind !== 'object') return isFile(type)
  let holds = holding.get(type)
  if (holds === undefined) {
    holds = type.kind === 'list' ? holdsFile(type.of) : Object.values(type.fields).some((field) => holdsFile(field.type))
    holding.set(type, holds)
  }
  return holds
}
