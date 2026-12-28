/** Runs that wait for a broken connection (CNX-1): who tests it again, and wakes them when it is repaired (docs/agents/connections.md). */
import { ConnectionRepairs, type ConnectionRepairsDeps, type RepairTimes } from '@nexgile/agent-runtime/connectors/area'
import { createSealer } from '@nexgile/agent-runtime/content-checks'
import type { StoredStops } from '@nexgile/agent-runtime/stops'
import { hasFeature } from './features.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base extends Omit<ConnectionRepairsDeps, 'digest' | 'isOn' | 'stopped'> {
  settings: Pick<Settings, 'areas' | 'encryptionKeys' | 'development'>
  stops: Pick<StoredStops, 'covering'>
  /** The systems of these runs are not the real ones, such as in a test of a package, or their answers are played back. */
  isMadeUp: boolean
}

export function createRepairs({ settings, stops, isMadeUp, ...base }: Base, times?: Partial<RepairTimes>): { repairs: ConnectionRepairs; part: Part } {
  const sealer = createSealer(settings.encryptionKeys)
  const repairs = new ConnectionRepairs(
    {
      ...base,
      digest: (text) => sealer.digests(text, ['connection'])[0]!,
      stopped: (question) => stops.covering(question),
      // whoever tries something out on their own machine hears at once that a sign-in is refused
      isOn: (area) => !isMadeUp && settings.development === null && hasFeature(settings, area, 'connections'),
    },
    times,
  )
  return { repairs, part: { name: 'connection_repairs', start: async () => repairs.start(), stop: () => repairs.stop() } }
}
