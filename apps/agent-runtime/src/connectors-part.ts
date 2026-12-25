/**
 * The business systems of an area in the program: what the settings say about them goes into the database, and the connectors read it there
 * at each call. What an area no longer names is taken out again.
 */
import { z } from 'zod'
import { connectorsOf, type Connectors, type ConnectorsParts } from '@nexgile/agent-runtime/connectors'
import { HttpSettingsSchema } from '@nexgile/agent-runtime/connectors/http'
import { McpSettingsSchema } from '@nexgile/agent-runtime/connectors/mcp'
import { PersonAccess } from '@nexgile/agent-runtime/connectors/person'
import { ServiceNowSettingsSchema } from '@nexgile/agent-runtime/connectors/servicenow'
import { SharePointSettingsSchema } from '@nexgile/agent-runtime/connectors/sharepoint'
import { SqlSettingsSchema } from '@nexgile/agent-runtime/connectors/sql'
import type { Clock, JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import type { PostgresQuestions } from '@nexgile/agent-runtime/people'
import { AreaSecrets, keyServices, localSecrets, referenceOf, SECRET_PLACES, secretPlace, SecretUnreadable, type SecretPlace } from '@nexgile/agent-runtime/secrets'
import { deleteConnection, deleteSecret, getSecret, listConnections, listSecrets, putConnection, putSecret, type AreaTx, type Store } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Environment } from './models-part.ts'
import type { Settings } from './settings.ts'

/** The name that a package has in its `connections.yaml`. */
const NAME = /^[a-z][a-z0-9-]{0,62}$/
const secret = secretPlace.optional()

export const connectionsSchema = z
  .record(
    z.string().regex(NAME),
    z
      .discriminatedUnion(
        'kind',
        [
          z.strictObject({ kind: z.literal('http'), settings: HttpSettingsSchema, secret }),
          z.strictObject({ kind: z.literal('mcp'), settings: McpSettingsSchema, secret }),
          z.strictObject({ kind: z.literal('servicenow'), settings: ServiceNowSettingsSchema, secret }),
          z.strictObject({ kind: z.literal('sharepoint'), settings: SharePointSettingsSchema, secret }),
          z.strictObject({ kind: z.literal('sql'), settings: SqlSettingsSchema, secret }),
        ],
        { error: 'is not a kind of connection that this version knows: http, mcp, servicenow, sharepoint or sql' },
      )
      .superRefine(({ settings, secret: place }, ctx) => {
        const signsIn = !('sign_in' in settings && settings.sign_in === 'none')
        if (signsIn && place === undefined) ctx.addIssue({ code: 'custom', path: ['secret'], message: `is missing: ${SECRET_PLACES}` })
        if (!signsIn && place !== undefined) ctx.addIssue({ code: 'custom', path: ['secret'], message: 'is never sent, because "sign_in" is none' })
      }),
  )
  .nullish()
  .transform((all) => Object.entries(all ?? {}).map(([name, { kind, settings, secret: place }]): ConnectionSettings => ({ name, kind, settings: settings as JsonObject, secret: place ?? null })))

export interface ConnectionSettings {
  name: string
  kind: 'http' | 'mcp' | 'servicenow' | 'sharepoint' | 'sql'
  settings: JsonObject
  secret: SecretPlace | null
}

/** Whoever changed a row in another way keeps it: only what came from the settings goes with them. */
const BY = 'settings'

