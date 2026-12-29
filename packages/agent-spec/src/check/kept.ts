/** What a workflow keeps from one run for the next one (docs/agents/kept-values.md): whether a step and a test use it in a way that fits. */
import { closest } from '../expr/index.ts'
import { CASE_OF_TEST, checkData, filePath, itemsOfKept, looseData, REMEMBER_WAYS, type DataSchema, type KeptValue, type PackageTest, type ProblemPath, type RememberStep, type Step, type StepPath, type Workflow } from '../schema/index.ts'
import { HERE, type Add } from './finding.ts'
import type { Known } from './known.ts'

const isNumber = ({ schema }: KeptValue): boolean => schema?.type === 'integer' || (schema?.type === 'string' && schema.format === 'decimal')
const sayKept = ({ schema, entries }: KeptValue): string => (entries ? 'a long list' : schema!.type === 'array' ? 'a list' : 'one value')
const own = (kept: Workflow['kept'], name: string): KeptValue | undefined => (kept && Object.hasOwn(kept, name) ? kept[name] : undefined)

/** Why this step cannot do that with what is kept, and what to write in its place. Null: it can. */
function whyNot(step: RememberStep, kept: KeptValue): { way: string; message: string; fix: string } | null {
  const way = REMEMBER_WAYS.find((one) => step[one] !== undefined)
  if (!way) return null
  const said = `"${step.name}" is ${sayKept(kept)}`
  const wrong = (message: string, fix: string) => ({ way, message, fix })
  if (way === 'add' && !isNumber(kept)) return wrong(`${said}${itemsOfKept(kept) ? '' : ' that is no number'}, and "add" counts.`, itemsOfKept(kept) ? 'Write "put" to put something into a list.' : 'Write "set", or keep a whole number or an amount.')
  if (way === 'put' && !itemsOfKept(kept)) return wrong(`${said}, and "put" puts something into a list.`, 'Write "set" for a new value.')
  if (way === 'set' && kept.entries) return wrong(`${said}, and a list that keeps only digests is not written as a whole.`, 'Write "put" for each entry.')
  if (way !== 'look' && way !== 'forget') return null
  const isWhole = step[way] === true
  if (isWhole && kept.entries) return wrong(`${said}, and "${way}: true" does not say which entry.`, `Write the entry: ${way}: "\${item.number}".`)
  return isWhole || itemsOfKept(kept) ? null : wrong(`${said} and no list, so nothing is looked for in it.`, `Write "${way}: true".`)
}

export function checkKept(known: Known, add: Add): void {
  for (const workflow of Object.values(known.pkg.workflows)) checkWorkflow(known, workflow, add)
  for (const test of Object.values(known.pkg.tests)) {
    test.kept?.forEach((one, index) => checkInTest(known, test, one, ['kept', index], add))
    test.expect.kept?.forEach((one, index) => checkInTest(known, test, one, ['expect', 'kept', index], add))
  }
}

function checkWorkflow(known: Known, workflow: Workflow, add: Add): void {
  const file = filePath('workflows', workflow.id)
  const names = Object.keys(workflow.kept ?? {})
  const changed = new Set<string>()
  const steps = new Map(known.stepsOf(workflow).map(({ step }) => [step.id, step]))
  for (const { step, path } of known.stepsOf(workflow)) {
    if (step.kind !== 'remember') continue
    if (step.look === undefined && step.forget === undefined) changed.add(step.name)
    const kept = own(workflow.kept, step.name)
    if (!kept) {
      const near = closest(step.name, names)
      add({
        code: 'UNKNOWN_NAME', file, path: [...path, 'name'],
        message: `The workflow "${workflow.id}" keeps nothing with the name "${step.name}".${near ? ` Did you mean "${near}"?` : ''}`,
        fix: near ? `Write "${near}" ${HERE}.` : `Add "${step.name}" to "kept" in ${file}, with its shape and for how long it is kept${names.length > 0 ? ', or write the name of a value that is there' : ''}.`,
      })
      continue
    }
    const why = whyNot(step, kept)
    if (why) add({ code: 'KEPT_DOES_NOT_FIT', file, path: [...path, why.way], message: why.message, fix: `${why.fix} It stands ${HERE}.` })
    if (step.key !== undefined && kept.key === undefined) {
      add({ code: 'KEPT_DOES_NOT_FIT', file, path: [...path, 'key'], message: `All runs share one value of "${step.name}", and this step names a key.`, fix: `Take "key" out ${HERE}, or add "key" to "${step.name}" under "kept": then each key has a value of its own.` })
    }
    checkWrittenOver(steps, step, path, file, add)
  }
  for (const name of names) {
    if (changed.has(name)) continue
    add({ code: 'KEPT_NEVER_CHANGED', file, path: ['kept', name], message: `No step of the workflow "${workflow.id}" changes "${name}", so it stays what it is before the first run.`, fix: `Add a step of the kind "remember" with "name: ${name}", or take "${name}" out of "kept".` })
  }
}

