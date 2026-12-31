/** The checks of ready connections with their accounts (RDY-3) in the program, and the part that works on them. docs/agents/check-a-connection.md */
import { Checker, type CheckerParts, ConnectionChecks, type ChecksParts } from '@nexgile/agent-runtime/connection-checks'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base extends Pick<CheckerParts, 'store' | 'clock' | 'gateway' | 'stops'>, Pick<ChecksParts, 'accountOf'> {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  readyConnections: Pick<CheckerParts, 'toCheck'>
  personAccess: { look(areaId: string, connection: string, personId: string): Promise<string> }
  log: Log
}

export function createConnectionChecks({ settings, readyConnections, personAccess, accountOf, log, ...base }: Base, times: Pick<CheckerParts, 'heldMs' | 'copyOf'> = {}): { connectionChecks: ConnectionChecks; part: Part } {
  const shared = { ...base, keys: settings.encryptionKeys, toCheck: (area: string, connection: string) => readyConnections.toCheck(area, connection), isAreaForTests: (area: string) => settings.areas.some(({ id, forTests }) => id === area && forTests) }
  const checker = new Checker({ ...shared, ...times, log, areas: () => settings.areas.filter(({ id }) => hasFeature(settings, id, 'connections')).map(({ id }) => id) })
  const connectionChecks = new ConnectionChecks({ ...shared, checker, accountOf, hasOwn: async (...asked) => (await personAccess.look(...asked)) === 'ready' })
  const stopped = new AbortController()
  let loop = Promise.resolve()
  return {
    connectionChecks,
    part: {
      name: 'connection checks',
      start: async () => {
        loop = checker.run(stopped.signal)
      },
      stop: async () => {
        stopped.abort()
        await loop
      },
    },
  }
}
