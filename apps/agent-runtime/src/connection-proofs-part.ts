/** The checks of databases, indexes, models and services that look at texts (RDY-4) in the program, and the part that works on them. docs/agents/check-a-connection.md */
import { createHash } from 'node:crypto'
import type { CompanyChecks } from '@nexgile/agent-runtime/company-checks'
import { ConnectionProofs, type ProofsParts, Prover, type ProverParts, type ToProve } from '@nexgile/agent-runtime/connection-proofs'
import { type Connectors, digestOf } from '@nexgile/agent-runtime/connectors'
import { aboutStore, type CompanyIndexSettings } from '@nexgile/agent-runtime/connectors/company-index'
import { type SqlSettings, systemOf } from '@nexgile/agent-runtime/connectors/sql'
import { databaseDoor, databasePlan, placeOf, readerIn, scriptOf } from '@nexgile/agent-runtime/connectors/sql/proof'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { type ModelTests, testedAs } from '@nexgile/agent-runtime/models'
import { indexPlan, modelDoor, modelPlan, type ProofKind, TEXT_TITLES, textPlan } from '@nexgile/agent-runtime/proof'
import { type ConnectionRow, getConnection, listConnections, type ProofPlace } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { CompanyIndexes } from './company-indexes.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { asksOneModel } from './models-part.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base extends Pick<ProverParts, 'store' | 'clock' | 'gateway' | 'stops'> {
  settings: Settings
  areaSettings: AreaSettingsNow
  connectors: Pick<Connectors, 'inspectDatabase'>
  indexes: Pick<CompanyIndexes, 'isOn' | 'doorTo' | 'vectorsOf'>
  companyChecks: Pick<CompanyChecks, 'clouds' | 'doorTo'>
  /** Asks a model over a line that the check looks at. */
  askModel: ReturnType<typeof asksOneModel>
  modelTests: Pick<ModelTests, 'digestOf'>
  network: Pick<Network, 'fetch'>
  machineClock: Clock
  log: Log
}

/** The part of the Runtime with which an area has such a check. */
export const PART_OF: Readonly<Record<ProofKind, AreaFeature>> = { database: 'connections', index: 'outside_index', model: 'models', 'cloud-check': 'models' }
/** Somebody puts the name in its place, where the settings of the connection do not say how the database calls the account. */
const SOMEBODY = 'THE_ACCOUNT_OF_THIS_CONNECTION'

export function createConnectionProofs(base: Base, times: Pick<ProverParts, 'heldMs' | 'patienceMs'> = {}): { connectionProofs: ConnectionProofs; part: Part } {
  const { settings, store, clock, stops, gateway, log } = base
  const areas = (): string[] => settings.areas.map(({ id }) => id)
  const isAreaForTests = (area: string): boolean => settings.areas.some(({ id, forTests }) => id === area && forTests)
  const toProve: ProverParts['toProve'] = (areaId, place) => find(base, areaId, place)
  const shared = { store, clock, stops, toProve, isAreaForTests } satisfies Partial<ProofsParts>
  const prover = new Prover({ ...shared, gateway, log, areas, ...times })
  const connectionProofs = new ConnectionProofs({ ...shared, prover, all: (areaId) => everything(base, areaId) })
  const stopped = new AbortController()
  let loop = Promise.resolve()
  return {
    connectionProofs,
    part: {
      name: 'connection proofs',
      start: async () => {
        loop = prover.run(stopped.signal)
      },
      stop: async () => {
        stopped.abort()
        await loop
      },
    },
  }
}

type OfKind = Omit<ToProve, 'title' | 'canMake' | 'forTests' | 'hasDear' | 'script'> & Pick<ToProve, 'title'> & Partial<Pick<ToProve, 'canMake' | 'forTests' | 'hasDear' | 'script'>>
const toProveOf = (one: OfKind): ToProve => ({ canMake: false, forTests: false, hasDear: false, script: null, ...one })

function ofDatabase({ connectors }: Base, areaId: string, row: ConnectionRow): ToProve {
  const { name } = row
  const its = row.settings as unknown as SqlSettings
  const [schema, reader] = [placeOf(areaId, name), readerIn(its)]
  const script = scriptOf(its, schema, reader ?? SOMEBODY)
  return toProveOf({
    system: its.system, title: systemOf(its).title, of: digestOf(row), connection: name, place: whereIs(its), forTests: row.forTests, script: script && { schema, ...script, isReaderKnown: reader !== undefined },
    plan({ schema: given }, { gate }) {
      const door = databaseDoor({ inspect: async (...asked) => (await gate.passes(), connectors.inspectDatabase(...asked)), read: gate.read }, { areaId, connection: name, settings: its })
      return databasePlan({ door, place: given === null ? null : { name: given, isMade: false } })
    },
  })
}

