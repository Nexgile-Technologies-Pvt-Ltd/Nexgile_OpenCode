/**
 * What nobody has written down, and two numbers say in different ways (DRF-2, docs/cloud/company-map-drafts.md). The turnover leaves out what was cancelled, because a glossary says so, and no
 * sentence says it of the number of orders. A model has an opinion about that, and a person knows it: so they are asked once for all numbers over the same rows, because the lead of logistics may count
 * the parcels of a test account, and the lead of finance not its invoices. "Test accounts count nowhere" is the word of one department, so they are asked too where a model took it over into the tables
 * of another system, which knows nothing of that mark.
 */
import { isWay, namesInText, Reach, type MapForNumbers } from '@nexgile/agent-spec/meanings'
import type { BusinessObject } from '@nexgile/agent-spec/schema'
import { isCurrency, nameOver, type SaidNumber } from '../../from-queries/index.ts'
import { overThings } from './homes.ts'
import { stemsOf } from '../../papers/stems.ts'
import { columnIn, conditionsIn, parsed } from './parts.ts'
import type { ModelNumber } from './said.ts'
import { measureIn } from './same.ts'
import { fieldNamed, homeIn, isPartOf, shownNames, type At, type Home, type ShownNames } from './shown.ts'

/** What some numbers leave out and others do not say, or leave out without a word of their own for it. */
export interface OpenRows {
  /** The same in each run, for as long as the map calls it so. */
  key: string
  object: string
  field: string
  /** The values that are left out. Null: whatever carries this mark. */
  values: string[] | null
  /** The title of a number that leaves it out. */
  like: string
  /** Another number over the same table leaves it out, or for a mark one of the same system: two that stand beside each other contradict each other, and so they are asked about first. */
  isBeside: boolean
  /** The numbers of which it is open, by their ids. */
  numbers: string[]
}
type Counted = Pick<ModelNumber, 'id' | 'title' | 'said' | 'objects'> & { tables?: readonly string[] }

/** So many numbers have to leave it out: what only one of them does is what it is about, such as the opportunities that are open. For a mark that the papers explain as a word of their own, one is enough: a model that thought of the test accounts at one number and at none of the others has overlooked them there. */
const LEAVE_IT_OUT = 2
/** Words of a table that are longer are no state. */
const STATE = 40

type Rows = Pick<OpenRows, 'object' | 'field' | 'values'>
const keyOf = ({ object, field, values }: Rows): string => `${object}.${field} ${values === null ? 'marked' : JSON.stringify(values)}`

/**
 * `others`: numbers of views and answers, which leave out what the company leaves out today. Those that wait for a limit are asked about it already.
 * `sentences`: everything that the papers say. Where one of them speaks of a mark and of these rows in one breath, as in "without the orders of our test accounts", nothing is open.
 */
export function openRows(numbers: readonly ModelNumber[], others: readonly Omit<Counted, 'objects'>[], map: MapForNumbers, sentences: readonly string[] = []): OpenRows[] {
  return rowsIn(numbers, others, new Set(numbers.filter(({ limit }) => limit === null).map(({ id }) => id)), map, sentences)
}

/**
 * The view of the turnover counts the bills of the test customers, and the page "how we count" says that a test customer counts nowhere (#2481). The view is what the company counts today, so the number
 * stays as it is there, and whoever approves it is told that the two say different things. Only about a mark that a paper names, also beside what it explains there ("A customer has a contract. A test account
 * counts nowhere."), and that several other numbers leave out.
 */
export function againstPapers(numbers: readonly ModelNumber[], others: readonly Omit<Counted, 'objects'>[], map: MapForNumbers, sentences: readonly string[]): OpenRows[] {
  return rowsIn(numbers, others, new Set(others.map(({ id }) => id)), map, sentences, true)
}

