/**
 * The Neo4j databases of customers in which the facts of knowledge bases lie, or that are asked together with them (KNW-4, #2158), in the program: which
 * base has one, and the lines to them. A connection of the kind `graph` says it, and it holds for the next question. An area that has the part
 * `knowledge_facts` switched off has nothing of it. docs/agents/knowledge-facts.md is the page.
 */
import { type ClassDesk, OF_NO_CASE } from '@nexgile/agent-runtime/classes'
import { mayGoOn } from '@nexgile/agent-runtime/connectors'
import { type Around, IndexAway, testOfStore } from '@nexgile/agent-runtime/connectors/company-index'
import { FactGraphLines, type FactGraphSettings, graphPlace, type GraphLineParts, NEO4J } from '@nexgile/agent-runtime/connectors/fact-graph'
import type { Clock, ConnectionTest, Json, OfTexts, Stops, TestAsked } from '@nexgile/agent-runtime/contracts'
import { StoredSignIns } from '@nexgile/agent-runtime/gateway'
import type { Network, OpenNetwork } from '@nexgile/agent-runtime/http'
import { type FactGraphPlace, type FactGraphPlaces, type GraphThere, lookAtGraph, seesGraph, type TriedGraph, tryToKeep, tryToRead, writtenLike } from '@nexgile/agent-runtime/knowledge-facts'
import { type AreaSecrets, localSecrets } from '@nexgile/agent-runtime/secrets'
import { getConnection, listFactGraphs, namesToTry, type Store } from '@nexgile/agent-runtime/store'
import type { ConnectionSettings, ConnectionsNow } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { SearchInProgram } from './search-part.ts'
import type { Settings } from './settings.ts'

/** For the look of a test: somebody waits for it. */
const TEST_MS = 15_000
/** So many of our things are looked for over there, to see how many are known there. */
const TRIED_NAMES = 200
const NO_WRITE = 'A test of the connection only reads. The page of the knowledge base tries whether facts can be written there.'

interface Base {
  settings: Settings
  now: Pick<ConnectionsNow, 'of'>
  store: Store
  network: Pick<Network, 'fetch'> & Partial<Pick<OpenNetwork, 'mayCall'>>
  secrets: Pick<AreaSecrets, 'toTry'>
  env: Readonly<Record<string, string | undefined>>
  search: Pick<SearchInProgram, 'forSystem'>
  stops: Pick<Stops, 'covering'>
  classes: Pick<ClassDesk, 'whyNotWithBase'>
  clock: Clock
  log: Log
}
/** A connection of the kind `graph`, with settings that were checked when they were saved. */
export interface GraphConnection {
  name: string
  settings: FactGraphSettings
}
interface Limits {
  withinMs: number
  signal: AbortSignal
}

export class FactGraphs implements FactGraphPlaces {
  private readonly lines: FactGraphLines
  private readonly lineParts: Omit<GraphLineParts, 'connectionOf'>
  private readonly signIns: StoredSignIns
  private readonly known = new WeakMap<ConnectionSettings, FactGraphPlace>()

  constructor(private readonly base: Base) {
    const { settings, store, network, secrets, env, clock, log } = base
    this.lineParts = { fetch: network.fetch, mayCall: network.mayCall, now: () => clock.now(), secrets: localSecrets(env, settings.folder) }
    this.lines = new FactGraphLines({
      ...this.lineParts,
      async connectionOf(areaId, name) {
        const row = await store.inArea(areaId, (tx) => getConnection(tx, name), 'graphs.connection')
        if (row?.kind !== 'graph') return null
        const open = { settings: row.settings as unknown as FactGraphSettings, secret: null }
        if (row.secret === null) return open
        const { value, old } = await secrets.toTry(areaId, row.secret)
        return { ...open, secret: value, old: old && mayGoOn(row) ? old : null }
      },
    })
    this.signIns = new StoredSignIns({ store, clock, log })
  }

