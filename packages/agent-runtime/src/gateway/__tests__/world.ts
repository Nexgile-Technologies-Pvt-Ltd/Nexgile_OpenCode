/**
 * A gateway with the real ledger, approvals, record and checks of the content on PostgreSQL. What is not built yet, or is
 * somebody else's, is a small double here: the policies, the stops, the observations and the business system. Every part
 * writes down that it was asked, so that a test sees what ran and what did not.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues, type ContentPolicy } from '../../content-checks/index.ts'
import type { ActionRequest, ActionResult, Json, JsonObject, Observation, Observations, PolicyAnswer, PolicyQuestion, RunEvent, RunScope, Stop, StopQuestion, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { inputDigest, PostgresLedger } from '../../ledger/index.ts'
import { peopleWorld, type PeopleWorld } from '../../people/__tests__/world.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { getRun } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { attemptEvents, Gateway, type GatewayOptions, type GatewayParts, StoredFacts } from '../index.ts'
import { refundsPackage } from './package.ts'

export const RELEASE = 'a'.repeat(64)

/** What the made-up finance system does with the next call that changes something. */
export type Next =
  | 'books' // and answers
  | 'refuses' // does nothing and says so
  | 'not_reached' // the call does not arrive
  | 'loses_answer' // books, and nobody hears it
  | 'loses_call' // does nothing, and nobody knows
  | 'says_yes' // does nothing and says that it did
  | 'held' // books, and answers after `release`

/** Refunds by the number of their invoice, behind the interface of a connector. */
export class MadeUpFinance implements ToolConnector {
  readonly kind = 'http'
  readonly refunds = new Map<string, { refundId: string; status: 'booked' | 'canceled' }>()
  readonly invoices = new Map<string, JsonObject>()
  readonly writes: ToolCall[] = []
  readonly reads: ToolCall[] = []
  next: Next[] = []
  /** While it holds, reading fails like this. */
  readsFail: Exclude<ToolOutcome, { kind: 'done' }> | null = null
  /** What is added to the answer of a refund. */
  words: JsonObject = {}
  version: string | null = null
  onWrite: () => void | Promise<void> = () => {}
  private held = Promise.withResolvers<void>()

  release(): void {
    this.held.resolve()
    this.held = Promise.withResolvers()
  }

  async read(call: ToolCall): Promise<ToolOutcome> {
    this.reads.push(call)
    if (this.readsFail) return this.readsFail
    const id = String(call.input.invoiceId)
    if (call.operation.path === '/refunds') {
      const refund = this.refunds.get(id)
      return this.done(refund ? { ...refund } : { status: 'none' })
    }
    const invoice = this.invoices.get(id)
    return invoice ? this.done(structuredClone(invoice)) : { kind: 'refused', code: 'not_there', message: `There is no invoice ${id}.` }
  }

  async write(call: ToolCall): Promise<ToolOutcome> {
    this.writes.push(call)
    await this.onWrite()
    const next = this.next.shift() ?? 'books'
    if (next === 'refuses') return { kind: 'refused', code: 'invoice_closed', message: 'This invoice is closed.' }
    if (next === 'not_reached') return { kind: 'not_sent', code: 'no_connection', message: 'No connection.' }
    if (next === 'loses_call') return { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    const id = String(call.input.invoiceId ?? call.input.number ?? 'month')
    const isCancel = String(call.operation.path).endsWith('/cancel')
    const refund = { refundId: `rf-${id}`, status: isCancel ? ('canceled' as const) : ('booked' as const) }
    if (next !== 'says_yes') this.refunds.set(id, refund)
    if (next === 'held') await this.held.promise
    if (next === 'loses_answer') return { kind: 'not_known', code: 'connection_closed', message: 'The connection was closed.' }
    return this.done({ refundId: refund.refundId, ...this.words })
  }

  private done(output: JsonObject): ToolOutcome {
    return { kind: 'done', output, at: '2027-01-04T09:00:00.000Z', version: this.version, more: false, notes: [] }
  }
}

/** KDL-4 builds the real one. This one compares the fields of what was seen with what is there now. */
export class MadeUpObservations implements Observations {
  private readonly kept = new Map<string, { observation: Observation; output: Json }>()

  async keep(input: Parameters<Observations['keep']>[0]): Promise<Observation> {
    const { output, ...rest } = input
    const observation = { ...rest, observationId: `obs-${Bun.randomUUIDv7()}`, digest: inputDigest(output) }
    this.kept.set(observation.observationId, { observation, output })
    return observation
  }

  digestOf(scope: RunScope, id: string): string | null {
    const one = this.kept.get(id)
    return one?.observation.scope.runId === scope.runId ? one.observation.digest : null
  }

  async compare({ observationIds, fields, readAgain }: Parameters<Observations['compare']>[0]): ReturnType<Observations['compare']> {
    const changed: string[] = []
    let version: string | null = null
    for (const id of observationIds) {
      const one = this.kept.get(id)!
      const now = await readAgain(one.observation)
      if (!now) return { kind: 'gone', reason: 'It cannot be read.' }
      version = now.version
      const [before, after] = [one.output as JsonObject, now.output as JsonObject]
      for (const field of fields ?? Object.keys({ ...before, ...after })) if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) changed.push(`${id}.${field}`)
    }
    return changed.length > 0 ? { kind: 'changed', fields: changed } : { kind: 'same', version }
  }
}