const isNamed = (rows: Rows, map: MapForNumbers, texts: readonly string[]): boolean => rows.values === null && texts.some((text) => marksIn(text, rows, map).length > 0)
/** `own`: the numbers of which it may be open. `isOfViews`: what such a number leaves out is settled by its view. */
function rowsIn(numbers: readonly ModelNumber[], others: readonly Omit<Counted, 'objects'>[], own: ReadonlySet<string>, map: MapForNumbers, sentences: readonly string[], isOfViews = false): OpenRows[] {
  const names = shownNames(map)
  const all = [...others.map((one): Counted => ({ ...one, objects: [] })), ...numbers].flatMap((one) => { const home = homeIn(one.said, map); return home ? [{ one, home, table: map.objects[one.tables?.[0] ?? ''] ?? home.object, leaves: leavesOut(one.said, home, map, names), used: columnsOf(one.said, home, map, names) }] : [] })
  const found = new Map<string, OpenRows & { times: number }>()
  for (const { one, leaves } of all) for (const { object, field, values } of leaves) {
    const key = keyOf({ object, field, values })
    const before = found.get(key)
    if (before) before.times++
    else found.set(key, { key, object, field, values, like: one.title, isBeside: false, numbers: [], times: 1 })
  }
  // of one column the values that most of them leave out
  const columns = new Set<string>()
  const reach = new Reach(map)
  return [...found.values()].filter(({ times, ...rows }) => (isOfViews ? times >= LEAVE_IT_OUT && isNamed(rows, map, sentences) : times >= LEAVE_IT_OUT || isNamed(rows, map, sentences.map(wordOf)))).toSorted((a, b) => b.times - a.times).flatMap(({ times, isBeside: _none, ...rows }): OpenRows[] => {
    const column = `${rows.object}.${rows.field}`
    if (columns.has(column)) return []
    columns.add(column)
    // an invoice that leaves out "X" by its own column has said it, and its order says the same
    const isSaid = (leaves: readonly Rows[]): boolean => rows.values !== null && leaves.some(({ values }) => values?.join('\n') === rows.values!.join('\n'))
    // A parcel belongs to a test account as its order does, and what was cancelled is the order and not the parcel. An account has many bills, and that one of them was reversed says nothing of the account
    const isNear = ({ thing }: Home, { id }: BusinessObject): boolean => id === rows.object || (thing !== null && [id, rows.object].every((each) => isPartOf(thing, map.objects[each]!)))
      || (rows.values === null && isWay(reach.to(id, rows.object)))
    const isOfOther = (table: BusinessObject): boolean => rows.values === null && table.questions?.connection !== map.objects[rows.object]!.questions?.connection
    const open = all.filter(({ one, home, table, used, leaves }) => own.has(one.id) && isNear(home, table) && (leaves.some((each) => keyOf(each) === rows.key)
      ? !isOfViews && isOfOther(table) && !sentences.some((text) => speaksOf(text, rows, table, map))
      : !used.has(column) && !isSaid(leaves) && withoutRows(one, rows, map) !== null))
    // the open and the lost deals are each a number of their own, beside all of them: states that do not count are left out by most. One state alone, such as "cancelled", is asked about all the same
    if (rows.values !== null && rows.values.length > 1 && times <= open.length) return []
    // the lead of logistics answers for everything in the warehouse, and not for each table of it
    const placeOf = (table: BusinessObject): string => (rows.values === null ? table.questions?.connection ?? table.id : table.id)
    const left = new Set(all.filter(({ leaves }) => leaves.some((one) => keyOf(one) === rows.key)).map(({ table }) => placeOf(table)))
    // "The turnover leaves them out. Do they count in the turnover?" asks nobody anything. So a number stands at the beginning that is not asked about at all, and else one of another question
    const leaveIt = all.filter(({ leaves }) => leaves.some((each) => keyOf(each) === rows.key))
    const likeBeside = (those: typeof all): string => [open, those].flatMap((asked) => leaveIt.find((one) => !asked.includes(one) && !those.some((other) => other.one.title === one.one.title)) ?? [])[0]?.one.title ?? rows.like
    return [...Map.groupBy(open, ({ table }) => placeOf(table))].map(([over, those]): OpenRows => ({ ...rows, like: likeBeside(those), key: `${rows.key} over ${over}`, isBeside: left.has(over), numbers: those.map(({ one }) => one.id) }))
  }).toSorted((a, b) => Number(b.isBeside) - Number(a.isBeside) || b.numbers.length - a.numbers.length)
}

/** The number without these rows. Null: its rows do not lead to what would say it. */
export function withoutRows<Of extends Counted>(number: Of, { object, field, values }: Rows, map: MapForNumbers): SaidNumber | null {
  const now = { ...map, objects: { ...map.objects, ...Object.fromEntries(number.objects.map((one) => [one.id, one])) } }
  const home = homeIn(number.said, now)
  if (!home) return null
  // an invoice says nothing of test accounts, and its order leads to one
  const ways = home.thing !== null || home.object.id === object ? [number.said] : overThings(number.said, home.object, { map: now, reach: new Reach(now) })
  for (const own of ways) {
    const thing = own.thing === undefined ? null : now.things[own.thing]!
    const name = thing === null ? field : nameOver(now, thing, object, field)
    const condition = values === null ? `not ${name}` : values.map((value) => `${name} != ${JSON.stringify(value)}`).join(' and ')
    const before = own.where
    const isPlain = before === undefined || conditionsIn(before)!.length > 1 || parsed(before).kind !== 'logic'
    const said: SaidNumber = { ...own, where: before === undefined ? condition : `${isPlain ? before : `(${before})`} and ${condition}` }
    if (measureIn(said, now)) return said
  }
  return null
}

