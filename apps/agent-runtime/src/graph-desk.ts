/**
 * How an administrator says where the facts of a knowledge base lie, and what agents may see of a graph that is there already (KNW-4,
 * docs/agents/knowledge-facts.md, "In a Neo4j of your own"). The database is tried with what they have typed, before any of it is kept. The connection
 * itself is a setting of the area with its rules, as each other connection.
 */
import { createHmac, randomBytes } from 'node:crypto'
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import { IndexAway, StoreProblem } from '@nexgile/agent-runtime/connectors/company-index'
import { type FactGraphSettings, graphOfBase, NEO4J, placeOfGraph } from '@nexgile/agent-runtime/connectors/fact-graph'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import type { FactGraphNow, FactGraphWriter, GraphThere, TriedGraph } from '@nexgile/agent-runtime/knowledge-facts'
import { listBases, type Store, type TakenBy } from '@nexgile/agent-runtime/store'
import type { FactGraphs, GraphConnection } from './fact-graphs.ts'
import type { Log } from './log.ts'
import type { ConnectionAnswer, SavedConnections } from './saved-connections.ts'

/** What a person has typed about the graph of a base. */
export interface GraphToTry {
  /** Without `base`: that one is said beside it. */
  settings: JsonObject
  secret: Readonly<Record<string, string>> | null
  /** The secret of the area that it uses in place of one of its own (`ConnectionToSave.named`). */
  named?: Readonly<Record<string, string | null>> | undefined
  replaces: number | null
  by: string
}
export interface GraphToSave extends GraphToTry {
  secretEndsAt: Date | null
  reason: string
}
export interface GraphSeen {
  ok: boolean
  code: string | null
  message: string | null
  /** Null: it did not say it. */
  there: GraphThere | null
}
type NotTried = Exclude<Awaited<ReturnType<SavedConnections['toTry']>>, { kind: 'ready' }>
/** `goes`: what lies there is being taken away. `lies_elsewhere`: the facts lie in another database, and nobody would find them there any more. */
export type GraphRefused = { kind: 'goes' } | { kind: 'lies_elsewhere' }
export type GraphTried = { kind: 'tried'; test: TriedGraph } | NotTried
export type GraphLooked = { kind: 'seen'; seen: GraphSeen } | NotTried
export type GraphSaved = Extract<ConnectionAnswer, { kind: 'saved' }> | { kind: 'not_usable'; test: TriedGraph } | NotTried | GraphRefused

export interface GraphToTakeAway {
  replaces: number | null
  reason: string
  by: string
  /** What lies there stays: a person says so, because the database does not answer. */
  leave: boolean
}
/** `goes`: what lies there is taken away first, in the background, and then the connection goes. */
export type GraphTakenAway = { kind: 'gone' } | { kind: 'goes' } | { kind: 'waits'; proposal: string } | { kind: 'not_there' } | { kind: 'only_in_file' } | (SettingAnswer & { kind: 'refused' })

interface Parts {
  graphs: FactGraphs
  writer: Pick<FactGraphWriter, 'now' | 'takeAway' | 'hurry'>
  desk: Pick<SettingsDesk, 'wouldBe' | 'goBack'>
  saved: Pick<SavedConnections, 'toTry' | 'save'>
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  log: Log
}

/** One question to the database, and all of them together: a person waits for it on a page. */
const EACH_MS = 20_000
const ALL_MS = 60_000
/** So long a test that went well counts for the same settings with the same secret: somebody reads it, and then keeps the connection. */
const COUNTS_MS = 5 * 60_000

export class GraphDesk {
  private readonly right = new Map<string, number>()
  private readonly ofThisProgram = randomBytes(32)

  constructor(private readonly parts: Parts) {}

  /** The connection of a base, whatever its name is. */
  nameOf(areaId: string, base: string): string {
    return this.parts.graphs.connectionOf(areaId, base)?.name ?? graphOfBase(base)
  }

  /** The base of each connection with a graph, for whoever looks at the connections. One that is not there any more has no title. */
  async bases(areaId: string): Promise<Map<string, { id: string; title: string }>> {
    const all = this.parts.graphs.connections(areaId)
    if (all.length === 0) return new Map()
    const rows = await this.parts.store.inArea(areaId, (tx) => listBases(tx, all.map(({ base }) => base)), 'graphs.bases')
    const titles = new Map(rows.map(({ id, title }) => [id, title]))
    return new Map(all.flatMap(({ name, base }) => (titles.has(base) ? [[name, { id: base, title: titles.get(base)! }] as const] : [])))
  }

  /** How far the facts of a base are over there. Null: they lie only here. */
  now(areaId: string, base: string): Promise<FactGraphNow | null> {
    return this.parts.writer.now(areaId, base)
  }

  async test(areaId: string, base: string, asked: GraphToTry): Promise<GraphTried> {
    const ready = await this.ready(areaId, base, asked)
    return ready.kind === 'ready' ? { kind: 'tried', test: await this.ask(areaId, ready) } : ready
  }

  /** The labels and relations that such an account sees there. Nothing is kept. */
  async there(areaId: string, base: string, asked: GraphToTry): Promise<GraphLooked> {
    // what of it agents may see is the question
    const { reads: _, ...settings } = asked.settings
    const ready = await this.ready(areaId, base, { ...asked, settings: settings.keeps === undefined ? { ...settings, keeps: { prefix: NOT_SAID } } : settings })
    if (ready.kind !== 'ready') return ready
    try {
      return { kind: 'seen', seen: { ok: true, code: null, message: null, there: await this.parts.graphs.there(areaId, ready.connection, ready.secret, { withinMs: EACH_MS, signal: AbortSignal.timeout(ALL_MS) }) } }
    } catch (error) {
      return { kind: 'seen', seen: { ok: false, ...said(error), there: null } }
    }
  }

