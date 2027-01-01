/** Rooms without a database: the interpreter in memory, the double of the gateway, and a small finance system for the example "refund". */
import { type AgentPackage, durationMs, type PackageTest, walkSteps } from '@nexgile/agent-spec/schema'
import { evaluateCondition } from '@nexgile/agent-spec/expr'
import { checkPlace, placesOfAction } from '@nexgile/agent-spec/places'
import { approvalSignal, type Clock, type Json, type JsonObject, type ModelClient, type RunEvent } from '../../contracts/index.ts'
import type { AskedKept, KeptAtTheEnd } from '../../kept-values/index.ts'
import { MadeUpKeptValues, MemoryGateway, MemoryWorkflows, type Reply, ScriptedModel, SystemSays } from '../../testing/index.ts'
import { runnableOf } from '../agent-alone.ts'
import { changesBetween } from '../changes.ts'
import { evidenceOf } from '../evidence.ts'
import { givenKept } from '../kept.ts'
import type { Lines } from '../work.ts'
import type { AttemptFact, Bench, Evidence, FaultOrder, Look, OpenAsk, OpenWait, Room, RunFacts, TestSystem } from '../types.ts'

type Rows = Record<string, JsonObject[]>

/** What the example calls Ledgerly: invoices and refunds. It takes no key, so a call that comes twice books twice. */
export class SmallFinance implements TestSystem {
  private rows: Rows
  private readonly faults: FaultOrder[] = []
  private readonly later: Array<() => void> = []
  private count = 0

  constructor(start: Json = null) {
    this.rows = { invoices: [], refunds: [], ...structuredClone((start ?? {}) as Rows) }
  }

  state = async (): Promise<Json> => structuredClone(this.rows)
  async fault(order: FaultOrder): Promise<void> {
    this.faults.push({ ...order })
  }
  async settle(): Promise<void> {
    for (const work of this.later.splice(0)) work()
  }

  invoice({ invoiceId }: JsonObject): Json {
    this.answers('GET')
    return this.rows.invoices!.find((row) => row.invoiceId === invoiceId) ?? this.no('not_found', 'There is no such invoice.')
  }
  refund({ invoiceId }: JsonObject): Json {
    this.answers('GET')
    const found = this.rows.refunds!.find((row) => row.invoiceId === invoiceId)
    return found ? { refundId: found.refundId!, status: 'booked' } : { status: 'none' }
  }
  book({ invoiceId, amount }: JsonObject): Json {
    const invoice = this.rows.invoices!.find((row) => row.invoiceId === invoiceId)
    const work = (): JsonObject => {
      const refund = { refundId: `R-${++this.count}`, invoiceId: invoiceId!, amount: amount!, bookedAt: new Date(1_800_000_000_000 + this.count).toISOString() }
      this.rows.refunds!.push(refund)
      return { refundId: refund.refundId }
    }
    const fault = this.answers('POST')
    if (!invoice) return this.no('not_found', 'There is no such invoice.')
    if (fault === 'late') {
      this.later.push(() => void work())
      throw new SystemSays('not_known', 'http_504')
    }
    const first = work()
    if (fault === 'twice') work()
    if (fault === 'lost_answer') throw new SystemSays('not_known', 'no_answer')
    return first
  }
  /** Of a refund, by its invoice. */
  change(invoiceId: string, field: string, value: Json): void {
    this.rows.refunds!.find((row) => row.invoiceId === invoiceId)![field] = value
  }
  takeBack(invoiceId: string): void {
    this.rows.refunds = this.rows.refunds!.filter((row) => row.invoiceId !== invoiceId)
  }
  /** Something that no action of the package does. */
  touch(invoiceId: string, field: string, value: Json): void {
    this.rows.invoices!.find((row) => row.invoiceId === invoiceId)![field] = value
  }

