/**
 * Two customers who are both called "Müller GmbH" (PRV-6, #2481). Whoever asks for the largest customers wants to read names, so a query groups by the name. Then the two are one line with the sum of both, and
 * `count(DISTINCT name)` counts them once. Only the source knows whether there are any, so it is asked beside the question: how many different ones have each of these names. Pure.
 */
import { typeOfData } from '../expr/index.ts'
import type { Expr } from '../expr/tree.ts'
import { columnsIn, partsOf } from '../meanings/index.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { AnswerLine } from './facts.ts'
import type { CheckedQuestion, CheckedTable } from './check.ts'
import { codesOf, conditionsIn } from './forgotten-codes.ts'
import { clip, valuesOf } from './looks-past.ts'

/** In the note of an answer in which several have one name. */
export const SHARE_A_NAME = 'is the same for several of them'
export interface Namesakes {
  /** One line for each name that several have, with how many they are. The most of them first. */
  asks: CheckedQuestion
  /** Only these names of the answer are asked for, in the way in which a source is asked for many keys. */
  among: { column: string; texts: readonly string[] } | null
  /** The sentence for whoever reads the answer, out of these lines. Null: each name belongs to one. */
  note: (rows: ReadonlyArray<ReadonlyArray<string | null>>) => string | null
}

/** So many names of one answer are looked up. Of a longer one every name is. */
const MOST_NAMES = 200
/** What more of them have alike is no name: it is a town, a region or a kind. */
const MOST_ALIKE = 20
const MOST_SAID = 3
const MOST_COLUMNS = 2

const NAME = /^(.*?)(?:name[ns]?|label|bezeichnung|nom|nombre|nome|naam|nazwa|名称|名前|氏名|이름)\d?$/iu
/** What stands beside "name" and says nothing of whom it is the name. */
const WHOSE: ReadonlySet<string> = new Set(['full', 'first', 'last', 'sur', 'family', 'given', 'middle', 'display', 'short', 'long', 'legal', 'nach', 'vor', 'zu', 'familien', 'anzeige', 'kurz', 'voller', 'complet', 'completo', 'de', 'del', 'du', 'des', 'do', 'da', 'la', 'le', 'of', 'the', 'der'])
const wordsOf = (text: string): string[] => text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\d]+/u).filter((word) => word !== '')
/** "Name" and "Customer name" of a customer. "City name" of a customer names a town, which many have. */
export function namesItsRow(table: Pick<AskableTable, 'name' | 'title' | 'also' | 'fields'>, name: string): boolean {
  const field = table.fields[name]
  if (field === undefined || typeOfData(field).kind !== 'text' || codesOf(field).length > 0) return false
  const own = [table.name, table.title, ...table.also].flatMap(wordsOf)
  const isOwn = (word: string): boolean => WHOSE.has(word) || own.some((one) => one.length > 2 && word.length > 2 && (one.startsWith(word.slice(0, 4)) || word.startsWith(one.slice(0, 4))))
  return [name, field.title ?? ''].some((text) => {
    const words = wordsOf(text)
    const found = words.flatMap((word) => { const [, before] = NAME.exec(word) ?? []; return before === undefined ? [] : [before] })
    return found.length > 0 && [...words.filter((word) => !NAME.test(word)), ...found.filter((before) => before !== '')].every((word) => isOwn(word) || /^\d+$/.test(word))
  })
}

const at = { from: 0, to: 0 }
const column = (path: string): Expr => ({ kind: 'reference', reference: { root: 'row', path: [path] }, ...at })
const all = (conditions: readonly Expr[]): Expr | null => conditions.reduce<Expr | null>((left, right) => (left === null ? right : { kind: 'logic', op: 'and', left, right, ...at }), null)
/** The one column that says which one a row is about: its key, or of a key with several parts, such as the number and the language of a name, the one that leads to something else. */
function numberOf({ id, key, fields }: AskableTable, { links }: Askable): string | null {
  const leads = key.length < 2 ? key : key.filter((field) => links.some(({ from }) => from.table === id && from.fields.length === 1 && from.fields[0] === field))
  return leads.length === 1 && Object.hasOwn(fields, leads[0]!) ? leads[0]! : null
}
/** The column with the new number of whoever got one: both rows are the same one. */
const movedIn = ({ id }: AskableTable, { tables }: Askable): string | undefined => tables.flatMap(({ thing }) => thing?.parts ?? []).find(({ table, key }) => table.id === id && key.moved !== undefined)?.key.moved
/** The table that has the name, and how it calls a column. A customer who lies in several sources is asked for in the one that has the name, without a look at the others. Null: it has no such column. */
function keptIn(table: AskableTable, name: string): { in: AskableTable; called: (field: string) => string | null } {
  const from = table.thing?.from ?? {}
  const part = table.thing?.parts.find((one) => one.name === from[name]?.part)
  return part === undefined ? { in: table, called: (field) => field } : { in: part.table, called: (field) => (Object.hasOwn(from, field) && from[field]!.part === part.name ? from[field]!.field : null) }
}
/** A condition with these names for its columns. */
function inWordsOf<T>(value: T, called: (path: string) => string): T {
  if (Array.isArray(value)) return value.map((one: unknown) => inWordsOf(one, called)) as T
  if (typeof value !== 'object' || value === null) return value
  const { kind, reference } = value as Partial<Extract<Expr, { kind: 'reference' }>>
  return kind === 'reference' && reference?.root === 'row' ? column(called(reference.path.join('.'))) as T : Object.fromEntries(Object.entries(value).map(([name, one]) => [name, inWordsOf(one as unknown, called)])) as T
}

