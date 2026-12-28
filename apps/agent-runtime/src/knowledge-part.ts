/**
 * The knowledge bases of the areas in the program (KBS-2, #1995): the desk for people and programs, the reading of what they bring, and the
 * connector through which agents search. An area that has the part `knowledge` switched off has nothing of it: its routes are not there, nothing
 * is read, and a package cannot search in a base. docs/agents/knowledge-bases.md is the page.
 */
import { createKnowledgeConnector } from '@nexgile/agent-runtime/connectors/knowledge'
import type { Clock, Stops, ToolConnector } from '@nexgile/agent-runtime/contracts'
import type { Files } from '@nexgile/agent-runtime/files'
import { BaseKeeper, KnowledgeBases, usersIn } from '@nexgile/agent-runtime/knowledge-bases'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { SearchInProgram } from './search-part.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  store: Store
  files: Files
  search: Pick<SearchInProgram, 'search' | 'ring'>
  releases: Pick<StoredReleases, 'inUse'>
  stops: Stops
  clock: Clock
  log: Log
}

export interface KnowledgeInProgram {
  bases: KnowledgeBases
  /** Null: the area has it switched off. */
  connectorOf(areaId: string): ToolConnector | null
  /** Null: no area has it switched on, and then nothing works in the background. */
  part: Part | null
}

/** Where a person reads a document of a base in a version, below the address of the Runtime. */
export const documentPath = ({ areaId, base, name, version }: { areaId: string; base: string; name: string; version: number }): string =>
  `/areas/${encodeURIComponent(areaId)}/knowledge-bases/${encodeURIComponent(base)}/document?name=${encodeURIComponent(name)}&version=${version}`

export function createKnowledge({ settings, store, files, search, releases, stops, clock, log }: Base): KnowledgeInProgram {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'knowledge')
  const areas = settings.areas.map(({ id }) => id).filter(isOn)
  const { origin, path } = settings.address
  const connector = createKnowledgeConnector({ store, clock, search: search.search, addressOf: (place) => `${origin}${path}${documentPath(place)}` })
  const keeper = new BaseKeeper({ store, clock, files, log, areas: () => areas, isStopped: async (areaId) => (await stops.covering({ areaId })) !== null, onRead: () => search.ring(), readsEveryKind: (area) => hasFeature(settings, area, 'files') })
  const bases = new KnowledgeBases({ store, clock, files, search: search.search, usersOf: async (areaId) => usersIn(await releases.inUse(areaId)), ring: () => keeper.ring() })
  const over = new AbortController()
  let working: Promise<void> = Promise.resolve()
  return {
    bases,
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
