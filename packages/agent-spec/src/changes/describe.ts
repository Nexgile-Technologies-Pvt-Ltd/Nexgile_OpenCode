import { isNoText, sizeOfWords } from '../files/bytes.ts'
import { sameBytes } from '../files/memory.ts'
import type { OpenPackage } from '../files/read.ts'
import { PACKAGE_PARTS, PART_NAMES, filePath, partOfPath, type PartName } from '../schema/package.ts'
import { isProgram } from '../schema/skill-files.ts'
import type { Json } from '../schema/values.ts'
import { isScriptLanguage } from '../schema/script-words.ts'
import { isOfficeKind, kindOfTemplate } from '../schema/written-files.ts'
import { compareFields, note, Sink, type At } from './compare.ts'
import { comparePolicies, riskOfPolicy } from './policies.ts'
import { withNewNames } from './references.ts'
import { flip, type Around, type RiskRule } from './risk.ts'
import { compareSteps, decidingParts, renamedSteps, startedBy, weightOfWorkflow, withStepIds, type StepIds } from './steps.ts'
import { FILES, type JsonObject, type Shape } from './table.ts'
import type { Change, PackageChanges, Risk } from './types.ts'
import { canonical, pairBy } from './values.ts'

/** One version of a package, as `readPackage` gives it. */
export type Version = Pick<OpenPackage, 'model' | 'files' | 'broken'>
interface File {
  part: Exclude<PartName, 'notes'>
  id?: string
  value: Json
}
type Files = Map<string, File>

const EMPTY: Version = { model: { agents: {}, workflows: {}, objects: {}, links: {}, things: {}, words: {}, matches: {}, reads: {}, rules: {}, actions: {}, numbers: {}, examples: {}, policies: {}, python: {}, javascript: {}, skills: {}, skillFiles: {}, templates: {}, tables: {}, documents: {}, facts: {}, tests: {}, judges: {}, personas: {}, wishes: {}, notes: {} }, files: new Map(), broken: new Set() }
const NOTHING: Around = { weight: 'none', feeds: false, matters: false, wide: false }
/**
 * The Runtime knows by these ids what was done: the key and the limits of an action, the limits of an agent, the cases of a workflow, and the
 * stops of all three. With another id all of it begins anew, and neither side of the comparison allows more than the other one.
 */
const COUNTED_BY_ID: ReadonlySet<PartName> = new Set(['actions', 'agents', 'workflows'])

/**
 * What a package means now that it did not mean before. Null is a package that is not there: before the first version, or after the last.
 *
 * Things are found by their id, never by their place. A thing with another id that says the same is `renamed`, and every place that names
 * it by its new id is no change of its own.
 */
