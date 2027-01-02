/**
 * The real gateway for made-up workflows, with its ledger, approvals, policies and stops, in front of a finance system that keeps books. What
 * the system does follows from the fate of the step, as with the double in memory. So a workflow has to end the same way behind both.
 */
import type { AgentPackage, Step } from '@nexgile/agent-spec/schema'
import type { ActionGateway, JsonObject, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { attemptEvents, Gateway, StoredFacts } from '../../gateway/index.ts'
import { type Fate, isPaid, type MadeUp, type MakeOptions, type PaidOf, placeOf, RUN } from '../../interpreter/__tests__/random-workflows.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import type { PostgresApprovals } from '../../people/index.ts'
import { createPolicyDecider } from '../../policy/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { StoredRights } from '../../teams/index.ts'
import { randomFrom } from '../../testing/random.ts'
import { fatesOf, listsOf, type Playing, stepsOf } from './made-up-play.ts'
import { KEYS, type RunsWorld } from './world.ts'

/** The steps that are done for several items, some of them side by side. */
const inAnEach = (steps: readonly Step[], isInside = false): string[] =>
  steps.flatMap(step => [...(isInside ? [step.id] : []), ...listsOf(step).flatMap(list => inAnEach(list, isInside || step.kind === 'each'))])

/** An invoice may be paid from one round of a loop to the next. But items side by side read the same one, and it has one status at a time. */
export const paidBy = ({ workflow }: MadeUp): PaidOf => {
  const sideBySide = new Set(inAnEach([...workflow.steps, ...(workflow.on_failure?.steps ?? [])]))
  return (seed, place) => {
    const [id] = place.split('/')
    return isPaid(seed, sideBySide.has(id!) ? id! : place)
  }
}

/** Every second one reads and does more, so many of its actions rest on what was read. */
export const optionsOf = (seed: number): MakeOptions => ({ most: 12, doesMore: seed % 2 === 1 })

/** Whether it has an action for each of several items: the same for all of them, so they wait for one yes, and it is done once. */
export const sharesAnAction = (made: MadeUp): boolean => {
  const sideBySide = new Set(inAnEach(made.workflow.steps))
  return stepsOf(made).some(({ id, kind }) => kind === 'action' && sideBySide.has(id))
}

export class MadeUpFinance implements ToolConnector {
  readonly kind = 'http'
  /** `name`: by which the fates of its steps are known. */
  readonly runs = new Map<string, { name: string; playing: Playing }>()
  /** How many answers of people it has had. */
  readonly said = { yes: 0, no: 0 }
  /** What happens after a yes was marked as used, just before the call leaves. */
  inTheLastMoment: () => Promise<void> = async () => {}
  /** By the run and the invoice. */
  private readonly books = new Map<string, number>()
  private readonly keys = new Set<string>()
  /** By the run and the invoice: the status of now. Nothing changes between a read and the actions that rest on it. */
  private readonly statuses = new Map<string, string>()

  constructor(private readonly w: RunsWorld) {
    // a new program has new parts around its gateway
    const gateways = new WeakMap<object, ActionGateway>()
    w.outside.gateway = {
      act: (call, signal) => {
        const gateway = gateways.get(w.approvals) ?? this.gateway()
        gateways.set(w.approvals, gateway)
        return gateway.act(call, signal)
      },
    }
  }

  private gateway(): ActionGateway {
    const { clock, record, t: { store }, services: { content, stops } } = this.w
    const approvals: PostgresApprovals = Object.create(this.w.approvals)
    approvals.use = async use => {
      const used = await this.w.approvals.use(use)
      await this.inTheLastMoment()
      return used
    }
    const packages = this.w.packageSource
    return new Gateway({
      packages, facts: new StoredFacts(store), policy: createPolicyDecider({ packages }), content, stops, approvals, record, clock, log: { warn: () => {} },
      ledger: new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store) }),
      observations: new StoredObservations({ store, keys: KEYS }),
      connectors: { of: async () => this }, rights: new StoredRights({ store, clock }),
    })
  }

  /** The same workflow as the gateway takes it: who may do what, each read of its own invoice, and most refunds so large that a person has to say yes. */
  async prepare(made: MadeUp): Promise<MadeUp> {
    const pkg: AgentPackage = structuredClone(made.pkg)
    for (const id of ['flow', 'inner']) {
      pkg.policies[`${id}-may`] = ['get-invoice', 'get-refund', 'book-refund'].map(tool => `permit (principal == Workflow::"${id}", action == Action::"${tool}", resource);`).join('\n')
    }
    // All of them share the limit of a day, and it is not what this is about
    Object.assign(pkg.actions['book-refund']!.limit!, { max: '100000000.00' })
    // the steps of each of them have the same names, and each case pays its own
    Object.assign(pkg.actions['book-refund']!, { key: ['${run.caseId}', '${input.invoiceId}'] })
    const same = { ...made, pkg, workflow: pkg.workflows.flow! }
    for (const step of stepsOf(same)) {
      if (step.kind === 'read') step.with = { invoiceId: step.id }
      if (step.kind === 'action') step.with = { invoiceId: step.id, amount: randomFrom(made.seed ^ Bun.hash.crc32(step.id)).below(5) > 0 ? '700.00' : '40.00' }
    }
    await openConnections(this.w.t.store, 'finance', pkg)
    return same
  }

  /** People answer what is asked now: no where the fate of the action says so. */
  async decide(): Promise<void> {
    const open = (await this.w.sql`select id, run_id from approvals where state = 'open'`) as Array<{ id: string; run_id: string }>
    for (const { id, run_id } of open) {
      const { request } = (await this.w.approvals.get('finance', id))!
      const answer = this.fateOf(run_id, String(request.input.invoiceId)) === 'refused' ? 'no' : 'yes'
      const { kind } = await this.w.approvals.decide({ areaId: 'finance', approvalId: id, person: 'lea', answer, reason: answer === 'no' ? 'No.' : null })
      if (kind === 'taken') this.said[answer]++
    }
  }

  timesBooked(runId: string, invoiceId: string): number {
    return this.books.get(`${runId} ${invoiceId}`) ?? 0
  }

  private fateOf(runId: string, place: string): Fate {
    const { name, playing } = this.runs.get(runId)!
    return fatesOf(playing)(name + place)
  }

  async read({ from, input, operation }: ToolCall): Promise<ToolOutcome> {
    const { runId, requestKey } = from!
    const invoiceId = String(input.invoiceId)
    if (operation.path === '/refunds') return this.done({ status: this.timesBooked(runId, invoiceId) > 0 ? 'booked' : 'none', refundId: 'G-1' })
    const place = placeOf(requestKey)
    const isStep = this.runs.get(runId)!.name !== RUN || place.split('/')[0] === invoiceId
    // Before an action, what it rests on is read again
    if (!isStep) return this.done({ invoiceId, amount: '40.00', status: this.statuses.get(`${runId} ${invoiceId}`)! })
    const fate = this.fateOf(runId, place)
    if (fate !== 'done') return { kind: fate, code: fate, message: 'No.' }
    const { made } = this.runs.get(runId)!.playing
    const status = paidBy(made)(made.seed, place) ? 'paid' : 'open'
    this.statuses.set(`${runId} ${invoiceId}`, status)
    return this.done({ invoiceId, amount: '40.00', status })
  }

  async write({ from, input, key }: ToolCall): Promise<ToolOutcome> {
    const { runId } = from!
    const invoiceId = String(input.invoiceId)
    const fate = this.fateOf(runId, invoiceId)
    if (fate !== 'done') return { kind: fate, code: fate, message: 'No.' }
    if (!this.keys.has(key!)) this.books.set(`${runId} ${invoiceId}`, this.timesBooked(runId, invoiceId) + 1)
    this.keys.add(key!)
    return this.done({ refundId: 'G-1' })
  }

  private done(output: JsonObject): ToolOutcome {
    return { kind: 'done', output, at: this.w.clock.now().toISOString(), version: null, more: false, notes: [] }
  }
}