/** The steps that a value takes something from. */
const stepsIn = (value: unknown): string[] => [...(JSON.stringify(value) ?? '').matchAll(/\$\{steps\.([a-z0-9][a-z0-9-]*)(?=[.}])/g)].map((match) => match[1]!)

/** Whether a value is made of what is kept under this name: at once, or through steps that only calculate or look it up. */
function restsOn(name: string, value: unknown, steps: ReadonlyMap<string, Step>, seen = new Set<string>()): boolean {
  if (new RegExp(`\\$\\{kept\\.${name}(?=[.}])`).test(JSON.stringify(value) ?? '')) return true
  return stepsIn(value).some((id) => {
    const step = steps.get(id)
    if (!step || seen.has(id)) return false
    seen.add(id)
    if (step.kind === 'remember') return step.name === name && step.look !== undefined
    return step.kind === 'data' && restsOn(name, step.results, steps, seen)
  })
}

/** A new value that is made of the old one: what another run has kept in between would be gone without a word. */
function checkWrittenOver(steps: ReadonlyMap<string, Step>, { id, name, set, only_if }: RememberStep, path: StepPath, file: string, add: Add): void {
  if (set === undefined || only_if !== undefined || !restsOn(name, set, steps)) return
  add({
    code: 'KEPT_WRITTEN_OVER', file, path: [...path, 'set'],
    message: `The step "${id}" makes the new value of "${name}" from the old one. What another run has kept in between is lost.`,
    fix: `Add "only_if" ${HERE}, with the old value as this run has seen it: then the step fails when another run was faster. To count, write "add", and to put something into a list, "put".`,
  })
}

type InTest = NonNullable<PackageTest['kept']>[number] | NonNullable<PackageTest['expect']['kept']>[number]

function checkInTest(known: Known, test: PackageTest, one: InTest, path: ProblemPath, add: Add): void {
  const file = filePath('tests', test.id)
  const id = one.workflow ?? test.workflow
  if (id === undefined) {
    add({ code: 'KEPT_DOES_NOT_FIT', file, path, message: 'Only a workflow keeps something, and this test tests a part alone.', fix: `Take it out ${HERE}, or test a workflow.` })
    return
  }
  // that there is no such workflow is said where it is named
  const workflow = known.workflow(id)
  if (!workflow) return
  const kept = own(workflow.kept, one.name)
  const names = Object.keys(workflow.kept ?? {})
  if (!kept) {
    const near = closest(one.name, names)
    add({
      code: 'UNKNOWN_NAME', file, path: [...path, 'name'],
      message: `The workflow "${id}" keeps nothing with the name "${one.name}".${near ? ` Did you mean "${near}"?` : ''}`,
      fix: near ? `Write "${near}" ${HERE}.` : `Write a name that stands under "kept" in ${filePath('workflows', id)}, or take this out.`,
    })
    return
  }
  const wrong = (at: ProblemPath, message: string, fix: string) => add({ code: 'KEPT_DOES_NOT_FIT', file, path: [...path, ...at], message, fix })
  if ((one.key !== undefined) !== (kept.key !== undefined)) {
    wrong(kept.key === undefined ? ['key'] : [], kept.key === undefined ? `All runs share one value of "${one.name}", and the test names a key.` : `Each key has a value of "${one.name}" of its own, and the test does not say which key.`, kept.key === undefined ? `Take "key" out ${HERE}.` : `Add "key" ${HERE}, with the value of ${kept.key} in this test.`)
  }
  if (one.key?.includes('${') && one.key !== CASE_OF_TEST) wrong(['key'], `A test writes a key as it is. Only "${CASE_OF_TEST}" can stand for one, the case that this test has made.`, `Write the value of ${kept.key} in this test ${HERE}.`)
  else if (one.key === CASE_OF_TEST && path[0] === 'kept') wrong(['key'], 'Before a test begins, there is no case that could have kept something.', `Take this out ${HERE}, or write the key of another case.`)
  const { is } = one
  const lists = ['has', 'has_not'].flatMap((name) => { const entries = (one as Record<string, unknown>)[name]; return entries === undefined ? [] : [[name, entries as unknown[]] as const] })
  const item = itemsOfKept(kept)
  if (is !== undefined && kept.entries) return wrong(['is'], `"${one.name}" is a long list that keeps only digests, so nobody can say what stands in it as a whole.`, `Write "has" with the entries ${HERE}.`)
  if (lists.length > 0 && !item) return wrong([lists[0]![0]], `"${one.name}" is one value and no list.`, `Write "is" with the value ${HERE}.`)
  const fits = (at: ProblemPath, schema: DataSchema, value: unknown) => {
    const [problem] = checkData(schema, value)
    if (problem) wrong([...at, ...problem.path], `This is not what "${one.name}" keeps. ${problem.message}`, `Write a value of the shape that "${one.name}" has under "kept" in ${filePath('workflows', id)}.`)
  }
  // null: nothing is kept
  if (is !== undefined && is !== null) fits(['is'], kept.schema!, is)
  for (const [name, entries] of lists) entries.forEach((entry, index) => fits([name, index], looseData(item!), entry))
}
