/** All servers that check for the company, as the settings file names them: its own (SAF-7), and the services of clouds (SAF-6). */
import type { Comparison } from '@nexgile/agent-spec/content-rules'
import type { PolicyDecider, WhyNotTo } from '../contracts/index.ts'
import type { OutsideCheck } from '../content-checks/index.ts'
import type { Fetch } from '../http/index.ts'
import { googleAccess } from '../models/google-access.ts'
import { textDoor } from '../proof/cloud-checks/connected.ts'
import type { TextDoor } from '../proof/cloud-checks/plan.ts'
import type { AreaChecks } from './area-checks.ts'
import type { AccessParts } from './clouds/access.ts'
import { cloudCheck } from './clouds/cloud-check.ts'
import { compareCloud, type CompareParts } from './clouds/compare.ts'
import { type CloudServer, isCloud } from './clouds/servers.ts'
import { Times } from './clouds/times.ts'
import { type CloudTest, testCloud } from './clouds/try.ts'
import { httpCheck } from './http-check.ts'
import { keptFrom } from './kept-from.ts'
import { besideOpa } from './opa.ts'
import type { AskParts, CheckServer } from './servers.ts'
import { tellsOfAway, type TellParts } from './tell.ts'

export interface CompanyChecks {
  /** For the checks of the content. An area that has chosen none of them asks nobody. */
  outside: OutsideCheck[]
  /** The policies of the packages, and those of the company beside them. */
  beside(decider: PolicyDecider): PolicyDecider
  /** How many milliseconds the service of a cloud took lately. Null: it was not asked since the program started, or there is none with this id. */
  msOf(id: string): number | null
  /** Sends a harmless and a harmful text to the service of a cloud, both made up. Null: there is none with this id. */
  test(areaId: string, id: string, signal: AbortSignal): Promise<CloudTest | null>
  /** What the service finds beside our own check, in a text that is made up. Null: there is none with this id, or it finds no personal data. */
  compare(id: string, asked: CompareParts): Promise<Comparison | null>
  /** The same service for the check of everything that it has to find (RDY-4). Null: there is none with this id. */
  doorTo(areaId: string, id: string): TextDoor | null
  /** The services of clouds, as the settings file names them. */
  clouds: readonly CloudServer[]
}

export type CompanyChecksOptions = { servers: readonly CheckServer[]; checksOf(areaId: string): AreaChecks; /** Without it, every text may go to every server. */ whyNotTo?: WhyNotTo; /** For the role of a machine at Google. */ env?: Record<string, string | undefined> } & AskParts & Pick<AccessParts, 'own' | 'readKey' | 'whyNot'> & TellParts

export function createCompanyChecks({ servers, checksOf, whyNotTo, send, clock, env, own, readKey, whyNot, store, log }: CompanyChecksOptions): CompanyChecks {
  const tells = tellsOfAway({ store, clock, log }, (areaId, id) => checksOf(areaId)[id]?.away ?? 'stop')
  const parts = { checksOf, send, clock, ...tells }
  const fetch: Fetch = (input, init = {}) => send(input instanceof Request ? input.url : String(input), init)
  const cloudParts = { ...parts, fetch, google: googleAccess({ fetch, clock, ...(env && { env }) }), own, readKey, ...(whyNot && { whyNot }), times: new Times() }
  const clouds = servers.filter(isCloud)
  const cloud = (id: string): CloudServer | undefined => clouds.find((one) => one.id === id)
  return {
    outside: servers.flatMap((server) => (server.kind === 'http' ? [httpCheck(server, parts)] : isCloud(server) ? [cloudCheck(server, cloudParts)] : []).map((check) => keptFrom(check, server.id, whyNotTo))),
    beside: (decider) => besideOpa(decider, { ...parts, whyNotTo, servers: servers.filter((server) => server.kind === 'opa') }),
    msOf: (id) => cloudParts.times.middleOf(id),
    async test(areaId, id, signal) {
      const server = cloud(id)
      return server ? testCloud(server, cloudParts, areaId, signal) : null
    },
    async compare(id, asked) {
      const server = cloud(id)
      return server ? compareCloud(server, cloudParts, asked) : null
    },
    clouds,
    doorTo(areaId, id) {
      const server = cloud(id)
      return server ? textDoor(server, cloudParts, areaId) : null
    },
  }
}
