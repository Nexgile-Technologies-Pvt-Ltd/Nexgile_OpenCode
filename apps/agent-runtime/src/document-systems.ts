/**
 * The document systems of the areas in the program (KBS-8, #2001): SharePoint, Google Drive, Confluence and Notion, from which sources of knowledge bases read. A connection of the kind
 * `document_system` says which one it is and with whose account it is read. No agent and no package can call it: only sources read with it, and administrators choose from it what a source
 * takes. An area that has the part `knowledge` switched off has nothing of it. docs/agents/document-systems.md is the page.
 */
import { connectionWithSecret } from '@nexgile/agent-runtime/connectors'
import { DocumentSystems, type DocumentSystemSettings, type SystemConnection, testOfSystem } from '@nexgile/agent-runtime/connectors/document-systems'
import type { Clock, ConnectionTest, Stops, TestAsked } from '@nexgile/agent-runtime/contracts'
import { StoredSignIns } from '@nexgile/agent-runtime/gateway'
import type { Network } from '@nexgile/agent-runtime/http'
import { aboutSystem, type OpensSystems, type OpenSystem, SystemProblem } from '@nexgile/agent-runtime/knowledge-sources'
import type { AreaSecrets } from '@nexgile/agent-runtime/secrets'
import type { Store } from '@nexgile/agent-runtime/store'
import type { ConnectionsNow } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  now: Pick<ConnectionsNow, 'of'>
  store: Store
  network: Pick<Network, 'fetch'>
  secrets: Pick<AreaSecrets, 'toTry'>
  stops: Pick<Stops, 'covering'>
  clock: Clock
  log: Log
}

export class DocumentSystemsOfAreas implements OpensSystems {
  private readonly systems: DocumentSystems
  private readonly withSecret: ReturnType<typeof connectionWithSecret>

  constructor(private readonly base: Base) {
    const { store, network, secrets, clock, log } = base
    this.withSecret = connectionWithSecret({ store, secretOf: (areaId, name) => secrets.toTry(areaId, name), kind: 'document_system' })
    const signIns = new StoredSignIns({ store, clock, log })
    this.systems = new DocumentSystems({
      fetch: network.fetch,
      now: () => clock.now(),
      connectionOf: (areaId, name) => this.connectionOf(areaId, name),
      onRefused: (areaId, connection) => void signIns.tell(areaId, connection, 'key'),
    })
  }

  /** From which an administrator of the area chooses what a source reads. */
  connectionsOf(areaId: string): Array<{ connection: string; system: string; title: string }> {
    if (!hasFeature(this.base.settings, areaId, 'knowledge')) return []
    return this.base.now.of(areaId).all.flatMap(({ kind, name, settings }) => {
      if (kind !== 'document_system') return []
      const { system } = settings as unknown as DocumentSystemSettings
      return [{ connection: name, system, title: aboutSystem(system).title }]
    }).toSorted((a, b) => (a.connection < b.connection ? -1 : 1))
  }

  private async connectionOf(areaId: string, name: string): Promise<SystemConnection | null> {
    if (!hasFeature(this.base.settings, areaId, 'knowledge')) return null
    const connection = await this.withSecret(areaId, name)
    return connection && { ...connection, settings: connection.settings as unknown as DocumentSystemSettings }
  }

  /** Rejects with a `SystemProblem`: also while a person holds the connection back. */
  async open(areaId: string, connection: string, given: { signal?: AbortSignal } = {}): Promise<OpenSystem> {
    if ((await this.base.stops.covering({ areaId, connection })) !== null) throw new SystemProblem('held', `A person holds the connection "${connection}" back, so nothing leaves over it.`)
    return this.systems.open(areaId, connection, given)
  }

  /** The same for a file that stays there, and of which somebody reads parts. */
  async session(areaId: string, connection: string, signal?: AbortSignal): ReturnType<DocumentSystems['session']> {
    if ((await this.base.stops.covering({ areaId, connection })) !== null) throw new SystemProblem('held', `A person holds the connection "${connection}" back, so nothing leaves over it.`)
    return this.systems.session(areaId, connection, signal)
  }

  /** For the page of the connections and for whoever watches them. Null: there is no such connection. */
  async test({ areaId, connection, signal }: TestAsked): Promise<ConnectionTest | null> {
    const given = await this.connectionOf(areaId, connection)
    if (!given) return null
    const { settings, secret, old } = given
    return testOfSystem(settings, this.systems.newSessionOf({ settings, secret }, signal), old && { until: old.until ?? null, calls: this.systems.newSessionOf({ settings, secret: old.value }, signal) })
  }
}
