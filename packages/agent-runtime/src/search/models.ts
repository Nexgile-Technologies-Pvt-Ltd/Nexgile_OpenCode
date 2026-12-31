/** Which models an area has for the search in documents: the one that makes vectors (the role `embedding`), and the one that sorts what was found (`search-sorting`). */
import { machineNow } from '../clock/index.ts'
import type { Network } from '../http/index.ts'
import type { Clock } from '../contracts/index.ts'
import { azureTokens, type AzureTokens } from '../models/azure.ts'
import { googleAccess, type GoogleAccess } from '../models/google-access.ts'
import type { ConnectionSettings, ModelChoice, ModelSettings } from '../models/settings.ts'
import type { SecretSource } from '../secrets/local.ts'
import type { JsonObject } from '../contracts/index.ts'
import { type HereOptions, modelHere } from './here.ts'
import { sortingBeside, type SortingHere, sortingHere, type SortingHereOptions, type SortingModel } from './sorting.ts'
import { vendorModel } from './vendor-models.ts'
import { canSort, vendorSorting } from './vendor-sorting.ts'
import type { VectorModel } from './vectors.ts'

export interface VectorModels {
  /** The model of the area. Null: the settings name none, so its documents are found by their words alone. */
  of(areaId: string): { model: VectorModel; uses: JsonObject } | null
  /**
   * The model that made the vectors of a shelf before the settings named another one, for as long as its connection is in them. `uses` is what
   * was kept beside the vectors. Null: it cannot be asked any more.
   */
  again(areaId: string, name: string, uses: JsonObject): VectorModel | null
  /** A model that somebody has named, such as the one that made the vectors of an index outside. Null: the area has no such connection, or its rules do not allow it. */
  by(areaId: string, uses: JsonObject): VectorModel | null
  /**
   * The model that sorts for the area. When nobody named one, the small one on this machine, for an area whose vectors are made here too: its
   * files come with them. Null: there is none, and the first order holds.
   */
  sorting(areaId: string): SortingModel | null
  close(): Promise<void>
}

export interface VectorModelsParts {
  /** Those of an area. A page of the Console can add some. */
  connectionsOf(areaId: string): ModelSettings['connections']
  /** The model that an area has for the role `embedding`. It is asked each time, because a page of the Console can change it. */
  choiceOf(areaId: string): ModelChoice | undefined
  /** The same for the role `search-sorting`. */
  sortingChoiceOf?(areaId: string): ModelChoice | undefined
  /** Why nothing may be sent to this model at all: the rules of the organisation (SAF-1). Null: they allow it. Without them, words alone find the documents. */
  whyNot?(names: { model: string; knownAs?: string | undefined }, connection: ConnectionSettings, at: { areaId: string; name: string }): string | null
  secrets: SecretSource
  network: Network
  clock: Clock
  google?: GoogleAccess
  azure?: AzureTokens
  /** Tests: another program in place of the model on this machine. */
  here?: Pick<HereOptions, 'command' | 'freeBytes' | 'processes'>
  sortsHere?: Pick<SortingHereOptions, 'command' | 'freeBytes'>
}

/** What has to be known to ask the same model again: nothing of it is a secret. */
type Uses = Pick<ModelChoice, 'connection' | 'model' | 'knownAs' | 'dimensions'>

export function createVectorModels({ connectionsOf, choiceOf, sortingChoiceOf = () => undefined, whyNot, secrets, network, clock, google = googleAccess({ fetch: network.fetch, clock }), azure = azureTokens({ fetch: network.fetch, own: secrets, now: () => machineNow(clock) }), here, sortsHere }: VectorModelsParts): VectorModels {
  const made = new Map<string, VectorModel>()
  const onThisMachine = new Map<string, ReturnType<typeof modelHere>>()
  const sorting = new Map<string, SortingModel>()
  const sortingOnThisMachine = new Map<string, SortingHere>()
  const tools = { fetch: network.fetch, secrets, google, azure, now: () => machineNow(clock) }

  const modelOf = (connection: ConnectionSettings, uses: Uses): VectorModel | null => {
    if (connection.kind === 'anthropic' || connection.kind === 'google-gemini') return null
    if (connection.kind === 'on-this-machine') {
      // each of them has processes with the whole model in their memory, so all areas with the same files have one together
      const { folder, processes } = connection
      let one = onThisMachine.get(folder)
      if (!one) onThisMachine.set(folder, (one = modelHere({ folder, ...(processes !== undefined && { processes }), ...here })))
      return one
    }
    const key = JSON.stringify([connection, uses])
    let one = made.get(key)
    if (!one) made.set(key, (one = vendorModel(uses.connection, connection, { ...uses, thinking: 'off' }, tools)))
    return one
  }
  const usesOf = ({ connection, model, knownAs, dimensions }: Uses): Uses => ({ connection, model, ...(knownAs !== undefined && { knownAs }), ...(dimensions !== undefined && { dimensions }) })
  /** Null: the area has no such connection, or the rules of the organisation keep this model from it. */
  const allowed = (areaId: string, { connection: name, model, knownAs }: Pick<Uses, 'connection' | 'model' | 'knownAs'>): ConnectionSettings | null => {
    const connections = connectionsOf(areaId)
    const connection = Object.hasOwn(connections, name) ? connections[name]! : null
    return connection && (whyNot?.({ model, knownAs }, connection, { areaId, name }) ?? null) === null ? connection : null
  }
  const find = (areaId: string, uses: Uses): VectorModel | null => {
    const connection = allowed(areaId, uses)
    return connection && modelOf(connection, uses)
  }

  /** `folder`: of the model that makes vectors. */
  const sortsBeside = (folder: string): SortingModel | null => {
    const its = sortingBeside(folder) ?? (sortsHere?.command ? folder : null)
    if (its === null) return null
    let one = sortingOnThisMachine.get(its)
    if (!one) sortingOnThisMachine.set(its, (one = sortingHere({ folder: its, ...sortsHere })))
    return one
  }

  return {
    sorting(areaId) {
      const choice = sortingChoiceOf(areaId)
      if (!choice) {
        const embedding = choiceOf(areaId)
        const connection = embedding ? allowed(areaId, embedding) : null
        return connection?.kind === 'on-this-machine' ? sortsBeside(connection.folder) : null
      }
      const connection = allowed(areaId, choice)
      if (connection === null || connection.kind === 'anthropic' || connection.kind === 'google-gemini') return null
      if (connection.kind === 'on-this-machine') return sortsBeside(connection.folder)
      if (!canSort(connection)) return null
      const key = JSON.stringify([connection, choice.connection, choice.model, choice.knownAs])
      let one = sorting.get(key)
      if (!one) sorting.set(key, (one = vendorSorting(choice.connection, connection, choice, tools)))
      return one
    },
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
    by: (areaId, uses) => find(areaId, uses as unknown as Uses),
    async close() {
      await Promise.all([...onThisMachine.values(), ...sortingOnThisMachine.values()].map((one) => one.close()))
    },
  }
}
