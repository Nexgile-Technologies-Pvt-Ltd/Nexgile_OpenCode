/**
 * A gateway with the real ledger, approvals, record, observations and checks of the content on PostgreSQL. What is
 * somebody else's is a small double here: the policies, the stops and the business system. Every part
 * writes down that it was asked, so that a test sees what ran and what did not.
 */
import { chatWorkflowId, withChats } from '@nexgile/agent-spec/chats'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues, type ContentPolicy, type MeaningFinder } from '../../content-checks/index.ts'
import type { ActionRequest, ActionResult, JsonObject, PolicyAnswer, PolicyQuestion, RunEvent, RunScope, Stop, StopQuestion, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { peopleWorld, type PeopleWorld } from '../../people/__tests__/world.ts'
import { type RuntimeKeys, StoredRunRecord } from '../../record/index.ts'
import { addConversation, addTurn, getRun } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { known } from '../../testing/index.ts'
import { attemptEvents, ChangesBack, Gateway, KeptBefore, type GatewayOptions, type GatewayParts, StoredFacts } from '../index.ts'
import { refundsPackage } from './package.ts'

export const RELEASE = 'a'.repeat(64)

/**
 * What the agents of the tests work for. With `isTalk`, each run is the answer to somebody who talks with the agent, and the agent works in the
 * name of this person: `in-a-conversation.integration.ts` runs the same tests that way. Nothing may come out in another way.
 */
export const work = { isTalk: false }
const TALKER = 'sam'
/** The workflow of the runs of `newRun`. */
export const workflowOfRuns = (): string => (work.isTalk ? chatWorkflowId('refund-agent') : 'refund')
/** People can talk with every agent of the package that may act. */
function open(pkg: AgentPackage): AgentPackage {
  if (!work.isTalk) return pkg
  const chat = { open_to: ['role:employee'], time_zone: 'Europe/Berlin', keep: '30d', max_turns: 100, budget: { money: { amount: '5.00', currency: 'EUR' } } } as NonNullable<AgentPackage['agents'][string]['chat']>
  return withChats({ ...pkg, agents: Object.fromEntries(Object.entries(pkg.agents).map(([id, agent]) => [id, { ...agent, chat }])) })
}

/** What the made-up finance system does with the next call that changes something. */
export type Next =
  | 'books' // and answers
  | 'has_changed' // refuses, because the record has another version
  | 'refuses' // does nothing and says so
  | 'refuses_key' // does not take the sign-in of the connection
  | 'is_full' // takes no more calls for now, so it does nothing
  | 'day_is_over' // takes no more calls until tomorrow
  | 'is_open' // somebody has it open there
  | 'is_open_at_worker' // the same, said by a worker
  | 'not_reached' // the call does not arrive
  | 'loses_answer' // books, and nobody hears it
  | 'loses_call' // does nothing, and nobody knows
  | 'says_yes' // does nothing and says that it did
  | 'held' // books, and answers after `release`
  | 'twice' // books two times

/** Refunds by the number of their invoice, behind the interface of a connector. */
export class MadeUpFinance implements ToolConnector {
  readonly kind = 'http'
  readonly refunds = new Map<string, { refundId: string; status: 'booked' | 'canceled'; howOften?: number }>()
  readonly invoices = new Map<string, JsonObject>()
  readonly writes: ToolCall[] = []
  readonly reads: ToolCall[] = []
  next: Next[] = []
  /** While it holds, reading fails like this. */
  readsFail: Exclude<ToolOutcome, { kind: 'done' }> | null = null
  /** What is added to the answer of a refund. */
  words: JsonObject = {}
  /** What it says about its answers. */
  notes: string[] = []
  /** What it says about the answer to a change, when that is something else. */
  notesOfWrites: string[] | null = null
  hasMore = false
  /** Its answer to a read is "null". */
  saysNothing = false
  version: string | null = null
  isSameRecord: ToolConnector['isSameRecord'] = undefined
  findWrite: ToolConnector['findWrite'] = undefined
  leavesNoTrace: ToolConnector['leavesNoTrace'] = undefined
  onWrite: () => void | Promise<void> = () => {}
  /** Its read of a refund says how often it was booked. */
  counts = true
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
    if (this.saysNothing) return this.done(null)
    const invoice = this.invoices.get(id)
    return invoice ? this.done(structuredClone(invoice)) : { kind: 'refused', code: 'not_there', message: `There is no invoice ${id}.` }
  }

  async write(call: ToolCall): Promise<ToolOutcome> {
    this.writes.push(call)
    await this.onWrite()
    const next = this.next.shift() ?? 'books'
    if (next === 'refuses') return { kind: 'refused', code: 'invoice_closed', message: 'This invoice is closed.' }
    if (next === 'refuses_key') return { kind: 'refused', code: 'sign_in_needed', message: 'Ledgerly does not accept the sign-in of the connection (HTTP 401).' }
    if (next === 'is_full') return { kind: 'refused', code: 'too_many_calls', message: 'Ledgerly takes no more calls for now (HTTP 429).' }
    if (next === 'day_is_over') return { kind: 'refused', code: 'day_used_up', message: 'Ledgerly takes no more calls today.' }
    if (next === 'is_open_at_worker') return { kind: 'not_sent', code: 'in_use', message: 'Mia Ott has the order open.', ofAttempt: true }
    if (next === 'is_open') return { kind: 'refused', code: 'in_use', message: 'Somebody else is at work on this in Ledgerly at the moment, so it cannot be changed now (HTTP 423). It says: "Opened by MILLER"' }
    if (next === 'has_changed') return { kind: 'refused', code: 'version_changed', message: 'The record in Ledgerly has changed since it was read (HTTP 412).' }
    if (next === 'not_reached') return { kind: 'not_sent', code: 'no_connection', message: 'No connection.' }
    if (next === 'loses_call') return { kind: 'not_known', code: 'timeout', message: 'No answer.' }
    const id = String(call.input.invoiceId ?? call.input.number ?? 'month')
    const isCancel = String(call.operation.path).endsWith('/cancel')
    const refund = { refundId: `rf-${id}`, status: isCancel ? ('canceled' as const) : ('booked' as const), ...(this.counts && { howOften: next === 'twice' ? 2 : 1 }) }
    if (next !== 'says_yes') this.refunds.set(id, refund)
    if (next === 'held') await this.held.promise
    if (next === 'loses_answer') return { kind: 'not_known', code: 'connection_closed', message: 'The connection was closed.' }
    return { ...this.done({ refundId: refund.refundId, ...this.words }), notes: this.notesOfWrites ?? this.notes }
  }

  private done(output: JsonObject | null): Extract<ToolOutcome, { kind: 'done' }> {
    return { kind: 'done', output, at: '2027-01-04T09:00:00.000Z', version: this.version, more: this.hasMore, notes: [...this.notes] }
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
  /** The keys of the Runtime. */
  keys: RuntimeKeys
  finance: MadeUpFinance
  package: AgentPackage
  /** What new runs take now. */
  active: () => AgentPackage | null
  content: ContentPolicy
  /** What was asked, in its order: `policy.decide`. */
  trace: string[]
  stop: (question: StopQuestion) => Stop | null
  policy: (question: PolicyQuestion) => PolicyAnswer
  /** A part that rejects from now on: `policy`, or one method of it: `ledger.claim`. */
  broken: Set<string>
  /** With what it rejects. */
  whyBroken: (name: string) => Error
  /** Forgets the package, as a new process has. */
  restart(options?: GatewayOptions): Gateway
  /** `of`: also in a conversation the run of the workflow, whose steps do something without an agent. */
  newRun(startedBy?: string, of?: 'workflow'): Promise<RunScope>
  events(runId: string): Promise<RunEvent[]>
  attempts(scope: RunScope): Promise<Array<{ requestKey: string; action: string; state: string }>>
  drop(): Promise<void>
}

export const STOP: Stop = { stopId: 'stop-1', covers: 'area', id: 'finance', form: 'pause', allowsReserve: false, reason: 'Something is wrong with the refunds.', by: 'otto', at: '2027-01-04T08:00:00.000Z' }
const YES: PolicyAnswer = { allowed: true, decidedBy: [{ id: 'refunds-may', file: 'policies/refund.cedar' }], errors: [] }

export async function gatewayWorld(options: { countsTrips?: boolean; meanings?: MeaningFinder } = {}): Promise<GatewayWorld> {
  const people = await peopleWorld(options)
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
          if (broken.has(name) || broken.has(`${name}.${method}`)) return Promise.reject(world.whyBroken(name))
          return (value as (...given: unknown[]) => unknown).apply(target, args)
        }
      },
    })

  const ledger = new PostgresLedger({ store: t.store, now: clock.now, onChange: attemptEvents(watched('record', record), t.store), keys })
  const world: GatewayWorld = {
    testAreas,
    people,
    ledger,
    record,
    keys,
    finance,
    trace,
    broken,
    whyBroken: (name) => new Error(`${name} does not answer`),
    package: refundsPackage(),
    active: () => world.package,
    content: DEFAULT_CONTENT_POLICY,
    stop: () => null,
    policy: () => YES,
    parts: undefined as unknown as GatewayParts,
    gateway: undefined as unknown as Gateway,
    restart(options) {
      world.gateway = new Gateway(world.parts, options)
      return world.gateway
    },
    async newRun(startedBy = TALKER, of) {
      const isTalk = work.isTalk && of !== 'workflow'
      const runId = await people.newRun()
      await sql`update runs set started_by = ${startedBy} where id = ${runId}`
      if (isTalk) await sql`update runs set workflow = ${chatWorkflowId('refund-agent')} where id = ${runId}`
      const run = (await t.store.inArea('finance', (tx) => getRun(tx, runId)))!
      if (isTalk) await t.store.inArea('finance', async (tx) => {
        const [id, at] = [`talk-${runId}`, clock.now()]
        await addConversation(tx, { id, personId: startedBy, package: 'refunds', agent: 'refund-agent', caseId: run.caseId, firstRunId: runId, releaseId: run.releaseId, title: null, beginKey: null, keepMs: 30 * 86_400_000, at })
        await addTurn(tx, { conversationId: id, number: 1, runId, key: 'said', body: 'b', said: new Uint8Array([1]), at, isNewer: false })
      })
      const [release] = (await sql`select digest from releases where area_id = 'finance' and id = ${run.releaseId}`) as Array<{ digest: string }>
      return { areaId: 'finance', runId, caseId: run.caseId, releaseDigest: release!.digest }
    },
    events: async (runId) => (await record.read({ areaId: 'finance', runId, after: 0, limit: 200 })).map(({ event }) => known(event)),
    async attempts(scope) {
      const rows = (await sql`select request_key as "requestKey", action, state from action_attempts where area_id = ${scope.areaId} and run_id = ${scope.runId} order by claimed_at, id`) as Array<{ requestKey: string; action: string; state: string }>
      return rows.map((row) => ({ ...row }))
    },
    drop: () => people.drop(),
  }
  world.parts = {
    packages: watched('packages', { load: async () => open(world.package), active: async () => ((active) => active && open(active))(world.active()) }),
    facts: watched('facts', {
      run: (area: string, run: string) => stored.run(area, run),
      person: (area: string, person: string) => stored.person(area, person),
      accounts: (...args: Parameters<StoredFacts['accounts']>) => stored.accounts(...args),
      notUsable: (...args: Parameters<StoredFacts['notUsable']>) => stored.notUsable(...args),
      talkers: (...args: Parameters<StoredFacts['talkers']>) => stored.talkers(...args),
      beginningOf: (...args: Parameters<StoredFacts['beginningOf']>) => stored.beginningOf(...args),
      digestsOf: (...args: Parameters<StoredFacts['digestsOf']>) => stored.digestsOf(...args),
      documentReadsOf: (...args: Parameters<StoredFacts['documentReadsOf']>) => stored.documentReadsOf(...args),
      isForTests: (...args: Parameters<StoredFacts['isForTests']>) => stored.isForTests(...args),
    }),
    stops: watched('stops', { covering: async (question: StopQuestion) => world.stop(question) }),
    policy: watched('policy', { decide: async (question: PolicyQuestion) => world.policy(question) }),
    content: watched('content', createContentChecks({ values: storedHiddenValues({ store: t.store, keys }), policyOf: () => world.content, ...(options.meanings && { meanings: options.meanings }) })),
    observations: watched('observations', new StoredObservations({ store: t.store, keys })),
    approvals: watched('approvals', people.approvals),
    ledger: watched('ledger', ledger),
    rights: watched('rights', new StoredRights({ store: t.store, clock })),
    record: watched('record', record),
    connectors: { of: async (_, name) => (/^(ledgerly|own-access)/.test(name) ? watched('system', finance) : null) },
    changesBack: new ChangesBack({ store: t.store, keys }),
    keptBefore: new KeptBefore({ store: t.store, keys, clock }),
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
  return { scope, requestKey: `work/${invoiceId}`, tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId, amount }, agentId: 'refund-agent', forPerson: work.isTalk ? TALKER : null, observationIds: [], ...rest }
}

export const codeOf = (result: ActionResult): string => ('code' in result ? `${result.kind} ${result.code}` : result.kind)