/** The number with these rows, when it leaves them out. Null: it does not. */
export function withAllRows<Of extends Counted>({ said, objects }: Of, { object, field }: Pick<Rows, 'object' | 'field'>, map: MapForNumbers): SaidNumber | null {
  const now = { ...map, objects: { ...map.objects, ...Object.fromEntries(objects.map((one) => [one.id, one])) } }
  const home = homeIn(said, now)
  const all = said.where === undefined ? null : conditionsIn(said.where)
  if (!home || !all) return null
  const names = shownNames(now)
  const isMark = (condition: string): boolean => { const expr = parsed(condition); const name = expr.kind === 'not' ? columnIn(expr.of) : null; const at = name === null ? null : fieldNamed(now, names, home, name); return at?.object === object && at.field === field }
  const left = all.filter((one) => !isMark(one))
  if (left.length === all.length) return null
  const { where: _before, ...rest } = said
  return { ...rest, ...(left.length > 0 && { where: left.join(' and ') }) }
}

/** The words "flag" and "mark" tell nothing of what is marked. */
const OF_MARKS: ReadonlySet<string> = new Set(['is', 'has', 'flag', 'mark', 'marker', 'indicator', 'kennzeichen', 'markierung'])
const wordsOfMark = ({ object, field }: Pick<Rows, 'object' | 'field'>, { objects }: Pick<MapForNumbers, 'objects'>): string[][] =>
  [field.replaceAll('_', ' '), objects[object]!.fields[field]?.title ?? ''].map((name) => stemsOf(name).filter((one) => !OF_MARKS.has(one))).filter((all) => all.length > 0)
/** What a sentence explains: "Test account" of "Test account. It counts nowhere." */
const wordOf = (text: string): string => text.split('. ', 1)[0]!
/** The names of this mark that stand in a sentence, in stems. */
const marksIn = (text: string, rows: Pick<Rows, 'object' | 'field'>, map: Pick<MapForNumbers, 'objects'>): string[][] => { const said = new Set(stemsOf(text)); return wordsOfMark(rows, map).filter((all) => all.every((one) => said.has(one))) }
/** "Without the orders of our test accounts" speaks of this mark and of these rows. */
function speaksOf(text: string, rows: Rows, table: BusinessObject, { objects, things }: Pick<MapForNumbers, 'objects' | 'things'>): boolean {
  const said = new Set(stemsOf(text))
  const own = new Set([...wordsOfMark(rows, { objects }).flat(), ...stemsOf(objects[rows.object]!.title)])
  return marksIn(text, rows, { objects }).length > 0 && stemsOf([table, ...Object.values(things).filter((one) => isPartOf(one, table))].map(({ title }) => title).join(' ')).some((one) => !own.has(one) && said.has(one))
}

/** The question to a person, with the numbers by their titles. */
export function sayRows({ object: id, field, values, like }: Omit<OpenRows, 'key' | 'numbers'>, titles: readonly string[], { objects }: Pick<MapForNumbers, 'objects'>): string {
  const object = objects[id]
  const column = object?.fields[field]?.title ?? field
  const which = values === null ? `is marked as "${column}"` : `has ${listed(values.map((one) => `"${one}"`), 'or')} as "${column}"`
  return `"${like}" leaves out what ${which} in "${object?.title ?? id}". Does it count in ${listed(titles.map((one) => `"${one}"`), 'and')}?`
}
const listed = (all: readonly string[], joined: string): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} ${joined} ${all.at(-1)!}`)

/** Each value that no row may have, and each mark that none may carry, as all rows of the number have to fulfil it. */
function leavesOut({ where }: SaidNumber, home: Home, map: MapForNumbers, names: ShownNames): Rows[] {
  const states = new Map<string, Rows & { values: string[] }>()
  const marks: Rows[] = []
  const at = (name: string | null): At | null => (name === null ? null : fieldNamed(map, names, home, name))
  for (const condition of where === undefined ? [] : conditionsIn(where) ?? []) {
    const expr = parsed(condition)
    if (expr.kind === 'not') {
      const own = at(columnIn(expr.of))
      if (own?.schema.type === 'boolean') marks.push({ object: own.object, field: own.field, values: null })
    }
    // `not status == "x"` leaves out the same as `status != "x"`
    const [told, no] = expr.kind === 'not' ? [expr.of, '=='] as const : [expr, '!='] as const
    if (told.kind !== 'compare' || told.op !== no || told.right.kind !== 'literal' || told.right.type !== 'text' || told.right.value.length > STATE) continue
    const own = at(columnIn(told.left))
    if (!own || isCurrency(own.field)) continue
    const key = `${own.object}.${own.field}`
    const values = [...(states.get(key)?.values ?? []), told.right.value].sort()
    states.set(key, { object: own.object, field: own.field, values })
  }
  return [...marks, ...states.values()]
}
/** Every column that it names, as `object.field`: it says something about that column already. */
function columnsOf({ formula, where, thing }: SaidNumber, home: Home, map: MapForNumbers, names: ShownNames): Set<string> {
  const over = thing === undefined ? 'object' as const : 'thing' as const
  return new Set([[formula, true], [where ?? '', false]].flatMap(([text, isFormula]) => (namesInText(text as string, { over, isFormula: isFormula as boolean }) ?? []).flatMap(({ name, isNumber }) => {
    const at = isNumber ? null : fieldNamed(map, names, home, name)
    return at ? [`${at.object}.${at.field}`] : []
  })))
}