  async save(areaId: string, base: string, { reason, secretEndsAt, ...asked }: GraphToSave): Promise<GraphSaved> {
    const { graphs, writer, saved, clock } = this.parts
    const ready = await this.ready(areaId, base, asked)
    // a secret of the area goes to a new place when a second administrator has agreed: until then there is nothing to test, and the change waits
    const waits = ready.kind === 'wrong_secret' && ready.needsTwo === true
    if (ready.kind !== 'ready' && !waits) return ready
    const now = await writer.now(areaId, base)
    const before = graphs.connectionOf(areaId, base)
    const settings = { ...asked.settings, base }
    if (before && now?.state === 'goes' && before.settings.keeps) return { kind: 'goes' }
    if (before && now && now.facts + now.things > 0 && placeOfGraph(before.settings) !== placeOfGraph(settings as unknown as FactGraphSettings)) return { kind: 'lies_elsewhere' }
    if (ready.kind === 'ready') {
      const known = this.right.get(ready.key)
      if (known === undefined || clock.now().getTime() - known > COUNTS_MS) {
        const test = await this.ask(areaId, ready)
        if (!test.ok) return { kind: 'not_usable', test }
      }
    }
    const answer = await saved.save(areaId, { kind: 'graph', name: this.nameOf(areaId, base), settings, secret: asked.secret, named: asked.named, secretEndsAt, test: false, replaces: asked.replaces, reason, by: asked.by })
    if (answer.kind === 'not_right') throw new TypeError('only a database of a customer is asked when it is saved')
    if (answer.kind === 'saved' && answer.saved.proposal === null) await writer.hurry(areaId, base)
    return answer
  }

  /** Somebody has given this connection its secret, or another one: a graph that waits for it goes on now, not only after its pause. */
  async hurryConnection(areaId: string, connection: string): Promise<void> {
    const its = this.parts.graphs.connections(areaId).find(({ name }) => name === connection)
    if (its) await this.parts.writer.hurry(areaId, its.base)
  }

  /** What lies over there goes first: without the connection nobody could take it away any more. */
  async takeAway(areaId: string, base: string, { replaces, reason, by, leave }: GraphToTakeAway): Promise<GraphTakenAway> {
    const { graphs, writer, desk } = this.parts
    const connection = graphs.connectionOf(areaId, base)
    if (!connection) return { kind: 'not_there' }
    const change = { name: `connections.${connection.name}`, replaces, reason, by }
    const would = await desk.wouldBe(areaId, { ...change, value: null })
    if (would.kind === 'refused') return would.code === 'unchanged' ? { kind: 'only_in_file' } : would
    if (would.kind === 'changed' && !leave && (await writer.takeAway(areaId, base, { by, reason, replaces }))) return { kind: 'goes' }
    const answer = await desk.goBack(areaId, { ...change, to: 0 })
    return answer.kind === 'changed' ? { kind: 'gone' } : answer
  }

  /** Nothing of ours is there any more. The connection goes in the name of the person who has asked for it. */
  async taken(areaId: string, { base, connection }: { base: string; connection: string }, { by, reason, replaces }: TakenBy): Promise<void> {
    const { desk, log } = this.parts
    const answer = await desk.goBack(areaId, { name: `connections.${connection}`, replaces, reason, by, to: 0 })
    if (answer.kind === 'changed') log.info('fact_graph_taken_away', { area: areaId, base, by })
    // somebody has changed the connection meanwhile, and what they said holds: the facts are written there again
    else log.warn('fact_graph_stays', { area: areaId, base, why: answer.kind === 'refused' ? answer.code : answer.kind })
  }

  /** By the rules for settings, with the secret. */
  private async ready(areaId: string, base: string, { settings, secret, named, replaces, by }: GraphToTry): Promise<{ kind: 'ready'; key: string; connection: GraphConnection; secret: string } | NotTried> {
    const name = this.nameOf(areaId, base)
    const whole = { ...settings, base }
    const may = await this.parts.saved.toTry(areaId, { kind: 'graph', name, settings: whole, secret, named, test: false, replaces, by })
    if (may.kind !== 'ready') return may
    const key = createHmac('sha256', this.ofThisProgram).update(JSON.stringify([areaId, inOrder(whole), may.secret])).digest('hex')
    return { kind: 'ready', key, connection: { name, settings: whole as unknown as FactGraphSettings }, secret: may.secret }
  }

  private async ask(areaId: string, { key, connection, secret }: { key: string; connection: GraphConnection; secret: string }): Promise<TriedGraph> {
    const at = this.parts.clock.now().getTime()
    for (const [other, one] of this.right) if (at - one > COUNTS_MS) this.right.delete(other)
    try {
      const test = await this.parts.graphs.tryOut(areaId, connection, secret, randomBytes(4).toString('hex'), { withinMs: EACH_MS, signal: AbortSignal.timeout(ALL_MS) })
      if (test.ok) this.right.set(key, at)
      return test
    } catch (error) {
      return { ok: false, ...said(error), wrote: null, read: null }
    }
  }
}

/** Stands in the settings for the time of a look, so that they have their form. */
const NOT_SAID = 'NotSaid_'
/** What the database has said in place of an answer. Anything else is a mistake of the program. */
function said(error: unknown): { code: string; message: string } {
  if (error instanceof IndexAway || error instanceof StoreProblem) return { code: error.code, message: error.message }
  if (error instanceof DOMException && error.name === 'TimeoutError') return { code: 'too_slow', message: `${NEO4J} did not answer all questions within ${ALL_MS / 1_000} seconds.` }
  throw error
}
const inOrder = (value: Json): Json => (Array.isArray(value) || typeof value !== 'object' || value === null ? value : Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, inOrder(one)])))
