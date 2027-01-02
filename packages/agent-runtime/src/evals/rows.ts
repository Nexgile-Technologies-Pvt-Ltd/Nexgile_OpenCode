/**
 * Questions about tables in a test (DAT-6, docs/agents/tests.md, "The rows that have to come back"): the rows that a test makes up stand in the place of a
 * database, and what a question has given is held against the rows that have to come back.
 *
 * The rows go the way of a table that came as a file: the same check of the query, the same rows for each role, the same engine. So a test needs no
 * database, and no question in it can reach one.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { cellFields, fileOfRows, isWanted, madeUpRows } from '@nexgile/agent-spec/own-tables'
import { type AgentPackage, type BusinessObject, connectionsOfRead, type PackageTest, type Read, type RowsBack, sourceOfPart } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'

const LONGEST_ID = 64

function freeName(wanted: string, taken: Readonly<Record<string, unknown>>): string {
  let name = wanted.slice(0, LONGEST_ID).replace(/-+$/, '')
  for (let number = 2; Object.hasOwn(taken, name); number++) name = `${wanted.slice(0, LONGEST_ID - 6)}-${number}`
  return name
}

/** A read that asks tables. */
export const asksTables = (read: Pick<Read, 'call'> | undefined): boolean => read !== undefined && 'question' in read.call

/**
 * The package as a test with rows of its own runs it. Of a database, every table that agents may ask is there, and one that the test does not name is
 * empty. Of the tables of the package, those that the test does not name stay as they are.
 */
export function withMadeUpRows(pkg: AgentPackage, test: Pick<PackageTest, 'start'>): AgentPackage {
  const made = madeUpRows(pkg, test)
  if (made.size === 0) return pkg
  const connections = { ...pkg.connections!.connections }
  const [objects, reads, tables, things] = [{ ...pkg.objects }, { ...pkg.reads }, { ...pkg.tables }, { ...pkg.things }]
  for (const [connection, rows] of made) {
    const { kind, title } = connections[connection]!
    const isOwn = kind === 'tables'
    // what else the package reads from this database stays with its connection, and is answered by what the test has recorded
    const asked = isOwn ? connection : freeName(`${connection}-rows`, connections)
    if (!isOwn) {
      connections[asked] = { kind: 'tables', title, access: 'itself' } as (typeof connections)[string]
      const moved = (name: string): string => (name === connection ? asked : name)
      for (const [id, read] of Object.entries(reads)) {
        if (!('question' in read.call) || !connectionsOfRead(read).includes(connection)) continue
        const { across } = read.call
        reads[id] = { ...read, connection: moved(read.connection), ...(across && { call: { ...read.call, across: across.map(moved) } }) }
      }
      for (const [id, thing] of Object.entries(things)) {
        things[id] = { ...thing, in: Object.fromEntries(Object.entries(thing.in).map(([part, one]) => [part, sourceOfPart(part, one) === connection ? { ...one, source: asked } : one])) }
      }
    }
    for (const [id, object] of Object.entries(objects)) {
      if (object.questions?.connection !== connection || (isOwn && !Object.hasOwn(rows, id))) continue
      const table = freeName(`rows-of-${id}`, tables)
      tables[table] = fileOfRows(cellFields(object.fields), Object.hasOwn(rows, id) ? rows[id]! : [])
      const fields = Object.fromEntries(Object.entries(object.fields).map(([name, { column: _, ...field }]) => [name, field])) as BusinessObject['fields']
      objects[id] = { ...object, table, fields, questions: { ...object.questions, connection: asked } }
    }
  }
  return { ...pkg, connections: { ...pkg.connections!, connections }, objects, reads, tables, things }
}

type Cell = RowsBack[number][number]

/** Whether each value of the wanted row has one of its own in this row, which may hold more. */
function holdsRow(wanted: readonly Cell[], row: readonly (string | null)[]): boolean {
  return placeEach(wanted.length, (at) => row.flatMap((cell, index) => (isWanted(wanted[at]!, cell) ? [index] : []))).every((place) => place !== null)
}

/** Gives each of `count` things a place of its own among those that fit it, for as many as possible. Null: there is none left. */
function placeEach(count: number, fits: (thing: number) => readonly number[]): Array<number | null> {
  const ownerOf = new Map<number, number>()
  const take = (thing: number, tried: Set<number>): boolean => {
    for (const place of fits(thing)) {
      if (tried.has(place)) continue
      tried.add(place)
      const owner = ownerOf.get(place)
      if (owner !== undefined && !take(owner, tried)) continue
      ownerOf.set(place, thing)
      return true
    }
    return false
  }
  for (let thing = 0; thing < count; thing++) take(thing, new Set())
  const places = new Array<number | null>(count).fill(null)
  for (const [place, thing] of ownerOf) places[thing] = place
  return places
}

/** What differs between the rows that have to come back and those that did, in a sentence. Null: nothing. */
export function differenceOfRows({ rows: wanted, in_order: inOrder }: { rows: RowsBack; in_order?: true | undefined }, found: ReadonlyArray<readonly (string | null)[]>): string | null {
  const fits = wanted.map((row) => found.flatMap((one, index) => (holdsRow(row, one) ? [index] : [])))
  const places = placeEach(wanted.length, (at) => fits[at]!)
  const missing = wanted.filter((_, at) => places[at] === null)
  const taken = new Set(places)
  const others = found.filter((_, at) => !taken.has(at))
  if (missing.length === 0 && others.length === 0) return inOrder && !fits.every((all, at) => all.includes(at)) ? `gave the rows in another order: ${shown(found)}.` : null
  return [
    `gave ${found.length === 0 ? 'no row' : found.length === 1 ? 'one row' : `${found.length} rows`}, and ${wanted.length === 0 ? 'nothing' : wanted.length === 1 ? 'one row' : `${wanted.length} rows`} should come back.`,
    ...(missing.length > 0 ? [`Missing: ${shown(missing)}.`] : []),
    ...(others.length > 0 ? [`Not expected: ${shown(others)}.`] : []),
  ].join(' ')
}

const MOST_SHOWN = 5
const LONGEST_CELL = 60
const shown = (rows: ReadonlyArray<readonly Cell[]>): string => {
  const cell = (value: Cell): string => { const text = value === null ? null : String(value); return text === null ? 'nothing' : text.length > LONGEST_CELL ? `${startOf(text, LONGEST_CELL)}…` : text }
  return `${rows.slice(0, MOST_SHOWN).map((row) => `(${row.map(cell).join(', ')})`).join(', ')}${rows.length > MOST_SHOWN ? ` and ${rows.length - MOST_SHOWN} more` : ''}`
}

/** The rows that the questions among these reads have given, the first one first. */
export function rowsGiven(pkg: Pick<AgentPackage, 'reads'>, reads: ReadonlyArray<{ read: string; output: Json }>): Json[] {
  return reads.flatMap(({ read, output }) => {
    if (!Object.hasOwn(pkg.reads, read) || !asksTables(pkg.reads[read])) return []
    const rows = output !== null && typeof output === 'object' && !Array.isArray(output) ? (output as JsonObject).rows : undefined
    return Array.isArray(rows) ? [rows as Json] : []
  })
}
