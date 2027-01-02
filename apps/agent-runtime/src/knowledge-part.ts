/**
 * The knowledge bases of the areas in the program (KBS-2, #1995): the desk for people and programs, the reading of what they bring, and the
 * connector through which agents search. An area that has the part `knowledge` switched off has nothing of it: its routes are not there, nothing
 * is read, and a package cannot search in a base. docs/agents/knowledge-bases.md is the page.
 */
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import { createKnowledgeConnector } from '@nexgile/agent-runtime/connectors/knowledge'
import type { Clock, DurableEngine, ModelClient, PageReaders, ServiceState, Stops, ToolConnector } from '@nexgile/agent-runtime/contracts'
import { RecordSeals, RecordsInSearch } from '@nexgile/agent-runtime/document-records'
import { createDocumentReader, type OpensOldFiles } from '@nexgile/agent-runtime/documents'
import type { Files } from '@nexgile/agent-runtime/files'
import type { OpenNetwork } from '@nexgile/agent-runtime/http'
import { BaseChooser, type BaseDesk, BaseKeeper, BaseSearching, CardVectors, ChoosesByModel, Drafts, GroupDesk, GroupMeasurements, GroupMeasurer, type GroupParts, GroupSearching, KnowledgeBases, KnownQuestions, Measurements, Measurer, type RightsThere, StepsInBases, usersIn, WholeBases, withLabelOf } from '@nexgile/agent-runtime/knowledge-bases'
import { type FactGraphDesk, FactGraphSearch, FactGraphWriter, type FactGraphWriterParts, FactKeeper, FactQuestions, KnowledgeFacts } from '@nexgile/agent-runtime/knowledge-facts'
import { createSealer } from '@nexgile/agent-runtime/content-checks'
import { type BrowsersForPages, createPageReader, FreshRights, FreshSearch, Gates, KnowledgeSources, NoticeDoor, SourceKeeper, SourceRights } from '@nexgile/agent-runtime/knowledge-sources'
import { DRAFT_ROLE } from '@nexgile/agent-runtime/models'
import type { ReadPages } from '@nexgile/agent-runtime/recognition'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { type DocumentSearch, OwnIndexWriter } from '@nexgile/agent-runtime/search'
import { basesByLabel, type Store } from '@nexgile/agent-runtime/store'
import { hostsInside } from './alert-problems.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { CompanyIndexes } from './company-indexes.ts'
import type { DocumentSystemsOfAreas } from './document-systems.ts'
import type { FactGraphs } from './fact-graphs.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { LabelsOfAgents } from './model-labels.ts'
import type { PartsInProgram } from './area-settings-part.ts'
import { onParts } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { SearchInProgram } from './search-part.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: AreaSettingsNow
  newParts: Pick<PartsInProgram, 'rests'>
  store: Store
  files: Files & { office: OpensOldFiles | null; pages: Pick<ReadPages, 'read' | 'kept'> }
  search: Pick<SearchInProgram, 'search' | 'ring' | 'models' | 'forModel' | 'forVendor' | 'questions'>
  /** The indexes that the company has already (KBS-7). */
  indexes: CompanyIndexes
  /** Neo4j databases of the customer in which facts lie, or that are asked with them (KNW-4). */
  graphs: FactGraphs
  /** Nothing of ours lies in such a database any more: its connection can go. */
  onGraphTaken: FactGraphWriterParts['taken']
  /** SharePoint, Google Drive, Confluence and Notion, from which sources read (KBS-8). */
  systems: Pick<DocumentSystemsOfAreas, 'open'>
  /** Writes the drafts with which a base is searched. */
  models: ModelClient
  labelsOf: LabelsOfAgents
  releases: Pick<StoredReleases, 'inUse'>
  stops: Stops
  /** What a work does not find because of the class of a document. */
  classes: ClassDesk
  /** There are new documents, in which nobody has looked for a class yet. */
  onDocuments(): void
  /** Tells the runs whose steps bring documents. */
  engine: Pick<DurableEngine, 'signal'>
  /** The program does the tests of a package. */
  isInTests: boolean
  network: Pick<OpenNetwork, 'fetch' | 'isOverProxy'>
  /** The service of the sealed boxes, with the browsers in which sources open pages. Null: this installation has none. */
  boxes: { readers: PageReaders; state(): Promise<ServiceState | null> } | null
  /** What goes along when a source reads a site with this connection. */
  signInOf: Connectors['signInOfSite']
  clock: Clock
  log: Log
}

