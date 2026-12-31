/**
 * The connections to models that administrators save on the page "Models" (MDL-1, #2029), as settings `modelConnections.<name>` of their area, beside
 * those of the settings file. A saved one says what the file would say, with `stored` in the place of each secret: the value itself lies encrypted beside
 * the other secrets of the area (`model-keys.ts`). Whoever writes the file runs the machine, and an administrator of an area does not. So on a page:
 *
 * - No place of a secret on the machine, but one of the area's own by its name (`secret-uses.ts`), and no address in the network of the Runtime, unless the file names the host (`connectionHosts`).
 * - The Runtime signs in as its own machine only where the file has allowed it: at a host of `connectionHosts`, or where a connection of the file does it.
 *   What this identity may do in the cloud is a right of the whole installation.
 * - A label that the file asks of every model of the area (`modelLabels`) is said in the file alone: it is a promise about where the data goes.
 * - A name of the file stays with the file.
 *
 * Another address of an existing one, or a new label, needs a second administrator. A key was given for one address and one client, and goes with them.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { plainHost } from '@nexgile/agent-runtime/http'
import { addressOf, areaConnection, choiceProblems, connectionsIn, type ConnectionSettings, everyModel, isOfMachine, keysIn, labelProblems, type ModelChoice, ofArea, type WritingConnection, writtenOf } from '@nexgile/agent-runtime/models'
import { type KeptPlace, type KeyPlace, type NamedPlace, removeModelKeys, SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { type AreaSettings, readValue, type Settings } from '../settings.ts'
import type { ServerRules } from './connections.ts'
import { placeNotAllowed, type PlaceRules } from './not-allowed.ts'

/** Of one area, without those of the file. */
export const MOST_MODEL_CONNECTIONS = 100

type OfArea = Pick<AreaSettings, 'connectionHosts' | 'features' | 'modelLabels'>
const NO_AREA: OfArea = { connectionHosts: [], features: [], modelLabels: [] }

export const NO_CONNECTION = 'is no connection to models of this area: neither in the settings file, nor saved on the page "Models"'
/** Why a role cannot have its models with these connections, whoever has made which change. */
export const problemsWith = (connections: Readonly<Record<string, ConnectionSettings>>, role: string, choice: ModelChoice, asked: readonly string[]) => [
  ...choiceProblems(role, connections, choice, () => NO_CONNECTION),
  ...labelProblems(connections, choice, asked),
]

const hostOf = (connection: WritingConnection): string => plainHost(new URL(addressOf(connection)).hostname)
/** Where the texts of runs go, and as which customer of the vendor. */
const placeOf = (connection: ConnectionSettings): Array<[field: string, value: unknown]> => {
  const all = connection as Partial<Record<string, unknown>>
  return ['kind', 'address', 'region', 'project', 'location'].map((field) => [field, all[field]])
}
/** For whom a stored key was given. */
const signInOf = (connection: ConnectionSettings): unknown => {
  const { key, access, signInAddress } = writtenOf(connection)
  return [key, access, signInAddress]
}
const isSame = (from: unknown, to: unknown): boolean => Bun.deepEquals(from, to)
/** Where it leads and how it signs in there, whatever secret that is. */
const systemOf = (connection: ConnectionSettings): unknown => {
  const all = structuredClone(connection) as unknown as Record<string, unknown>
  for (const { path } of keysIn(connection)) (path.slice(0, -1).reduce<unknown>((inner, name) => (inner as Record<string, unknown>)[name], all) as Record<string, unknown>)[path.at(-1)!] = null
  return [placeOf(all as unknown as ConnectionSettings), all.access, all.signInAddress]
}

/**
 * Where the key of a connection lies at this moment. A call has read the connection a moment ago, and another copy of the program may have given it another
 * secret since then: without this look the call would ask for one that is gone.
 */
export const keyPlaceNow = (areaSettings: { of(areaId: string, name: 'modelConnections'): Readonly<Record<string, ConnectionSettings>>; look(): Promise<void> }) => async (place: KeptPlace | NamedPlace): Promise<KeyPlace> => {
  const [area, name] = [place.area, 'named' in place ? place.by : place.kept]
  const read = (): ConnectionSettings | undefined => areaSettings.of(area, 'modelConnections')[name]
  const before = read()
  // while the database is away nothing has changed, and whoever reads the key says so
  await areaSettings.look().catch(() => {})
  const after = read()
  if (!before || !after || before === after) return place
  if (!isSame(systemOf(before), systemOf(after))) throw new SecretUnreadable('away', 'Somebody has changed the connection at this moment.')
  const path = keysIn(before).find((one) => isSame(one.place, place))?.path
  return keysIn(after).find((one) => path && isSame(one.path, path))?.place ?? place
}

/** Every address in it that somebody has typed. */
const addressesOf = (connection: ConnectionSettings): Array<[path: string[], address: string]> =>
  ['address', 'signInAddress'].flatMap((field) => {
    const address = (connection as Partial<Record<string, unknown>>)[field]
    return typeof address === 'string' ? [[[field], address] as [string[], string]] : []
  })

/** Fields with the name of a secret whose value is the word `stored`. */
const KEYS = new Set(['key', 'secret', 'certificate', 'password', 'accessKeyId', 'secretAccessKey', 'sessionToken', 'serviceAccount'])