function ofIndex({ indexes }: Base, areaId: string, row: ConnectionRow): ToProve {
  const its = row.settings as unknown as CompanyIndexSettings
  return toProveOf({
    system: its.store, title: aboutStore(its.store).title, of: digestOf(row), connection: row.name, place: whereIs(its), canMake: its.use === 'write', forTests: row.forTests,
    async plan({ makes: mayMake }, { gate, makes, isGone }) {
      const { size, model } = await indexes.vectorsOf(areaId, its.base)
      const door = indexes.doorTo(areaId, { name: row.name, settings: its }, model)
      return indexPlan({ door: { ...door, run: async (around, work) => (await gate.passes(around.mayWrite), door.run(around, work)) }, size, onlyReads: !mayMake, makes, isGone })
    },
  })
}

/** Null: the area has no such role, or its model makes vectors or pictures or sorts what a search has found, and answers no question. */
function ofModel({ areaSettings, askModel, modelTests, network, settings, machineClock }: Base, areaId: string, role: string): ToProve | null {
  const roles = areaSettings.of(areaId, 'models')
  const chosen = Object.hasOwn(roles, role) ? roles[role]! : null
  if (!chosen || testedAs(role, chosen) !== 'writes') return null
  const connections = areaSettings.of(areaId, 'modelConnections')
  const connection = connections[chosen.connection]
  const of = modelTests.digestOf(chosen, connections)
  if (!connection || of === null) return null
  return toProveOf({
    system: connection.kind, title: chosen.model, of, connection: chosen.connection, place: chosen.model, hasDear: true,
    async plan({ costs }, { gate }) {
      const door = await modelDoor({
        connection, chosen, fetch: network.fetch, today: dayIn(settings.areas.find(({ id }) => id === areaId)!.timeZone, machineClock.now()),
        askWith: (line) => {
          const ask = askModel(line)
          return (one, signal) => async (...question) => (await gate.passes(), ask(areaId, one, signal)(...question))
        },
      })
      return modelPlan({ door, mayCost: costs })
    },
  })
}

const ofService = ({ companyChecks }: Base, areaId: string, server: CompanyChecks['clouds'][number]): ToProve =>
  toProveOf({
    system: server.kind, title: TEXT_TITLES[server.kind], of: createHash('sha256').update(JSON.stringify(server)).digest('hex'), connection: null, place: new URL(server.target.url).host,
    plan(_given, { gate }) {
      const door = companyChecks.doorTo(areaId, server.id)!
      return textPlan({ door: { ...door, lookAt: async (...asked) => (await gate.passes(), door.lookAt(...asked)) }, own: [] })
    },
  })

const ofRow = (base: Base, areaId: string, row: ConnectionRow | null): (ProofPlace & { to: ToProve }) | null => {
  const kind = row?.kind === 'sql' ? 'database' : row?.kind === 'index' ? 'index' : null
  if (row === null || kind === null || !isOn(base, areaId, kind)) return null
  return { kind, name: row.name, to: (kind === 'database' ? ofDatabase : ofIndex)(base, areaId, row) }
}
const isOn = ({ settings, indexes }: Pick<Base, 'settings' | 'indexes'>, areaId: string, kind: ProofKind): boolean => hasFeature(settings, areaId, PART_OF[kind]) && (kind !== 'index' || indexes.isOn(areaId))

async function find(base: Base, areaId: string, { kind, name }: ProofPlace): Promise<ToProve | null> {
  if (!isOn(base, areaId, kind)) return null
  if (kind === 'model') return ofModel(base, areaId, name)
  if (kind === 'cloud-check') {
    const server = base.companyChecks.clouds.find(({ id }) => id === name)
    return server ? ofService(base, areaId, server) : null
  }
  const found = ofRow(base, areaId, await base.store.inArea(areaId, (tx) => getConnection(tx, name), 'connection_proofs.find'))
  return found?.kind === kind ? found.to : null
}

async function everything(base: Base, areaId: string): Promise<Array<ProofPlace & ToProve>> {
  const rows = await base.store.inArea(areaId, (tx) => listConnections(tx), 'connection_proofs.all')
  const models = isOn(base, areaId, 'model') ? Object.keys(base.areaSettings.of(areaId, 'models')).flatMap((role) => { const to = ofModel(base, areaId, role); return to ? [{ kind: 'model' as const, name: role, ...to }] : [] }) : []
  const services = isOn(base, areaId, 'cloud-check') ? base.companyChecks.clouds.map((server) => ({ kind: 'cloud-check' as const, name: server.id, ...ofService(base, areaId, server) })) : []
  return [...rows.flatMap((row) => { const one = ofRow(base, areaId, row); return one ? [{ kind: one.kind, name: one.name, ...one.to }] : [] }), ...models, ...services]
}

/** As somebody finds it in the settings: the machine or the project, and the database. */
function whereIs(settings: SqlSettings | CompanyIndexSettings): string {
  const { url, host, port, project, region, database, catalog } = settings as { url?: string; host?: string; port?: number; project?: string; region?: string; database?: string; catalog?: string }
  const machine = url !== undefined ? new URL(url).host : host === undefined ? (project ?? region) : `${host}${port === undefined ? '' : `:${port}`}`
  return [machine, database ?? catalog].filter((one) => one !== undefined).join('/')
}
const dayIn = (timeZone: string, at: Date): string => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(at)
