/** Which models an area has for the search in documents: the one that makes vectors (the role `embedding`), and the one that sorts what was found (`search-sorting`). */
import { machineNow } from '../clock/index.ts'
import type { Network } from '../http/index.ts'
import type { Clock, Stop, Stops } from '../contracts/index.ts'
import type { CountsCalls } from '../models/by-account.ts'
import { azureTokens, type AzureTokens } from '../models/azure.ts'
import { googleAccess, type GoogleAccess } from '../models/google-access.ts'
import type { ConnectionSettings, ModelChoice, ModelSettings } from '../models/settings.ts'
import type { SecretSource } from '../secrets/local.ts'
import type { JsonObject } from '../contracts/index.ts'
import { type HereOptions, modelHere } from './here.ts'
import { sortingBeside, type SortingHere, sortingHere, type SortingHereOptions, type SortingModel } from './sorting.ts'
import { costOfSearch, searchPrices } from './prices.ts'
import { type SearchCounted, vendorModel } from './vendor-models.ts'
import { canSort, vendorSorting } from './vendor-sorting.ts'
import { type VectorModel, VectorProblem } from './vectors.ts'

/** Each of them asks before each call whether somebody has stopped the area, the connection or the model, so nobody who uses one can forget it. */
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
  /** Whether somebody has stopped the area, the connection or the model (RTM-10). Without it, nobody can: the command `try-models` has no database. */
  stops?: Pick<Stops, 'covering'>
  /** Each call that its vendor counts. */
  counts?: CountsCalls
  secrets: SecretSource
  network: Network
  clock: Clock
  google?: GoogleAccess
  azure?: AzureTokens
  /** Tests: another program in place of the model on this machine. */
  here?: Pick<HereOptions, 'command' | 'freeBytes' | 'processes'>
  sortsHere?: Pick<SortingHereOptions, 'command' | 'freeBytes'>
}

/** Whoever goes on by itself, such as the index, looks no sooner than this whether the stop is over: with its next round. */
const STOPPED_AGAIN_MS = 5_000

const stopped = ({ covers, id }: Pick<Stop, 'covers' | 'id'>): string => `Somebody has stopped ${covers === 'model' || covers === 'connection' ? `the ${covers} "${id}"` : covers === 'area' ? 'this area' : 'this Runtime'}.`

/** What has to be known to ask the same model again: nothing of it is a secret. */
type Uses = Pick<ModelChoice, 'connection' | 'model' | 'knownAs' | 'dimensions'>

export function createVectorModels({ connectionsOf, choiceOf, sortingChoiceOf = () => undefined, whyNot, stops, counts, secrets, network, clock, google = googleAccess({ fetch: network.fetch, clock }), azure = azureTokens({ fetch: network.fetch, own: secrets, now: () => machineNow(clock) }), here, sortsHere }: VectorModelsParts): VectorModels {
  const made = new Map<string, VectorModel>()
  const onThisMachine = new Map<string, ReturnType<typeof modelHere>>()
  const sorting = new Map<string, SortingModel>()
  const sortingOnThisMachine = new Map<string, SortingHere>()
  const tools = { fetch: network.fetch, secrets, google, azure, now: () => machineNow(clock) }

  /** Each of them has processes with the whole model in their memory, so all areas with the same files have one together. */
  const hereOf = ({ folder, processes }: Extract<ConnectionSettings, { kind: 'on-this-machine' }>): VectorModel => {
    let one = onThisMachine.get(folder)
    if (!one) onThisMachine.set(folder, (one = modelHere({ folder, ...(processes !== undefined && { processes }), ...here })))
    return one
  }
  /** The model on this machine is one for all areas, so each area has to say by which names it is stopped there. */
  const mayAsk = async (areaId: string, { connection, model }: Pick<Uses, 'connection' | 'model'>): Promise<void> => {
    const stop = (await stops?.covering({ areaId, connection, model }).then((one) => one && stopped(one), () => 'Nobody can say now whether it is allowed, so nothing was sent.')) ?? null
    if (stop !== null) throw new VectorProblem('stopped', stop, STOPPED_AGAIN_MS)
  }
  /** The price that the area has now for this model, or the one of the list: the vectors of a shelf can be of a model that has no role any more. */
  const counted = (areaId: string, connection: ConnectionSettings, uses: Pick<Uses, 'connection' | 'model' | 'knownAs'>) => ({ at, isEstimated, charged, ...used }: SearchCounted): void => {
    const now = [choiceOf(areaId), sortingChoiceOf(areaId)].find((one) => one?.connection === uses.connection && one.model === uses.model)
    const prices = searchPrices(connection, now ?? uses)
    const { searches } = used
    // a model that is paid for each search has no tokens on its bill
    const isBySearch = searches !== undefined && prices !== null && prices.searches !== null && Number(prices.input) === 0
    const tokens = isBySearch ? 0 : used.tokens
    counts?.({
      areaId, connection: uses.connection, kind: connection.kind, model: uses.model, at, usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, estimated: isEstimated && !isBySearch },
      costUsd: charged ?? costOfSearch(prices, { ...used, tokens }), ...(searches !== undefined && { searches }),
    })
  }
  const modelOf = (areaId: string, connection: ConnectionSettings, uses: Uses): VectorModel | null => {
    if (connection.kind === 'anthropic' || connection.kind === 'google-gemini') return null
    const key = JSON.stringify([areaId, connection, uses])
    let one = made.get(key)
    if (one) return one
    const model = connection.kind === 'on-this-machine' ? hereOf(connection) : vendorModel(uses.connection, connection, { ...uses, thinking: 'off' }, tools, counted(areaId, connection, uses))
    one = {
      ...model,
      question: async (text, signal) => (await mayAsk(areaId, uses), model.question(text, signal)),
      passages: async (texts, signal) => (await mayAsk(areaId, uses), model.passages(texts, signal)),
    }
    made.set(key, one)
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
    return connection && modelOf(areaId, connection, uses)
  }

  /** `folder`: of the model that makes vectors. */
  const sortsBeside = (folder: string): SortingModel | null => {
    const its = sortingBeside(folder) ?? (sortsHere?.command ? folder : null)
    if (its === null) return null
    let one = sortingOnThisMachine.get(its)
    if (!one) sortingOnThisMachine.set(its, (one = sortingHere({ folder: its, ...sortsHere })))
    return one
  }
  /** `named`: the model as the settings name it. Null: nobody did, and the one beside has only its own name. */
  const sortsFor = (areaId: string, connection: string, named: string | null, model: SortingModel): SortingModel => ({
    ...model,
    scores: async (question, texts, signal) => (await mayAsk(areaId, { connection, model: named ?? model.called[0]! }), model.scores(question, texts, signal)),
  })

  return {
    sorting(areaId) {
      const choice = sortingChoiceOf(areaId)
      const from = choice ?? choiceOf(areaId)
      const connection = from ? allowed(areaId, from) : null
      if (!from || connection === null || connection.kind === 'anthropic' || connection.kind === 'google-gemini') return null
      if (connection.kind === 'on-this-machine') {
        const beside = sortsBeside(connection.folder)
        return beside && sortsFor(areaId, from.connection, choice?.model ?? null, beside)
      }
      if (!choice || !canSort(connection)) return null
      const key = JSON.stringify([areaId, connection, choice.connection, choice.model, choice.knownAs])
      let one = sorting.get(key)
      if (!one) sorting.set(key, (one = sortsFor(areaId, choice.connection, choice.model, vendorSorting(choice.connection, connection, choice, tools, counted(areaId, connection, choice)))))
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
