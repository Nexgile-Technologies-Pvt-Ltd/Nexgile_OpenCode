/** All servers of the company that the settings file names, as the program needs them. */
import type { Clock, PolicyDecider } from '../contracts/index.ts'
import type { OutsideCheck } from '../content-checks/index.ts'
import type { AreaChecks } from './area-checks.ts'
import { httpCheck } from './http-check.ts'
import { besideOpa } from './opa.ts'
import type { CheckServer, Send } from './servers.ts'
import { tellsOfAway, type TellParts } from './tell.ts'

export interface CompanyChecks {
  /** For the checks of the content. An area that has chosen none of them asks nobody. */
  outside: OutsideCheck[]
  /** The policies of the packages, and those of the company beside them. */
  beside(decider: PolicyDecider): PolicyDecider
}

export function createCompanyChecks({ servers, checksOf, send, clock, ...tell }: { servers: readonly CheckServer[]; checksOf(areaId: string): AreaChecks; send: Send; clock: Pick<Clock, 'now'> } & Omit<TellParts, 'clock'>): CompanyChecks {
  const onAway = tellsOfAway({ clock, ...tell }, (areaId, id) => checksOf(areaId)[id]?.away ?? 'stop')
  const parts = { checksOf, send, clock, onAway }
  return {
    outside: servers.flatMap((server) => (server.kind === 'http' ? [httpCheck(server, parts)] : [])),
    beside: (decider) => besideOpa(decider, { ...parts, servers: servers.filter((server) => server.kind === 'opa') }),
  }
}