export interface KnowledgeInProgram {
  bases: KnowledgeBases
  /** What steps of workflows do with them (KNW-10). */
  steps: BaseDesk
  /** How each base is searched, and the search in it for people. */
  searching: BaseSearching
  /** The questions whose answer is known, and how many of them find it (KBS-5). */
  questions: KnownQuestions
  /** One of them as a file, to take it along. */
  whole: WholeBases
  measurements: Measurements
  /** Several bases that are searched as one (KNW-8): which there are, the search in them for people, and how well it finds the right base. */
  asOne: { desk: GroupDesk; searching: GroupSearching; measurements: GroupMeasurements }
  /** The facts out of the documents (KBS-9), in the areas that have the part `knowledge_facts`. */
  facts: KnowledgeFacts
  /** The websites (KBS-6) and the places in document systems (KBS-8) that are read again by themselves. */
  sources: KnowledgeSources
  /** Where document systems say that something was changed (KNW-7). */
  notices: NoticeDoor
  /** Fills the indexes that bases keep in a store of the company (KBS-7). */
  ownIndexes: OwnIndexWriter
  /** Writes the facts of bases into a Neo4j of the customer (KNW-4), and what people do with what was changed there. */
  factGraphs: FactGraphWriter
  changedThere: FactGraphDesk
  /** What the database holds of the records that documents name, and who may read a document where it comes from: for `document-records-part.ts`. */
  recordSeals: RecordSeals
  there: RightsThere
  /** Null: the area has it switched off. */
  connectorOf(areaId: string): ToolConnector | null
  part: Part
}

/** Where a person reads a document of a base in a version, below the address of the Runtime. */
export const documentPath = ({ areaId, base, name, version }: { areaId: string; base: string; name: string; version: number }): string =>
  // what stands in an index of the company has no version here
  `/areas/${encodeURIComponent(areaId)}/knowledge-bases/${encodeURIComponent(base)}/document?name=${encodeURIComponent(name)}${version === 0 ? '' : `&version=${version}`}`