  /** Without the switch `knowledge_facts` nothing is asked or written there, whatever a page has saved before. */
  isOn(areaId: string): boolean {
    return hasFeature(this.base.settings, areaId, 'knowledge') && hasFeature(this.base.settings, areaId, 'knowledge_facts')
  }
  /** Each of an area once. The settings file and the pages let no base have two. */
  private each(areaId: string): ConnectionSettings[] {
    return this.isOn(areaId) ? this.base.now.of(areaId).all.filter(({ kind }) => kind === 'graph') : []
  }

  of(areaId: string, base: string): FactGraphPlace | null {
    const one = this.each(areaId).find(({ settings }) => settings.base === base)
    return one ? this.placeOf(areaId, one) : null
  }
  all(areaId: string): ReadonlyMap<string, FactGraphPlace> {
    return new Map(this.each(areaId).map((one) => [one.settings.base as string, this.placeOf(areaId, one)]))
  }
  private placeOf(areaId: string, one: ConnectionSettings): FactGraphPlace {
    const known = this.known.get(one)
    if (known) return known
    const made = graphPlace(one.name, one.settings as unknown as FactGraphSettings, async (around, work) => {
      try {
        return await this.lines.with({ areaId, connection: one.name, ...around }, work)
      } catch (error) {
        if (error instanceof IndexAway && error.code === 'sign_in_needed') await this.signIns.tell(areaId, one.name, 'key')
        throw error
      }
    })
    this.known.set(one, made)
    return made
  }

  /** For whoever writes the facts of a base there. */
  readonly isHeld = (areaId: string, connection: string): Promise<boolean> => this.isHeldFor(OF_NO_CASE, areaId, connection)
  /** For a question of the work at hand. */
  readonly isHeldNow = (areaId: string, connection: string): Promise<boolean> => this.isHeldFor({}, areaId, connection)
  /** A person holds it back, or the base has a document whose class may not go there, or the question has one. */
  private async isHeldFor(of: OfTexts, areaId: string, connection: string): Promise<boolean> {
    return (await this.isStopped(areaId, connection)) || (await this.isClosedFor(of, areaId, connection))
  }
  private async isStopped(areaId: string, connection: string): Promise<boolean> {
    return (await this.base.stops.covering({ areaId, connection })) !== null
  }
  private async isClosedFor(of: OfTexts, areaId: string, connection: string): Promise<boolean> {
    const base = this.each(areaId).find(({ name }) => name === connection)?.settings.base as string | undefined
    return base !== undefined && (await this.base.classes.whyNotWithBase(areaId, of, base, connection)) !== null
  }
  /** A document of the base has a class that may not go there, and nobody holds the connection back: what lies there is taken away. */
  readonly mayNotLie = async (areaId: string, connection: string): Promise<boolean> => !(await this.isStopped(areaId, connection)) && (await this.isClosedFor(OF_NO_CASE, areaId, connection))
  /** What of a document or of a question may go there, by the rules of the area. */
  readonly mayLeave = (areaId: string, value: Json, release?: string): Promise<Json | null> => this.base.search.forSystem(areaId, value, release)

  /** The connection of a base. Null: its facts lie only here, and nothing else is asked with them. */
  connectionOf(areaId: string, base: string): GraphConnection | null {
    const one = this.each(areaId).find(({ settings }) => settings.base === base)
    return one ? { name: one.name, settings: one.settings as unknown as FactGraphSettings } : null
  }
  connections(areaId: string): Array<{ name: string; base: string }> {
    return this.each(areaId).map(({ name, settings }) => ({ name, base: settings.base as string }))
  }

  /** For the page of the connections and for whoever watches them. Null: there is no such connection. */
  async test({ areaId, connection, signal }: TestAsked): Promise<ConnectionTest | null> {
    const row = await this.base.store.inArea(areaId, (tx) => getConnection(tx, connection), 'graphs.test')
    if (row?.kind !== 'graph' || !this.isOn(areaId)) return null
    const { tls, reads = null } = row.settings as unknown as FactGraphSettings
    return testOfStore({ title: NEO4J, isEncrypted: tls !== 'off', writes: NO_WRITE }, () => this.lines.with({ areaId, connection, timeoutMs: TEST_MS, ...(signal && { signal }) }, (line, within) => seesGraph(line, reads, within)))
  }

