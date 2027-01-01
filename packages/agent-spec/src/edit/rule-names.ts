/**
 * Who uses the fields and the rows of a rule: the steps that ask it, everything that reads their results, and its tests. When a field or a
 * row gets another name, they get it too, so that nothing breaks that was right before.
 *
 * The rule itself is not in here: its own cells and expressions change with its table (`../tables/columns.ts`).
 */
import { lookAt } from '../files/look.ts'
import type { PackageFiles } from '../files/read.ts'
import { isChangedByHand, signed } from '../make-tests/index.ts'
import { filePath, partOfPath } from '../schema/package.ts'
import type { PackageTest } from '../schema/tests.ts'
import type { Json } from '../schema/values.ts'
import type { StepPath } from '../schema/workflows.ts'
import { fieldsUsed, hasNewNames, type NewNames, withNewFields } from '../tables/index.ts'
import { fieldsNamed, givesItemsOf, withNamedFields } from './list-fields.ts'
import type { PlaceOfUse } from './problem.ts'
import { at, changeTexts, isFields, stepsIn, textOf, type Fields } from './raw.ts'
import { placeOf, writtenIn } from './references.ts'

/** What of a rule is looked for. `output` is a result of its rows, and `whole` the list or the number of rows that the rule gives. */
export interface PartOfRule {
  kind: 'input' | 'output' | 'row' | 'whole'
  /** The name of the field, or the id of the row. */
  name: string
}

/** The steps of a workflow that ask this rule. */
const stepsThatAsk = (workflow: Fields, rule: string) => stepsIn(workflow).filter(({ step }) => step.kind === 'rule' && step.rule === rule)

/** The list of objects that a rule gives. Its results are fields of the items then. */
function listOf(files: PackageFiles, rule: string): string | null {
  const value = lookAt(files, filePath('rules', rule))?.value
  if (!isFields(value) || !isFields(value.table) || !isFields(value.output) || !isFields(value.output.properties)) return null
  const [[name, list] = ['', null], ...others] = Object.entries(value.output.properties)
  return others.length === 0 && textOf(value.table.fits).startsWith('list') && isFields(list) && isFields(list.items) && list.items.type === 'object' ? name : null
}

/** The list whose items `\${item}` is at this place: that of the nearest step for each item, or of a result that gives fields to each item. */
function listAround(workflow: Fields, path: StepPath): string {
  for (let end = path.length - 1; end > 0; end--) {
    const [holder, field] = [at(workflow, path.slice(0, end)), path[end]]
    if (!isFields(holder)) continue
    if (holder.kind === 'each' && (field === 'steps' || field === 'output')) return textOf(holder.items)
    if (field === 'fields' && path[end - 2] === 'results') return textOf(holder.each)
  }
  return ''
}
/** Whether `\${item}` is an item of the list that one of these steps gives. */
const isOverList = (workflow: Fields, path: StepPath, asking: readonly Fields[], list: string): boolean => {
  const items = listAround(workflow, path)
  return asking.some(({ id }) => givesItemsOf(items, `\${steps.${textOf(id)}.output.${list}}`))
}

const SENTENCES = ['title', 'description'] as const
/** `The row "middle" decides.`, `the rows "a" and "b"`, `row middle`: the word is there each time, because an id such as "new" may be a value too. */
const NAMED_ROWS = /\brows?\s+"[a-z0-9-]+"(?:(?:,\s*(?:and\s+)?|\s+and\s+)"[a-z0-9-]+")*|\brow\s+[a-z0-9-]+/gi
const ID = /"[a-z0-9-]+"|[a-z0-9-]+$/g
/** The ids of the rows that a sentence names. */
const rowsIn = (text: string): string[] => [...text.matchAll(NAMED_ROWS)].flatMap(([said]) => (said.match(ID) ?? []).map((id) => id.replaceAll('"', '')))
const withNewRows = (text: string, names: ReadonlyMap<string, string>): string =>
  text.replaceAll(NAMED_ROWS, (said) => said.replaceAll(ID, (id) => id.replace(/[a-z0-9-]+/, (name) => names.get(name) ?? name)))

