/**
 * PRV-8 (#2530): somebody writes down that "void" of a job means "entered by mistake, it does not count". The number "Jobs" was approved before, looks at no such column, and counts these jobs on. So
 * it is said where somebody reads that number, and where they read the table with the explanation: there stand all numbers that it makes wrong. Whether they are wrong only a person knows, so it keeps
 * nobody from approving.
 */
import type { OrgTx } from '@nexgile/db'
import type { OpenPoint } from '@nexgile/agent-ontology/entry'
import { type Askable, calledMoney, canBePassedBy, type PassedBy, passedBy } from '@nexgile/agent-spec/asked'
import type { CompanyMapKey } from '@nexgile/platform-client'
import type { OpenSources } from './access.ts'
import { askableFrom, type EntryToAsk } from './across/map.ts'
import { isGroup, nameOf, partsIn } from './needs.ts'
import { entriesBeside, type MapRow, namersOf, readEntries, titleOf } from './store.ts'

/** A number names the tables that its links lead to, such as the customer of the order of a line. */
const MOST_STEPS = 3
const MOST_NUMBERS = 200
const MOST_NAMES = 4

const keyOf = ({ entry }: MapRow): CompanyMapKey => ({ kind: entry.kind, id: entry.content.id })
/** As it is written now, for everybody: nothing of what is said here stands in the words that an entry can have out of a closed document (`withoutPapers`). */
const asked = ({ entry, digest }: MapRow): EntryToAsk => ({ kind: entry.kind, id: entry.content.id, title: titleOf(entry.content), digest, content: entry.content, more: false, missing: [] })
/** The tables that an entry leads to. */
const tablesOf = ({ entry: { kind, content } }: MapRow): string[] =>
  (kind === 'object' ? [content.id] : kind === 'thing' ? partsIn(content).map(({ object }) => object) : kind === 'link' ? [content.from, content.to].flatMap((side) => (isGroup(side) && typeof side.object === 'string' ? [side.object] : [])) : [])
const called = (names: readonly string[]): string => {
  const some = names.slice(0, names.length > MOST_NAMES ? MOST_NAMES - 1 : MOST_NAMES).map((name) => `"${name.replaceAll('"', '')}"`)
  const all = names.length > some.length ? [...some, `${names.length - some.length} more`] : some
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`
}

/** These entries and what lies around them, until `isThere` or so many steps away. A question over a part of the map gives the same as one over the whole, when all that it needs is in the part. */
async function around(tx: OrgTx, open: OpenSources, start: readonly MapRow[], isThere: (askable: Askable) => boolean): Promise<Askable> {
  const all = new Map(start.filter(({ removed }) => !removed).map((row) => [nameOf(keyOf(row)), row]))
  const add = (rows: readonly MapRow[]) => { for (const row of rows) if (!row.removed && !all.has(nameOf(keyOf(row)))) all.set(nameOf(keyOf(row)), row) }
  const seen = new Set<string>()
  for (let step = 1; ; step++) {
    const tables = [...new Set([...all.values()].flatMap(tablesOf))].map((id) => `object/${id}`)
    add(await readEntries(tx, tables.filter((name) => !all.has(name)).map((name) => ({ kind: 'object', id: name.slice('object/'.length) })), open))
    const made = askableFrom([...all.values()].map((row) => asked(row))).askable
    const fresh = tables.filter((name) => !seen.has(name))
    // what stands on an invoice counts for its lines, and only the link between them says that they are lines
    if ((step > 1 && isThere(made)) || step > MOST_STEPS || fresh.length === 0) return made
    for (const name of fresh) seen.add(name)
    add(await entriesBeside(tx, fresh, open))
  }
}

export async function looksPastOf(tx: OrgTx, open: OpenSources, row: MapRow, named: readonly MapRow[]): Promise<OpenPoint[]> {
  const { kind, content } = row.entry
  if (kind === 'number') return ofNumber(await around(tx, open, [row, ...named], ({ numbers, overThings }) => [...numbers, ...(overThings?.numbers ?? [])].some(({ id }) => id === content.id)), content.id)
  if (kind !== 'object' || !canBePassed(row)) return []
  const beside = await entriesBeside(tx, [`object/${content.id}`], open)
  // also those of the tables beside it: the amounts of the lines are added up whatever stands on their invoice
  const names = new Set([`object/${content.id}`, ...beside.flatMap((one) => (one.entry.kind === 'thing' ? [nameOf(keyOf(one))] : tablesOf(one).map((id) => `object/${id}`)))])
  const keys = (await namersOf(tx, open, 'entries', [...names])).flatMap(({ key }) => (key.kind === 'number' ? [key] : []))
  if (keys.length === 0) return []
  const numbers = await readEntries(tx, keys.slice(0, MOST_NUMBERS), open)
  const askable = await around(tx, open, [row, ...beside, ...numbers], ({ numbers: made, overThings }) => made.length + (overThings?.numbers.length ?? 0) >= numbers.length)
  return ofTable(content.id, numbers.flatMap(({ entry }) => passedBy(entry.content.id, askable).map((one) => ({ ...one, number: titleOf(entry.content) }))))
}
/** Nothing else is read for a table of which nobody has explained such a column. */
const canBePassed = (row: MapRow): boolean => askableFrom([asked(row)]).askable.tables.some((table) => table.id === row.entry.content.id && canBePassedBy(table))
/** And a number that adds up cents and calls them EUR (#2539): it reads a hundred times too large in every answer. */
const inCents = (askable: Askable, id: string): OpenPoint[] => {
  const wrong = calledMoney(id, askable)
  return wrong === null ? [] : [{
    kind: 'warning', code: 'in_cents', field: 'unit', risk: 'middle',
    text: `"${wrong.field}" of "${wrong.table}" is kept in cents, and the unit of this number is "${wrong.unit}". So it reads a hundred times too large. Say of "${wrong.field}" in the table that it is kept in cents: then every answer has it in full. Or divide the formula by 100, or write "cents" as the unit.`,
  }]
}
const ofNumber = (askable: Askable, id: string): OpenPoint[] => [...inCents(askable, id), ...passedBy(id, askable).map(({ table, field, says }): OpenPoint => ({
  kind: 'warning', code: 'looks_past', field: 'where', risk: 'middle',
  text: `The map says of "${field}" of "${table}": "${says}" This number does not look at that, and counts every row. When some of them do not count, leave them out in its condition. When all of them are meant, say so in its description, and name "${field}" there.`,
}))]
const ofTable = (object: string, all: ReadonlyArray<PassedBy & { number: string }>): OpenPoint[] =>
  [...Map.groupBy(all.filter((one) => one.object === object), ({ name }) => name)].map(([name, numbers]) => ({
    kind: 'warning', code: 'looks_past', field: `fields.${name}`, risk: 'middle',
    text: `Every row counts in ${called(numbers.map(({ number }) => number))}, whatever stands in "${numbers[0]!.field}", and its explanation says that some of them do not count. Leave those rows out in the condition of the number, or say in its description that all of them are meant, and name "${numbers[0]!.field}" there.`,
  }))