  /** A line with settings and a secret that nobody has saved yet. Nothing of them stays. */
  private async once<T>(areaId: string, { name, settings }: GraphConnection, secret: string, { withinMs, signal }: Limits, work: (ask: <R>(of: Parameters<FactGraphLines['with']>[1], mayWrite?: true) => Promise<R>) => Promise<T>): Promise<T> {
    if (await this.isStopped(areaId, name)) throw new IndexAway('stopped', `A person holds the connection "${name}" back, so nothing leaves over it.`, false)
    const lines = new FactGraphLines({ ...this.lineParts, connectionOf: () => Promise.resolve({ settings, secret }) })
    const around = (mayWrite?: true): Around => ({ areaId, connection: name, timeoutMs: withinMs, signal, ...(mayWrite && { mayWrite }) })
    try {
      return await work((of, mayWrite) => lines.with(around(mayWrite), of) as Promise<never>)
    } finally {
      lines.close()
    }
  }

  /** What stands there, for whoever chooses what agents may see of it. Labels of ours are not in it, whichever base they belong to. */
  async there(areaId: string, connection: GraphConnection, secret: string, limits: Limits): Promise<GraphThere> {
    const ours = await this.ours(areaId, connection.settings)
    const seen = await this.once<GraphThere>(areaId, connection, secret, limits, (ask) => ask((line, within) => lookAtGraph(line, connection.settings.keeps?.prefix ?? null, within)))
    const isOurs = (label: string): boolean => ours.has(label)
    return { ...seen, labels: seen.labels.filter(({ label }) => !isOurs(label)), types: seen.types.flatMap(({ between, ...type }) => { const others = between.filter(({ from, to }) => !isOurs(from) && !isOurs(to)); return others.length > 0 ? [{ ...type, between: others }] : [] }) }
  }

  /** Everything that this base is to do there, once: facts are written and read, and each kind and each relation that agents may see is looked at. */
  async tryOut(areaId: string, connection: GraphConnection, secret: string, chance: string, limits: Limits): Promise<TriedGraph> {
    const { keeps, reads, base } = connection.settings
    const { store } = this.base
    const ours = await this.ours(areaId, connection.settings)
    const taken = Object.values(reads?.kinds ?? {}).find(({ label }) => ours.has(label))
    // who may read them is said by their own base
    if (taken) return { ok: false, code: 'cannot', message: `The nodes with the label "${taken.label}" are facts of the knowledge base "${ours.get(taken.label)}". Whoever may read them asks that one.`, wrote: null, read: null }
    return this.once<TriedGraph>(areaId, connection, secret, limits, async (ask) => {
      let wrote: TriedGraph['wrote'] = null
      if (keeps) {
        const begun = performance.now()
        await ask((line, within) => tryToKeep(line, keeps.prefix, chance, within), true)
        wrote = { ms: Math.max(1, Math.round(performance.now() - begun)) }
      }
      const names = async (kind: string): Promise<Array<Array<string | number>>> => {
        const some = await store.inArea(areaId, (tx) => namesToTry(tx, base, kind, TRIED_NAMES), 'graphs.names')
        const may = some.length === 0 ? [] : ((await this.mayLeave(areaId, some)) as string[] | null)
        return (may ?? []).map(writtenLike)
      }
      const read = reads ? await ask<NonNullable<TriedGraph['read']>>((line, within) => tryToRead(line, reads, names, within)) : null
      return { ok: true, code: null, message: null, wrote, read }
    })
  }
  /** Labels in this database that belong to facts of ours, each with its base. */
  private async ours(areaId: string, settings: FactGraphSettings): Promise<Map<string, string>> {
    const { place } = graphPlace('', settings, () => Promise.reject(new TypeError('nobody asks here')))
    const rows = await this.base.store.inArea(areaId, (tx) => listFactGraphs(tx), 'graphs.ours')
    return new Map(rows.flatMap(({ base, place: its, names }) => (its === place && names ? [names.all, ...Object.values(names.kinds)].map((label) => [label, base] as const) : [])))
  }

  close(): void {
    this.lines.close()
  }
}