export interface GatewayWorld {
  /** The areas in which things are tried. */
  testAreas: Set<string>
  people: PeopleWorld
  gateway: Gateway
  parts: GatewayParts
  ledger: PostgresLedger
  record: StoredRunRecord
  finance: MadeUpFinance
  package: AgentPackage
  content: ContentPolicy
  /** What was asked, in its order: `policy.decide`. */
  trace: string[]
  stop: (question: StopQuestion) => Stop | null
  policy: (question: PolicyQuestion) => PolicyAnswer
  /** A part that rejects from now on: `policy`, or one method of it: `ledger.claim`. */
  broken: Set<string>
  /** Forgets the package, as a new process has. */
  restart(options?: GatewayOptions): Gateway
  newRun(startedBy?: string): Promise<RunScope>
  events(runId: string): Promise<RunEvent[]>
  attempts(scope: RunScope): Promise<Array<{ requestKey: string; action: string; state: string }>>
  drop(): Promise<void>
}

export const STOP: Stop = { stopId: 'stop-1', covers: 'area', id: 'finance', form: 'pause', allowsReserve: false, reason: 'Something is wrong with the refunds.', by: 'otto', at: '2027-01-04T08:00:00.000Z' }
const YES: PolicyAnswer = { allowed: true, decidedBy: [{ id: 'refunds-may', file: 'policies/refund.cedar' }], errors: [] }

export async function gatewayWorld(): Promise<GatewayWorld> {
  const people = await peopleWorld()
  const { t, sql, deps } = people
  // the days and minutes that people take are moved by a test; the seconds of the ledger pass at once
  const clock = {
    now: () => people.clock.now(),
    async waitUntil(time: Date, signal?: AbortSignal) {
      signal?.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 1))
      signal?.throwIfAborted()
      if (people.clock.at < time.getTime()) people.clock.at = time.getTime()
    },
  }
  const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
  const record = new StoredRunRecord({ store: t.store, clock, keys })
  const observations = new MadeUpObservations()
  const testAreas = new Set<string>()
  const stored = new StoredFacts(t.store, { isForTests: (areaId) => testAreas.has(areaId) })
  const finance = new MadeUpFinance()
  const trace: string[] = []
  const broken = new Set<string>()

  const watched = <T extends object>(name: string, part: T): T =>
    new Proxy(part, {
      get(target, method) {
        const value = Reflect.get(target, method, target) as unknown
        if (typeof value !== 'function' || typeof method !== 'string') return value
        return (...args: unknown[]) => {
          trace.push(`${name}.${method}`)
          if (broken.has(name) || broken.has(`${name}.${method}`)) return Promise.reject(new Error(`${name} does not answer`))
          return (value as (...given: unknown[]) => unknown).apply(target, args)
        }
      },
    })

  const ledger = new PostgresLedger({ store: t.store, now: clock.now, onChange: attemptEvents(watched('record', record), t.store) })
  const world: GatewayWorld = {
    testAreas,
    people,
    ledger,
    record,
    finance,
    trace,
    broken,
    package: refundsPackage(),
    content: DEFAULT_CONTENT_POLICY,
    stop: () => null,
    policy: () => YES,
    parts: undefined as unknown as GatewayParts,
    gateway: undefined as unknown as Gateway,
    restart(options) {
      world.gateway = new Gateway(world.parts, options)
      return world.gateway
    },
    async newRun(startedBy = 'sam') {
      const runId = await people.newRun()
      await sql`update runs set started_by = ${startedBy} where id = ${runId}`
      const run = (await t.store.inArea('finance', (tx) => getRun(tx, runId)))!
      const [release] = (await sql`select digest from releases where area_id = 'finance' and id = ${run.releaseId}`) as Array<{ digest: string }>
      return { areaId: 'finance', runId, caseId: run.caseId, releaseDigest: release!.digest }
    },
    events: async (runId) => (await record.read({ areaId: 'finance', runId, after: 0, limit: 200 })).map(({ event }) => event),
    async attempts(scope) {
      const rows = (await sql`select request_key as "requestKey", action, state from action_attempts where area_id = ${scope.areaId} and run_id = ${scope.runId} order by claimed_at, id`) as Array<{ requestKey: string; action: string; state: string }>
      return rows.map((row) => ({ ...row }))
    },
    drop: () => people.drop(),
  }
  world.parts = {
    packages: watched('packages', { load: async () => world.package }),
    facts: watched('facts', {
      run: (area: string, run: string) => stored.run(area, run),
      person: (area: string, person: string) => stored.person(area, person),
      accounts: (...args: Parameters<StoredFacts['accounts']>) => stored.accounts(...args),
      notUsable: (...args: Parameters<StoredFacts['notUsable']>) => stored.notUsable(...args),
      digestsOf: async (scope: RunScope, ids: readonly string[]) => ids.map((id) => observations.digestOf(scope, id)),
    }),
    stops: watched('stops', { covering: async (question: StopQuestion) => world.stop(question) }),
    policy: watched('policy', { decide: async (question: PolicyQuestion) => world.policy(question) }),
    content: watched('content', createContentChecks({ values: storedHiddenValues({ store: t.store, keys }), policyOf: () => world.content })),
    observations: watched('observations', observations),
    approvals: watched('approvals', people.approvals),
    ledger: watched('ledger', ledger),
    record: watched('record', record),
    connectors: { of: async (_, name) => (/^(ledgerly|own-access)/.test(name) ? watched('system', finance) : null) },
    clock,
    log: deps.log,
  }
  await openConnections(t.store, 'finance', world.package)
  world.restart()
  return world
}

let count = 0
/** A request of the agent to book a refund for an invoice that no other test has. */
export function book(scope: RunScope, change: Partial<ActionRequest> & { amount?: string; invoiceId?: string } = {}): ActionRequest {
  const { amount = '100.00', invoiceId = `inv-${++count}`, ...rest } = change
  return { scope, requestKey: `work/${invoiceId}`, tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId, amount }, agentId: 'refund-agent', forPerson: null, observationIds: [], ...rest }
}

export const codeOf = (result: ActionResult): string => ('code' in result ? `${result.kind} ${result.code}` : result.kind)
