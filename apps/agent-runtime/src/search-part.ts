/**
 * The search by meaning in the program (#1994): the models that the settings name for the role "embedding", the index that they fill, and the
 * search that the gateway asks for the documents of a release. An area that has the part `knowledge` switched off has nothing of it: no model
 * runs for it, nothing is read, and its agents compare words as before. docs/agents/search.md is the page. The same models find what agents
 * remember in areas that have the part `memory` (#2081).
 */
import { MemoryReader, MemorySearch, type MemoryServices } from '@nexgile/agent-runtime/agent-memory'
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import { CheckAway, type ContentChecksOptions, createContentChecks, forgottenValues, mayLeave, type MeaningFinder, MeaningsAway, type OutsideCheck, TopicsInSearch } from '@nexgile/agent-runtime/content-checks'
import { shelvedDocuments } from '@nexgile/agent-runtime/connectors'
import type { Clock, Json, Stops } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { type AzureTokens, EMBEDDING_ROLE, labelsInWords, SORTING_ROLE } from '@nexgile/agent-runtime/models'
import { isByMeaning, type StoredReleases } from '@nexgile/agent-runtime/releases'
import { createVectorModels, DocumentSearch, type DocumentSearchParts, QuestionVectors, type ReleaseIndex, type SearchedRelease, SearchIndexer, SecondReader, type VectorModel, type VectorModels, type VectorModelsParts, VectorProblem } from '@nexgile/agent-runtime/search'
import type { SecretSource } from '@nexgile/agent-runtime/secrets'
import { addEventCounts, listBases, listReleasesToSearch, type Store } from '@nexgile/agent-runtime/store'
import type { StudioRules } from '@nexgile/agent-runtime/studio-link'
import { AI, LABELS, NUMBERS } from '@nexgile/agent-runtime/telemetry'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { LabelsOfAgents } from './model-labels.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: AreaSettingsNow
  secrets: SecretSource
  network: Network
  azure: AzureTokens
  store: Store
  releases: Pick<StoredReleases, 'load'>
  stops: Stops
  policyOf: ContentChecksOptions['policyOf']
  /** The rules of the organisation about models (SAF-1). */
  whyNot: NonNullable<VectorModelsParts['whyNot']>
  /** Finds the names and addresses that an area hides. */
  meanings: MeaningFinder
  labelsOf: LabelsOfAgents
  /** What the rules say about classes such as PROTECTED (GRD-3). Without it, no text has a class. */
  classes?: Pick<ClassDesk, 'whyNoModel' | 'closedRuns'>
  /** Where areas keep their memory with another company (MEM-3): it finds what the question is about. */
  memoryServices: Pick<MemoryServices, 'near' | 'nearHere'>
  /** What the units in Studio say about models (ORG-3). */
  rules?: Pick<StudioRules, 'whyNotModelIn'>
  /** The servers of the company, which look at what goes to any model. */
  outside: readonly OutsideCheck[]
  /** For knowledge bases that keep their vectors in a store of the company, too. */
  ownIndexes?: DocumentSearchParts['ownIndexes']
  /** Bases whose parts are compared in an index of the company. */
  isElsewhere?(areaId: string, base: string): boolean
  /** A document has its vectors now. */
  onVectors?(): void
  /** Each call of a vendor's model that makes vectors or sorts. */
  counts?: VectorModelsParts['counts']
  clock: Clock
  /** For the signatures that a vendor checks. */
  machineClock: Clock
  log: Log
}

export interface SearchOptions {
  /** Tests: other models in place of those of the settings. */
  models?: VectorModels
  /** Tests: another program in place of the model on this machine. */
  here?: VectorModelsParts['here']
  /** Tests: another program in place of the one that sorts. */
  sortsHere?: VectorModelsParts['sortsHere']
  /** Tests: as if pgvector was not there. */
  neverPgvector?: boolean
}

export interface SearchInProgram {
  /** For the gateway. It has nothing for an area that has the part switched off. */
  documents: ReleaseIndex
  search: DocumentSearch
  indexer: SearchIndexer
  /** Finds what agents remember. */
  memory: MemorySearch
  /** An entry was written: somebody reads it now, and not only at the next round. */
  memoryWritten(areaId: string): void
  models: VectorModels
  /** The connections to models of an area that can make vectors, for whoever says which of them made those of an index. */
  connectionsOf(areaId: string): string[]
  /** What of a text may go to a model over the network, by the rules of the area. Null: nothing. Rejects when nobody can look at it now. */
  forModel(areaId: string, text: string, release?: string): Promise<string | null>
  /** The same for a system outside. */
  forSystem(areaId: string, what: Json, release?: string): Promise<Json | null>
  /** Makes the vectors of questions, and knows those of a moment ago. */
  questions: QuestionVectors
  /** What of a text may go to a model of an area over the network, by its rules. */
  forVendor: DocumentSearchParts['forVendor']
  /** Reads the best parts again. */
  second: SecondReader
  /** Says to which topics a text belongs where the area has no model that judges (GRD-5). */
  topics: TopicsInSearch
  /** There is another release: look now, and not only at the next round. */
  ring(areaId?: string): void
  part: Part
}

