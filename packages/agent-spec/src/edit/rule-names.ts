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

/** Whether this place stands in a loop over the list that one of these steps gives, and in no loop inside of it: `\${item}` is an item of the list there. */
function isOverList(workflow: Fields, path: StepPath, asking: readonly Fields[], list: string): boolean {
  for (let end = path.length; end > 0; end--) {
    const step = path[end] === 'steps' ? at(workflow, path.slice(0, end)) : undefined
    if (isFields(step) && step.kind === 'each') return asking.some(({ id }) => textOf(step.items).replaceAll(/\s/g, '') === `\${steps.${textOf(id)}.output.${list}}`)
  }
  return false
}

const SENTENCES = ['title', 'description'] as const
/** `The row "middle" decides.`, `the rows "a" and "b"`, `row middle`: the word is there each time, because an id such as "new" may be a value too. */
const NAMED_ROWS = /\brows?\s+"[a-z0-9-]+"(?:(?:,\s*(?:and\s+)?|\s+and\s+)"[a-z0-9-]+")*|\brow\s+[a-z0-9-]+/gi
const ID = /"[a-z0-9-]+"|[a-z0-9-]+$/g
/** The ids of the rows that a sentence names. */
const rowsIn = (text: string): string[] => [...text.matchAll(NAMED_ROWS)].flatMap(([said]) => (said.match(ID) ?? []).map((id) => id.replaceAll('"', '')))
const withNewRows = (text: string, names: ReadonlyMap<string, string>): string =>
  text.replaceAll(NAMED_ROWS, (said) => said.replaceAll(ID, (id) => id.replace(/[a-z0-9-]+/, (name) => names.get(name) ?? name)))

/** The workflows and the tests that have something to do with this rule. A file that nobody can read is left out. */
function* filesOf(files: PackageFiles, rule: string): Generator<{ file: string; part: 'workflows' | 'tests'; value: Fields }> {
  for (const file of files.keys()) {
    const part = partOfPath(file)?.part
    if (part !== 'workflows' && part !== 'tests') continue
    const value = lookAt(files, file)?.value
    if (!isFields(value) || (part === 'tests' ? value.rule !== rule : stepsThatAsk(value, rule).length === 0)) continue
    yield { file, part, value }
  }
}

/** Every place outside of the rule that uses this field or this row. */
export function usesOfRule(files: PackageFiles, rule: string, { kind, name }: PartOfRule): PlaceOfUse[] {
  const list = listOf(files, rule)
  const inside = kind === 'output' && list !== null ? `.${list}` : ''
  return [...filesOf(files, rule)].flatMap(({ file, part, value }): PlaceOfUse[] => {
    const place = (path: StepPath): PlaceOfUse => ({ file, path, uses: name })
    if (part === 'tests') {
      if (kind === 'row') return SENTENCES.filter((field) => rowsIn(textOf(value[field])).includes(name)).map((field) => place([field]))
      const given = kind === 'input' && isFields(value.input) && Object.hasOwn(value.input, name) ? [place(['input', name])] : []
      const expected = expectationsOf(value).filter(({ text }) => fieldsUsed(text, kind === 'input' ? 'input' : `output${inside}`).includes(name)).map(({ path }) => place(path))
      return [...given, ...expected]
    }
    if (kind === 'row') return []
    const asking = stepsThatAsk(value, rule)
    if (kind === 'input') return asking.filter(({ step }) => isFields(step.with) && Object.hasOwn(step.with, name)).map(({ path }) => placeOf(file, value, [...path, 'with', name], name))
    const steps = asking.map(({ step }) => step)
    const isUsed = (path: StepPath, text: string): boolean =>
      steps.some(({ id }) => fieldsUsed(text, `steps.${textOf(id)}.output${inside}`).includes(name)) || (list !== null && kind === 'output' && fieldsUsed(text, 'item').includes(name) && isOverList(value, path, steps, list))
    return writtenIn(files, file, value).flatMap(({ path, text }) => (isUsed(path, text) ? [placeOf(file, value, path, name)] : []))
  })
}

/** What a test expects of the output, each with its place. */
const expectationsOf = ({ expect }: Fields): { path: StepPath; text: string }[] =>
  isFields(expect) && Array.isArray(expect.output) ? expect.output.flatMap((text, index) => (typeof text === 'string' ? [{ path: ['expect', 'output', index], text }] : [])) : []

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
  const about = (text: string, output: string): string => (list === null ? withNewFields(text, output, names.output) : withNewFields(withNewFields(text, `${output}.${list}`, names.output), output, whole))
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
    const isMade = isFields(value.made_from) && !(await isChangedByHand(value as unknown as PackageTest))
    if (isFields(value.input)) value.input = withNewKeys(value.input, names.input)
    if (isFields(value.expect) && value.expect.output !== undefined) {
      value.expect.output = changeTexts(value.expect.output, (text) => withNewFields(about(text, 'output'), 'input', names.input))
    }
    for (const field of SENTENCES) if (typeof value[field] === 'string') value[field] = withNewRows(value[field], names.rows)
    if (JSON.stringify(value) === before) continue
    next.set(file, isMade ? ((await signed(value as unknown as PackageTest)) as unknown as Fields) : value)
  }
  next.delete(filePath('rules', rule))
  return next
}

const withNewKeys = (fields: Fields, names: ReadonlyMap<string, string>): Fields => Object.fromEntries(Object.entries(fields).map(([name, value]) => [names.get(name) ?? name, value as Json]))
