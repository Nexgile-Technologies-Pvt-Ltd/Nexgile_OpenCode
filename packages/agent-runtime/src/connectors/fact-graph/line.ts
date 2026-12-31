/** The lines to the Neo4j databases in which facts of knowledge bases lie (KNW-4): the same ones as to an index in such a database, with the same limits. */
import { createHash } from 'node:crypto'
import { DatabaseLines } from '../company-index/databases.ts'
import type { Around, LineParts, OpenConnection } from '../company-index/line.ts'
import type { GraphLine } from '../../search/stores/index.ts'
import { TITLE } from '../../search/stores/neo4j-ask.ts'
import type { FactGraphPlace } from '../../knowledge-facts/graph/place.ts'
import type { FactGraphSettings } from './settings.ts'

export interface OpenGraph extends Omit<OpenConnection, 'settings'> {
  settings: FactGraphSettings
}
export interface GraphLineParts extends Omit<LineParts, 'connectionOf'> {
  connectionOf(areaId: string, connection: string): Promise<OpenGraph | null>
}

export class FactGraphLines {
  private readonly lines: DatabaseLines
  constructor({ connectionOf, ...parts }: GraphLineParts) {
    this.lines = new DatabaseLines({
      ...parts,
      async connectionOf(areaId, connection) {
        const open = await connectionOf(areaId, connection)
        if (!open) return null
        const { keeps: _, reads: __, base, ...line } = open.settings
        return { ...open, settings: { ...line, base, use: 'write', sign_in: 'password' } }
      },
    })
  }
  /** Rejects with an `IndexAway` or a `StoreProblem`. */
  with<T>(around: Around, work: (line: GraphLine, signal: AbortSignal) => Promise<T>): Promise<T> {
    return this.lines.with(around, TITLE, work)
  }
  close(): void {
    this.lines.close()
  }
}

/** The same database at the same address, whoever signs in there. */
export const placeOfGraph = ({ host, port, database }: Pick<FactGraphSettings, 'host' | 'port' | 'database'>): string => createHash('sha256').update(JSON.stringify(['neo4j', host.toLowerCase(), port ?? null, database])).digest('hex')
export function graphPlace(connection: string, settings: FactGraphSettings, run: FactGraphPlace['run']): FactGraphPlace {
  const { host, port, database, keeps = null, reads = null } = settings
  return { connection, title: TITLE, named: `${TITLE}, database "${database}"`, whose: `${TITLE} at ${host}${port === undefined ? '' : `:${port}`}, database "${database}"`, place: placeOfGraph(settings), keeps, reads, run }
}
