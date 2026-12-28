/**
 * The knowledge bases of the areas in the program (KBS-2, #1995): the desk for people and programs, the reading of what they bring, and the
 * connector through which agents search. An area that has the part `knowledge` switched off has nothing of it: its routes are not there, nothing
 * is read, and a package cannot search in a base. docs/agents/knowledge-bases.md is the page.
 */
import { createKnowledgeConnector } from '@nexgile/agent-runtime/connectors/knowledge'
import type { Clock, ModelClient, Stops, ToolConnector } from '@nexgile/agent-runtime/contracts'
import { createDocumentReader, type OpensOldFiles } from '@nexgile/agent-runtime/documents'
import type { Files } from '@nexgile/agent-runtime/files'
import { BaseKeeper, BaseSearching, Drafts, KnowledgeBases, usersIn } from '@nexgile/agent-runtime/knowledge-bases'
import { DRAFT_ROLE } from '@nexgile/agent-runtime/models'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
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
  files: Files & { office: OpensOldFiles | null }
  search: Pick<SearchInProgram, 'search' | 'ring' | 'models' | 'forModel'>
  /** Writes the drafts with which a base is searched. */
  models: ModelClient
  labelsOf: LabelsOfAgents
  releases: Pick<StoredReleases, 'inUse'>
  stops: Stops
  clock: Clock
  log: Log
}

export interface KnowledgeInProgram {
  bases: KnowledgeBases
  /** How each base is searched, and the search in it for people. */
  searching: BaseSearching
  /** Null: the area has it switched off. */
  connectorOf(areaId: string): ToolConnector | null
  /** Null: no area has it switched on, and then nothing works in the background. */
  part: Part | null
}

/** Where a person reads a document of a base in a version, below the address of the Runtime. */
export const documentPath = ({ areaId, base, name, version }: { areaId: string; base: string; name: string; version: number }): string =>
  `/areas/${encodeURIComponent(areaId)}/knowledge-bases/${encodeURIComponent(base)}/document?name=${encodeURIComponent(name)}&version=${version}`

export function createKnowledge({ settings, areaSettings, store, files, search, models, labelsOf, releases, stops, clock, log }: Base): KnowledgeInProgram {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'knowledge')
  const areas = settings.areas.map(({ id }) => id).filter(isOn)
  const { origin, path } = settings.address
  const roleOf = (area: string): string | null => [DRAFT_ROLE, 'main'].find((role) => Object.hasOwn(areaSettings.of(area, 'models'), role)) ?? null
  const drafts = new Drafts({
    store, clock, models, labelsOf, roleOf, allowed: search.forModel,
    onWithout: (area, base, why, details) => log.info('search_without_draft', { area, base, why, details }),
  })
  const modelOf = (area: string): string | null => search.models.of(area)?.model.name ?? null
  const connector = createKnowledgeConnector({ store, clock, search: search.search, drafts, addressOf: (place) => `${origin}${path}${documentPath(place)}` })
  const keeper = new BaseKeeper({ store, clock, files, log, reader: createDocumentReader({ office: files.office }), areas: () => areas, isStopped: async (areaId) => (await stops.covering({ areaId })) !== null, onRead: () => search.ring(), modelOf, readsEveryKind: (area) => hasFeature(settings, area, 'files') })
  const bases = new KnowledgeBases({ store, clock, files, usersOf: async (areaId) => usersIn(await releases.inUse(areaId)), ring: () => keeper.ring() })
  const searching = new BaseSearching({ store, clock, search: search.search, drafts, modelsOf: (area) => ({ meaning: modelOf(area), sorts: search.models.sorting(area) !== null, drafts: roleOf(area) !== null }), ring: () => keeper.ring(), wakeSorting: (area) => search.models.sorting(area)?.warm?.() })
  const over = new AbortController()
  let working: Promise<void> = Promise.resolve()
  return {
    bases,
    searching,
    connectorOf: (areaId) => (isOn(areaId) ? connector : null),
    part: areas.length === 0 ? null : {
      name: 'knowledge',
      async start() {
        working = keeper.run(over.signal)
      },
      async stop() {
        over.abort()
        await working
      },
    },
  }
}