/** What is to be asked beside a question with these lines. `isForCount`: nobody reads the lines, they are only counted. */
export function mayShareAName(question: CheckedQuestion, askable: Askable, lines: readonly AnswerLine[], isForCount = false): Namesakes[] {
  const fields = question.keys.flatMap((key) => (key.kind === 'field' ? [key.field] : []))
  const counted = [...question.columns.flatMap(({ from }) => ('formula' in from ? [from.formula] : [])), ...(question.having ? [question.having] : [])].flatMap((formula) => [...partsOf(formula)])
    .flatMap((part) => (part.kind === 'call' && part.name === 'count_different' && part.args[0]?.kind === 'reference' ? columnsIn(part.args[0]) : []))
  const uses = [...(question.isGrouped ? fields.map((path) => ({ path, isLine: true })) : []), ...counted.map((path) => ({ path, isLine: false }))]
  return uses.flatMap(({ path, isLine }, place): Namesakes[] => {
    const [as, name] = [path.slice(0, path.lastIndexOf('.')), path.slice(path.lastIndexOf('.') + 1)]
    const used = question.tables.find((one) => one.as === as)
    const table = askable.tables.find(({ id }) => id === used?.id)
    if (!used || !table || table.key.includes(name) || !namesItsRow(table, name) || uses.findIndex((one) => one.path === path) !== place) return []
    const { in: kept, called } = keptIn(table, name)
    const number = numberOf(kept, askable)
    // a line for each number already, or for each row of a table that has one for each of them
    if (number === null || (isLine && numbersOf(table, kept, number).some((each) => fields.some((one) => alike(question.tables, `${as}.${each}`).has(one))))) return []
    const moved = movedIn(kept, askable)
    const inKept = (one: string): string | null => { const found = one.startsWith(`${as}.`) ? called(one.slice(as.length + 1)) : null; return found === null ? null : `${as}.${found}` }
    const own = [...(question.where ? conditionsIn(question.where) : []), ...(used.on?.only ? conditionsIn(used.on.only) : [])].filter((one) => { const columns = columnsIn(one); return columns.length > 0 && columns.every((of) => inKept(of) !== null) }).map((one) => inWordsOf(one, (of) => inKept(of)!))
    const where = all([...own, ...(moved !== undefined && Object.hasOwn(kept.fields, moved) ? [{ kind: 'call', name: 'is_missing', args: [column(`${as}.${moved}`)], ...at } satisfies Expr] : [])])
    const many: Expr = { kind: 'call', name: 'count_different', args: [column(`${as}.${number}`)], ...at }
    const named = inKept(path)!
    const plain = valuesOf(question, named, where)
    // the same town beside the same name: two lines for two of them
    const beside = isLine ? fields.flatMap((one) => (one === path ? [] : inKept(one) ?? [])) : []
    const key = question.keys.findIndex((one) => one.kind === 'field' && one.field === path)
    const shown = question.columns.findIndex(({ from }) => 'key' in from && from.key === key)
    const names = isLine && shown >= 0 ? [...new Set(lines.flatMap((line) => line[shown] ?? []))] : []
    const { chosen: _, ...alone } = plain
    return [{
      asks: {
        ...alone, tables: [{ as, id: kept.id, isOptional: false, on: null } as CheckedTable], where, keys: [{ kind: 'field', field: named }, ...beside.map((field) => ({ kind: 'field' as const, field }))],
        columns: [plain.columns[0]!, { ...plain.columns[1]!, how: 'count_different', from: { formula: many } }], having: { kind: 'compare', op: '>', left: many, right: { kind: 'literal', type: 'whole', value: '1', ...at }, ...at },
        order: [{ by: { formula: many }, isDescending: true }], limit: names.length > 0 ? MOST_NAMES : MOST_SAID + 1,
      },
      among: names.length > 0 && names.length <= MOST_NAMES ? { column: named, texts: names } : null,
      note: (rows) => noteOf(`"${table.fields[name]!.title ?? name}" of "${table.title}"`, rows.flatMap(([value, n]) => (value?.trim() && Number(n) > 1 ? [{ value, many: Number(n) }] : [])), isLine && !isForCount, names.length),
    }]
  }).slice(0, MOST_COLUMNS)
}
/** By what each row of a thing can be told from the others: its number in each of its sources. */
const numbersOf = ({ key, thing }: AskableTable, kept: AskableTable, number: string): string[] => (thing === undefined ? [number] : [...key, ...Object.entries(thing.from).flatMap(([field, one]) => (thing.parts.some((part) => part.name === one.part && part.key.fields.includes(one.field) && (part.table.id !== kept.id || one.field === number)) ? [field] : []))])
/** This column, and those of other tables that are the same in each row because the tables are joined by them. */
function alike(tables: readonly CheckedTable[], path: string): ReadonlySet<string> {
  const found = new Set([path])
  for (const { on } of [...tables, ...tables]) for (const [own, other] of on?.pairs ?? []) if (found.has(own) || found.has(other)) found.add(own).add(other)
  return found
}
function noteOf(of: string, found: ReadonlyArray<{ value: string; many: number }>, isLine: boolean, names: number): string | null {
  const sorted = found.toSorted((one, other) => other.many - one.many)
  // what half of the lines share is how they are sorted, and no name of one of them
  if (sorted.length === 0 || sorted[0]!.many > MOST_ALIKE || (names > 3 && sorted.length * 2 > names)) return null
  if (!isLine) return `${of} ${SHARE_A_NAME}, and each name counts here once.`
  const said = sorted.slice(0, MOST_SAID).map(({ value, many }) => `"${clip(value)}" ${many}`)
  return `${of} ${SHARE_A_NAME}, ${said.length < 2 ? said.join('') : `${said.slice(0, -1).join(', ')} and ${said.at(-1)!}`}, and each name stands here in one line.`
}
