/**
 * Changing a package by small commands (STU-5): what a person does on the canvas, and what a program does for them. A command is a value,
 * so it can be kept, sent and tested without a page.
 *
 *   const done = edit(files, { do: 'moveStep', workflow: 'refund', step: 'invoice', where: { before: 'read-letter' } })
 *   if (!done.ok) show(done.problem.message)         // "Read the letter" uses the result of …
 *   else save(done.change)                           // the texts of the changed files, before and after
 *   undo(now, done.change)                           // also when somebody else has changed the package meanwhile
 *
 * A package may be half-written: a command changes its place and nothing else, with the writer of PKG-2, and every comment and every field
 * that this version does not know stays. Whether the package is right is said by the check (`../check`).
 */
import { bytesOfWords } from '../files/bytes.ts'
import { same } from '../files/edit.ts'
import { lookAt } from '../files/look.ts'
import { unreadableBecause } from '../files/one-file.ts'
import type { PackageFiles } from '../files/read.ts'
import { writeFile } from '../files/write.ts'
import { filePath, partOfPath, type PartName } from '../schema/package.ts'
import type { Json } from '../schema/values.ts'
import type { StepKind } from '../schema/step-kinds.ts'
import type { StepPath } from '../schema/workflows.ts'
import type { NewNames } from '../tables/index.ts'
import { allow, type Who } from './allow.ts'
import { bring, type Clip, type Pasted } from './clip.ts'
import { setField } from './fields.ts'
import { wholeText, type Change } from './history.ts'
import { EditError, type EditProblem } from './problem.ts'
import { isFields, type Fields, type StepAt } from './raw.ts'
import { alreadyTooEarly } from './references.ts'
import { withRuleNames } from './rule-names.ts'
import { addStep, copyStep, find, moveStep, putCopy, removeStep, renameStep, type Where } from './steps.ts'
import { addThing, isWhole, removeThing, renameThing, type NewValues } from './things.ts'

export { rightOf, type Right, type Who } from './allow.ts'
export { CLIP_FORMAT, clipOf, readClip, stepsInClip, type Clip, type Pasted } from './clip.ts'
export { redo, turned, undo, type Change, type Undone } from './history.ts'
export type { EditCode, EditProblem, PlaceOfUse } from './problem.ts'
export type { StepAt } from './raw.ts'
export { usesOfRule, type PartOfRule } from './rule-names.ts'
export { usesOfThing } from './things.ts'
export { fieldNameFrom, idFrom, type ListAt, type Where } from './steps.ts'

export interface NewStep {
  /** Without it, the step gets one from its title. */
  id?: string
  title: string
  kind: StepKind
  [field: string]: Json | undefined
}

export type Command =
  | { do: 'addStep'; workflow: string; where: Where; step: NewStep }
  | { do: 'moveStep'; workflow: string; step: StepAt; where: Where }
  /** Right after the step, or where it is said. */
  | { do: 'copyStep'; workflow: string; step: StepAt; where?: Where }
  /** A step from another project (`clipOf`). */
  | { do: 'pasteStep'; workflow: string; where: Where; clip: Clip }
  | { do: 'removeStep'; workflow: string; step: StepAt; anyway?: boolean }
  | { do: 'renameStep'; workflow: string; step: StepAt; to: string }
  /**
   * One field: of a step, with its path in the step, or of a file. Without a value it is taken away. The id of a step or of a file changes
   * wherever it is used. The path [] is the whole file, for a policy.
   */
  | { do: 'setField'; file: string; step?: StepAt; path: StepPath; value?: Json }
  /** A new file, or a new entry of the connections or the models. */
  | { do: 'addThing'; part: PartName; id: string; value: Json }
  | { do: 'renameThing'; part: PartName; id: string; to: string }
  | { do: 'removeThing'; part: PartName; id: string; anyway?: boolean }
  /** A policy for one action or read of an agent or a workflow, where no policy is about it yet (`rightOf`). */
  | { do: 'allow'; who: Who; id: string }

