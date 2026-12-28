/**
 * Made-up checks for a real database. Whatever row the database lets in, a read with the shape of the draft has to give it: a draft may name
 * the choices of a column only when no other value can stand there (#1662). `MADE_CHECKS=100-200` tries other ones.
 */
import { expect } from 'bun:test'
import { shapeOf } from '@nexgile/agent-ontology/from-sql'
import type { JsonObject } from '../../../contracts/index.ts'
import type { OpenedDatabase } from '../../../sql-reader/index.ts'
import { randomFrom, type Random } from '../../../testing/random.ts'
import type { SqlConnector } from '../index.ts'
import { callOf, rows } from './world.ts'

export interface Dialect {
  textTypes: string[]
  numberTypes: string[]
  name(column: string): string
  /** Names that the system does not take. */
  isNoName?(column: string): boolean
  /** What a check can compare in place of the column itself. */
  madeOfText(column: string): string[]
  madeOfNumber(column: string): string[]
  createTable(table: string, column: string): Promise<unknown>
  insert(table: string, column: string, value: string | null): Promise<unknown>
  /** The database refuses this check, such as one with two orders of letters in one comparison. */
  isNoCheck(error: unknown): boolean
  /** The check, or the type of the column, does not let the value in. */
  isNoValue(error: unknown): boolean
}

const TEXTS = ['a', 'A', 'b', 'B', 'ab', 'AB', ' a', 'a ', '1', '01', '1.0', "it's", '', '2', '-1']
const NUMBERS = ['1', '2', '3', '-1', '-2', '10']
/** Chosen so that a bracket less, or a word more, would make one of another. */
const NAMES = ['v', 'text', 'status', 'lower', 'Größe', 'a "b" (c)', 'a[b]', 'not v']
const quote = (text: string): string => `'${text.replaceAll("'", "''")}'`

function checkOf({ below, pick }: Random, column: string, isText: boolean, made: string[]): string {
  const value = () => (isText ? quote(pick(TEXTS)) : pick(NUMBERS))
  const one = (depth: number): string => {
    // most checks are about the column itself
    const left = below(3) === 0 ? pick(made) : column
    switch (below(depth > 1 ? 6 : 10)) {
      case 0: case 1: case 2: return `${left} in (${Array.from({ length: 1 + below(3) }, value).join(', ')})`
      case 3: case 4: return `${left} = ${value()}`
      case 5: return pick([`${left} <> ${value()}`, `${left} not in (${value()}, ${value()})`, `${column} is null`, `${column} is not null`, `${left} > ${value()}`, `${left} between ${value()} and ${value()}`])
      case 6: return `not (${one(depth + 1)})`
      case 7: return `(${one(depth + 1)}) and ${one(depth + 1)}`
      default: return `${one(depth + 1)} or ${one(depth + 1)}`
    }
  }
  return one(0)
}

export async function tryMadeChecks(dialect: Dialect, reader: OpenedDatabase['reader'], connector: SqlConnector): Promise<void> {
  const [first, last = first] = (process.env.MADE_CHECKS ?? '1-60').split('-').map(Number) as [number, number?]
  let withChoices = 0
  let read = 0
  for (let seed = first; seed <= last; seed++) {
    const random = randomFrom(seed)
    const isText = random.below(3) > 0
    const type = random.pick(isText ? dialect.textTypes : dialect.numberTypes)
    const name = random.pick(NAMES.filter((one) => !dialect.isNoName?.(one)))
    const column = dialect.name(name)
    const made = isText ? dialect.madeOfText(column) : dialect.madeOfNumber(column)
    const checks = Array.from({ length: random.below(4) === 0 ? 2 : 1 }, () => `, check (${checkOf(random, column, isText, made)})`).join('')
    const table = `shop.made_${seed}`
    try {
      await dialect.createTable(table, `${column} ${type}${checks}`)
    } catch (error) {
      if (dialect.isNoCheck(error)) continue
      throw error
    }
    let written = 0
    for (const value of [null, ...(isText ? TEXTS : NUMBERS)]) {
      try {
        await dialect.insert(table, column, value)
        written++
      } catch (error) {
        if (!dialect.isNoValue(error)) throw error
      }
    }
    const { tables: [described] } = await reader.describe([{ schema: 'shop', name: `made_${seed}` }])
    const shape = shapeOf(described!.columns.find((one) => one.name === name)!) as unknown as JsonObject
    const operation = { table, columns: { id: 'id', v: name }, order: [{ column: 'id', direction: 'up' }], limit: 100 }
    const outcome = await connector.read(callOf(operation, {}, { outputSchema: rows({ id: { type: 'integer' }, v: shape }) }))
    if (outcome.kind !== 'done') throw new Error(`${seed}: ${column} ${type}${checks}: ${JSON.stringify(shape)}: ${outcome.message}`)
    expect((outcome.output as JsonObject[]).length).toBe(written)
    withChoices += shape.enum === undefined ? 0 : 1
    read += written
  }
  expect(read).toBeGreaterThan(last - first)
  expect(withChoices).toBeGreaterThan((last - first) / 10)
  if (process.env.MADE_CHECKS) console.log(`${read} rows read, ${withChoices} drafts with choices`)
}
