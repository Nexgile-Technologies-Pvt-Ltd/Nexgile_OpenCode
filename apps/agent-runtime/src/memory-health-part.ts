/**
 * What the program does by itself for what agents remember (REM-3, #2167): the nightly look, and the kinds for entries from before when a person wants
 * them; in which areas, and with which model. An area that has the part `memory` switched off has nothing of it, and one that says `health: false` no look.
 */
import { type AgentMemoryOptions, KindDesk, KindSorter, MemoryHealth, MemoryRepairs } from '@nexgile/agent-runtime/agent-memory'
import type { ClassDesk, OpenOnly } from '@nexgile/agent-runtime/classes'
import type { Clock, ModelClient, Stops } from '@nexgile/agent-runtime/contracts'
import { Drafts } from '@nexgile/agent-runtime/knowledge-bases'
import { DRAFT_ROLE } from '@nexgile/agent-runtime/models'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import { memoryRules } from './memory-part.ts'
import type { LabelsOfAgents } from './model-labels.ts'
import { onParts } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { SearchInProgram } from './search-part.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: AreaSettingsNow
  store: Store
  clock: Clock
  content: AgentMemoryOptions['content']
  search: Pick<SearchInProgram, 'models' | 'forModel'>
  models: Pick<ModelClient, 'call' | 'highestCost'>
  labelsOf: LabelsOfAgents
  releases: Pick<StoredReleases, 'everyInUse'>
  stops: Pick<Stops, 'covering'>
  classes: Pick<ClassDesk, 'openOnly'>
  log: Log
}

export function createMemoryHealth({ settings, areaSettings, store, clock, content, search, models, labelsOf, releases, stops, classes, log }: Base): { repairs: MemoryRepairs; kinds: KindDesk; part: Part } {
  const areas = (): string[] => settings.areas.map(({ id }) => id).filter((id) => hasFeature(settings, id, 'memory'))
  const ofArea = (area: string) => settings.areas.find(({ id }) => id === area)!
  const healthOf = (area: string) => (hasFeature(settings, area, 'memory') ? ofArea(area).memory.health : null)
  const rulesOf = memoryRules(settings)
  const timeZoneOf = (area: string): string => ofArea(area).timeZone
  const roleOf = (area: string): string | null => [DRAFT_ROLE, 'main'].find((role) => Object.hasOwn(areaSettings.of(area, 'models'), role)) ?? null
  const drafts = new Drafts({ store, clock, models, labelsOf, roleOf, allowed: search.forModel })
  const isStopped = async (area: string): Promise<boolean> => !hasFeature(settings, area, 'memory') || (await stops.covering({ areaId: area })) !== null
  const modelOf = (area: string) => search.models.of(area)?.model ?? null
  const openOnly: OpenOnly = (areaIds, work) => classes.openOnly(areaIds, work)
  const health = new MemoryHealth({
    store, clock, content, keys: settings.encryptionKeys, rulesOf, areas, healthOf, timeZoneOf, drafts, isStopped, log, modelOf, openOnly,
    async agentsOf(area) {
      const { packages, isWhole } = await releases.everyInUse(area)
      return isWhole ? packages.flatMap(({ manifest, agents }) => Object.keys(agents).map((agent) => ({ package: manifest.name, agent }))) : null
    },
  })
  const sorter = new KindSorter({ store, clock, rulesOf, areas, drafts, isStopped, log, openOnly })
  const over = new AbortController()
  let working: Promise<unknown> = Promise.resolve()
  let forget = (): void => {}
  return {
    repairs: new MemoryRepairs({ store, clock, rulesOf, healthOf, timeZoneOf, modelOf, isStopped, ring: (area) => health.ring(area) }),
    kinds: new KindDesk({ store, clock, rulesOf, drafts, isStopped, ring: (area) => sorter.ring(area) }),
    part: {
      name: 'memory-health',
      async start() {
        let isAtWork = false
        // until an area has this part, nothing works in the background
        const begin = (): void => {
          if (areas().length === 0) return
          if (isAtWork) {
            health.ring()
            sorter.ring()
          } else working = Promise.all([health.run(over.signal), sorter.run(over.signal)])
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
