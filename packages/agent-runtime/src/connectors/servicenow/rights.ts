/**
 * Whether the account may search by a column, and sort by it. In ServiceNow these are rights of their own beside the one to read it
 * (`query_match` and `query_range`), and without them there is no error: that part of the query is ignored, or nothing comes back. A
 * condition that holds for every record, and one that holds for none, tell both from an honest answer. (docs/agents/servicenow.md)
 */
import { CallFailure } from '../failure.ts'
import type { ColumnKind, Dictionary } from './columns.ts'
import type { Instance } from './instance.ts'

/** What the rights are looked up with. */
export interface Searching {
  instance: Pick<Instance, 'name' | 'finds'>
  place: string
  account: string
}

/** `query_match` is for exact values, `query_range` for everything else and for sorting. */
export type SearchRight = 'query_match' | 'query_range'
export interface SearchedColumn {
  path: string
  kind: ColumnKind
}
/** A column and what a query needs for it. */
export type Searched = readonly [column: SearchedColumn, right: SearchRight]

/** Where a call looks things up. */
export interface Place {
  instance: Instance
  dictionary: Dictionary
  rights: SearchRights
  /** Tells one instance from another in the dictionary. */
  place: string
  /** Tells one account of the instance from another. */
  account: string
}

/** Every list is sorted by this, so that its pages fit together. */
export const RECORD_KEY: Searched = [{ path: 'sys_id', kind: 'text' }, 'query_range']

/** A right that was seen counts so long. One that is missing is looked for again at each call, because somebody may be adding it. */
const FRESH_MS = 24 * 3_600_000

/** Two values of a kind, the smaller one first. Yes and no, and references, have none: nobody asks for a range of them. */
const BOUNDS: Partial<Record<ColumnKind, readonly [low: string, high: string]>> = {
  text: ['a', 'b'],
  whole: ['0', '1'],
  decimal: ['0', '1'],
  day: ['2000-01-01', '2000-01-02'],
  moment: ['2000-01-01 00:00:00', '2000-01-02 00:00:00'],
}

export class SearchRights {
  private readonly seen = new Map<string, number>()

  constructor(private readonly now: () => Date) {}

  /** After an answer without a record: rejects with `not_allowed` when this account would get none in any case. */
  async checkEmpty(at: Searching, table: string, searched: readonly Searched[]): Promise<void> {
    const askable = searched.map(([column, right]): Searched => [column, BOUNDS[column.kind] ? right : 'query_match'])
    const unseen = [...new Map(askable.map((one) => [this.keyOf(at, table, one, 'finds'), one])).entries()].filter(([key]) => !this.isFresh(key))
    if (unseen.length === 0) return
    const finds = (query: string) => at.instance.finds(table, query)
    if (await finds(unseen.map(([, one]) => forEvery(one)).join('^'))) return unseen.forEach(([key]) => this.keep(key))
    // no record in the whole table: there is nothing to see a right by, and "none" is true
    if (!(await finds(''))) return
    for (const [key, one] of unseen) {
      const [column, right] = one
      const { path } = column
      if (await finds(forEvery(one))) this.keep(key)
      // a column that is empty in every record has no range, and that is no missing right
      else if (right === 'query_match' || (await finds(`${path}ISNOTEMPTY`)) || !(await finds(forEvery([column, 'query_match'])))) {
        throw new CallFailure('refused', 'not_allowed', `The account may not search "${table}" by "${path}" in ${at.instance.name}: a condition that holds for every record finds none either. So nobody knows whether there is such a record. The role of the account needs the right "${right}" for this column.`)
      }
    }
  }

  /** The first of these columns by which the account may not sort, or null. */
  async unsorted(at: Searching, table: string, order: readonly SearchedColumn[]): Promise<string | null> {
    for (const column of order) if (await this.isIgnored(at, table, [column, 'query_range'])) return column.path
    return null
  }

  /** Whether a condition on this column is left out without a word, so that it finds too much, or too little when it stands behind an "or". */
  async isIgnored(at: Searching, table: string, searched: Searched): Promise<boolean> {
    const [{ path, kind }, right] = searched
    const bounds = BOUNDS[kind]
    const key = this.keyOf(at, table, searched, 'sorts')
    if ((right === 'query_range' && !bounds) || this.isFresh(key)) return false
    // holds for no record: what comes back was not asked for
    if (await at.instance.finds(table, right === 'query_match' ? `${path}ISEMPTY^${path}ISNOTEMPTY` : `${path}<=${bounds![0]}^${path}>=${bounds![1]}`)) return true
    this.keep(key)
    return false
  }

  private keyOf({ place, account }: Searching, table: string, [{ path }, right]: Searched, what: string): string {
    return JSON.stringify([place, account, table, path, right, what])
  }

  private isFresh(key: string): boolean {
    return this.now().getTime() - (this.seen.get(key) ?? -Infinity) < FRESH_MS
  }

  private keep(key: string): void {
    this.seen.set(key, this.now().getTime())
  }
}

/** A condition that every record fulfils, or for a range every record in which the column is not empty. */
function forEvery([{ path, kind }, right]: Searched): string {
  if (right === 'query_match') return `${path}ISEMPTY^OR${path}ISNOTEMPTY`
  const [low, high] = BOUNDS[kind]!
  return `${path}<=${high}^OR${path}>=${low}`
}