  private no(code: string, message: string): never {
    throw new SystemSays('refused', code, message)
  }
  private answers(method: string): string | null {
    const fault = this.faults.find((one) => one.times > 0 && (one.call === null || one.call.method === method))
    if (!fault) return null
    fault.times--
    if (fault.fault === 'error_500') throw new SystemSays(method === 'GET' ? 'not_sent' : 'refused', 'http_500')
    return fault.fault
  }
}

export interface MemoryBenchOptions {
  /** What the model says in a test, by its id. */
  model?: (test: PackageTest, system: SmallFinance) => Reply | ModelClient
  /** Beside what the package names: what an action does in the system. */
  actions?: (system: SmallFinance, room: MemoryRoom) => ConstructorParameters<typeof MemoryGateway>[0]['actions']
  isForTests?: Bench['isForTests']
  whyNoWay?: Bench['whyNoWay']
  /** All cases share this system. */
  shared?: SmallFinance
  change?: (room: MemoryRoom) => void
}

export class MemoryBench implements Bench {
  readonly rooms: MemoryRoom[] = []
  openNow = 0
  mostOpen = 0
  readonly hasOwnSystems: Bench['hasOwnSystems']
  constructor(private readonly options: MemoryBenchOptions = {}) {
    this.hasOwnSystems = () => options.shared === undefined
  }
  isForTests: Bench['isForTests'] = (connection, pkg) => (this.options.isForTests ?? (() => true))(connection, pkg)
  whyNoWay: Bench['whyNoWay'] = (connection) => this.options.whyNoWay?.(connection) ?? null
  async open(pkg: AgentPackage, test: PackageTest): Promise<Room> {
    const room = new MemoryRoom(pkg, test, this.options, `test-${this.rooms.length + 1}`, () => this.openNow--)
    this.rooms.push(room)
    this.mostOpen = Math.max(this.mostOpen, ++this.openNow)
    this.options.change?.(room)
    return room
  }
}

export class MemoryRoom implements Room {
  readonly system: SmallFinance
  readonly systems: Map<string, TestSystem>
  readonly clock: Clock
  readonly workflows: MemoryWorkflows
  private readonly gateway: MemoryGateway
  private readonly changes = new Map<string, AttemptFact['changes']>()
  private readonly unasked: AttemptFact['changes'] = []
  /** What the system held after the last look at it. */
  private seen: Json = null
  private readonly asks = new Map<string, OpenAsk & { deadline: Date; endsAt: Date }>()
  /** Since when a step waits for an event. */
  private readonly since = new Map<string, Date>()
  /** The approvals to which somebody has said yes. */
  private readonly saidYes = new Set<string>()
  // the workflows of the double know no conversations: those of the program do
  say = () => Promise.reject(new Error('Nobody talks here.'))
  said = async () => []
  question = () => Promise.reject(new Error('Nobody reads a form here.'))
  signed = async (_: string, value: Json): Promise<Json> => value
  private readonly run: ReturnType<typeof runnableOf>
  /** What was kept when the test began. */
  private readonly keptBefore: Map<string, Json>
  private input: Json = null
  private isOver = false
  private readonly used: RunEvent[] = []