export function describeChanges(before: Version | null, after: Version | null): PackageChanges {
  const [was, is] = [before ?? EMPTY, after ?? EMPTY]
  const unreadable = [...new Set([...was.broken, ...is.broken])]
    .filter((file) => partOfPath(file)?.part !== 'notes')
    .filter((file) => !isSame(was.files.get(file), is.files.get(file)))
    .sort()
    .map((file) => ({ file, before: was.broken.has(file), after: is.broken.has(file) }))
  const hidden = new Set(unreadable.map(({ file }) => file))
  const [old, now] = [filesOf(was, hidden), filesOf(is, hidden)]

  const out = new Sink()
  const { renamed, stepIds } = findRenames(old, now, is.model.workflows)
  const oldPath = new Map([...renamed].map(([from, to]) => [to, from]))
  const newId = (part: PartName, id: string) => {
    const to = renamed.get(filePath(part, id))
    return to === undefined ? undefined : now.get(to)!.id
  }

  /** The workflows that another one starts. It gets their output. */
  const started = new Set([was, is].flatMap(({ model }) => Object.values(model.workflows).flatMap(startedBy)))
  const deciding = new Set([was, is].flatMap(({ model }) => [...decidingParts(model, started)]))
  for (const [path, file] of old) if (!now.has(path) && !renamed.has(path)) whole(out, 'removed', path, file, was)
  for (const [path, file] of now) {
    const from = oldPath.get(path) ?? path
    const earlier = old.get(from)
    if (!earlier) {
      whole(out, 'added', path, file, is)
      continue
    }
    // read once for both sides (`PackageMemory`), and nothing in it has another name now
    if (earlier.value === file.value && renamed.size === 0 && stepIds.size === 0) continue
    const { part, id, value } = file
    const at: At = { file: path, part, ...(id !== undefined && { id }), ...titleOf(file), inside: [], before: [], after: [], around: { ...NOTHING, matters: deciding.has(`${part}/${id}`) || deciding.has(`${part}/${earlier.id}`) } }
    if (part === 'policies') {
      if (from !== path) note(out, at, 'policy', 'renamed', 'neutral', earlier.id, id)
      comparePolicies(out, at, earlier.value as string, value as string)
      continue
    }
    // a program is one text, and whatever is different in it has to be read
    if (isScriptLanguage(part)) {
      if (from !== path) note(out, at, 'script', 'renamed', 'neutral', earlier.id, id)
      if (earlier.value !== value) note(out, at, 'script', 'changed', 'unclear', earlier.value, value)
      continue
    }
    if (part === 'skillFiles') {
      if (from !== path) note(out, at, 'skill_file', 'renamed', 'neutral', earlier.id, id)
      if (earlier.value !== value) note(out, at, 'skill_file', 'changed', riskOfSkillFile(id!), sayingOf(earlier.value), sayingOf(value))
      continue
    }
    if (part === 'templates') {
      if (from !== path) note(out, at, 'template', 'renamed', 'neutral', earlier.id, id)
      if (earlier.value !== value) note(out, at, 'template', 'changed', 'unclear', templateOf(earlier.id!, earlier.value), templateOf(id!, value))
      continue
    }
    if (part === 'tables') {
      if (from !== path) note(out, at, 'table_file', 'renamed', 'neutral', earlier.id, id)
      if (earlier.value !== value) note(out, at, 'table_file', 'changed', 'unclear', ...rowsOnlyIn(earlier.value as string, value as string))
      continue
    }
    const { shape } = FILES[part]
    if (from !== path) note(out, at, shape.name, 'renamed', COUNTED_BY_ID.has(part) ? 'unclear' : 'neutral', earlier.id, id)
    let then = renamed.size === 0 ? earlier.value : withNewNames(part, earlier.value, newId, value)
    if (part === 'tests') then = withStepIds(then as never, stepIds, is.model.workflows, value as never) as unknown as Json
    if (part === 'workflows') {
      const names = renamedSteps(then as never, value as never)
      const agents = [was.model.agents, is.model.agents]
      const isUsed = started.has(id!)
      compareSteps(out, at, names, value as never, agents, isUsed)
      then = names.workflow as unknown as Json
      const matters = [then, value].some((side) => weightOfWorkflow(side as never, agents) !== 'none')
      at.around = { ...NOTHING, feeds: isUsed, matters }
    }
    compareFields(out, at, shape, then as JsonObject, value as JsonObject)
  }

  const form = [...now].filter(([path]) => !out.files.has(path) && old.has(path) && !isSame(was.files.get(path), is.files.get(path))).map(([path]) => path).sort()
  return { changes: inOrder(out.changes), total: out.total, form, unreadable }
}

/** A program has to be read, as the one of a step. Any other file only tells an agent something, as the text of the skill does. */
const riskOfSkillFile = (id: string): Risk => (isProgram(id) ? 'unclear' : 'neutral')
/** What a page shows of a file: its text, or how large it is when it is none. */
const sayingOf = (value: Json): Json => (isNoText(value as string) ? sizeOf(value) : value)
/** Of a template of Word, Excel or PowerPoint, a page never shows more than how large it is. One of HTML or XML is a text, and whoever approves it reads the scripts in it. */
const templateOf = (id: string, value: Json): Json => (isOfficeKind(kindOfTemplate(id) ?? '') ? sizeOf(value) : sayingOf(value))
const sizeOf = (value: Json): Json => ({ bytes: sizeOfWords(value as string) })

/** So many different lines of a table are shown of each side. */
const MOST_LINES = 20
/** How many rows each side has, and the first lines that only this side has. Who approves a table reads what is new in it, and not 200,000 rows. */
function rowsOnlyIn(before: string, after: string): [Json, Json] {
  const [was, is] = [before, after].map((text) => text.split('\n').filter((line) => line !== '')) as [string[], string[]]
  const side = (own: readonly string[], other: readonly string[]): Json => {
    const left = new Map<string, number>()
    for (const line of other) left.set(line, (left.get(line) ?? 0) + 1)
    const only = own.filter((line) => { const count = left.get(line) ?? 0; if (count > 0) left.set(line, count - 1); return count === 0 })
    return { rows: rowsIn(own), different: only.length, lines: only.slice(0, MOST_LINES).map((line) => (line.length <= 200 ? line : `${line.slice(0, 199).toWellFormed()}…`)) }
  }
  return [side(was, is), side(is, was)]
}
const rowsIn = (lines: readonly string[]): number => Math.max(0, lines.length - 1)
const sizeOfTable = (value: Json): Json => ({ rows: rowsIn((value as string).split('\n').filter((line) => line !== '')) })