export function createSearch({ settings, areaSettings, secrets, network, azure, store, releases, stops, policyOf, whyNot, meanings, labelsOf, classes, memoryServices, rules, outside, ownIndexes, isElsewhere, onVectors, counts, clock, machineClock, log }: Base, { models: given, here, sortsHere, neverPgvector = false }: SearchOptions = {}): SearchInProgram {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'knowledge')
  const remembers = (area: string): boolean => hasFeature(settings, area, 'memory')
  const memories = (): string[] => settings.areas.map(({ id }) => id).filter(remembers)
  const areas = (): string[] => settings.areas.map(({ id }) => id).filter((area) => isOn(area) || remembers(area))
  const models = given ?? createVectorModels({
    connectionsOf: (area) => areaSettings.of(area, 'modelConnections'), choiceOf: (area) => areaSettings.of(area, 'models')[EMBEDDING_ROLE], sortingChoiceOf: (area) => areaSettings.of(area, 'models')[SORTING_ROLE],
    whyNot, stops, secrets, network, azure, clock: machineClock, ...(counts && { counts }), ...(here && { here }), ...(sortsHere && { sortsHere }),
  })
  const checks = createContentChecks({ values: forgottenValues, policyOf, meanings, outside })

  /** A text of the index belongs to no case, and a question to the release whose run asks. What the rules of the area hide from a model is hidden from this one too, and nothing of it is kept. */
  const forVendor = async <T extends Json>(areaId: string, what: T, model: Pick<VectorModel, 'labels' | 'called' | 'connection'>, release?: string): Promise<T | null> => {
    const no = rules?.whyNotModelIn(areaId, model.called) ?? null
    if (no !== null) throw new VectorProblem('not_allowed', `The model for the search is "${model.called[0]}". ${no} So nothing is sent to it, and only words are compared.`)
    const lacks = (await labelsOf(areaId)).filter((label) => !model.labels.includes(label))
    if (lacks.length > 0) throw new VectorProblem('not_allowed', `The connection of the model for the search lacks ${labelsInWords(lacks)}, which an agent of this area asks for. So nothing is sent to it, and only words are compared.`)
    // a question of a case, or a part of a document, whose class this model may not read: only words are compared
    if (classes && (await classes.whyNoModel(areaId, {}, { name: model.connection ?? '', labels: model.labels })) !== null) return null
    return forModel(areaId, what, release)
  }
  const forModel = <T extends Json>(areaId: string, what: T, release?: string): Promise<T | null> => forOther('to_model', areaId, what, release)
  const forOther = async <T extends Json>(place: 'to_model' | 'to_system', areaId: string, what: T, release?: string): Promise<T | null> => {
    try {
      return await mayLeave(checks, { areaId, caseId: 'search', ...(release !== undefined && { release }), place, value: what })
    } catch (err) {
      // the index waits as for a model that is away, and a question is answered by its words
      throw err instanceof MeaningsAway || err instanceof CheckAway ? new VectorProblem('away', err.message) : err
    }
  }

  const toSearch = async (areaId: string): Promise<SearchedRelease[]> => {
    const all = await store.inArea(areaId, (tx) => listReleasesToSearch(tx), 'search.releases')
    const found: SearchedRelease[] = []
    for (const { package: name, version, digest } of all) {
      const pkg = await releases.load(areaId, digest)
      if (!pkg || !Object.values(pkg.reads).some(isByMeaning)) continue
      found.push({ digest, name: `${name} ${version}`, documents: async () => shelvedDocuments(pkg.documents) })
    }
    return found
  }

  const questions = new QuestionVectors({ clock, forVendor })
  const onWithout = (area: string, why: string, details: string): void => {
    log.info('search_without_meaning', { area, why, details })
    if (why === 'away') indexer.notAnswering(area, details)
  }
  const second = new SecondReader({ clock, models, forVendor, onNotSorted: (area, why, details) => log.info('search_not_sorted', { area, why, details }) })
  const search = new DocumentSearch({ store, clock, models, forVendor, neverPgvector, questions, second, onWithout, ...(ownIndexes && { ownIndexes }) })
  const isStopped = async (areaId: string): Promise<boolean> => !(isOn(areaId) || remembers(areaId)) || (await stops.covering({ areaId })) !== null
  const counted = settings.telemetry.openTelemetry?.metrics && {
    onTokens: (areaId: string, model: string, tokens: number) =>
      void store
        .inArea(areaId, (tx) => addEventCounts(tx, [{ name: NUMBERS.modelTokens, labels: { [AI.operation]: 'embeddings', [AI.requestModel]: model, [LABELS.tokenType]: 'input' }, value: tokens, times: 1, buckets: null }]), 'search.tokens')
        .catch((err: unknown) => log.warn('search_tokens_not_counted', { area: areaId, ...errorWords(err) })),
  }
  const indexer = new SearchIndexer({
    store, clock, models, forVendor, log, isStopped, hasDocuments: isOn,
    areas,
    releases: toSearch,
    hasPgvector: (areaId) => search.hasPgvector(areaId),
    ...(isElsewhere && { isElsewhere }),
    onAnswers: () => reader.ring(),
    onVectors: () => onVectors?.(),
    ...counted,
  })
  const modelOf = (areaId: string): VectorModel | null => models.of(areaId)?.model ?? null
  const reader = new MemoryReader({
    store, clock, forVendor, modelOf, isStopped, ...(classes && { classes }),
    areas: memories,
    isPaused: (areaId) => indexer.isPaused(areaId),
    onAway: (areaId, problem) => indexer.notAnswering(areaId, problem.message),
    onError: (areaId, error) => log.warn('memory_not_read', { area: areaId, ...errorWords(error) }),
    ...counted,
  })
  const memory = new MemorySearch({ store, clock, modelOf, questions, onWithout, services: memoryServices, isOn: remembers, hasPgvector: (areaId) => search.hasPgvector(areaId) })

  /** The model that sorts takes half a gigabyte of memory, so only a base that wants it has it there before the first question. */
  const warmSorting = async (its: readonly string[]): Promise<void> => {
    for (const area of its.filter(isOn)) {
      const bases = await store.inArea(area, (tx) => listBases(tx), 'search.sorts').catch(() => [])
      if (bases.some(({ settings }) => settings?.sort)) models.sorting(area)?.warm?.()
    }
  }

  const over = new AbortController()
  let working: Promise<unknown> = Promise.resolve()
  let forgetChanges = (): void => {}
  return {
    search,
    indexer,
    memory,
    memoryWritten: (areaId) => memories().length > 0 && reader.ring(areaId),
    models,
    connectionsOf: (areaId) => Object.entries(areaSettings.of(areaId, 'modelConnections')).flatMap(([name, { kind }]) => (kind === 'anthropic' ? [] : [name])).sort(),
    forModel,
    forSystem: (areaId, what, release) => forOther('to_system', areaId, what, release),
    questions,
    forVendor,
    second,
    topics: new TopicsInSearch({ modelOf, questions }),
    documents: {
      async ask({ release, ...question }) {
        return isOn(question.areaId) ? search.ask({ ...question, shelf: { kind: 'release', owner: release } }) : null
      },
    },
    ring: (areaId) => void (areas().length > 0 && indexer.ring(areaId)),
    part: {
      name: 'search',
      async start() {
        let isAtWork = false
        // until an area searches or remembers something, nothing works in the background
        const begin = (its: readonly string[]): void => {
          if (areas().length === 0) return
          // the first question does not wait until the model is in the memory
          for (const area of its) models.of(area)?.model.warm?.()
          void warmSorting(its)
          if (isAtWork) {
            for (const area of its) indexer.ring(area)
            reader.ring()
          } else working = Promise.all([indexer.run(over.signal), reader.run(over.signal)])
          isAtWork = true
        }
        begin(areas())
        // the others have what they need already: with fifty areas, one that turns on a part would ask the database fifty times
        forgetChanges = areaSettings.onChange(({ areaId, names }) => {
          if (names.some((name) => name.startsWith('parts.'))) begin(areas().filter((area) => area === areaId))
          else if (isAtWork && names.includes(`models.${EMBEDDING_ROLE}`)) {
            indexer.ring(areaId)
            reader.ring()
          }
        })
      },
      async stop() {
        forgetChanges()
        over.abort()
        await working
        await models.close()
      },
    },
  }
}
