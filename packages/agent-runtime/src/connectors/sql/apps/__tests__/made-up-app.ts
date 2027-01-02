/** A system that is no database, and lies in DuckDB all the same: what it finds, counts and adds up is what a real one would. So each statement has a second answer, over its whole tables. */
import type { DuckDBConnection } from '@duckdb/node-api'
import type { Taken } from '../../driver.ts'
import { type App, type AppField, type AppTable, type Cell, type Sums, type Test, type Wanted, wordedBy } from '../app.ts'
import { engineType } from '../engine.ts'
import { asked, fill } from './duck.ts'

export interface MadeUpTable extends AppTable { rows: readonly Cell[][] }
/** What a match compares of a company (`matchedCompany`), and what these fields are called in a system that writes something before or behind the name of each field of its customer. */
const COMPARED = ['name', 'street', 'zip', 'town', 'phone'].flatMap((name) => [`${name}_1`, `${name}_2`])
/** The currency and the two exchange rates beside an amount (`ratedCompany`). */
const RATED = ['goal', 'minutes'].flatMap((name) => [`${name}_in`, `${name}_by`, `${name}_per`])
export const addedAs = (named: (name: string) => string): Readonly<Record<string, string>> => Object.fromEntries([...COMPARED, ...RATED].map((name) => [name, named(name)]))
/** A rate has more digits behind the point than money. */
export const isRate = ({ type, digits }: Pick<AppField, 'type' | 'digits'>): boolean => type === 'decimal' && (digits?.[1] ?? 0) > 4
export interface Ways {
  ignoresCase: boolean
  /** It finds too many for a part of the conditions, and has no words for others. */
  isVague?: boolean
  canSum?: boolean
  page?: number
  /** Records without a value come first in every order, and last when it goes down. */
  hasLowestEmpties?: boolean
  /** A sum with more groups is not given. */
  mostGroups?: number
}
const inText = (text: string): string => `'${text.replaceAll("'", "''")}'`

export class MadeUpApp implements App {
  readonly title = 'Madeup'
  readonly schema = 'main'
  readonly keysAtOnce = 40
  readonly ignoresCase: boolean
  readonly empties?: 'lowest'
  /** What it was asked. */
  readonly log: string[] = []
  readonly client = {
    taken: { calls: 0, needs: null } as Taken, bytes: 0, most: Number.POSITIVE_INFINITY, get calls() { return this.taken.calls },
    begin(most = Number.POSITIVE_INFINITY, taken: Taken = { calls: 0, needs: null }) { this.taken = taken; this.most = most },
  }

  constructor(private readonly connection: DuckDBConnection, private readonly tables: readonly MadeUpTable[], private readonly ways: Ways) {
    this.ignoresCase = ways.ignoresCase
    if (ways.hasLowestEmpties) this.empties = 'lowest'
  }
  async fill(): Promise<this> {
    for (const { name, fields, rows } of this.tables) await fill(this.connection, { name, columns: fields.map((field) => ({ name: field.name, type: engineType(field, this.ignoresCase) })), rows })
    return this
  }

  private async ask(sql: string): Promise<Cell[][]> {
    if (++this.client.taken.calls > this.client.most) throw new Error(`more than ${this.client.most} calls`)
    this.log.push(sql)
    return (await asked(this.connection, sql)).rows
  }

  objects() { return Promise.resolve([...this.tables]) }
  object({ name }: { name: string }) { return Promise.resolve(this.tables.find((table) => table.name.toLowerCase() === name.toLowerCase()) ?? null) }

