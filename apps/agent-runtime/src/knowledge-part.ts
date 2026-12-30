/**
 * The knowledge bases of the areas in the program (KBS-2, #1995): the desk for people and programs, the reading of what they bring, and the
 * connector through which agents search. An area that has the part `knowledge` switched off has nothing of it: its routes are not there, nothing
 * is read, and a package cannot search in a base. docs/agents/knowledge-bases.md is the page.
 */
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import { createKnowledgeConnector } from '@nexgile/agent-runtime/connectors/knowledge'
import type { Clock, ModelClient, Stops, ToolConnector } from '@nexgile/agent-runtime/contracts'
import { createDocumentReader, type OpensOldFiles } from '@nexgile/agent-runtime/documents'
import type { Files } from '@nexgile/agent-runtime/files'
import type { OpenNetwork } from '@nexgile/agent-runtime/http'
import { BaseKeeper, BaseSearching, Drafts, KnowledgeBases, KnownQuestions, Measurements, Measurer, usersIn } from '@nexgile/agent-runtime/knowledge-bases'
import { FactKeeper, FactQuestions, KnowledgeFacts } from '@nexgile/agent-runtime/knowledge-facts'
import { createSealer } from '@nexgile/agent-runtime/content-checks'
import { FreshRights, FreshSearch, KnowledgeSources, SourceKeeper, SourceRights } from '@nexgile/agent-runtime/knowledge-sources'
import { DRAFT_ROLE } from '@nexgile/agent-runtime/models'
import type { ReadPages } from '@nexgile/agent-runtime/recognition'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { type DocumentSearch, OwnIndexWriter } from '@nexgile/agent-runtime/search'
import type { Store } from '@nexgile/agent-runtime/store'
import { hostsInside } from './alert-problems.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { CompanyIndexes } from './company-indexes.ts'
import type { DocumentSystemsOfAreas } from './document-systems.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { LabelsOfAgents } from './model-labels.ts'
import type { Part } from './parts.ts'
import type { SearchInProgram } from './search-part.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: AreaSettingsNow
  store: Store
  files: Files & { office: OpensOldFiles | null; pages: Pick<ReadPages, 'read' | 'kept'> }
  search: Pick<SearchInProgram, 'search' | 'ring' | 'models' | 'forModel'>
  /** The indexes that the company has already (KBS-7). */
  indexes: CompanyIndexes
  /** SharePoint, Google Drive, Confluence and Notion, from which sources read (KBS-8). */
  systems: Pick<DocumentSystemsOfAreas, 'open'>
  /** Writes the drafts with which a base is searched. */
  models: ModelClient
  labelsOf: LabelsOfAgents
  releases: Pick<StoredReleases, 'inUse'>
  stops: Stops
  network: Pick<OpenNetwork, 'fetch' | 'isOverProxy'>
  /** What goes along when a source reads a site with this connection. */
  signInOf: Connectors['signInOfSite']
  clock: Clock
  log: Log
}

export interface KnowledgeInProgram {
  bases: KnowledgeBases
  /** How each base is searched, and the search in it for people. */
  searching: BaseSearching
  /** The questions whose answer is known, and how many of them find it (KBS-5). */
  questions: KnownQuestions
  measurements: Measurements
  /** The facts out of the documents (KBS-9), in the areas that have the part `knowledge_facts`. */
  facts: KnowledgeFacts
  /** The websites (KBS-6) and the places in document systems (KBS-8) that are read again by themselves. */
  sources: KnowledgeSources
  /** Fills the indexes that bases keep in a store of the company (KBS-7). */
  ownIndexes: OwnIndexWriter
  /** Null: the area has it switched off. */
  connectorOf(areaId: string): ToolConnector | null
  /** Null: no area has it switched on, and then nothing works in the background. */
  part: Part | null
}

/** Where a person reads a document of a base in a version, below the address of the Runtime. */
export const documentPath = ({ areaId, base, name, version }: { areaId: string; base: string; name: string; version: number }): string =>
  // what stands in an index of the company has no version here
  `/areas/${encodeURIComponent(areaId)}/knowledge-bases/${encodeURIComponent(base)}/document?name=${encodeURIComponent(name)}${version === 0 ? '' : `&version=${version}`}`

