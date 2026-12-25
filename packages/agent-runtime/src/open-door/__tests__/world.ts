/**
 * A made-up area for the tests of the open door: the example package `examples/refund-clerk`, the gateway double with a made-up finance
 * system behind it, and the runs of outside agents in memory.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { JsonObject, RunScope, Stop } from '../../contracts/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { MemoryGateway, SystemSays } from '../../testing/memory-gateway.ts'
import { OpenDoor, type DoorRelease, type DoorRun, type DoorRuns, type OutsideAgent, type WaitingRequest } from '../door.ts'

/** The example package, read from its files each time: a test may change its copy. */
export const examplePackage = (): AgentPackage => packageIn('examples/refund-clerk')

/** The package in a folder, seen from the folder of this workspace package. */
export function packageIn(path: string): AgentPackage {
  const folder = resolve(import.meta.dir, '../../..', path)
  const files = new Map(readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((file) => statSync(join(folder, file)).isFile()).map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, file)))]))
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  // the package is frozen: a test gets a copy that it can change
  return structuredClone(read.package.model) as AgentPackage
}

export const DIGEST = 'c'.repeat(64)
/** The Runtime makes it with a key. */
export const keyed = (digest: string): [string] => [[...digest].reverse().join('')]
export const CLERK: OutsideAgent = { areaId: 'finance', package: 'refund-clerk', agentId: 'refund-clerk', workflowId: 'refunds-by-clerk', keyId: 'key-1' }

/** The runs of outside agents, kept in memory. It holds what `DoorRuns` promises. */
export class MemoryDoorRuns implements DoorRuns {
  readonly runs: Array<DoorRun & { agent: OutsideAgent; isOpen: boolean }> = []
  private last = 0

  async open(agent: OutsideAgent, release: DoorRelease, caseId: string | null): Promise<DoorRun> {
    const open = caseId === null ? undefined : this.runs.find((run) => run.isOpen && sameAgent(run.agent, agent) && run.scope.caseId === caseId)
    if (open) return open
    const number = ++this.last
    const run = { agent, isOpen: true, isOver: false, scope: { areaId: agent.areaId, runId: `door-run-${number}`, caseId: caseId ?? `door-call-${number}`, releaseDigest: release.digest }, observationIds: [], isOfOneCall: caseId === null }
    this.runs.push(run)
    return run
  }

  async saw(scope: RunScope, observationId: string): Promise<void> {
    const run = this.runs.find((one) => one.scope.runId === scope.runId)
    if (run && !run.observationIds.includes(observationId)) run.observationIds.push(observationId)
  }

  async find(agent: OutsideAgent, runId: string): Promise<DoorRun | null> {
    return this.runs.find((run) => run.scope.runId === runId && sameAgent(run.agent, agent)) ?? null
  }

  async close(scope: RunScope): Promise<void> {
    const run = this.runs.find((one) => one.scope.runId === scope.runId)
    if (run) Object.assign(run, { isOpen: false, isOver: true })
  }

  async releaseOf(agent: OutsideAgent, caseId: string): Promise<string | null> {
    return this.runs.find((one) => one.isOpen && sameAgent(one.agent, agent) && one.scope.caseId === caseId)?.scope.releaseDigest ?? null
  }

  /** There is one name for each request here. */
  async asked(): Promise<string | null> {
    return null
  }

  async closeCase(agent: OutsideAgent, caseId: string): Promise<boolean> {
    const run = this.runs.find((one) => one.isOpen && sameAgent(one.agent, agent) && one.scope.caseId === caseId)
    if (run) Object.assign(run, { isOpen: false, isOver: true })
    return run !== undefined
  }
}

const sameAgent = (one: OutsideAgent, other: OutsideAgent): boolean => one.areaId === other.areaId && one.package === other.package && one.agentId === other.agentId

export interface World {
  door: OpenDoor
  gateway: MemoryGateway
  runs: MemoryDoorRuns
  clock: ManualClock
  /** The package of the area. A test changes it to try what the door shows then. */
  pkg: AgentPackage
  /** The digest of the active release. */
  digest: string
  /** A newer release of the package becomes the active one. The release from before stays in the area, for the cases that began with it. */
  activate(pkg: AgentPackage, digest: string): void
  /** The area does not have this older release any more. */
  forget(digest: string): void
  /** The invoices of the made-up finance system, and what was paid back of each. */
  refunded: Map<string, string>
  /** The refunds that the system booked, in their order. */
  booked: JsonObject[]
  /** A stop of the area holds, or not. */
  stop(isStopped: boolean): void
  /** The agent has its door, or not. */
  hasDoor: boolean
  /** What the made-up system does with the next booking. */
  next: 'refused' | 'not_known' | null
  /** The gateway cannot look into its ledger now, as when the database does not answer: it refuses every booking with its words for that. */
  cannotCheck: boolean
  /** The made-up system takes a booking and answers when this is over, as one that is slow. Null: at once. */
  answersAfter: Promise<void> | null
}