  worded(_: AppTable, test: Test) {
    const isAnyCase = (field: AppField): boolean => this.ignoresCase && !field.keepsCase
    return wordedBy(test, {
      all: (parts) => `(${parts.join(' AND ')})`, any: (parts) => `(${parts.join(' OR ')})`,
      leaf: (one) => {
        const { field: { name, type }, field } = one
        // a number with more digits behind the point than the field has
        const behind = type === 'whole' ? 0 : field.digits?.[1]
        if (behind !== undefined && [...('value' in one ? [one.value] : []), ...('values' in one ? one.values : [])].some((value) => (value.split('.')[1]?.length ?? 0) > behind)) throw new Error(`${name} has ${behind} digits behind the point`)
        if (field.not?.has('filter')) return null
        const exact = (text: string) => ({ text, isExact: true })
        if (!('value' in one) && !('values' in one)) return exact(`"${name}" IS ${one.is === 'empty' ? '' : 'NOT '}NULL`)
        if ('values' in one) return exact(`"${name}" IN (${one.values.map(inText).join(', ')})`)
        if (one.is === 'has' || one.is === 'begins' || one.is === 'ends') {
          const [what, value] = isAnyCase(field) ? [`lower("${name}")`, `lower(${inText(one.value)})`] : [`"${name}"`, inText(one.value)]
          return this.ways.isVague && one.is === 'ends' ? { text: `contains(${what}, ${value})`, isExact: false } : exact(`${{ has: 'contains', begins: 'starts_with', ends: 'ends_with' }[one.is]}(${what}, ${value})`)
        }
        if (type === 'text' && one.is !== '=' && one.is !== '<>') return null
        // it knows no seconds, and gives the whole minute
        if (this.ways.isVague && type === 'moment') return one.is === '=' || one.is === '<>' ? null : { text: `"${name}" ${one.is === '<' ? '<=' : one.is === '>' ? '>=' : one.is} ${inText(one.value)}${one.is.startsWith('<') ? '::timestamptz + interval 1 minute' : '::timestamptz - interval 1 minute'}`, isExact: false }
        return exact(`"${name}" ${one.is} ${inText(one.value)}`)
      },
    })
  }
  canSum(_: AppTable, { by, of }: Sums): boolean {
    return this.ways.canSum !== false && !by.some(({ not }) => not?.has('group')) && !of.some((one) => 'field' in one && one.field.not?.has('sum'))
  }
  callsFor(_: AppTable, rows: number): number { return Math.max(1, Math.ceil(rows / (this.ways.page ?? 100))) }
  async count({ table, where }: Pick<Wanted, 'table' | 'where'>): Promise<number> {
    return Number((await this.ask(`SELECT count(*) FROM "${table.name}"${where === null ? '' : ` WHERE ${where}`}`))[0]![0])
  }
  async *pages({ table, fields, where, top }: Wanted): AsyncIterable<Cell[][]> {
    const order = [...(top?.order ?? []).map(({ field, down, emptyFirst }) => `"${field.name}" ${down ? 'DESC' : 'ASC'} NULLS ${(this.empties ? !down : emptyFirst) ? 'FIRST' : 'LAST'}`), '"Id"']
    const page = this.ways.page ?? 100
    for (let from = 0; ; from += page) {
      const most = top ? Math.min(page, top.rows - from) : page
      if (most <= 0) return
      const rows = await this.ask(`SELECT ${fields.map(({ name }) => `"${name}"`).join(', ')} FROM "${table.name}"${where === null ? '' : ` WHERE ${where}`} ORDER BY ${order.join(', ')} LIMIT ${most} OFFSET ${from}`)
      yield rows
      if (rows.length < most) return
    }
  }
  async sums({ table, where }: Pick<Wanted, 'table' | 'where'>, { by, of }: Sums): Promise<Cell[][] | null> {
    const names = by.map(({ name }) => `"${name}"`)
    const parts = of.map((one) => (one.how === 'records' ? 'count(*)' : `${{ filled: 'count', sum: 'sum', least: 'min', most: 'max' }[one.how]}("${one.field.name}")`))
    const rows = await this.ask(`SELECT ${[...names, ...parts].join(', ')} FROM "${table.name}"${where === null ? '' : ` WHERE ${where}`}${names.length > 0 ? ` GROUP BY ${names.join(', ')}` : ''}`)
    return rows.length > (this.ways.mostGroups ?? 2_000) ? null : rows
  }
  account() { return Promise.resolve({ version: 'Madeup 1', refusal: null, canChange: null, warnings: [] }) }
}