export type Edited =
  | {
      ok: true
      files: PackageFiles
      /** Empty when everything was like this before. */
      change: Change
      /** Where the step of the command stands now. */
      step?: StepPath
      /** For `pasteStep`. */
      pasted?: Pasted
    }
  | { ok: false; problem: EditProblem }

/** Does one command. The files that were given stay as they are, and a refused command changes nothing. */
export function edit(files: PackageFiles, command: Command): Edited {
  try {
    const { values, ...more } = valuesAfter(files, command)
    return { ok: true, ...written(files, values), ...more }
  } catch (caught) {
    if (caught instanceof EditError) return { ok: false, problem: caught.problem }
    throw caught
  }
}

/**
 * What `moveStep` says for each place of a step, or null where it can stand: for a page that shows the places while a person holds the step.
 * It reads the workflow once and writes nothing, so it says nothing about a file that can only be changed by hand.
 */
export function tryMoves(files: PackageFiles, workflow: string, step: StepAt): (where: Where) => EditProblem | null {
  const file = filePath('workflows', workflow)
  const problemOf = <Result>(work: () => Result): { problem: EditProblem } | { result: Result } => {
    try {
      return { result: work() }
    } catch (caught) {
      if (caught instanceof EditError) return { problem: caught.problem }
      throw caught
    }
  }
  const read = problemOf(() => open(files, file))
  if ('problem' in read) return () => read.problem
  const before = alreadyTooEarly(files, file, read.result)
  return (where) => {
    const moved = problemOf(() => moveStep(structuredClone(read.result), step, where, { files, file, id: workflow }, before))
    return 'problem' in moved ? moved.problem : null
  }
}

interface After {
  values: NewValues
  step?: StepPath
  pasted?: Pasted
}

/** What a file says, to be changed: each reading gives a value of its own. */
function open(files: PackageFiles, file: string): Fields {
  const bytes = files.get(file)
  if (!bytes) throw new EditError('not_there', `This package has no file "${file}" any more.`)
  const [wrong] = unreadableBecause(file, bytes)
  const value = wrong ? undefined : lookAt(files, file)?.value
  if (!wrong && (value === null || value === undefined)) return {}
  if (!isFields(value)) throw new EditError('unreadable', `"${file}" has a mistake that has to be repaired first. It is not written over. ${wrong?.message ?? ''}`.trimEnd())
  return value
}

function valuesAfter(files: PackageFiles, command: Command): After {
  switch (command.do) {
    case 'addThing': return { values: addThing(files, command.part, command.id, structuredClone(command.value)) }
    case 'renameThing': return { values: renameThing(files, command.part, command.id, command.to) }
    case 'removeThing': return { values: removeThing(files, command.part, command.id, command.anyway === true) }
    case 'setField': return fieldSet(files, command)
    case 'allow': return { values: allow(files, command.who, command.id) }
    default: return stepsChanged(files, command)
  }
}

function stepsChanged(files: PackageFiles, command: Extract<Command, { workflow: string }>): After {
  const file = filePath('workflows', command.workflow)
  const value = open(files, file)
  const values: NewValues = new Map([[file, value]])
  const around = { files, file, id: command.workflow }
  switch (command.do) {
    case 'addStep': return { values, step: addStep(value, structuredClone(command.step), command.where) }
    case 'moveStep': return { values, step: moveStep(value, command.step, command.where, around) }
    case 'copyStep': return { values, step: copyStep(value, command.step, command.where) }
    case 'pasteStep': {
      const { values: brought, pasted } = bring(files, command.clip)
      const step = putCopy(value, structuredClone(command.clip.step) as Fields, command.where)
      return { values: new Map([...values, ...brought]), step, pasted }
    }
    case 'removeStep':
      removeStep(value, command.step, command.anyway === true, around)
      return { values }
    case 'renameStep': {
      const { others } = renameStep(value, command.step, command.to, around)
      return { values: new Map([...values, ...others]), step: find(value, command.to).path }
    }
  }
}

