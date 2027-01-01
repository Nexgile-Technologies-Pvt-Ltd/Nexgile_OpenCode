/**
 * ONE-5 (#2445): what an answer says where several systems have the same field and do not say the same (docs/agents/who-counts.md).
 *
 * An answer about single records is followed by one small question to each other system, for the same few records: as a part of the same question, in the name of the same person, over the same way
 * and with the same limits and record (parts.ts). Nothing of it is kept. When one of these questions has no answer, the first answer stands, and it says which system was not heard.
 */
import type { TableDescription } from '@nexgile/agent-ontology/from-sql'
import { type Askable, type AskableTable, type CheckedColumn, type CheckedQuestion, openNote } from '@nexgile/agent-spec/asked'
import { type Beside, type BesideAnswer, besideOf, type Telling, type UsedField, usedFields } from '@nexgile/data-across/differ'
import type { PlanPart } from '@nexgile/data-across/plan'
import type { OrgTx } from '@nexgile/db'
import { DATA_ACROSS_LIMITS, DATA_LIMITS } from '@nexgile/platform-client'
import { memberNamed } from '../people.ts'
import type { Viewer } from '../access.ts'
import { mapOf, type OpenMap } from './map.ts'
import type { Place } from './parts.ts'

/** The first answer is there already, so nobody waits longer than this for the second look. */
export const BESIDE_MS = 20_000

export interface BesideHere {
  /** The question with the keys of its records behind its columns. */
  question: CheckedQuestion
  of: Beside[]
  /** Of all of them, each once. */
  parts: PlanPart[]
}
/** `described`: a table of an object with its hidden columns, for whoever asks. Null: they do not get it. */
export function besideHere(question: CheckedQuestion, tables: readonly AskableTable[], described: (object: string) => { table: TableDescription; hidden: ReadonlySet<string> } | null): BesideHere | null {
  const isOpen = (object: string, columns: readonly string[]): boolean => {
    const known = described(object)
    const has = new Set(known?.table.columns.map(({ name }) => name.toLowerCase()))
    return known !== null && columns.every((column) => has.has(column.toLowerCase()) && !known.hidden.has(column.toLowerCase()))
  }
  const beside = besideOf({ question, tables, isOpen })
  if (!beside || beside.question.columns.length > DATA_LIMITS.columns) return null
  const parts: PlanPart[] = []
  const of = beside.of.map((one) => ({ ...one, others: one.others.map((other) => { const part = { ...other.part, id: `p${parts.length}` }; parts.push(part); return { ...other, part } }) }))
  return { question: beside.question, of, parts }
}
/** Whether one question may have so many parts more. */
export const hasRoom = (parts: number, { parts: more }: BesideHere): boolean => parts + more.length <= DATA_ACROSS_LIMITS.parts

/** What people call each part, and who can decide. */
export async function tellingOf(tx: OrgTx, { askable, counting }: Pick<OpenMap, 'askable' | 'counting'>, places: ReadonlyMap<string, Place>, things: Iterable<string>): Promise<Telling> {
  const deciders = new Map<string, string>()
  for (const thing of things) {
    const owner = counting.find((one) => one.kind === 'thing' && one.id === thing)?.content.owner
    const person = typeof owner === 'string' && owner.startsWith('person:') ? await memberNamed(tx, owner) : null
    if (person?.name) deciders.set(thing, person.name)
  }
  return { nameOf: (part, thing) => nameOfPart(askable, places, part, thing), deciderOf: (thing) => deciders.get(thing) ?? 'Whoever may approve in the company map' }
}
/** The name of its connection. Two parts can lie in one source, and then the table says which one is meant. */
export function nameOfPart({ tables }: Askable, places: ReadonlyMap<string, { row: Pick<Place['row'], 'name'> }>, part: string, thing: string): string {
  const parts = tables.find(({ id }) => id === thing)?.thing?.parts ?? []
  const own = parts.find(({ name }) => name === part)?.table
  const name = own && places.get(own.connection)?.row.name
  if (!own || name === undefined) return part
  return parts.filter(({ table }) => table.connection === own.connection).length > 1 ? `${name} (${own.title})` : name
}