/** The words of the real gateway when a check could not be made (`gateway.ts`, `unavailable`). */
export const NOT_CHECKED = 'A check could not be made, so nothing was done now. Try it again later.'

/** A limit of 1,000 euros a day for the agent, and a person above 500 euros: as `ontology/actions/book-refund.yaml` of the example says. */
export function world(): World {
  const clock = new ManualClock()
  const runs = new MemoryDoorRuns()
  let stop: Stop | null = null
  const older = new Map<string, AgentPackage>()
  const w = { pkg: examplePackage(), digest: DIGEST, refunded: new Map<string, string>([['inv-1', '0.00'], ['inv-2', '0.00'], ['inv-3', '0.00'], ['inv-4', '0.00']]), booked: [] as JsonObject[], hasDoor: true, next: null as World['next'], cannotCheck: false, answersAfter: null as World['answersAfter'] }
  const gateway = new MemoryGateway({
    clock,
    stops: { covering: async () => stop },
    reads: {
      'get-invoice': {
        run: (input) => {
          const id = String(input.invoiceId)
          if (!w.refunded.has(id)) throw new SystemSays('refused', 'not_found', 'There is no such invoice.')
          return { id, customerId: 'cus-1', total: '900.00', currency: 'EUR', status: 'paid', refunded: w.refunded.get(id)! }
        },
      },
    },
    actions: {
      'book-refund': {
        key: ['invoiceId'],
        refuses: ({ input }) => (w.cannotCheck ? { code: 'unavailable', message: NOT_CHECKED } : typeof input.invoiceId === 'string' && typeof input.amount === 'string' && /^\d+\.\d\d$/.test(input.amount) && typeof input.reason === 'string' && Object.keys(input).length === 3 ? null : 'bad_input'),
        needsApproval: (input) => Number(input.amount) > 500,
        limits: (input) => [{ counter: 'book-refund/agent:refund-clerk/day', amount: input.amount as string, max: '1000.00', currency: 'EUR', per: 'day', timeZone: 'Europe/Berlin' }],
        run: (input) => {
          const book = () => {
            const said = w.next
            w.next = null
            if (said === 'refused') throw new SystemSays('refused', 'invoice_closed', 'The invoice is closed.')
            w.booked.push(input)
            w.refunded.set(String(input.invoiceId), String(input.amount))
            if (said === 'not_known') throw new SystemSays('not_known', 'no_answer')
            return { id: `rf-${w.booked.length}` }
          }
          return w.answersAfter ? w.answersAfter.then(book) : book()
        },
      },
    },
  })
  const waiting = async (areaId: string, approvalId: string): Promise<WaitingRequest | null> => {
    const approval = gateway.approvals.find((one) => one.approvalId === approvalId && one.request.scope.areaId === areaId)
    return approval ? { state: approval.state, scope: approval.request.scope, requestKey: approval.request.requestKey, actionId: approval.request.tool.id, input: approval.request.input, observationIds: approval.request.observationIds } : null
  }
  const door = new OpenDoor({ gateway, runs, waiting, keyed, hidesInName: async () => false, clock, release: async (agent, digest) => {
    if (!w.hasDoor || agent.areaId !== 'finance' || agent.package !== 'refund-clerk') return null
    const pkg = digest === undefined || digest === w.digest ? w.pkg : older.get(digest)
    return pkg ? { id: `release-${digest ?? w.digest}`, digest: digest ?? w.digest, pkg, today: '2027-01-04' } : null
  } })
  const activate = (pkg: AgentPackage, digest: string): void => {
    older.set(w.digest, w.pkg)
    Object.assign(w, { pkg, digest })
  }
  return Object.assign(w, { door, gateway, runs, clock, activate, forget: (digest: string) => void older.delete(digest), stop: (isStopped: boolean) => void (stop = isStopped ? { stopId: 'stop-1', covers: 'area', id: 'finance', form: 'pause', allowsReserve: false, reason: 'made up', by: 'ivan', at: '2027-01-04T08:00:00.000Z' } : null) })
}

export const refund = (invoiceId: string, amount: string, reason = 'broken'): JsonObject => ({ invoiceId, amount, reason })
