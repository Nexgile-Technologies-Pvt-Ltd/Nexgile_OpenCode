/**
 * The models of an area as they are now, for the tests of a draft that somebody starts in Studio (MDL-1, #2029), and for those that somebody of an area
 * with real work wants again with its own models (CNX-2, #2010). The tests run in a program of their own
 * with the settings file and an empty database, so what administrators have changed on a page comes to it from here: the roles, the connections that they
 * use, and the keys of these. The keys go through the pipe between the two programs, and into no file and no variable.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { areaConnection, type ConnectionSettings, connectionsIn, everyModel, keysIn, modelChoice, type ModelSettings, ofArea, partsToGive, writtenOf } from '@nexgile/agent-runtime/models'
import type { ModelKeys, NamedPlace } from '@nexgile/agent-runtime/secrets'
import { z } from 'zod'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { type Settings, SettingsError } from './settings.ts'

const Sent = z.strictObject({
  roles: z.record(z.string(), modelChoice),
  /** Those that are not in `models.connections` of the settings file. */
  connections: z.record(z.string(), areaConnection),
  /** By the connection, and then by the part. */
  keys: z.record(z.string(), z.record(z.string(), z.string())),
  /** The secrets of the area with which some of them sign in, by their names. */
  named: z.record(z.string(), z.string()),
  /** The area has the part `models`: its models have values of their own, and the report says them. */
  hasPart: z.boolean(),
})
export type ModelsForTests = z.output<typeof Sent>

const namedIn = (connection: ConnectionSettings): NamedPlace[] => keysIn(connection).flatMap(({ place }) => ('named' in place ? [place] : []))

/** One line. */
export async function modelsForTests({ settings, areaSettings, keys }: { settings: Pick<Settings, 'models' | 'areas'>; areaSettings: Pick<AreaSettingsNow, 'look' | 'of'>; keys: Pick<ModelKeys, 'partsOf' | 'namedOf'> }, area: string): Promise<string> {
  await areaSettings.look()
  const [roles, connections] = [areaSettings.of(area, 'models'), areaSettings.of(area, 'modelConnections')]
  const used = [...new Set(Object.values(roles).flatMap(everyModel).map(({ connection }) => connection))].filter((name) => Object.hasOwn(connections, name) && !Object.hasOwn(settings.models.connections, name))
  const withKey = used.filter((name) => partsToGive(connections[name]!).length > 0)
  return JSON.stringify({
    roles,
    connections: Object.fromEntries(used.map((name): [string, JsonObject] => [name, writtenOf(connections[name]!)])),
    hasPart: hasFeature(settings, area, 'models'),
    keys: Object.fromEntries(await Promise.all(withKey.map(async (name) => [name, await keys.partsOf(area, name)] as const))),
    named: await keys.namedOf(used.flatMap((name) => namedIn(connections[name]!))),
  })
}

export const readModelsForTests = (line: string): ModelsForTests => Sent.parse(JSON.parse(line))

/** The settings with these models in the place of those that the file gives the area. */
export function withModels(settings: Settings, area: string, { roles, connections, hasPart }: ModelsForTests): Settings {
  const { models } = settings
  const areas = settings.areas.map((one) => (one.id === area ? { ...one, features: [...one.features.filter((name) => name !== 'models'), ...(hasPart ? (['models'] as const) : [])] } : one))
  const own: ModelSettings['connections'] = Object.fromEntries(Object.entries(connections).map(([name, one]) => [name, ofArea(one, area, name)]))
  return { ...settings, areas, models: { ...models, areas: { ...models.areas, [area]: roles }, areaConnections: { ...models.areaConnections, [area]: { ...models.areaConnections?.[area], ...own } } } }
}

/** Without Studio nobody gives a key: tests have a database of their own, and an administrator gives a key to a Runtime with real work. */
export function assertNoStoredKeys({ areas, models }: Pick<Settings, 'areas' | 'models'>, area: string): void {
  const { secrets = {} } = areas.find(({ id }) => id === area) ?? {}
  const connections = connectionsIn(models, area)
  const used = new Set(Object.values(models.areas[area] ?? {}).flatMap(everyModel).map(({ connection }) => connection))
  const isGiven = ({ named }: NamedPlace): boolean => secrets[named]?.place === 'stored'
  const stored = [...used].filter((name) => partsToGive(connections[name]!).length > 0 || namedIn(connections[name]!).some(isGiven))
  if (stored.length > 0) throw new SettingsError(stored.map((name) => ({ field: `models.areaConnections.${area}.${name}`, message: 'has a key that is "stored", and no administrator is there in a test: name a file or a variable' })))
}