/** A file that nobody can read is left out. */
function* partsOf(files: PackageFiles, part: 'workflows' | 'tests'): Generator<[file: string, value: Fields]> {
  for (const file of files.keys()) {
    const value = partOfPath(file)?.part === part ? lookAt(files, file)?.value : undefined
    if (isFields(value)) yield [file, value]
  }
}

/** The workflows and the tests that have something to do with this rule. */
function* filesOf(files: PackageFiles, rule: string): Generator<{ file: string; part: 'workflows' | 'tests'; value: Fields }> {
  for (const [file, value] of partsOf(files, 'workflows')) if (stepsThatAsk(value, rule).length > 0) yield { file, part: 'workflows', value }
  for (const [file, value] of partsOf(files, 'tests')) if (value.rule === rule) yield { file, part: 'tests', value }
}

/** The tests of the workflows that give the list of a rule on, each with its references to it: `\${output.reasons}`. */
function* testsOfList(files: PackageFiles, rule: string, list: string | null): Generator<{ file: string; value: Fields; lists: string[] }> {
  if (list === null) return
  const given = new Map<unknown, string[]>()
  for (const [file, value] of partsOf(files, 'workflows')) {
    const asked = stepsThatAsk(value, rule).map(({ step }) => `\${steps.${textOf(step.id)}.output.${list}}`)
    const lists = Object.entries(isFields(value.output) ? value.output : {}).filter(([, text]) => asked.some((one) => givesItemsOf(textOf(text), one)))
    if (lists.length > 0) given.set(partOfPath(file)!.id, lists.map(([name]) => `\${output.${name}}`))
  }
  for (const [file, value] of given.size === 0 ? [] : partsOf(files, 'tests')) if (given.has(value.workflow)) yield { file, value, lists: given.get(value.workflow)! }
}

/** Every place outside of the rule that uses this field or this row. */
export function usesOfRule(files: PackageFiles, rule: string, { kind, name }: PartOfRule): PlaceOfUse[] {
  const list = listOf(files, rule)
  const isInList = kind === 'output' && list !== null
  /** Whether a text names it, of the output that stands at this place, such as `steps.decide.output`. */
  const names = (text: string, output: string): boolean => (isInList ? fieldsUsed(text, `${output}.${list}`).includes(name) || fieldsNamed(text, `\${${output}.${list}}`).includes(name) : fieldsUsed(text, output).includes(name))
  const uses = [...filesOf(files, rule)].flatMap(({ file, part, value }): PlaceOfUse[] => {
    const place = (path: StepPath): PlaceOfUse => ({ file, path, uses: name })
    if (part === 'tests') {
      if (kind === 'row') return SENTENCES.filter((field) => rowsIn(textOf(value[field])).includes(name)).map((field) => place([field]))
      const given = kind === 'input' && isFields(value.input) && Object.hasOwn(value.input, name) ? [place(['input', name])] : []
      const expected = expectationsOf(value).filter(({ text }) => (kind === 'input' ? fieldsUsed(text, 'input').includes(name) : names(text, 'output'))).map(({ path }) => place(path))
      return [...given, ...expected]
    }
    if (kind === 'row') return []
    const asking = stepsThatAsk(value, rule)
    if (kind === 'input') return asking.filter(({ step }) => isFields(step.with) && Object.hasOwn(step.with, name)).map(({ path }) => placeOf(file, value, [...path, 'with', name], name))
    const steps = asking.map(({ step }) => step)
    const isUsed = (path: StepPath, text: string): boolean =>
      steps.some(({ id }) => names(text, `steps.${textOf(id)}.output`)) || (isInList && fieldsUsed(text, 'item').includes(name) && isOverList(value, path, steps, list))
    return writtenIn(files, file, value).flatMap(({ path, text }) => (isUsed(path, text) ? [placeOf(file, value, path, name)] : []))
  })
  const ofList = [...testsOfList(files, rule, isInList ? list : null)].flatMap(({ file, value, lists }) =>
    expectationsOf(value).filter(({ text }) => lists.some((one) => fieldsNamed(text, one).includes(name))).map(({ path }) => ({ file, path, uses: name })))
  return [...uses, ...ofList]
}

