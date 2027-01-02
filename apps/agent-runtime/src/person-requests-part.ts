/**
 * What people ask about their own data (GRD-2, #2180, docs/agents/requests-of-people.md): the desk for the pages, and the program that looks for them and
 * deletes. An area that has the part `organization_rules` switched off has nothing of it, and nothing works for it in the background.
 */
import { MemoryDesk } from '@nexgile/agent-runtime/agent-memory'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { KeptDesk, KeptDeskOptions } from '@nexgile/agent-runtime/kept-values'
import type { KnowledgeBases } from '@nexgile/agent-runtime/knowledge-bases'
import { DeathsLook, type DeathsLookOptions } from '@nexgile/agent-runtime/passed-away'
import { AskDesk, documentKey, LetterAsks, RequestDesk, RequestWork } from '@nexgile/agent-runtime/person-requests'
import type { ForgettingEngine } from '@nexgile/agent-runtime/record'
import { getBase, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { ConnectionsNow } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import { onParts } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const isOnIn = (settings: Pick<Settings, 'areas'>) => (id: string): boolean => settings.areas.some((area) => area.id === id) && hasFeature(settings, id, 'organization_rules')
const timeZonesIn = (settings: Settings) => (id: string): string => settings.areas.find((area) => area.id === id)!.timeZone

/** Reads each letter that comes in for what somebody asks about their own data. Whatever lets letters in asks it. */
export const createLetterAsks = ({ settings, store, clock }: Pick<Base, 'settings' | 'store' | 'clock'>): LetterAsks =>
  new LetterAsks({ store, clock, keys: settings.encryptionKeys, isOn: isOnIn(settings), timeZoneOf: timeZonesIn(settings), countsTests: settings.development !== null })

/** Knows before each action whether somebody has died because of whom, or to whom, something would go out. */
export const createDeathsLook = ({ settings, store, clock, content, observations }: { settings: Pick<Settings, 'areas' | 'encryptionKeys'> } & Pick<DeathsLookOptions, 'store' | 'clock' | 'content' | 'observations'>): DeathsLook =>
  new DeathsLook({ store, clock, keys: settings.encryptionKeys, content, observations, isOn: isOnIn(settings) })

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

export function createPersonRequests({ settings, areaSettings, connectionsNow, store, clock, content, kept, bases, engine, log }: Base): { desk: RequestDesk; asks: AskDesk; part: Part } {
  const isOn = isOnIn(settings)
  const areas = (): string[] => settings.areas.map(({ id }) => id).filter(isOn)
  const timeZoneOf = timeZonesIn(settings)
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
    asks: new AskDesk({ store, clock, keys, isOn, timeZoneOf }),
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
