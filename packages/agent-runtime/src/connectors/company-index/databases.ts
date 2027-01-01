/**
 * The lines to the stores that are databases with a protocol of their own. A few connections stay open for the next question of each connection of
 * an area, and go when its settings or its secret have changed.
 */
import { IndexAway } from '../../search/stores/index.ts'
import { within } from '../deadline.ts'
import { notNamed, whyNoSettings } from '../failure.ts'
import { type Around, MachineTokens, type LineParts } from './line.ts'
import { MongoPool } from './mongo-line.ts'
import { MysqlPool } from './mysql-line.ts'
import { Neo4jPool } from './neo4j-line.ts'
import type { Database, Opening } from './pool.ts'
import { PostgresPool } from './postgres-line.ts'
import { type StoreName, wayOf } from './settings.ts'

function databaseFor(opening: Opening): Database<unknown> {
  switch (opening.settings.store) {
    case 'mongodb-atlas': return new MongoPool(opening)
    case 'singlestore': return new MysqlPool(opening)
    case 'neo4j': return new Neo4jPool(opening)
    default: return new PostgresPool(opening)
  }
}

/** What the driver of each takes when the settings name no port. */
const USUAL_PORTS: Partial<Record<StoreName, number>> = { 'mongodb-atlas': 27_017, neo4j: 7687, singlestore: 3306, yugabytedb: 5433 }

/** The lines of all areas to databases. */
export class DatabaseLines {
  private readonly pools = new Map<string, { key: string; pool: Database<unknown> }>()
  private readonly tokens: MachineTokens

  constructor(private readonly parts: LineParts) {
    this.tokens = new MachineTokens(parts)
  }

  /** The connection is read again for each call, so another secret works at once. */
  private async databaseOf({ areaId, connection, uses }: Around, title: string): Promise<Database<unknown>> {
    const open = await this.parts.connectionOf(areaId, connection).catch((error: unknown) => {
      const { code, message, mayPass } = whyNoSettings(error, connection)
      throw new IndexAway(code, message, mayPass)
    })
    if (!open) throw new IndexAway('no_connection', `The area has no connection "${connection}".`, false)
    const { settings } = open
    if (this.parts.mayCall?.(settings.host!, settings.port ?? USUAL_PORTS[settings.store] ?? 5432) === false) {
      const { code, message } = notNamed(settings.host!, title)
      throw new IndexAway(code, message, false)
    }
    const secret = uses === 'old' ? (open.old?.value ?? null) : open.secret
    const isMachine = wayOf(settings.sign_in) === 'machine'
    if (!isMachine && secret === null) throw new IndexAway('no_secret', `The connection to ${title} needs a secret, and none is stored.`, false)
    const place = JSON.stringify([areaId, connection, uses ?? null])
    const key = JSON.stringify([settings, secret])
    const known = this.pools.get(place)
    if (known?.key === key) return known.pool
    known?.pool.close()
    const password = isMachine ? () => this.tokens.of(settings) : () => Promise.resolve(secret!)
    const pool = databaseFor({ settings, password })
    this.pools.set(place, { key, pool })
    return pool
  }

  private timed(around: Around): AbortSignal {
    return AbortSignal.any([AbortSignal.timeout(around.timeoutMs), ...(around.signal ? [around.signal] : [])])
  }
  private over(error: unknown, signal: AbortSignal, around: Around, title: string): Error {
    if (around.signal?.aborted) return new IndexAway('canceled', 'The search was ended.', false)
    if (signal.aborted) return new IndexAway('timeout', `${title} did not answer within ${Math.round(around.timeoutMs / 100) / 10} seconds.`, true)
    return error as Error
  }

  /** Rejects with an `IndexAway` or a `StoreProblem`. `Line`: the one that the store of the connection speaks. */
  async with<Line, T>(around: Around, title: string, work: (line: Line, signal: AbortSignal) => Promise<T>): Promise<T> {
    const signal = this.timed(around)
    let database: Database<unknown> | null = null
    try {
      database = await within(this.databaseOf(around, title), signal)
      return await (database as Database<Line>).with(signal, around, title, (line) => work(line, signal))
    } catch (error) {
      if (signal.aborted) throw this.over(error, signal, around, title)
      throw database?.problem(error, title) ?? error
    }
  }

  close(): void {
    for (const { pool } of this.pools.values()) pool.close()
    this.pools.clear()
  }
}