export function modelConnectionsKind({ areas, models, development }: Pick<Settings, 'areas' | 'models' | 'development'>, clock: Pick<Clock, 'now'>, rules: ServerRules, placeRules?: PlaceRules): KeyedKind<ConnectionSettings> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const areaOf = (id: string): OfArea => byId.get(id) ?? NO_AREA
  // the same object each time: whoever keeps something about them compares it
  const ofFile = new Map(areas.map(({ id }) => [id, connectionsIn(models, id)]))

  /** Whether whoever runs the Runtime has said that its own identity may be used there. */
  const mayBeMachine = (id: string, connection: WritingConnection): boolean => {
    const host = hostOf(connection)
    const isOfFile = Object.values(ofFile.get(id) ?? {}).some((one) => one.kind === connection.kind && isOfMachine(one) && hostOf(one as WritingConnection) === host && (one as { project?: string }).project === (connection as { project?: string }).project)
    return development !== null || areaOf(id).connectionHosts.includes(host) || isOfFile
  }

  function notOnPage(id: string, connection: ConnectionSettings): SettingProblem[] {
    if (connection.kind === 'on-this-machine') return [{ path: ['kind'], message: 'stands in the settings file alone, because its files lie on the machine' }]
    const access = 'access' in connection && typeof connection.access === 'object' ? connection.access : null
    if (access && 'tokenFile' in access) return [{ path: ['access', 'tokenFile'], message: 'is a file of the machine, which only the settings file can name' }]
    const places = keysIn(connection).filter(({ place }) => !('kept' in place || 'named' in place))
    if (places.length > 0) return places.map(({ path }) => ({ path, message: 'is "stored": an administrator gives it on the page "Models". Or it is a secret of the area, { named: NAME }. Only the settings file can name another place' }))
    const { modelLabels } = areaOf(id)
    const promised = connection.labels.filter((label) => modelLabels.includes(label))
    return [
      ...addressesOf(connection).flatMap(([path, address]) => {
        const message = rules.check(id, address, 'model')
        return message === null ? [] : [{ path, message }]
      }),
      ...(isOfMachine(connection) && !mayBeMachine(id, connection)
        ? [{ path: ['access'], message: `is the identity of the installation, so the settings file says where it signs in. Whoever runs the Runtime can name the host "${hostOf(connection)}" there, under "connectionHosts" of the area` }]
        : []),
      ...(isOfMachine(connection) && 'audience' in connection && connection.audience !== undefined ? [{ path: ['audience'], message: 'stands in the settings file alone for the identity of the installation' }] : []),
      ...promised.map((label) => ({ path: ['labels', connection.labels.indexOf(label)], message: `is "${label}", which the settings file asks of each model of this area ("modelLabels"). Only a connection of the settings file can promise it` })),
    ]
  }

  return keyedKind<ConnectionSettings>({
    key: /^[a-z0-9][a-z0-9-]{0,63}$/,
    console: { how: 'beside' },
    second: 'looser',
    remembers: true,
    // a key that somebody has taken back, or an address that is wrong, holds for nobody any more
    forRuns: 'at_once',
    isThere: (id) => areaOf(id).features.includes('models'),
    ofFile: (id) => ofFile.get(id) ?? models.connections,
    read(id, value, key) {
      const reading = readValue(areaConnection, value)
      if (!reading.ok) return reading
      const connection = ofArea(reading.value, id, key!)
      const problems = notOnPage(id, connection)
      return problems.length > 0 ? { ok: false, problems } : { ok: true, value: connection }
    },
    write: writtenOf,
    isNoSecret: (path) => path.length <= 2 && KEYS.has(String(path.at(-1))),
    looser: (from, to) => {
      const before = placeOf(from)
      return [
        ...placeOf(to).flatMap(([field, value], at) => (isSame(value, before[at]![1]) ? [] : [{ path: [field], message: 'is not what holds now' }])),
        ...(to.labels.some((label) => !from.labels.includes(label)) ? [{ path: ['labels'], message: 'has a label that it does not have now' }] : []),
      ]
    },
    async look(id, value) {
      const problems = await Promise.all(addressesOf(value).map(async ([path, address]) => ({ path, message: await rules.look(id, address, 'model') })))
      return problems.flatMap(({ path, message }) => (message === null ? [] : [{ path, message }]))
    },
    needs(id, would, now, key) {
      const own = Object.keys(would).filter((name) => !Object.hasOwn(ofFile.get(id) ?? {}, name))
      const roles = Object.entries(now('models') as Readonly<Record<string, ModelChoice>>).filter(([, choice]) => everyModel(choice).some(({ connection }) => connection === key))
      if (!Object.hasOwn(would, key)) return roles.length === 0 ? [] : [{ path: [], message: `has the models of ${roles.length === 1 ? 'the role' : 'the roles'} ${roles.map(([role]) => `"${role}"`).join(', ')}. Give ${roles.length === 1 ? 'it' : 'them'} other models first` }]
      const before = (now('modelConnections') as Readonly<Record<string, ConnectionSettings>>)[key]
      const isAtNewPlace = before === undefined || !isSame(placeOf(before), placeOf(would[key]!))
      return [
        ...(placeRules && isAtNewPlace ? placeNotAllowed(id, key, would[key]!, placeRules) : []),
        ...(own.length > MOST_MODEL_CONNECTIONS ? [{ path: [], message: `would be connection ${MOST_MODEL_CONNECTIONS + 1} of this area, and a page can save ${MOST_MODEL_CONNECTIONS}` }] : []),
        ...roles.flatMap(([role, choice]) => problemsWith(would, role, choice, areaOf(id).modelLabels).slice(0, 1).map(({ path, message }) => ({ path: [], message: `does not fit the role "${role}", which has a model of it: ${path.join('.')} ${message}` }))),
      ]
    },
    async apply(tx, { key: name, before, after, by }) {
      // what was given for one place never goes to another one, and what somebody left behind does not come back
      if (before === undefined || after === undefined || !isSame(placeOf(before), placeOf(after)) || !isSame(signInOf(before), signInOf(after))) await removeModelKeys(tx, clock, name, { kind: 'person', id: by })
    },
  })
}
