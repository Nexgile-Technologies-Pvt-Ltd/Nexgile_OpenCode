/**
 * The business systems of an area in the program: what the settings say about them goes into the database, and the connectors read it there
 * at each call. What an area no longer names is taken out again.
 */
import { resolve } from 'node:path'
import { z } from 'zod'
import { connectorsOf, type Connectors } from '@nexgile/agent-runtime/connectors'
import { HttpSettingsSchema } from '@nexgile/agent-runtime/connectors/http'
import { McpSettingsSchema } from '@nexgile/agent-runtime/connectors/mcp'
import { SqlSettingsSchema } from '@nexgile/agent-runtime/connectors/sql'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { localSecrets, SecretMissing, type KeyPlace } from '@nexgile/agent-runtime/models'
import { deleteConnection, deleteSecret, getSecret, listConnections, listSecrets, putConnection, putSecret, type AreaTx, type Store } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Environment } from './models-part.ts'
import type { Settings } from './settings.ts'

/** The name that a package has in its `connections.yaml`. */
const NAME = /^[a-z][a-z0-9-]{0,62}$/
const SECRET = 'write { env: NAME } for a variable of the environment, or { file: /path } for a file'
const secret = z.union([z.strictObject({ env: z.string().min(1) }), z.strictObject({ file: z.string().min(1) })], { error: `is a secret, so it does not stand in this file: ${SECRET}` }).optional()

export const connectionsSchema = z
  .record(
    z.string().regex(NAME),
    z
      .discriminatedUnion(
        'kind',
        [
          z.strictObject({ kind: z.literal('http'), settings: HttpSettingsSchema, secret }),
          z.strictObject({ kind: z.literal('mcp'), settings: McpSettingsSchema, secret }),
          z.strictObject({ kind: z.literal('sql'), settings: SqlSettingsSchema, secret }),
        ],
        { error: 'is not a kind of connection that this version knows: http, mcp or sql' },
      )
      .superRefine(({ settings, secret: place }, ctx) => {
        const signsIn = !('sign_in' in settings && settings.sign_in === 'none')
        if (signsIn && place === undefined) ctx.addIssue({ code: 'custom', path: ['secret'], message: `is missing: ${SECRET}` })
        if (!signsIn && place !== undefined) ctx.addIssue({ code: 'custom', path: ['secret'], message: 'is never sent, because "sign_in" is none' })
      }),
  )
  .nullish()
  .transform((all) => Object.entries(all ?? {}).map(([name, { kind, settings, secret: place }]): ConnectionSettings => ({ name, kind, settings: settings as JsonObject, secret: place ?? null })))

export interface ConnectionSettings {
  name: string
  kind: 'http' | 'mcp' | 'sql'
  settings: JsonObject
  secret: KeyPlace | null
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
        for (const connection of connections) {
          const { name, kind, settings } = connection
          if (connection.secret) await keepSecret(tx, name, connection.secret, folder, at)
          const row = known.find((one) => one.name === name)
          const wanted = { kind, settings, secret: connection.secret && name }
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
async function keepSecret(tx: AreaTx, name: string, place: KeyPlace, folder: string, at: Date): Promise<void> {
  const wanted = 'env' in place ? ({ source: 'environment', reference: place.env } as const) : ({ source: 'file', reference: resolve(folder, place.file) } as const)
  const row = await getSecret(tx, name)
  if (row?.source !== wanted.source || row.reference !== wanted.reference) await putSecret(tx, { name, ...wanted, by: BY, at })
}

interface Base {
  settings: Settings
  store: Store
  network: Network
  env: Environment
  log: Log
}

/** One for the whole program: the limits of a system and its access tokens hold for all runs together. */
export async function createConnectors({ settings, store, network, env, log }: Base): Promise<Connectors> {
  const secrets = localSecrets(env, settings.folder)
  // like the key of a model, a secret that is not there stops one connection and not the program
  for (const { id, connections } of settings.areas) {
    for (const { name, secret: place } of connections) {
      try {
        if (place) await secrets.read(place)
      } catch (err) {
        if (!(err instanceof SecretMissing)) throw err
        log.warn('connection_secret_missing', { field: `areas.${id}.connections.${name}.secret`, why: err.message })
      }
    }
  }
  return connectorsOf({
    store,
    fetch: network.fetch,
    /** Read again for each call. GTW-7 (#1384) brings the key services and secrets that the database keeps encrypted. */
    async secretOf(areaId, name) {
      const row = await store.inArea(areaId, (tx) => getSecret(tx, name), 'connectors.secret')
      if (row?.source === 'environment') return secrets.read({ env: row.reference! })
      if (row?.source === 'file') return secrets.read({ file: row.reference! })
      throw new Error(`The secret "${name}" of the area "${areaId}" cannot be read here.`)
    },
  })
}
