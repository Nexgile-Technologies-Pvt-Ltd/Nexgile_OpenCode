import {
  type ActionGateway,
  type ActionRequest,
  type ActionResult,
  type Attempt,
  callersOf,
  type Claim,
  type Clock,
  type Json,
  type JsonObject,
  type LimitUse,
  notJson,
  REFUSALS,
  type Refusal,
  type Stops,
} from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { ManualClock } from './manual-clock.ts'
import { MemoryLedger } from './memory-ledger.ts'

/**
 * What a made-up business system throws when it does not simply do it. `refused`: it said no. `not_sent`: the call never reached it.
 * `not_known`: no clear answer came, so it may have happened.
 */
export class SystemSays extends Error {
  override readonly name = 'SystemSays'
  constructor(
    readonly what: 'refused' | 'not_sent' | 'not_known',
    readonly code: string,
    message = `The made-up system says ${code}.`,
  ) {
    super(message)
  }
}

export interface MadeUpRead {
  /** Gives the answer, or throws `SystemSays`. */
  run(input: JsonObject, request: ActionRequest): Json | Promise<Json>
  /** Why this request is refused before it reaches the system, or null. A code of `REFUSALS`, or one of your own with its sentence. */
  refuses?(request: ActionRequest): Refusal | { code: string; message: string } | null
}

export interface MadeUpAction extends MadeUpRead {
  /** The fields of the input that make its key. All of them when it is left out. */
  key?: string[]
  /** Whether a person has to approve it first. */
  needsApproval?(input: JsonObject): boolean
  limits?(input: JsonObject): LimitUse[]
}

export interface MadeUpApproval {
  approvalId: string
  request: ActionRequest
  state: 'open' | 'given' | 'refused' | 'over' | 'used'
}

export interface MemoryGatewayOptions {
  /** By the ids of the package. What is not here is refused as `not_named`. */
  reads?: Record<string, MadeUpRead>
  actions?: Record<string, MadeUpAction>
  stops?: Stops
  clock?: Clock
  ledger?: MemoryLedger
  /** Reads once more what an action rests on, right before it, and refuses the action when an answer is another one. As the real gateway does. */
  looksAgain?: boolean
}

/**
 * A gateway without a database, in front of made-up business systems. It keeps what the real one promises to a run: an action happens once
 * for its key, a second request gets the first result, and an approval is for one request. `gatewayTests` hold both to it.
 *
 * It outlives a restart of the engine, as the real one does with its database: go on with the same object.
 */
export class MemoryGateway implements ActionGateway {
  readonly ledger: MemoryLedger
  /** Every request, in its order. */
  readonly requests: ActionRequest[] = []
  /** Every call that left for a business system, in its order. */
  readonly calls: Array<{ kind: 'read' | 'action'; id: string; input: JsonObject }> = []
  readonly approvals: MadeUpApproval[] = []
  private readonly atWork = new Map<string, Promise<ActionResult>>()
  /** What was read, by the number of the observation. */
  readonly observations = new Map<string, { request: ActionRequest; output: Json; /** How many actions had been sent by then. */ after: number }>()
  private sent = 0

  constructor(private readonly options: MemoryGatewayOptions) {
    this.ledger = options.ledger ?? new MemoryLedger(options.clock ?? new ManualClock())
  }

  /** A person decides, or the time is over. Send the signal `approvalSignal(approvalId)` to the run yourself. */
  decide(approvalId: string, state: 'given' | 'refused' | 'over'): void {
    const approval = this.approvals.find(one => one.approvalId === approvalId)
    if (approval?.state !== 'open') throw new Error(`The approval ${approvalId} is ${approval ? approval.state : 'not there'}`)
    approval.state = state
  }

