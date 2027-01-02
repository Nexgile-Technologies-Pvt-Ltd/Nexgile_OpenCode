/** The way to the outside and to the models, with the connections and the keys that the settings name. */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { clockOutside } from '@nexgile/agent-runtime/clock'
import type { Clock, ModelClient, Stops } from '@nexgile/agent-runtime/contracts'
import { NetworkProblem, openNetwork, type Network, type OpenNetwork } from '@nexgile/agent-runtime/http'
import { askOne, type AzureTokens, connectionsIn, type ConnectionSettings, type CostsBesideRuns, type CountsCalls, createModelClient, localSecrets, type ModelClientParts, ModelTests, overForOperators, SecretMissing, tellOperators, statesInStore, type KeyPlace, type ModelStates, type ModelVersions, type SecretSource } from '@nexgile/agent-runtime/models'
import { connectionNotAllowed, type HeldRules, nameNotAllowed, notAllowed } from '@nexgile/agent-runtime/organization-rules'
import { createPictureModels, type PictureModels } from '@nexgile/agent-runtime/pictures'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import type { StudioRules } from '@nexgile/agent-runtime/studio-link'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { ModelRules, PlaceRules } from './area-settings/not-allowed.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { SettingsError, type Settings } from './settings.ts'

export type Environment = Record<string, string | undefined>

/** Before anything of the program calls the outside: it sets the proxy and the certificates for the whole process. */
export async function openOutside({ network, folder }: Pick<Settings, 'network' | 'folder'>, env: Environment): Promise<OpenNetwork> {
  const secrets = localSecrets(env, folder)
  try {
    return await openNetwork({ settings: network, secret: (place) => secrets.read(place), readFile: (path) => readFile(resolve(folder, path), 'utf8'), env })
  } catch (err) {
    if (err instanceof NetworkProblem) throw new SettingsError([{ field: err.field, message: err.message }])
    // Only the login of the proxy is a secret here
    if (err instanceof SecretMissing) throw new SettingsError([{ field: 'network.proxyLogin', message: err.message }])
    throw err
  }
}

/** Each place of a key, with the name of its field. */
function keysOf(value: unknown, field: string): Array<{ field: string; place: KeyPlace }> {
  if (typeof value !== 'object' || value === null) return []
  if ('env' in value || 'file' in value) return [{ field, place: value as KeyPlace }]
  return Object.entries(value).flatMap(([name, inside]) => keysOf(inside, `${field}.${name}`))
}

/**
 * A key that is not there stops one connection and not the program: people still decide, stop and read. So the start only warns, and the
 * first call that needs the key makes an entry for the operators.
 */
async function warnOfMissing(settings: Settings, secrets: SecretSource, log: Log): Promise<void> {
  const { connections, areaConnections = {} } = settings.models
  for (const { field, place } of [...keysOf(connections, 'models.connections'), ...keysOf(areaConnections, 'models.areaConnections')]) {
    try {
      await secrets.read(place)
    } catch (err) {
      if (!(err instanceof SecretMissing)) throw err
      log.warn('model_key_missing', { field, why: err.message })
    }
  }
}

export interface ModelsBase {
  settings: Settings
  areaSettings: AreaSettingsNow
  /** Of the settings file, and what administrators have given on a page. */
  secrets: SecretSource
  network: Network
  azure: AzureTokens
  store: Store
  stops: Stops
  releases: Pick<StoredReleases, 'reserveTested' | 'levelsTested' | 'load'>
  /** What the units in Studio say about models (ORG-3). */
  rules?: Pick<StudioRules, 'whyNotModel' | 'whyNotModelIn'>
  /** The rules of the organisation (SAF-1). */
  whyNot: NonNullable<ModelClientParts['whyNot']>
  /** What the rules say about classes such as PROTECTED (GRD-3). */
  classes: NonNullable<ModelClientParts['classes']>
  /** Which model answers behind each name. */
  versions: ModelVersions
  clock: Clock
  /** For the signatures that a vendor checks. */
  machineClock: Clock
  log: Log
  /** Each question that its maker counts, for whoever compares the two. */
  counts: CountsCalls
}

const statesOf = ({ store, log }: Pick<ModelsBase, 'store' | 'log'>): ModelStates =>
  statesInStore({ store, say: (error) => log.warn('model_states_failed', { ...errorWords(error), says: 'What is known of models that are away could not be read or written. This copy of the program remembers for itself until it can.' }) })

/**
 * What a connection promises to the organisation. Its rules ask for labels, such as where the data goes: only the settings file can say that, and
 * whoever saves a connection on the page "Models" writes its labels themselves.
 */
export const asPromised = ({ models }: Pick<Settings, 'models'>, area: string, name: string, connection: ConnectionSettings): ConnectionSettings =>
  Object.hasOwn(connectionsIn(models, area), name) ? connection : { ...connection, labels: [] }

/** What the rules of the organisation say about a model that somebody chooses. They can change at any moment. */
export const modelRulesOf = (settings: Pick<Settings, 'models'>, held: () => HeldRules['models']): ModelRules => (area, one, connection) => {
  const why = notAllowed(held(), one, asPromised(settings, area, one.connection, connection))
  return why && { ...why, name: nameNotAllowed(held(), one) }
}