/** Brings the connections of every area to what the settings say. A row that says the same already stays as it is. */
export async function putConnections({ areas, folder }: Pick<Settings, 'areas' | 'folder'>, store: Store, log: Log, at: Date): Promise<void> {
  for (const { id, connections } of areas) {
    const gone = await store.inArea(
      id,
      async (tx) => {
        const known = await listConnections(tx)
        const rows = await listSecrets(tx)
        for (const { name, kind, settings, secret: place } of connections) {
          const row = known.find((one) => one.name === name)
          const wanted = { kind, settings, secret: place && name }
          if (place && place !== 'stored') await keepPlace(tx, name, place, folder, at)
          else if (row?.secret === name && rows.some((one) => one.name === name && one.changedBy === BY)) {
            // what an administrator gives comes later, and until then the place of before holds no more
            await putConnection(tx, { name, ...wanted, secret: null, by: BY, at })
            await deleteSecret(tx, name)
            row.secret = null
          }
          if (!row || !Bun.deepEquals({ kind: row.kind, settings: row.settings, secret: row.secret }, wanted, true)) await putConnection(tx, { name, ...wanted, by: BY, at })
        }
        const old = known.filter(({ name, changedBy }) => changedBy === BY && !connections.some((one) => one.name === name))
        for (const { name } of old) await deleteConnection(tx, name)
        const used = new Set(connections.filter((one) => one.secret).map(({ name }) => name))
        for (const { name, changedBy } of await listSecrets(tx)) if (changedBy === BY && !used.has(name)) await deleteSecret(tx, name)
        return old.map(({ name }) => name)
      },
      'connections.settings',
    )
    if (gone.length > 0) log.warn('connections_removed', { area: id, connections: gone.join(', ') })
  }
}

/** Only where it is. The value never comes into the database. */
async function keepPlace(tx: AreaTx, name: string, place: Exclude<SecretPlace, 'stored'>, folder: string, at: Date): Promise<void> {
  const wanted = referenceOf(place, folder)
  const row = await getSecret(tx, name)
  if (row?.source !== wanted.source || row.reference !== wanted.reference) await putSecret(tx, { name, ...wanted, by: BY, at })
}

interface Base {
  settings: Settings
  store: Store
  network: Network
  env: Environment
  clock: Clock
  log: Log
}

export function createSecrets({ settings, store, network, env, clock, log }: Base): AreaSecrets {
  const now = () => clock.now()
  return new AreaSecrets({ store, clock, keys: settings.encryptionKeys, env, services: keyServices(settings.secrets, { fetch: network.fetch, own: localSecrets(env, settings.folder), now }), log })
}

/** The page on which a person connects their own account. The questions of runs lead there, and the business system sends the browser back below it. */
export const CONNECT_PATH = '/connect'

export function createPersonAccess({ settings, store, network, secrets, questions, clock }: Pick<Base, 'settings' | 'store' | 'network' | 'clock'> & { secrets: AreaSecrets; questions: PostgresQuestions }): PersonAccess {
  const page = `${settings.address.origin}${settings.address.path}${CONNECT_PATH}`
  return new PersonAccess({
    store,
    questions,
    keys: settings.encryptionKeys,
    secretOf: (areaId, name) => secrets.read(areaId, name),
    fetch: network.fetch,
    clock,
    redirectUri: `${page}/callback`,
    linkTo: (area, connection) => `${page}?${new URLSearchParams({ area, connection })}`,
  })
}

/** One for the whole program: the limits of a system and its access tokens hold for all runs together. */
export async function createConnectors({ settings, store, network, secrets, people, log, toolChanged }: Pick<Base, 'settings' | 'store' | 'network' | 'log'> & { secrets: AreaSecrets } & Pick<ConnectorsParts, 'people' | 'toolChanged'>): Promise<Connectors> {
  // like the key of a model, a secret that is not there stops one connection and not the program. A key service is not asked: it may be slow
  for (const { id, connections } of settings.areas) {
    for (const { name, secret: place } of connections) {
      if (!place || (place !== 'stored' && !('env' in place) && !('file' in place))) continue
      try {
        await secrets.look(id, name)
      } catch (err) {
        if (!(err instanceof SecretUnreadable)) throw err
        log.warn('connection_secret_missing', { field: `areas.${id}.connections.${name}.secret`, why: err.message })
      }
    }
  }
  return connectorsOf({ store, people, toolChanged, fetch: network.fetch, secretOf: (areaId, name) => secrets.read(areaId, name) })
}