function fieldSet(files: PackageFiles, { file, step, path, value }: Extract<Command, { do: 'setField' }>): After {
  const place = partOfPath(file)
  if (!place) throw new EditError('not_there', `A package has no file "${file}".`)
  const { part, id } = place
  const next = value === undefined ? undefined : structuredClone(value)
  const [first] = path
  if (path.length === 0) {
    // The connections, the models and the head are there once, so the first one that is written makes the file
    if (!files.has(file) && id !== undefined) throw new EditError('not_there', `This package has no file "${file}" any more.`)
    return { values: new Map([[file, next ?? (isWhole(part) ? '' : {})]]) }
  }
  if (step !== undefined) {
    const workflow = open(files, file)
    const found = find(workflow, step)
    if (path.length === 1 && first === 'id' && typeof next === 'string') return stepsChanged(files, { do: 'renameStep', workflow: id!, step, to: next })
    setField(part, workflow, [...found.path, ...path], next)
    return { values: new Map([[file, workflow]]), step: found.path }
  }
  if (path.length === 1 && id !== undefined && first === (part === 'skills' ? 'name' : 'id') && typeof next === 'string' && next !== id) return { values: renameThing(files, part, id, next) }
  const whole = files.has(file) || id !== undefined ? open(files, file) : {}
  setField(part, whole, path, next)
  return { values: new Map([[file, whole]]) }
}

/** The text below the head of a skill is always there, and may be empty. A new text ends with a line break, as a file does. */
const withBody = (value: Fields, before: unknown): Fields => {
  const { body = '' } = value
  const isNew = !isFields(before) || before.body !== body
  return { ...value, body: isNew && typeof body === 'string' && body !== '' && !body.endsWith('\n') ? `${body}\n` : body }
}

/** Writes what is different, each file with the smallest change. */
/** The new names of the fields and the rows of a rule, in the workflows and the tests that name them. The rule itself is written with its table. */
export async function renameInRule(files: PackageFiles, rule: string, names: NewNames): Promise<Change> {
  return written(files, await withRuleNames(files, rule, names)).change
}

function written(files: PackageFiles, values: NewValues): { files: PackageFiles; change: Change } {
  const next = new Map(files)
  const change = new Map<string, { before: string | null; after: string | null }>()
  // A thing with a new id is a new file that keeps the comments of the old one
  const gone = [...values].filter(([, value]) => value === null).map(([path]) => path)
  for (const [path, said] of values) {
    const value = isFields(said) && path.endsWith('.md') ? withBody(said, files.has(path) ? lookAt(files, path)?.value : undefined) : said
    if (value === null) {
      if (!next.delete(path)) continue
      change.set(path, { before: wholeText(files, path), after: null })
      continue
    }
    const { part, id = '' } = partOfPath(path)!
    const source = files.has(path) ? path : gone.find((other) => partOfPath(other)?.part === part)
    const before = files.has(path) ? wholeText(files, path) : null
    if (before !== null && same(lookAt(files, path)?.value, value)) continue
    const after = textOf(part, id, value, source === undefined ? undefined : wholeText(files, source)!)
    if (after === before) continue
    next.set(path, bytesOfWords(after))
    change.set(path, { before, after })
  }
  return { files: next, change }
}

function textOf(part: PartName, id: string, value: unknown, before: string | undefined): string {
  let result: ReturnType<typeof writeFile>
  try {
    result = writeFile(part, id, value, before, { draft: true })
  } catch {
    throw new EditError('by_hand', `"${filePath(part, id)}" is written in a way that cannot be changed here without changing more. Change it as text.`)
  }
  if (!result.ok) throw new EditError('too_large', result.problems[0]!.message)
  return result.text
}
