/**
 * What whoever reads an answer is told where systems do not say the same (ONE-5, #2445). The sentences are for a person and for the model that answers in its own words, so each of them says
 * whose value it is, which one counts, and who can decide where nobody has. Pure.
 */
import { type AskableTable, type CheckedQuestion, everyTableOf } from '@nexgile/agent-spec/asked'
import { startOf } from '@nexgile/agent-spec/cut'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn, type FieldAt, partsOf } from '@nexgile/agent-spec/meanings'
import { formulasOf, pathsOfKey } from '../plan/trees.ts'
import type { BesideAnswer, RecordDiffers } from './beside.ts'
import type { FieldDiffers } from './look.ts'

/** What people call a part of a thing: mostly the name of its connection. */
export type NameOf = (part: string, thing: string) => string
/** One line for each of so many records. Of the others their number is said. */
export const MOST_TOLD = 10

const count = (number: number): string => number.toLocaleString('en-US')
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`)
const quoted = (value: string): string => `"${value.length > 200 ? `${startOf(value, 200)}…` : value}"`

export interface Telling {
  nameOf: NameOf
  /** Who can decide which part of this thing counts, at the beginning of a sentence: "Olivia Owner", or "Whoever may approve in the company map". Both by the names of the map. */
  deciderOf: (thing: string) => string
}

function sayRecord({ thing, label, shown: { title, part, state, held }, value, others }: RecordDiffers, telling: Telling): string {
  const nameOf = (one: string): string => telling.nameOf(one, thing)
  const of = `${title}${label === null ? '' : ` of ${quoted(label)}`}`
  const says = others.map((one) => `${nameOf(one.part)} says ${quoted(one.value)}`)
  const can = `Nobody has decided which of them counts. ${telling.deciderOf(thing)} can.`
  if (value === null) {
    const [first] = others
    const more = others.length > 1 ? ` (${listed(says)})` : ''
    return `${of}: ${nameOf(part)}${state === 'decided' ? ', which counts,' : ''} has none, so this is the one of ${nameOf(first!.part)}${more}.`
  }
  const apart = others.some(({ said }) => said === 'apart') ? ` They are in different ${held.isInUnits ? 'units' : 'currencies'}, so nobody has compared them.` : ''
  const whose = state === 'decided' ? `${nameOf(part)} counts.` : `This answer has the one of ${nameOf(part)}.${state === 'open' ? ` ${can}` : ''}`
  return `${of}: ${nameOf(part)} says ${quoted(value)}, and ${listed(says)}. ${whose}${apart}`
}

/** About the records of an answer, with both values of each. The ones that the answer has in its first lines come first. */
export function sayBeside(answers: readonly BesideAnswer[], telling: Telling): string[] {
  const said: string[] = []
  const all = answers.flatMap(({ differs }) => differs).toSorted((a, b) => a.lines[0]! - b.lines[0]!)
  for (const one of all.slice(0, MOST_TOLD)) said.push(sayRecord(one, telling))
  if (all.length > MOST_TOLD) {
    const more = Map.groupBy(all.slice(MOST_TOLD), ({ shown }) => shown.title)
    said.push(`The systems do not say the same about more of these records either: ${[...more].map(([title, each]) => `${title} of ${count(each.length)}`).join(', ')}.`)
  }
  const away = [...new Set(answers.flatMap((one) => one.away.map((part) => telling.nameOf(part, one.thing))))]
  if (away.length > 0) said.push(`${listed(away)} could not be asked whether ${away.length === 1 ? 'it says' : 'they say'} the same.`)
  return said
}

// ── an answer over many records ──────────────────────────────────────────────

/** A field that several systems have, in an answer that does not show whose value each record has: one that is added up, grouped by, or by which its records were chosen. */
export interface UsedField { table: AskableTable; field: string; isAdded: boolean }
/** `isSaid`: both values of single records are said already, so a field that stands in a column of its own is none of these. */
export function usedFields(question: CheckedQuestion, tables: readonly AskableTable[], isSaid = false): UsedField[] {
  if (question.across) return usedByNumbers(question.across, tables)
  const added = new Set(formulasOf(question).flatMap(columnsIn))
  const chosen = question.chosen ?? []
  const paths = [
    ...added, ...question.keys.flatMap((key, at) => (isSaid && isShownAlone(question, at) ? [] : pathsOfKey(key))), ...(question.where ? columnsIn(question.where) : []),
    ...chosen.flatMap(({ where }) => (where ? columnsIn(where) : [])), ...everyTableOf(question).flatMap(({ on }) => (on?.only ? columnsIn(on.only) : [])),
  ]
  const places = new Map(everyTableOf(question).map(({ as, id }) => [as, id]))
  const found = new Map<string, UsedField>()
  for (const path of paths) {
    const [as, field] = [path.slice(0, path.indexOf('.')), path.slice(path.indexOf('.') + 1)]
    const table = tables.find(({ id }) => id === places.get(as))
    if (!table?.thing || !Object.hasOwn(table.thing.shared, field)) continue
    const key = `${table.id}.${field}`
    found.set(key, { table, field, isAdded: added.has(path) || (found.get(key)?.isAdded ?? false) })
  }
  return [...found.values()]
}
const isShownAlone = ({ keys, columns }: CheckedQuestion, at: number): boolean => keys[at]!.kind === 'field' && columns.some(({ from }) => 'key' in from && from.key === at)

/** Numbers that are made of several sources name the objects and not the thing: a field of a part that stands for a field of its thing is meant. */
function usedByNumbers({ asked }: NonNullable<CheckedQuestion['across']>, tables: readonly AskableTable[]): UsedField[] {
  const found = new Map<string, UsedField>()
  const things = tables.filter(({ thing }) => thing !== undefined)
  const take = ({ object, field }: FieldAt, isAdded: boolean): void => {
    for (const table of things) {
      const { parts, shared, from } = table.thing!
      const part = parts.find((one) => one.table.id === object)
      const name = part && Object.keys(shared).find((one) => from[one]!.part === part.name && from[one]!.field === field)
      if (name === undefined) continue
      const key = `${table.id}.${name}`
      found.set(key, { table, field: name, isAdded: isAdded || (found.get(key)?.isAdded ?? false) })
    }
  }
  for (const { number, wanted } of asked) {
    for (const { calls, where } of number.parts) {
      for (const one of calls) for (const at of placesIn(one)) take(at, true)
      for (const at of placesIn(where)) take(at, false)
    }
    for (const split of wanted.splits) take(split, false)
    for (const at of placesIn(wanted.where?.expr ?? null)) take(at, false)
  }
  return [...found.values()]
}
/** In the trees of such a number a column is `[object, field]`. */
const placesIn = (expr: Expr | null): FieldAt[] => (expr === null ? [] : [...partsOf(expr)].flatMap((one) => (one.kind === 'reference' && one.reference.root === 'row' && one.reference.path.length === 2 ? [{ object: one.reference.path[0]!, field: one.reference.path[1]! }] : [])))

export interface Counted {
  used: UsedField
  /** Of the last count. Null: nobody has counted, or whoever asks may not hear it. */
  numbers: FieldDiffers | null
  /** All things of this kind. */
  things: number
  /** Only so many of them were looked at, because there are very many. */
  isPart: boolean
  /** Year-month-day. */
  on: string
}
/** Below an answer over many records: of how many of them the systems do not say the same, and who can decide. */
export function sayCounted({ used: { table, field, isAdded }, numbers, things, isPart, on }: Counted, telling: Telling): string[] {
  const { from, open, elsewhere } = table.thing!
  const title = table.fields[field]?.title ?? field
  const part = telling.nameOf(from[field]!.part, table.id)
  // the one that counts is not for them, so they hear nothing about it
  if (elsewhere.includes(field)) return []
  const isOpen = Object.hasOwn(open, field)
  const records = (many: number): string => `${count(many)} ${many === 1 ? 'record' : 'records'} of ${quoted(table.title)}${isPart ? ` that ${many === 1 ? 'was' : 'were'} looked at` : ''}`
  const whose = isOpen ? `This answer has the value of ${part}, and nobody has decided which of them counts. ${telling.deciderOf(table.id)} can.` : `${part} counts${isAdded ? ', and nothing of another system is in this sum' : ''}.`
  const said: string[] = []
  if (numbers && numbers.differ > 0) said.push(`${title}: the systems say two different things about ${count(numbers.differ)} of ${records(numbers.compared)}. ${whose} Counted on ${on}.`)
  else if (isOpen) said.push(`${title}: several systems have it. ${whose}`)
  const missing = numbers?.parts[from[field]!.part]?.missing ?? 0
  // how many it is stands in both sentences: "one in another system" was read as one of the eleven
  const isOne = missing === 1
  if (missing > 0) said.push(`${title}: ${count(missing)} of ${records(things)} ${isOne ? 'has' : 'have'} none in ${part}, but another system has a value for ${isOne ? 'it' : `each of these ${count(missing)}`}. ${isOne ? 'That value is' : 'Those values are'} not in this answer, because ${isOpen ? `it has the values of ${part}` : `${part} counts`}.`)
  return said
}
