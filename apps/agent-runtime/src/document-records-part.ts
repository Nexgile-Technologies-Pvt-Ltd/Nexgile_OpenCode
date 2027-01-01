/**
 * Documents that know the customers and orders of the business map (USE-11, #2475) in the program: what the page of a base shows and changes, and the background work that compares
 * documents with the lists of their sources. Only an area with the parts `knowledge` and `across` has anything of it. docs/agents/knowledge-facts.md, "Things of the company map", is
 * the page. What a search says is in `knowledge-part.ts`.
 */
import type { Clock, Stops } from '@nexgile/agent-runtime/contracts'
import { RecordDesk, RecordKeeper, type RecordSeals } from '@nexgile/agent-runtime/document-records'
import type { Gateway } from '@nexgile/agent-runtime/gateway'
import type { RightsThere } from '@nexgile/agent-runtime/knowledge-bases'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { OutsideOfBases } from '@nexgile/agent-runtime/search'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import { onParts } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: AreaSettingsNow
  store: Store
  seals: RecordSeals
  there: RightsThere
  outside: Pick<OutsideOfBases, 'of'>
  gateway: Pick<Gateway, 'forDocuments'>
  releases: Pick<StoredReleases, 'inUseWithState'>
  stops: Stops
  clock: Clock
  log: Log
}
export interface DocumentRecordsInProgram {
  desk: RecordDesk
  /** A base has a new version. */
  ring(): void
  part: Part
}

export function createDocumentRecords({ settings, areaSettings, store, seals, there, outside, gateway, releases, stops, clock, log }: Base): DocumentRecordsInProgram {
  const isOn = (area: string): boolean => hasFeature(settings, area, 'knowledge') && hasFeature(settings, area, 'across')
  const areas = (): string[] => settings.areas.map(({ id }) => id).filter(isOn)
  const packages = async (area: string) => (await releases.inUseWithState(area, { active: true })).map(({ digest, pkg }) => ({ digest, pkg }))
  const wayTo = gateway.forDocuments.bind(gateway)
  const keeper = new RecordKeeper({
    store, clock, seals, areas, wayTo, log,
    isStopped: async (areaId) => !isOn(areaId) || (await stops.covering({ areaId })) !== null,
    async packageOf(area, name) {
      const one = (await packages(area)).find(({ pkg }) => pkg.manifest.name === name)
      return one ? { name, digest: one.digest } : null
    },
  })
  const over = new AbortController()
  let working: Promise<void> | null = null
  let forget = (): void => {}
  return {
    desk: new RecordDesk({ store, clock, seals, there, outside, isOn, packages, wayTo, ring: () => keeper.ring() }),
    ring: () => keeper.ring(),
    part: {
      name: 'document_records',
      async start() {
        // until an area has both parts, nothing works in the background
        const begin = (): void => {
          if (areas().length === 0) return
          if (working) keeper.ring()
          else working = keeper.run(over.signal)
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