/** Where a test says what it expects of the output: once for all, and for single variants of a table. */
const expecting = ({ expect, variants }: Fields): { path: StepPath; holder: Fields }[] => [
  ...(isFields(expect) ? [{ path: ['expect'], holder: expect }] : []),
  ...(isFields(variants) && isFields(variants.but) ? Object.entries(variants.but).flatMap(([id, holder]) => (isFields(holder) ? [{ path: ['variants', 'but', id], holder }] : [])) : []),
]
/** What a test expects of the output, each with its place. */
const expectationsOf = (test: Fields): { path: StepPath; text: string }[] =>
  expecting(test).flatMap(({ path, holder: { output } }) => (Array.isArray(output) ? output.flatMap((text, index) => (typeof text === 'string' ? [{ path: [...path, 'output', index], text }] : [])) : []))

/** Whether the program made this test and nobody has changed it since. */
const isAsMade = async (test: Fields): Promise<boolean> => isFields(test.made_from) && !(await isChangedByHand(test as unknown as PackageTest))
const signedAgain = async (test: Fields): Promise<Fields> => (await signed(test as unknown as PackageTest)) as unknown as Fields

/**
 * The files outside of the rule that say something else when its fields and rows have these names. A test that the program made stays a made
 * test: it is not taken for one that a person has changed.
 */
export async function withRuleNames(files: PackageFiles, rule: string, names: NewNames): Promise<Map<string, Fields>> {
  const next = new Map<string, Fields>()
  if (!hasNewNames(names)) return next
  const list = listOf(files, rule)
  const whole = new Map(names.whole && names.whole.was !== names.whole.name ? [[names.whole.was, names.whole.name]] : [])
  /** The names in a text about the output that stands at this place, such as `steps.decide.output`. */
  const about = (text: string, output: string): string =>
    withNewFields(list === null ? withNewFields(text, output, names.output) : withNamedFields(withNewFields(text, `${output}.${list}`, names.output), `\${${output}.${list}}`, names.output), output, whole)
  for (const { file, value, lists } of testsOfList(files, rule, names.output.size > 0 ? list : null)) {
    const [before, isMade] = [JSON.stringify(value), await isAsMade(value)]
    if (isFields(value.expect)) changeTexts(value.expect.output, (text) => lists.reduce((now, one) => withNamedFields(now, one, names.output), text))
    if (JSON.stringify(value) !== before) next.set(file, isMade ? await signedAgain(value) : value)
  }
  for (const { file, part, value } of filesOf(files, rule)) {
    const before = JSON.stringify(value)
    if (part === 'workflows') {
      // The places are looked for before anything is different, because they follow what the files say
      const asking = stepsThatAsk(value, rule)
      const steps = asking.map(({ step }) => step)
      const written = (names.output.size + whole.size > 0 ? writtenIn(files, file, value) : []).map((one) => ({ ...one, isItem: list !== null && isOverList(value, one.path, steps, list) }))
      for (const { path, text, isItem } of written) {
        const holder = at(value, path.slice(0, -1)) as Record<string | number, unknown>
        holder[path.at(-1)!] = steps.reduce((now, { id }) => about(now, `steps.${textOf(id)}.output`), isItem ? withNewFields(text, 'item', names.output) : text)
      }
      for (const { step } of asking) if (isFields(step.with)) step.with = withNewKeys(step.with, names.input)
      if (JSON.stringify(value) !== before) next.set(file, value)
      continue
    }
    const isMade = await isAsMade(value)
    if (isFields(value.input)) value.input = withNewKeys(value.input, names.input)
    for (const { holder } of expecting(value)) if (holder.output !== undefined) holder.output = changeTexts(holder.output, (text) => withNewFields(about(text, 'output'), 'input', names.input))
    for (const field of SENTENCES) if (typeof value[field] === 'string') value[field] = withNewRows(value[field], names.rows)
    if (JSON.stringify(value) === before) continue
    next.set(file, isMade ? await signedAgain(value) : value)
  }
  next.delete(filePath('rules', rule))
  return next
}

const withNewKeys = (fields: Fields, names: ReadonlyMap<string, string>): Fields => Object.fromEntries(Object.entries(fields).map(([name, value]) => [names.get(name) ?? name, value as Json]))
