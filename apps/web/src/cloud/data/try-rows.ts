/** What a try as somebody says of the databases of an organisation (ACR-5): a line for each table with a rule, and what it means for a question over several of them. */
import type { DataConnection, DataRowsTry } from '@nexgile/platform-client'
import { codeOf, serviceWords } from '../../shell/errors'

/** What one database answered. Null: it could not be tried. */
export type Tried = { connection: Pick<DataConnection, 'id' | 'name' | 'rows'>; found: DataRowsTry | null }

export type Holds =
  | { is: 'only'; column: string; values: readonly string[] }
  | { is: 'only_theirs' | 'same' | 'may_not' | 'refused' | 'own_account' | 'not_ready' | 'not_tried' }
export interface TryLine {
  key: string
  source: string
  /** Null: the line is about the whole database. */
  table: string | null
  rows: number | null
  of: number | null
  holds: Holds
  /** In the words of the platform. */
  message: string | null
}

const WHOLE: Readonly<Record<Exclude<DataRowsTry['state'], 'counted'>, Holds['is']>> = { same: 'same', may_not: 'may_not', not_ready: 'not_ready', own_account: 'own_account' }

/** What stands under "Rows" when nothing was counted. Of a database that gives everybody the same rows nothing has to be counted: this person gets them all, and "none" would say the opposite. */
export const uncounted = ({ is }: Holds): 'web.data.try.all' | 'web.data.try.notCounted' => (is === 'same' ? 'web.data.try.all' : 'web.data.try.notCounted')

export function linesOf({ connection: { id, name }, found }: Tried): TryLine[] {
  const whole = { key: id, source: name, table: null, of: null }
  if (!found) return [{ ...whole, rows: null, holds: { is: 'not_tried' }, message: null }]
  if (found.state !== 'counted') return [{ ...whole, rows: found.state === 'may_not' ? 0 : null, holds: { is: WHOLE[found.state] } as Holds, message: found.message }]
  return found.tables.map(({ schema, name: table, rows, of, only, message }) => ({
    key: JSON.stringify([id, schema, table]), source: name, table: `${schema}.${table}`, rows, of, message,
    holds: rows === null ? { is: 'refused' } : only ? { is: 'only', ...only } : { is: 'only_theirs' },
  }))
}

/** Nobody answered for this one database, so it stands in the list as not tried. That the service itself changes nothing now is the same for all of them. */
export const doesNotAnswer = (error: unknown): boolean => ['network', 'timeout', 'unavailable'].includes(codeOf(error) ?? '') && serviceWords(error) === null

/** Which databases give this person an answer, and which ones refuse: a question over one of each is refused. */
export function openAndClosed(tried: readonly Tried[]): { open: string[]; closed: string[] } {
  const isClosed = (one: Tried): boolean => linesOf(one).some(({ holds: { is } }) => is === 'may_not' || is === 'refused')
  const known = tried.filter(({ found }) => found !== null && found.state !== 'not_ready')
  return { open: known.filter((one) => !isClosed(one)).map(({ connection }) => connection.name), closed: known.filter(isClosed).map(({ connection }) => connection.name) }
}

/** The database that is open first, then the others as they stand in the list. */
export const inOrder = <T extends { id: string }>(connections: readonly T[], firstId: string): T[] => [...connections.filter(({ id }) => id === firstId), ...connections.filter(({ id }) => id !== firstId)]