export function createKnowledge({ settings, areaSettings, store, files, search, indexes, systems, models, labelsOf, releases, stops, network, signInOf, clock, log }: Base): KnowledgeInProgram {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'knowledge')
  const areas = settings.areas.map(({ id }) => id).filter(isOn)
  const { origin, path } = settings.address
  const roleOf = (area: string): string | null => [DRAFT_ROLE, 'main'].find((role) => Object.hasOwn(areaSettings.of(area, 'models'), role)) ?? null
  const drafts = new Drafts({
    store, clock, models, labelsOf, roleOf, allowed: search.forModel,
    onWithout: (area, base, why, details) => log.info('search_without_draft', { area, base, why, details }),
  })
  const modelOf = (area: string): string | null => search.models.of(area)?.model.name ?? null
  const own = search.search
  const isStopped = async (areaId: string): Promise<boolean> => (await stops.covering({ areaId })) !== null
  const rights = new SourceRights({ store, clock, systems, log })
  const there = new FreshRights({ store, log, isStopped }, rights)
  const here: Pick<DocumentSearch, 'ask'> = {
    ask(question) {
      const index = question.shelf.kind === 'base' ? indexes.of(question.areaId, question.shelf.owner) : null
      return index ? indexes.search.ask(index, question) : own.ask(question)
    },
  }
  /** Everybody who asks a base asks here: an agent, a person, and a program. */
  const asks = new FreshSearch(store, here, there)
  const hasFacts = (area: string): boolean => isOn(area) && hasFeature(settings, area, 'knowledge_facts')
  const onAsked = (area: string, base: string, details: Record<string, string | number>) => log.info('base_facts_asked', { area, base, ...details })
  const factQuestions = new FactQuestions({ store, clock, drafts, there, onAsked })
  const connector = createKnowledgeConnector({ store, clock, search: asks, outside: indexes, there, drafts, factsOf: (area) => (hasFacts(area) ? factQuestions : null), addressOf: (place) => `${origin}${path}${documentPath(place)}` })
  const wakeSorting = (area: string) => search.models.sorting(area)?.warm?.()
  const keeper = new BaseKeeper({ store, clock, files, log, reader: createDocumentReader({ office: files.office }), areas: () => areas, isStopped, onRead: () => (search.ring(), factKeeper.ring()), modelOf, readsEveryKind: (area) => hasFeature(settings, area, 'files'), pictures: files.pages })
  const bases = new KnowledgeBases({ store, clock, files, usersOf: async (areaId) => usersIn(await releases.inUse(areaId)), indexOf: indexes.whereIs, outside: indexes, there, ring: () => keeper.ring() })
  const searching = new BaseSearching({ store, clock, search: asks, outside: indexes, there, drafts, modelsOf: (area) => ({ meaning: modelOf(area), sorts: search.models.sorting(area) !== null, drafts: roleOf(area) !== null }), ring: () => keeper.ring(), wakeSorting })
  const measurer = new Measurer({ store, clock, log, search: asks, drafts, areas: () => areas, isStopped, modelOf, wakeSorting })
  const ring = () => measurer.ring()
  const hostsOf = new Map(settings.areas.map(({ id, connectionHosts }) => [id, [...hostsInside(settings), ...connectionHosts]]))
  const insideOf = (area: string) => ({ insideHosts: hostsOf.get(area) ?? [], isOverProxy: network.isOverProxy })
  const onChange = () => keeper.ring()
  const reader = new SourceKeeper({ store, clock, files, log, fetch: network.fetch, areas: () => areas, isStopped, insideOf, signInOf, onChange, documents: { systems, rights, sealer: createSealer(settings.encryptionKeys) } })
  const ownIndexes = new OwnIndexWriter({ store, clock, log, places: indexes.places, areas: () => areas, isStopped, isHeld: indexes.isHeld, mayLeave: indexes.mayLeave })
  indexes.onOwnProblem = (areaId, base) => ownIndexes.notAnswering(areaId, base)
  const factKeeper = new FactKeeper({ store, clock, drafts, areas: () => areas.filter(hasFacts), isStopped, log })
  const over = new AbortController()
  let working: Promise<unknown> = Promise.resolve()
  return {
    bases,
    ownIndexes,
    searching,
    questions: new KnownQuestions({ store, clock, outside: indexes, there, ring }),
    measurements: new Measurements({ store, clock, outside: indexes, there, modelOf, ring }),
    facts: new KnowledgeFacts({ store, clock, drafts, there, outside: indexes, hasModel: (area) => roleOf(area) !== null, ring: () => factKeeper.ring(), onAsked }),
    sources: new KnowledgeSources({ store, clock, outside: indexes, insideOf, signInOf, documents: { systems, rights: there }, ring: () => reader.ring(), onChange }),
    connectorOf: (areaId) => (isOn(areaId) ? connector : null),
    part: areas.length === 0 ? null : {
      name: 'knowledge',
      async start() {
        working = Promise.all([keeper.run(over.signal), measurer.run(over.signal), reader.run(over.signal), ownIndexes.run(over.signal), factKeeper.run(over.signal)])
      },
      async stop() {
        over.abort()
        await working
      },
    },
  }
}
