/**
 * The desk behind the page "Questions in plain language" of a connection (KNW-6, docs/agents/questions.md#in-the-console): what people can ask a database
 * about, by the releases of the area, and a first description of a table that nobody has described yet.
 *
 * What a table means stands in a package that people have approved, and nowhere else. So this desk writes nothing: a description that is made here goes into
 * a file, and with it into the map of a project in Studio.
 */
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { listIdentities, type Store } from '@nexgile/agent-runtime/store'
import type { TableName } from '@nexgile/agent-ontology/from-sql'
import type { TablesListed } from '@nexgile/agent-spec/studio-link'
import type { Log } from '../log.ts'
import { askedAgents, type AskedAgent, type Behind, describedAt, type TableDescribed, type TableNamed, tablesNamed } from './described.ts'
import { type Drafted, draftOf, listOf, LOOK_MS, whyNotRead } from './drafted.ts'

export { MOST_DRAFTED } from './drafted.ts'

interface Parts {
  releases: Pick<StoredReleases, 'inUse'>
  store: Pick<Store, 'inArea'>
  connectors: Pick<Connectors, 'catalogueOf'>
  clock: Clock
  log: Log
  /** The day in the time zone of an area, as `2026-12-31`. */
  dayIn(area: string): string
}
interface Place { area: string; connection: string }

/** `busy`: somebody looks at this database already. `not_read`: it gave no answer, and the words say why. */
export type Looked<T> = { kind: 'seen'; seen: T } | { kind: 'busy' } | { kind: 'not_read'; message: string }

export class TableDesk {
  private readonly looking = new Set<string>()

  constructor(private readonly parts: Parts) {}

  async named(place: Place): Promise<{ tables: TableNamed[]; agents: AskedAgent[]; packages: Array<{ name: string; title: string; version: string }> }> {
    const behind = await this.behind(place)
    const [tables, agents] = [tablesNamed(behind), askedAgents(behind)]
    const used = new Set([...tables, ...agents].map((one) => one.package))
    return { tables, agents, packages: behind.packages.flatMap(({ manifest: { name, title, version } }) => (used.has(name) ? [{ name, title, version }] : [])) }
  }

  async at(place: Place, table: string): Promise<TableDescribed[]> {
    return describedAt(await this.behind(place), table)
  }

  list(place: Place, by: string): Promise<Looked<TablesListed>> {
    return this.look(place, by, { does: 'list' }, (database) => listOf(database))
  }

  draft(place: Place, tables: readonly TableName[], by: string): Promise<Looked<Drafted>> {
    return this.look(place, by, { does: 'draft', tables: tables.length }, (database, signal) => draftOf(database, tables, this.parts.clock.now(), signal))
  }

  private async behind({ area, connection }: Place): Promise<Behind> {
    const { releases, store } = this.parts
    const [packages, identities] = await Promise.all([releases.inUse(area, { active: true }), store.inArea(area, (tx) => listIdentities(tx), 'tables.identities')])
    return { packages, identities, connection, day: this.parts.dayIn(area) }
  }

  /** One after the other for each database: a look reads many documents. It stands in the record before the database hears of it. */
  private async look<T>({ area, connection }: Place, by: string, what: Record<string, string | number>, work: (database: Awaited<ReturnType<Connectors['catalogueOf']>>, signal: AbortSignal) => Promise<T>): Promise<Looked<T>> {
    const { store, connectors, clock, log } = this.parts
    const key = JSON.stringify([area, connection])
    if (this.looking.has(key)) return { kind: 'busy' }
    this.looking.add(key)
    try {
      await store.inArea(area, (tx) => addAreaEvent(tx, clock, { type: 'connection.tables_looked_at', v: 1, actor: { kind: 'person', id: by }, details: { connection, ...what } }), 'tables.look')
      const signal = AbortSignal.timeout(LOOK_MS)
      const seen = await work(await connectors.catalogueOf(area, connection, signal), signal)
      log.info('tables_looked_at', { area, connection, by, ...what })
      return { kind: 'seen', seen }
    } catch (error) {
      const message = whyNotRead(error)
      if (message === null) throw error
      return { kind: 'not_read', message }
    } finally {
      this.looking.delete(key)
    }
  }
}