export function createKnowledge({ settings, areaSettings, newParts, store, files, search, indexes, graphs, onGraphTaken, systems, models, labelsOf, releases, stops, engine, isInTests, network, boxes, signInOf, classes, onDocuments, clock, log }: Base): KnowledgeInProgram {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'knowledge')
  const areas = (): string[] => settings.areas.map(({ id }) => id).filter(isOn)
  const { origin, path } = settings.address
  const roleOf = (area: string): string | null => [DRAFT_ROLE, 'main'].find((role) => Object.hasOwn(areaSettings.of(area, 'models'), role)) ?? null
  const addressOf = (place: Parameters<typeof documentPath>[0]): string => `${origin}${path}${documentPath(place)}`
  const drafts = new Drafts({
    store, clock, models, labelsOf, roleOf, allowed: search.forModel,
    onWithout: (area, base, why, details) => log.info('search_without_draft', { area, base, why, details }),
  })
  const modelOf = (area: string): string | null => search.models.of(area)?.model.name ?? null
  const own = search.search
  /** Also when the part goes off in the middle of a long reading: it goes on from there when the part is on again. */
  const isStopped = async (areaId: string): Promise<boolean> => !isOn(areaId) || (await stops.covering({ areaId })) !== null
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
  const aroundGraphs = { store, clock, places: graphs, isHeld: graphs.isHeld, mayNotLie: graphs.mayNotLie, mayLeave: graphs.mayLeave, log }
  const graphSearch = new FactGraphSearch({ ...aroundGraphs, isHeld: graphs.isHeldNow, onProblem: (area, base, what) => (what === 'disagrees' ? factGraphs.doubt(area, base) : factGraphs.ring()) })
  const factQuestions = new FactQuestions({ store, clock, drafts, there, graphs: graphSearch, onAsked })
  /** Which of several bases are asked for a question, and who reads the best parts of all of them again (KNW-8). */
  const group: Pick<GroupParts, 'chooser' | 'again'> = {
    chooser: new BaseChooser({
      modelOf: (area) => search.models.of(area)?.model ?? null, questions: search.questions, cards: new CardVectors({ clock, forVendor: search.forVendor }), byModel: new ChoosesByModel({ store, drafts }),
      onNotChosen: (area, why) => log.info('bases_not_chosen', { area, why }),
    }),
    again: { isThere: (area) => search.models.sorting(area) !== null, read: (asker, question, hits, isTry, signal) => own.again(asker, question, hits, isTry, signal) },
  }
  const recordSeals = new RecordSeals(createSealer(settings.encryptionKeys))
  const connector = createKnowledgeConnector({ store, clock, search: asks, outside: indexes, there, drafts, group, factsOf: (area) => (hasFacts(area) ? factQuestions : null), addressOf, records: new RecordsInSearch({ store, seals: recordSeals }), classes })
  const wakeSorting = (area: string) => search.models.sorting(area)?.warm?.()
  const keeper = new BaseKeeper({ store, clock, files, log, engine, ...(isInTests && { approves: true as const }), reader: createDocumentReader({ office: files.office }), areas, isStopped, onRead: (area) => (search.ring(area), factKeeper.ring(), onDocuments()), modelOf, readsEveryKind: (area) => hasFeature(settings, area, 'files'), pictures: files.pages })
  const bases = new KnowledgeBases({ store, clock, files, usersOf: async (areaId) => usersIn(await releases.inUse(areaId), withLabelOf(await store.inArea(areaId, basesByLabel, 'bases.labels'))), indexOf: indexes.whereIs, hasGraph: (area, base) => graphs.of(area, base) !== null, outside: indexes, there, ring: () => keeper.ring() })
  const searching = new BaseSearching({ store, clock, search: asks, outside: indexes, there, drafts, modelsOf: (area) => ({ meaning: modelOf(area), sorts: search.models.sorting(area) !== null, drafts: roleOf(area) !== null }), ring: () => keeper.ring(), wakeSorting })
  const asGroup = { search: asks, drafts, ...group }
  const groups = new GroupMeasurer({ store, clock, log, group: asGroup, outside: indexes, isStopped })
  const measurer = new Measurer({ store, clock, log, search: asks, drafts, areas, isStopped, modelOf, wakeSorting, groups, openOnly: (areaIds, work) => classes.openOnly(areaIds, work) })
  const ring = () => measurer.ring()
  const hostsOf = new Map(settings.areas.map(({ id, connectionHosts }) => [id, [...hostsInside(settings), ...connectionHosts]]))
  const insideOf = (area: string) => ({ insideHosts: hostsOf.get(area) ?? [], isOverProxy: network.isOverProxy })
  const onChange = () => keeper.ring()
  // a page that somebody tries stands in the same line in front of its site as those of the readings
  const [gates, pageReader] = [new Gates(clock), createPageReader()]
  const browsers: BrowsersForPages | null = boxes && {
    readers: boxes.readers,
    async missing(area) {
      if (!hasFeature(settings, area, 'sealed_box')) return 'switched_off'
      const state = await boxes.state()
      return state === null ? 'away' : state.readers?.way ? null : 'no_readers'
    },
  }
  const reader = new SourceKeeper({ store, clock, files, log, fetch: network.fetch, areas, isStopped, insideOf, signInOf, onChange, browsers, gates, reader: pageReader, documents: { systems, rights, sealer: createSealer(settings.encryptionKeys), origin: `${origin}${path}` } })
  /** Where the part or the page of its connection rests, an index over there stays as it is: nobody has said that it shall go. */
  const keepsIndexes = (area: string): boolean => !newParts.rests(area, 'outside_index') && !newParts.rests(area, 'settings')
  const ownIndexes = new OwnIndexWriter({ store, clock, log, places: indexes.places, areas: () => areas().filter(keepsIndexes), isStopped, isHeld: indexes.isHeld, mayNotLie: indexes.mayNotLie, mayLeave: indexes.mayLeave })
  indexes.onOwnProblem = (areaId, base) => ownIndexes.notAnswering(areaId, base)
  const factKeeper = new FactKeeper({ store, clock, drafts, areas: () => areas().filter(hasFacts), isStopped: async (areaId) => !hasFacts(areaId) || (await isStopped(areaId)), log })
  /** Where the part or the page of its connection rests, the facts over there stay as they are. */
  const keepsGraphs = (area: string): boolean => hasFacts(area) && !newParts.rests(area, 'knowledge_facts') && !newParts.rests(area, 'settings')
  const factGraphs = new FactGraphWriter({ ...aroundGraphs, areas: () => areas().filter(keepsGraphs), isStopped: async (areaId) => !hasFacts(areaId) || (await isStopped(areaId)), taken: onGraphTaken })
  const facts = new KnowledgeFacts({ store, clock, drafts, there, outside: indexes, graphs: graphSearch, hasModel: (area) => roleOf(area) !== null, ring: () => factKeeper.ring(), onAsked })
  const over = new AbortController()
  let working: Promise<unknown> = Promise.resolve()
  let forget = (): void => {}
  return {
    bases,
    steps: new StepsInBases({ store, clock, files, isOn, outside: indexes, addressOf, ring: () => keeper.ring() }),
    ownIndexes,
    factGraphs,
    changedThere: facts.changedThere({ places: graphs, ring: () => factGraphs.ring() }),
    searching,
    questions: new KnownQuestions({ store, clock, outside: indexes, there, ring }),
    whole: new WholeBases({ store, clock, files, there, outside: indexes }),
    asOne: {
      desk: new GroupDesk({ store, clock, packagesOf: releases.inUse.bind(releases), modelsOf: (area) => ({ meaning: modelOf(area) !== null, model: roleOf(area) !== null }) }),
      searching: new GroupSearching({ store, clock, group: asGroup, outside: indexes, there }),
      measurements: new GroupMeasurements({ store, clock, ring }),
    },
    measurements: new Measurements({ store, clock, outside: indexes, there, modelOf, ring }),
    facts,
    sources: new KnowledgeSources({ store, clock, outside: indexes, insideOf, signInOf, documents: { systems, rights: there, origin: `${origin}${path}` }, pages: { clock, fetch: network.fetch, gates, reader: pageReader, browsers, isStopped }, ring: () => reader.ring(), onChange }),
    notices: new NoticeDoor({ store, clock, isOn, ring: () => reader.ring(), log }),
    recordSeals,
    there,
    connectorOf: (areaId) => (isOn(areaId) ? connector : null),
    part: {
      name: 'knowledge',
      async start() {
        let isAtWork = false
        // a test has bases of its own, and nothing of the others is in them
        const work = isInTests ? [keeper] : [keeper, measurer, reader, ownIndexes, factKeeper, factGraphs]
        // until an area has knowledge bases, nothing works in the background
        const begin = (): void => {
          if (areas().length === 0) return
          if (isAtWork) for (const one of work) one.ring()
          else working = Promise.all(work.map((one) => one.run(over.signal)))
          isAtWork = true
        }
        begin()
        forget = onParts(areaSettings, begin)
      },
      async stop() {
        forget()
        over.abort()
        await working
      },
    },
  }
}
