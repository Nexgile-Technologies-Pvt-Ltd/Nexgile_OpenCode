/**
 * What works out a statement over the rows that a system gave: a process of its own that reaches nothing, writes nothing down and ends with the answer (ACR-2, `data-across`).
 */
import type { RawAnswer } from '../driver.ts'
import type { AppField, Cell } from './app.ts'

export interface EngineTable {
  name: string
  /** `type`: as DuckDB writes it. */
  columns: ReadonlyArray<{ name: string; type: string }>
  rows: readonly Cell[][]
}
export interface EngineAsk {
  /** In the SQL of DuckDB. It only reads, and its only tables are these. */
  sql: string
  tables: readonly EngineTable[]
  /** The most rows of the answer. */
  limit: number
  /** In which zone a day begins. */
  zone: string
  timeoutMs: number
}
/** Rejects with a `SqlFailure`, or with the reason of `signal`. */
export type WorkOut = (ask: EngineAsk, signal: AbortSignal) => Promise<Pick<RawAnswer, 'columns' | 'rows' | 'more'>>

export function engineType({ type, digits: [all, behind] = [38, 6], keepsCase }: Pick<AppField, 'type' | 'digits' | 'keepsCase'>, ignoresCase: boolean): string {
  switch (type) {
    // for a system in which "Berlin" and "BERLIN" are one, they are one here too
    case 'text': return ignoresCase && !keepsCase ? 'VARCHAR COLLATE NOCASE' : 'VARCHAR'
    case 'whole': return 'BIGINT'
    case 'decimal': return `DECIMAL(${Math.min(38, Math.max(all, behind))}, ${Math.min(38, behind)})`
    case 'double': return 'DOUBLE'
    case 'yes_no': return 'BOOLEAN'
    case 'day': return 'DATE'
    case 'clock': return 'TIME'
    case 'moment': return 'TIMESTAMPTZ'
    case 'local': return 'TIMESTAMP'
  }
}
/** Of a sum: with room for all of them. */
export const sumType = ({ type, digits: [, behind] = [38, 6] }: Pick<AppField, 'type' | 'digits'>): string => (type === 'whole' ? 'HUGEINT' : type === 'decimal' ? `DECIMAL(38, ${Math.min(38, behind)})` : 'DOUBLE')