/**
 * The lines of the answer with the value of another system where the one that counts has none. It is done when sums and facts are worked out, so that no number is made of two systems.
 * An amount in another currency stays out of the column, and is only said.
 */
export function filled(rows: ReadonlyArray<ReadonlyArray<string | null>>, answers: readonly BesideAnswer[]): Array<Array<string | null>> {
  const all = rows.map((row) => [...row])
  for (const { differs } of answers) for (const { value, lines, shown, others } of differs) if (value === null && others[0]!.fills !== null) for (const line of lines) all[line]![shown.column] = others[0]!.fills
  return all
}
/** Without the general sentence that nobody has decided, where the one about these records says it with both values. */
export function withoutSaid(notes: readonly string[], tables: readonly AskableTable[], answers: readonly BesideAnswer[]): string[] {
  const said = new Set(answers.flatMap(({ thing, differs }) => { const table = tables.find(({ id }) => id === thing); return table ? differs.flatMap(({ value, shown }) => (value === null ? [] : openNote(table, shown.field) ?? [])) : [] }))
  return notes.filter((note) => !said.has(note))
}
/** The same for an answer over many records, below which it is said whose value it has and who can decide. */
export function withoutOpen(notes: readonly string[], open: readonly UsedField[]): string[] {
  const said = new Set(open.flatMap(({ table, field }) => openNote(table, field) ?? []))
  return notes.filter((note) => !said.has(note))
}

// ── a total over a field of which nobody has decided whose value counts ──────

export interface OtherLeads {
  thing: string
  field: string
  /** Whose value it has instead. */
  part: string
  askable: Askable
}
/** So many other systems are asked for the same total. */
const MOST_OTHERS = 3
/** The map as if each other system counted for the first such field that is added up. Only for one line of totals: of many lines nobody reads two values each. */
export function otherLeads(question: CheckedQuestion, { askable, version, counting }: Pick<OpenMap, 'askable' | 'version' | 'counting'>, who: Viewer): OtherLeads[] {
  if (!question.isGrouped || question.keys.length > 0 || counting.length === 0) return []
  const used = usedFields(question, askable.tables).find(({ table, field, isAdded }) => isAdded && Object.hasOwn(table.thing!.open, field))
  if (!used) return []
  const { id: thing, thing: of } = used.table
  return of!.shared[used.field]!.map(({ part }) => part).filter((part) => part !== of!.from[used.field]!.part).slice(0, MOST_OTHERS).map((part) => ({
    thing, field: used.field, part,
    askable: mapOf(who, { version, entries: counting.map((one) => (one.kind === 'thing' && one.id === thing ? { ...one, more: true, content: { ...one.content, leads: { ...(one.content.leads as object | undefined), [used.field]: part } } } : one)) }).askable,
  }))
}
/** Each column whose total is another one with the value of the other system. */
export function sayOther({ part }: OtherLeads, columns: readonly CheckedColumn[], here: ReadonlyArray<string | null>, there: ReadonlyArray<string | null>, nameOf: (part: string) => string): string[] {
  const written = (value: string | null, { unit }: CheckedColumn): string => (value === null ? 'nothing' : `${value}${unit ? ` ${unit}` : ''}`)
  return columns.flatMap((column, at) => (here[at] === there[at] ? [] : [`With the values of ${nameOf(part)}, "${column.title}" is ${written(there[at] ?? null, column)}, and not ${written(here[at] ?? null, column)}.`]))
}

/** For the plan in the words of a person. */
export const lookedAlso = (names: readonly string[], records: number): string =>
  `After that ${names.join(' and ')} ${names.length === 1 ? 'is' : 'are'} asked for the same ${records === 1 ? 'record' : `${records.toLocaleString('en-US')} records`}, to see whether ${names.length === 1 ? 'it says' : 'they say'} the same.`