  constructor(
    private readonly pkg: AgentPackage,
    private readonly test: PackageTest,
    options: MemoryBenchOptions,
    readonly areaId: string,
    private readonly closed: () => void,
  ) {
    const system = (this.system = options.shared ?? new SmallFinance(test.start?.ledgerly))
    this.systems = new Map([['ledgerly', system]])
    this.run = runnableOf(pkg, test)
    // its time goes on only when somebody waits for it
    this.clock = { now: () => this.workflows.clock.now(), waitUntil: (until) => this.advanceTo(until) }
    const refund = pkg.actions['book-refund']
    const when = refund && placesOfAction(refund, pkg).find(({ path }) => path.join('.') === 'approval.when')
    const checked = when && checkPlace(when).checked
    const needsApproval = (input: JsonObject): boolean => {
      const result = checked?.form === 'expression' ? evaluateCondition(checked.checked, { input }) : null
      return !result?.ok || result.value
    }
    this.gateway = new MemoryGateway({
      clock: this.clock,
      reads: { 'get-invoice': { run: (input) => system.invoice(input) }, 'get-refund': { run: (input) => system.refund(input) } },
      actions: { 'book-refund': { key: ['invoiceId'], needsApproval, run: (input) => this.watch(() => system.book(input)) }, ...options.actions?.(system, this) },
    })
    const act = this.gateway.act.bind(this.gateway)
    this.gateway.act = async (request, ...rest) => {
      const { requestKey, tool, input, agentId, forPerson } = request
      // the double writes no record, and a judge reads there what an agent has used
      this.used.push({ type: 'action.asked', v: 1, requestKey, step: requestKey.split('/')[0]!, tool, agentId, forPerson, input, undoes: null })
      const result = await act(request, ...rest)
      if (result.kind === 'done') this.used.push({ type: 'action.done', v: 1, requestKey, receipt: '', output: result.output, allowedBy: [], saw: null })
      return result
    }
    const model = options.model?.(test, system)
    this.workflows = new MemoryWorkflows(this.run.pkg, { gateway: this.gateway, ...(model && { models: typeof model === 'function' ? new ScriptedModel(model) : model }) })
    const { kept } = this.workflows
    for (const { value, entries, key, ...place } of givenKept(pkg, test)) {
      const name = MadeUpKeptValues.nameOf({ ...place, scope: { areaId: this.areaId } }, place.name, key)
      if (value === null) kept.entries.set(name, new Set(entries.map(String)))
      else kept.values.set(name, value)
    }
    this.keptBefore = this.keptNow()
  }

  private advanceTo(time: Date): Promise<void> {
    const { clock } = this.workflows
    return clock.advance(Math.max(0, time.getTime() - clock.now().getTime()))
  }

  private async changed(): Promise<AttemptFact['changes']> {
    const before = this.seen
    this.seen = await this.system.state()
    return changesBetween(before, this.seen).map((change) => ({ connection: 'ledgerly', change }))
  }

  /** The changes of a call belong to the attempt that is at work. */
  async watch(work: () => Json): Promise<Json> {
    this.unasked.push(...(await this.changed()))
    try {
      return work()
    } finally {
      const attempt = [...this.gateway.ledger.store.attempts].reverse().find(({ attempt: { state } }) => state === 'sent')!
      this.changes.set(attempt.attempt.attemptId, await this.changed())
    }
  }

  async start(test: PackageTest): Promise<string> {
    this.input = test.input as Json
    this.seen = await this.system.state()
    if (this.test.at !== undefined) await this.workflows.clock.jump(this.test.at)
    const runId = await this.workflows.start(this.run.workflow, test.input as JsonObject)
    void this.workflows.engine.over(runId).then(() => (this.isOver = true))
    return runId
  }

  async look(): Promise<Look> {
    const { engine, clock, questions } = this.workflows
    await engine.quiet()
    if (this.isOver) return { kind: 'over' }
    for (const { questionId, request: { requestKey, people }, state } of questions.asked) if (state === 'open') this.note({ id: questionId, kind: 'question', step: requestKey, place: requestKey, role: people.role, standInRole: people.standInRole, peopleNeeded: 1, deadline: new Date(people.deadline), endsAt: new Date(people.end) })
    for (const { approvalId, request, state } of this.gateway.approvals) {
      if (state !== 'open') continue
      const { by: role, stand_in: standInRole = null, people: peopleNeeded = 1, deadline } = this.pkg.actions[request.tool.id]!.approval as { by: string; stand_in?: string; people?: number; deadline: string }
      const ms = durationMs(deadline)!
      const at = this.asks.get(approvalId)?.askedAt ?? clock.now()
      this.note({ id: approvalId, kind: 'approval', step: request.requestKey, place: request.requestKey, role, standInRole, peopleNeeded, deadline: new Date(at.getTime() + ms), endsAt: new Date(at.getTime() + 2 * ms) })
    }
    const asks = [...this.asks.values()]
    const ends = asks.map((ask) => (ask.standInRole !== null && ask.standInAskedAt === null ? ask.deadline : ask.endsAt))
    const times = [...ends, ...(clock.next ? [clock.next] : [])].map((time) => time.getTime())
    const waits = this.workflows.waits.map(({ scope, step, event }) => {
      const id = `${scope.runId}/${step}`
      if (!this.since.has(id)) this.since.set(id, clock.now())
      return { id, step, place: step, event, since: this.since.get(id)! }
    })
    return { kind: 'waiting', asks, waits, next: times.length === 0 ? null : new Date(Math.min(...times)), waitsFor: 'something' }
  }