  async act(request: ActionRequest, signal?: AbortSignal): Promise<ActionResult> {
    const problem = notJson({ ...request, approvalId: request.approvalId ?? null })
    if (problem) throw new TypeError(`The request ${JSON.stringify(request.requestKey)} is not JSON: ${problem}`)
    signal?.throwIfAborted()
    this.requests.push(structuredClone(request))
    try {
      const { tool, scope } = request
      // A stop of an agent that asked holds its helper too
      for (const agentId of [request.agentId, ...callersOf(request)]) {
        const stop = await this.options.stops?.covering({ areaId: scope.areaId, runId: scope.runId, toolId: tool.id, ...(agentId === null ? {} : { agentId }) })
        if (stop) return refused('stopped')
      }
      const action = tool.kind === 'action' && has(this.options.actions, tool.id) ? this.options.actions[tool.id]! : null
      const made = action ?? (tool.kind === 'read' && has(this.options.reads, tool.id) ? this.options.reads[tool.id]! : null)
      if (!made) return refused('not_named')
      const why = made.refuses?.(request)
      if (why) return typeof why === 'string' ? refused(why) : { kind: 'refused', ...why }
      signal?.throwIfAborted()
      return action ? await this.change(request, action, signal) : await this.read(request, made)
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      if (error === this.ledger.broken) return refused('unavailable')
      throw error
    }
  }

  private async read(request: ActionRequest, made: MadeUpRead): Promise<ActionResult> {
    const said = await this.ask(request, made)
    if (said.kind === 'done') {
      const receipt = `observation-${this.observations.size + 1}`
      this.observations.set(receipt, { request: structuredClone(request), output: said.output, after: this.sent })
      return { kind: 'done', output: said.output, receipt }
    }
    // Nothing was changed, whatever became of the call
    return { kind: said.what === 'refused' ? 'refused' : 'failed', code: said.code, message: said.message }
  }

  private async change(request: ActionRequest, made: MadeUpAction, signal?: AbortSignal): Promise<ActionResult> {
    const { scope, input } = request
    const key = (made.key ?? Object.keys(input).sort()).map(field => (has(input, field) && input[field] !== null ? (typeof input[field] === 'string' ? input[field] : canonicalJson(input[field]!)) : ''))
    // An action without any input is one piece of work for each case
    if (key.length === 0) key.push(scope.caseId)
    if (key.some(part => part.trim() === '')) return refused('bad_input')
    const claim: Claim = { scope, requestKey: request.requestKey, actionId: request.tool.id, key, input, keyIsSent: false, limits: made.limits?.(input) ?? [] }

    const holder = await this.ledger.holder(claim)
    if (holder) return holder.sameInput ? this.stands(holder.attempt) : refused('key_reused')

    let approval: MadeUpApproval | null = null
    if (made.needsApproval?.(input)) {
      const id = request.approvalId
      approval = this.approvals.find(one => (id === undefined ? one.request.requestKey === request.requestKey && one.request.scope.runId === scope.runId && isSame(one.request, request) && !isOfBefore(one, request) : one.approvalId === id)) ?? null
      if (id === undefined && approval === null) {
        approval = { approvalId: `approval-${this.approvals.length + 1}`, request: structuredClone(request), state: 'open' }
        this.approvals.push(approval)
      }
      if (!approval || !isSame(approval.request, request) || approval.request.requestKey !== request.requestKey) return refused('approval_refused')
      if (approval.state === 'open' || (id === undefined && approval.state === 'given')) return { kind: 'waiting', approvalId: approval.approvalId }
      if (approval.state !== 'given') return refused('approval_refused')
    }

    const changed = this.options.looksAgain ? await this.changedOf(request) : []
    if (changed.length > 0) return { ...refused('data_changed'), changed }

    const result = await this.ledger.claim(claim)
    if (result.kind === 'exists') return this.stands(result.attempt)
    if (result.kind === 'key_reused') return refused('key_reused')
    if (result.kind === 'over_limit') return { ...refused('over_limit'), message: `${REFUSALS.over_limit}. ${result.left} is left.` }
    if (result.kind === 'adds_up' || result.kind === 'elsewhere') throw new Error('memory gateway: it adds nothing up and knows no places')
    if (result.kind === 'reads_alike' || result.kind === 'left_before') throw new Error('memory gateway: it knows nothing of what else was done')
    if (result.kind === 'many_messages' || result.kind === 'hour_taken') throw new Error('memory gateway: it counts no messages, and has no calendar')
    if (result.kind === 'refused') return { kind: 'refused', code: 'bad_input', message: result.message }
    if (approval) approval.state = 'used'
    // From here on it is not cut off: whoever asks for it meanwhile waits for its end
    const { attemptId } = result.attempt
    const done = this.send(request, made, attemptId, signal).finally(() => this.atWork.delete(attemptId))
    this.atWork.set(attemptId, done)
    const end = await done
    signal?.throwIfAborted()
    return end
  }