/** A file that is only on one side. */
function whole(out: Sink, kind: 'added' | 'removed', path: string, { part, id, value }: File, { model }: Version): void {
  const at: At = { file: path, part, ...(id !== undefined && { id }), ...titleOf({ value }), inside: [], before: [], after: [], around: NOTHING }
  const [before, after] = kind === 'added' ? [undefined, value] : [value, undefined]
  if (part === 'policies') {
    const risk = riskOfPolicy(value as string)
    return note(out, at, 'policy', kind, kind === 'added' ? risk : flip(risk), before, after)
  }
  if (isScriptLanguage(part)) return note(out, at, 'script', kind, 'unclear', before, after)
  if (part === 'skillFiles') return note(out, at, 'skill_file', kind, riskOfSkillFile(id!), before && sayingOf(before), after && sayingOf(after))
  if (part === 'templates') return note(out, at, 'template', kind, 'neutral', before && templateOf(id!, before), after && templateOf(id!, after))
  // what agents answer out of it stands in its business object, which is there or gone too
  if (part === 'tables') return note(out, at, 'table_file', kind, 'neutral', before && sizeOfTable(before), after && sizeOfTable(after))
  const { shape, one } = FILES[part] as { shape: Shape; one: RiskRule }
  if (part === 'connections' || part === 'models') {
    // what counts is each connection, not the file around them
    const nothing: JsonObject = { [part]: {} }
    return compareFields(out, at, shape, (before ?? nothing) as JsonObject, (after ?? nothing) as JsonObject)
  }
  const around = part === 'workflows' ? { ...NOTHING, weight: weightOfWorkflow(value as never, [model.agents]) } : NOTHING
  note(out, at, shape.name, kind, one(before, after, around), before, after)
}

/** The files and the steps that only have another id. A file that names another renamed one is found in the next round. */
function findRenames(old: Files, now: Files, workflows: Version['model']['workflows']): { renamed: Map<string, string>; stepIds: StepIds } {
  const renamed = new Map<string, string>()
  const stepIds: StepIds = new Map()
  const newId = (part: PartName, id: string) => {
    const to = renamed.get(filePath(part, id))
    return to === undefined ? undefined : now.get(to)!.id
  }
  const taken = new Set<string>()
  const says = ({ part, value }: File, isOld: boolean): string => {
    if (typeof value === 'string') return `${part} ${value}`
    let then = isOld ? withNewNames(part, value, newId) : value
    if (isOld && part === 'tests') then = withStepIds(then as never, stepIds, workflows) as unknown as Json
    // who approved it says nothing about what it is: a digest covers the id too
    const { id: _id, name: _name, approved: _approved, ...rest } = then as JsonObject
    return `${part} ${canonical(rest)}`
  }
  const rounds = () => {
    for (;;) {
      const removed = [...old].filter(([path, { id }]) => id !== undefined && !now.has(path) && !renamed.has(path))
      const added = [...now].filter(([path, { id }]) => id !== undefined && !old.has(path) && !taken.has(path))
      if (removed.length === 0 || added.length === 0) return
      const sides = (list: [string, File][], isOld: boolean) => list.map(([path, file]) => ({ path, says: says(file, isOld) }))
      const { pairs } = pairBy(sides(removed, true), sides(added, false), (side) => side.says)
      if (pairs.length === 0) return
      for (const [from, to] of pairs) {
        renamed.set(from.path, to.path)
        taken.add(to.path)
      }
    }
  }
  rounds()
  for (const [path, { part, id, value }] of old) {
    if (part !== 'workflows') continue
    const after = now.get(renamed.get(path) ?? path)
    if (!after || after.value === value) continue
    const { steps } = renamedSteps(withNewNames(part, value, newId, after.value) as never, after.value as never)
    if (steps.size > 0) stepIds.set(after.id ?? id!, steps)
  }
  if (stepIds.size > 0) rounds()
  return { renamed, stepIds }
}

/** File by file, in the order of the kinds of files. */
function inOrder(changes: readonly Change[]): Change[] {
  const place = (part: PartName) => PART_NAMES.indexOf(part)
  return changes
    .map((change, index) => ({ change, index }))
    .sort((a, b) => place(a.change.part) - place(b.change.part) || (a.change.file < b.change.file ? -1 : a.change.file > b.change.file ? 1 : a.index - b.index))
    .map(({ change }) => change)
}

function filesOf({ model }: Version, hidden: ReadonlySet<string>): Files {
  const files: Files = new Map()
  for (const part of PART_NAMES) {
    // what people write to each other changes nothing that a package does (`changesOfNotes`)
    if (part === 'notes') continue
    const value = model[part] as Json | Record<string, Json> | undefined
    if (value === undefined) continue
    const items: [string | undefined, Json][] = PACKAGE_PARTS[part].after === undefined ? [[undefined, value as Json]] : Object.entries(value as Record<string, Json>)
    for (const [id, item] of items) {
      const path = filePath(part, id)
      if (!hidden.has(path)) files.set(path, { part, ...(id !== undefined && { id }), value: item })
    }
  }
  return files
}

const isSame = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean => a === b || (a !== undefined && b !== undefined && sameBytes(a, b))

function titleOf({ value }: { value: Json }): { title?: string } {
  const title = typeof value === 'object' && value !== null ? (value as JsonObject).title : undefined
  return typeof title === 'string' ? { title } : {}
}