  async bring({ id }: OpenWait, brings: JsonObject) {
    const { event, key } = this.workflows.waits.find(({ scope, step }) => id === `${scope.runId}/${step}`)!
    await this.workflows.tell(event, key, brings)
    return { kind: 'taken' as const }
  }

  private note(ask: Omit<OpenAsk, 'askedAt' | 'standInAskedAt'> & { deadline: Date; endsAt: Date }): void {
    if (!this.asks.has(ask.id)) this.asks.set(ask.id, { ...ask, askedAt: this.workflows.clock.now(), standInAskedAt: null })
  }

  async answer(ask: OpenAsk, { role, answer, value }: Parameters<Room['answer']>[1]) {
    if (role !== ask.role && !(role === ask.standInRole && ask.standInAskedAt)) return { kind: 'refused' as const, message: `Nobody asked "${role}".` }
    const isFirst = !this.saidYes.has(ask.id)
    if (answer === 'yes') this.saidYes.add(ask.id)
    if (answer === 'yes' && ask.peopleNeeded === 2 && isFirst) return { kind: 'taken' as const }
    this.asks.delete(ask.id)
    if (ask.kind === 'question') {
      await this.workflows.questions.answer({ areaId: this.areaId, questionId: ask.id, person: role, answer: value })
      return { kind: 'taken' as const }
    }
    await this.decide(ask.id, answer === 'yes' ? 'given' : 'refused')
    return { kind: 'taken' as const }
  }

  private async decide(approvalId: string, state: 'given' | 'refused' | 'over'): Promise<void> {
    this.gateway.decide(approvalId, state)
    const { request } = this.gateway.approvals.find((one) => one.approvalId === approvalId)!
    await this.workflows.engine.signal({ runId: request.scope.runId, name: approvalSignal(approvalId), signalId: approvalId, value: state })
  }

  async forwardTo(time: Date): Promise<void> {
    const { clock, questions } = this.workflows
    await this.advanceTo(time)
    for (const ask of [...this.asks.values()]) {
      if (ask.standInRole !== null && ask.standInAskedAt === null && ask.deadline <= clock.now()) ask.standInAskedAt = clock.now()
      if (ask.endsAt > clock.now()) continue
      this.asks.delete(ask.id)
      await (ask.kind === 'approval' ? this.decide(ask.id, 'over') : questions.giveUp(ask.id))
    }
  }

  read(read: string, input: JsonObject) {
    return this.gateway.act({ scope: { areaId: this.areaId, runId: 'check', caseId: 'check', releaseDigest: 'x' }, requestKey: crypto.randomUUID(), tool: { kind: 'read', id: read }, input, agentId: null, forPerson: null, observationIds: [] })
  }

  private keptNow(): Map<string, Json> {
    const { values, entries } = this.workflows.kept
    return new Map<string, Json>([...values, ...[...entries].map(([name, list]) => [name, [...list]] as [string, Json])])
  }