  /** Of what was read several times, only the last answer counts, for whoever has seen both. */
  private async changedOf({ observationIds, seenBy = {} }: ActionRequest): Promise<string[]> {
    const seen = [...this.observations].filter(([id]) => observationIds.includes(id)).map(([id, one]) => ({ id, ...one, question: canonicalJson([one.request.tool.id, one.request.input]) }))
    const count = seen.filter((one, at) => !seen.slice(at + 1).some(later => later.question === one.question && (seenBy[later.id] === undefined || seenBy[later.id] === seenBy[one.id] || later.after > one.after)))
    const changed: string[] = []
    for (const { id, request, output } of count) {
      const now = await this.ask(request, this.options.reads![request.tool.id]!)
      if (now.kind !== 'done' || canonicalJson(now.output) !== canonicalJson(output)) changed.push(id)
    }
    return changed
  }

  private async send(request: ActionRequest, made: MadeUpAction, attemptId: string, signal?: AbortSignal): Promise<ActionResult> {
    const { areaId } = request.scope
    if (signal?.aborted) {
      const problem = { code: 'canceled', message: 'It was canceled before the call.' }
      await this.ledger.settle(areaId, attemptId, { state: 'failed', problem })
      return { kind: 'failed', ...problem }
    }
    await this.ledger.send(areaId, attemptId)
    this.sent++
    const said = await this.ask(request, made)
    try {
      if (said.kind === 'done') await this.ledger.settle(areaId, attemptId, { state: 'done', output: said.output })
      else await this.ledger.settle(areaId, attemptId, { state: said.what === 'not_known' ? 'unknown' : 'failed', problem: { code: said.code, message: said.message } })
    } catch {
      // It left, and nobody could write down what came of it
      return { kind: 'unknown', attemptId }
    }
    if (said.kind === 'done') return { kind: 'done', output: said.output, receipt: attemptId }
    if (said.what === 'not_known') return { kind: 'unknown', attemptId }
    return { kind: said.what === 'refused' ? 'refused' : 'failed', code: said.code, message: said.message }
  }

  private async ask(request: ActionRequest, made: MadeUpRead): Promise<{ kind: 'done'; output: Json } | { kind: 'not_done'; what: SystemSays['what']; code: string; message: string }> {
    const input = structuredClone(request.input)
    this.calls.push({ kind: request.tool.kind, id: request.tool.id, input })
    try {
      const output = (await made.run(structuredClone(input), request)) ?? null
      const problem = notJson(output)
      if (problem) throw new Error(`The made-up system gave no JSON: ${problem}`)
      return { kind: 'done', output: structuredClone(output) }
    } catch (error) {
      if (error instanceof SystemSays) return { kind: 'not_done', what: error.what, code: error.code, message: error.message }
      return { kind: 'not_done', what: 'not_known', code: 'made_up_system_broke', message: error instanceof Error ? error.message : String(error) }
    }
  }

  /** What a second request with the same key gets. */
  private async stands(attempt: Attempt): Promise<ActionResult> {
    const { attemptId } = attempt
    if (attempt.state === 'done') return { kind: 'done', output: attempt.output, receipt: attemptId }
    return this.atWork.get(attemptId) ?? { kind: 'unknown', attemptId }
  }
}

const has = <T>(record: Record<string, T> | undefined, name: string): record is Record<string, T> => record !== undefined && Object.hasOwn(record, name)

const refused = (code: Refusal): Extract<ActionResult, { kind: 'refused' }> => ({ kind: 'refused', code, message: `${REFUSALS[code]}.` })

/** Nobody said yes to it, and since then a person has let the step go again. */
const isOfBefore = ({ state, request }: MadeUpApproval, { retries = 0 }: ActionRequest): boolean => (state === 'refused' || state === 'over') && (request.retries ?? 0) < retries

/** An approval is for one action with one input, of one release and one case. */
const isSame = (a: ActionRequest, b: ActionRequest): boolean => canonicalJson([a.tool.id, a.input, a.scope.releaseDigest, a.scope.caseId]) === canonicalJson([b.tool.id, b.input, b.scope.releaseDigest, b.scope.caseId])
