/** Which model makes the vectors of an area, as the settings of the models say it for the role `embedding`. */
import type { Network } from '../http/index.ts'
import type { Clock } from '../contracts/index.ts'
import { azureTokens, type AzureTokens } from '../models/azure.ts'
import { googleAccess, type GoogleAccess } from '../models/google-access.ts'
import type { ConnectionSettings, ModelChoice, ModelSettings } from '../models/settings.ts'
import type { SecretSource } from '../secrets/local.ts'
import type { JsonObject } from '../contracts/index.ts'
import { type HereOptions, modelHere } from './here.ts'
import { vendorModel } from './vendor-models.ts'
import type { VectorModel } from './vectors.ts'

export interface VectorModels {
  /** The model of the area. Null: the settings name none, so its documents are found by their words alone. */
  of(areaId: string): { model: VectorModel; uses: JsonObject } | null
  /**
   * The model that made the vectors of a shelf before the settings named another one, for as long as its connection is in them. `uses` is what
   * was kept beside the vectors. Null: it cannot be asked any more.
   */
  again(areaId: string, name: string, uses: JsonObject): VectorModel | null
  close(): Promise<void>
}

export interface VectorModelsParts {
  /** Those of an area. A page of the Console can add some. */
  connectionsOf(areaId: string): ModelSettings['connections']
  /** The model that an area has for the role `embedding`. It is asked each time, because a page of the Console can change it. */
  choiceOf(areaId: string): ModelChoice | undefined
  /** Why nothing may be sent to this model at all: the rules of the organisation (SAF-1). Null: they allow it. Without them, words alone find the documents. */
  whyNot?(model: string, connection: ConnectionSettings, at: { areaId: string; name: string }): string | null
  secrets: SecretSource
  network: Network
  clock: Clock
  google?: GoogleAccess
  azure?: AzureTokens
  /** Tests: another program in place of the model on this machine. */
  here?: Pick<HereOptions, 'command' | 'freeBytes' | 'processes'>
}

/** What has to be known to ask the same model again: nothing of it is a secret. */
type Uses = Pick<ModelChoice, 'connection' | 'model' | 'knownAs' | 'dimensions'>

export function createVectorModels({ connectionsOf, choiceOf, whyNot, secrets, network, clock, google = googleAccess({ fetch: network.fetch, clock }), azure = azureTokens({ fetch: network.fetch, own: secrets, now: () => clock.now() }), here }: VectorModelsParts): VectorModels {
  const made = new Map<string, VectorModel>()
  const onThisMachine = new Map<string, ReturnType<typeof modelHere>>()

  const modelOf = (connection: ConnectionSettings, uses: Uses): VectorModel | null => {
    if (connection.kind === 'anthropic') return null
    if (connection.kind === 'on-this-machine') {
      // each of them has processes with the whole model in their memory, so all areas with the same files have one together
      const { folder, processes } = connection
      let one = onThisMachine.get(folder)
      if (!one) onThisMachine.set(folder, (one = modelHere({ folder, ...(processes !== undefined && { processes }), ...here })))
      return one
    }
    const key = JSON.stringify([connection, uses])
    let one = made.get(key)
    if (!one) made.set(key, (one = vendorModel(uses.connection, connection, { ...uses, thinking: 'off' }, { fetch: network.fetch, secrets, google, azure, now: () => clock.now() })))
    return one
  }
  const usesOf = ({ connection, model, knownAs, dimensions }: Uses): Uses => ({ connection, model, ...(knownAs !== undefined && { knownAs }), ...(dimensions !== undefined && { dimensions }) })
  const find = (areaId: string, uses: Uses): VectorModel | null => {
    const connections = connectionsOf(areaId)
    const connection = Object.hasOwn(connections, uses.connection) ? connections[uses.connection]! : null
    return connection && (whyNot?.(uses.model, connection, { areaId, name: uses.connection }) ?? null) === null ? modelOf(connection, uses) : null
  }

  return {
    of(areaId) {
      const choice = choiceOf(areaId)
      if (!choice) return null
      const uses = usesOf(choice)
      const model = find(areaId, uses)
      return model && { model, uses: uses as JsonObject }
    },
    again(areaId, name, uses) {
      const model = find(areaId, uses as unknown as Uses)
      // the address behind the connection can be another one now, and then its vectors are of another model
      return model?.name === name ? model : null
    },
    async close() {
      await Promise.all([...onThisMachine.values()].map((one) => one.close()))
    },
  }
}
