/**
 * What people ask about their own data (GRD-2, #2180, docs/agents/requests-of-people.md): the desk for the pages, and the program that looks for them and
 * deletes. An area that has the part `organization_rules` switched off has nothing of it, and nothing works for it in the background.
 */
import { MemoryDesk } from '@nexgile/agent-runtime/agent-memory'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { KeptDesk, KeptDeskOptions } from '@nexgile/agent-runtime/kept-values'
import type { KnowledgeBases } from '@nexgile/agent-runtime/knowledge-bases'
import { documentKey, RequestDesk, RequestWork } from '@nexgile/agent-runtime/person-requests'
import type { ForgettingEngine } from '@nexgile/agent-runtime/record'
import { getBase, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { ConnectionsNow } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import { onParts } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: AreaSettingsNow
  connectionsNow: Pick<ConnectionsNow, 'of'>
  store: Store
  clock: Clock
  content: KeptDeskOptions['content']
  kept: KeptDesk
  bases: Pick<KnowledgeBases, 'erasable' | 'eraseFor'>
  engine: ForgettingEngine
  log: Log
}

export function createPersonRequests({ settings, areaSettings, connectionsNow, store, clock, content, kept, bases, engine, log }: Base): { desk: RequestDesk; part: Part } {
  const areas = (): string[] => settings.areas.map(({ id }) => id).filter((id) => hasFeature(settings, id, 'organization_rules'))
  const timeZoneOf = (area: string): string => settings.areas.find(({ id }) => id === area)!.timeZone
  const keys = settings.encryptionKeys
  const work = new RequestWork({ store, clock, keys, areas, timeZoneOf, memory: new MemoryDesk({ store, clock, content, keys }), kept, bases, engine, log })
  const desk = new RequestDesk({
    store, clock, keys, timeZoneOf, connectionsOf: async (area) => connectionsNow.of(area).all.map(({ name }) => name), ring: (area) => work.ring(area),
    erasable: async (area, asker, documents) => new Set((await bases.erasable(area, asker, documents)).map(documentKey)),
    ownersOf: (area, ids) => store.inArea(area, async (tx) => {
      const owners = new Map<string, string>()
      for (const id of ids) {
        const base = await getBase(tx, id)
        if (base) owners.set(id, base.owner)
      }
      return owners
    }, 'person_requests.owners'),
  })
  const over = new AbortController()
  let working: Promise<unknown> = Promise.resolve()
  let forget = (): void => {}
  return {
    desk,
    part: {
      name: 'person-requests',
      async start() {
        let isAtWork = false
        const begin = (): void => {
          if (areas().length === 0) return
          if (isAtWork) work.ring()
          else working = work.run(over.signal)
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