/** The same of a connection that somebody saves, whatever its models are called. */
export const placeRulesOf = (settings: Pick<Settings, 'models'>, held: () => HeldRules['models']): PlaceRules => (area, name, connection) => connectionNotAllowed(held(), asPromised(settings, area, name, connection))

/** It is of one area, whose administrator has saved it on a page, now or before somebody has put it into the settings file. */
const isOfArea = ({ models }: Settings) => (_area: string, connection: string): boolean => !Object.hasOwn(models.connections, connection)

/** What holds for every model of a run, for those that write and for the one that makes pictures: its settings and its key, and who may ask it. */
function ofEveryCall({ settings, areaSettings, secrets, network, azure, store, stops, releases, rules, whyNot, classes, clock, machineClock, counts }: ModelsBase) {
  return {
    settings: async ({ areaId, runId }) => ({ ...settings.models, connections: areaSettings.of(areaId, 'modelConnections'), areas: { [areaId]: await areaSettings.ofRun(areaId, runId, 'models') } }),
    secrets,
    network,
    azure,
    ...(rules && {
      async refuses({ areaId, releaseDigest }, names) {
        const pkg = releaseDigest === '' ? null : await releases.load(areaId, releaseDigest)
        // the check of a topic works for all packages of the area, and reads what any of them writes
        return pkg ? rules.whyNotModel(pkg.manifest.name, names) : rules.whyNotModelIn(areaId, names)
      },
    }),
    whyNot,
    classes,
    stops,
    tell: tellOperators({ store, clock }),
    isOver: overForOperators({ store }),
    clock: clockOutside(machineClock),
    staysAtItsAddress: isOfArea(settings),
    counts,
  } satisfies Partial<ModelClientParts>
}

export async function createModels(base: ModelsBase): Promise<ModelClient> {
  const { settings, areaSettings, secrets, releases, versions, log } = base
  await warnOfMissing(settings, secrets, log)
  return createModelClient({
    ...ofEveryCall(base),
    takeRepair: async ({ areaId, runId }) => (runId === undefined ? undefined : areaSettings.renewRun(areaId, runId)),
    reserveTested: (question) => releases.reserveTested(question),
    levelsTested: (question) => releases.levelsTested(question),
    states: statesOf(base),
    versions,
    hasNewWays: (area) => hasFeature(settings, area, 'models'),
    measures: (area) => hasFeature(settings, area, 'models'),
  })
}

/** The models that make pictures for agents: only where the area works with files, because a picture is one. */
export const createPictures = (base: ModelsBase): PictureModels => createPictureModels({ ...ofEveryCall(base), states: statesOf(base), isOn: (area) => hasFeature(base.settings, area, 'files') })

type OfOneModel = Omit<ModelsBase, 'releases' | 'rules' | 'classes'> & { beside: Pick<CostsBesideRuns, 'add'> }
interface HowToAsk {
  /** Another way there, on which a check sees what comes back (RDY-4). */
  fetch?: Network['fetch']
  hears?: ModelClientParts['hears']
  /** So long a question stands in the line at the most, where a check waits longer than a test. */
  inLineMs?: number
  /** A connection that nobody has saved yet, with the key that somebody has typed (BLD-1). */
  unsaved?: { name: string; connection: ConnectionSettings; secrets: SecretSource }
}
/** Asks one model of an area alone, for a test of it. */
export const asksOneModel = ({ settings, areaSettings, secrets, network, azure, store, stops, whyNot, versions, clock, machineClock, counts, beside }: OfOneModel) => ({ fetch = network.fetch, hears, inLineMs, unsaved }: HowToAsk = {}): ReturnType<typeof askOne> => {
  const ask = askOne({
    connectionsOf: (area) => (unsaved ? { [unsaved.name]: unsaved.connection } : areaSettings.of(area, 'modelConnections')), secrets: unsaved?.secrets ?? secrets, network: { ...network, fetch }, azure, stops, whyNot,
    // whoever tries what is not saved sees at once what is wrong with it
    tell: unsaved ? () => Promise.resolve() : tellOperators({ store, clock }), ...(!unsaved && { isOver: overForOperators({ store }) }), clock: machineClock,
    hasNewWays: (area) => hasFeature(settings, area, 'models'), staysAtItsAddress: isOfArea(settings), ...(hears && { hears }), ...(inLineMs !== undefined && { inLineMs }), counts,
    // the name of one that is not saved yet can be the name of another one
    ...(!unsaved && { versions }),
  })
  return (areaId, ...which) => {
    const one = ask(areaId, ...which)
    return async (...question) => {
      const answer = await one(...question)
      await beside.add(areaId, 'tests', answer)
      return answer
    }
  }
}

/** The tests of the models of a list: by the program itself, and when an administrator asks for one. */
export function createModelTests(base: OfOneModel): ModelTests {
  const { areaSettings, store, machineClock } = base
  return new ModelTests({
    store,
    clock: machineClock,
    states: statesOf(base),
    ask: asksOneModel(base)(),
    settingsOf: (area) => ({ connections: areaSettings.of(area, 'modelConnections'), roles: areaSettings.of(area, 'models') }),
  })
}