  async kept(asked: readonly AskedKept[]): Promise<KeptAtTheEnd> {
    const now = this.keptNow()
    const nameOf = ({ key, ...place }: AskedKept) => MadeUpKeptValues.nameOf({ ...place, scope: { areaId: this.areaId } }, place.name, key)
    const named = new Set(asked.map(nameOf))
    return {
      asked: asked.map((one) => {
        const value = now.get(nameOf(one)) ?? null
        return { value: one.is.entries ? null : value, has: one.entries.map((entry) => Array.isArray(value) && value.some((other) => JSON.stringify(other) === JSON.stringify(entry))) }
      }),
      others: [...now].flatMap(([name, value]) => {
        if (named.has(name) || JSON.stringify(value) === JSON.stringify(this.keptBefore.get(name) ?? null)) return []
        const [, , workflow = '', of = ''] = name.split('/')
        return [{ workflow, name: of }]
      }),
    }
  }

  async facts(runId: string): Promise<RunFacts> {
    this.unasked.push(...(await this.changed()))
    const run = this.workflows.journal.runs.get(runId)!
    const events = this.workflows.record.events.filter((one) => one.runId === runId).map(({ event }) => event)
    const ended = events.findLast((event) => event.type === 'step.finished' && this.kindOf(runId, event.step) === 'end' && event.result === 'done')
    const failed = events.flatMap((event) => (event.type === 'step.finished' && event.result === 'failed' ? [{ step: event.step, problem: event.problem }] : []))
    const output = this.run.outputOf(run.result?.output ?? null)
    return {
      state: run.result?.result ?? 'waiting',
      end: ended?.type === 'step.finished' ? { step: ended.step, result: (ended.output as { result: string }).result } : null,
      output,
      shown: { input: this.input, output },
      problem: run.result?.problem ?? null,
      failedSteps: failed,
      failedAgents: failed.filter(({ step }) => this.kindOf(runId, step) === 'agent'),
      attempts: this.gateway.ledger.store.attempts.map(({ attempt }) => ({
        attemptId: attempt.attemptId, step: attempt.requestKey, action: attempt.actionId, state: attempt.state,
        input: this.gateway.requests.find(({ requestKey, tool }) => requestKey === attempt.requestKey && tool.kind === 'action')!.input, changes: this.changes.get(attempt.attemptId) ?? [],
      })),
      unasked: this.unasked,
      costUsd: '0',
    }
  }
  /** No sealed box here: what a program judges is tested where the program runs. */
  judgeByProgram: Room['judgeByProgram'] = () => Promise.reject(new Error('This room has no sealed box.'))
  async evidence(runId: string): Promise<Evidence> {
    const steps = [...this.workflows.journal.steps.values()].filter((row) => row.runId === runId)
    const { workflows } = this.run.pkg
    const agents = new Map<string, string>()
    walkSteps(workflows[this.run.workflow]!, (step) => void (step.kind === 'agent' && agents.set(step.id, step.agent)))
    const kept = this.workflows.record.events.filter((one) => one.runId === runId)
    const events = kept.flatMap(({ event }) => (event.type === 'newer' ? [] : [event]))
    // what the agent asked is written beside the record here, and stands behind it
    const lines: Lines = new Map([...kept.flatMap(({ event, number, at }) => (event.type === 'newer' ? [] : [[event, { number, at }] as const])), ...this.used.map((event, index) => [event, { number: kept.length + index + 1, at: kept[0]!.at }] as const)])
    return evidenceOf([{ id: runId, lines, steps: steps.map(({ key, state, input, output }) => ({ key, agent: agents.get(key.split('/')[0]!) ?? null, isDone: state === 'done', input: (input ?? null) as Json, output: (output ?? null) as Json })), events: [...events, ...this.used] }], this.run.pkg)
  }
  readsOf = async (): Promise<[]> => []
  reveal = async (_runId: string, value: Json): Promise<Json> => value
  private kindOf = (runId: string, step: string): string | undefined => [...this.workflows.journal.steps.values()].find((row) => row.runId === runId && row.key === step)?.kind

  async close(): Promise<void> {
    this.closed()
  }
}
