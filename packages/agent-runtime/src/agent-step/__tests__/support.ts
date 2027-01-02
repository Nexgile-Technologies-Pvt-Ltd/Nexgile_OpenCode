/** Small stand-ins for the tests of the agent step. What the process would lose at a stop is lost here too. */

import {
  type ActionGateway,
  type ActionRequest,
  type ActionResult,
  type DurableContext,
  type Json,
  type JsonObject,
  type ModelAnswer,
  type ModelClient,
  type ModelRequest,
  type ModelToolCall,
  type QuestionRequest,
  type Questions,
  RunCanceled,
  type RunEvent,
  type RunRecord,
  type StepOptions,
  type StepWork,
  type Stop,
  type StopPlace,
  type StopQuestion,
  type Stops,
  TRIES_AGAIN,
} from '../../contracts/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import { MemoryRules } from '../../testing/memory-rules.ts'
import { MadeUpAgentMemory } from '../../testing/made-up-agent-memory.ts'
import { MemorySourceAnswers } from '../../testing/memory-sources.ts'
import { MemoryBudgets, MemoryRights } from '../../testing/memory-teams.ts'
import { mustBeTaken } from '../../testing/vendor-rules.ts'
import { type AgentStepRequest, type AgentStepResult, type AgentStepServices, asMoney, moneyToBillionths, runAgentStep, type StepTool } from '../index.ts'
import { MemoryCaseFiles } from '../../testing/memory-files.ts'

/** The process stopped. Nothing in memory is left. */
export class ProcessStopped extends Error {}

/** What the engine keeps on disk. */
export interface Kept {
  steps: Map<string, Json>
  /** How often a step was begun in lives of the process that did not see its end, and in this one. */
  begun: Map<string, number>
  signals: Map<string, Json[]>
  taken: Map<string, Json>
}

export function nothingKept(): Kept {
  return { steps: new Map(), begun: new Map(), signals: new Map(), taken: new Map() }
}

/** One life of a process: runs the program from the start and gives the kept results back. */
export class TestContext implements DurableContext {
  readonly runId = 'run-1'
  readonly retries = 0
  readonly waits: string[] = []
  readonly sleeps: number[] = []
  private readonly cancel = new AbortController()
  private time = Date.parse('2027-01-04T09:00:00Z')
  private done = 0
  private waited = 0
  private stopped = false

  constructor(
    readonly kept: Kept,
    /** Stops the process after so many new steps: `kept` right after the result was kept, `lost` right before. */
    private readonly stop: { after: number; result: 'kept' | 'lost' } | null = null,
  ) {}

  isUndone(): boolean {
    return false
  }

  now(): Date {
    return new Date(this.time)
  }

  async step<T extends Json>(
    key: string,
    work: StepWork<T>,
    options: StepOptions,
  ): Promise<T> {
    this.alive()
    const kept = this.kept.steps.get(key)
    if (kept !== undefined) return structuredClone(kept) as T
    const result = await this.untilCanceled(this.attempts(key, work, options))
    this.alive()
    const last = this.stop !== null && ++this.done === this.stop.after
    if (last && this.stop?.result === 'lost') this.die()
    this.kept.steps.set(key, JSON.parse(JSON.stringify(result)) as Json)
    if (last) this.die()
    return structuredClone(this.kept.steps.get(key)) as T
  }

  async waitFor<T extends Json>(name: string, options: { until?: Date }) {
    this.alive()
    const place = `${name}#${++this.waited}`
    const before = this.kept.taken.get(place)
    if (before !== undefined) return { kind: 'signal' as const, value: before as T }
    this.waits.push(name)
    const signal = this.kept.signals.get(name)?.shift()
    if (signal !== undefined) {
      this.kept.taken.set(place, signal)
      return { kind: 'signal' as const, value: signal as T }
    }
    if (options.until) {
      // it is a pause like a sleep, and has a name for the page of the run
      if (name.startsWith(TRIES_AGAIN)) this.sleeps.push(options.until.getTime() - this.time)
      this.time = options.until.getTime()
      return { kind: 'deadline' as const }
    }
    // Nothing is there and nobody is left in memory: the process may end here for days.
    return this.die()
  }

  async sleepUntil(time: Date): Promise<void> {
    this.alive()
    this.sleeps.push(time.getTime() - this.time)
    this.time = Math.max(this.time, time.getTime())
  }

  standStill(): Promise<never> {
    throw new Error('No step of an agent calls this')
  }
  goesOn = (): Promise<void> => Promise.resolve()

  async all<T>(branches: ReadonlyArray<() => Promise<T>>, options: { atOnce: number }): Promise<T[]> {
    const results: Array<PromiseSettledResult<T>> = []
    let next = 0
    const worker = async () => {
      for (let index = next++; index < branches.length; index = next++) {
        results[index] = await branches[index]!().then(
          (value) => ({ status: 'fulfilled' as const, value }),
          (reason) => ({ status: 'rejected' as const, reason }),
        )
      }
    }
    await Promise.all(Array.from({ length: Math.min(options.atOnce, branches.length) }, worker))
    return results.map((result) => {
      if (result.status === 'rejected') throw result.reason
      return result.value
    })
  }

  cancelRun(): void {
    this.cancel.abort(new RunCanceled(this.runId, 'a person canceled it'))
  }

  private async attempts<T extends Json>(key: string, work: StepWork<T>, options: StepOptions): Promise<T> {
    const interrupted = this.kept.begun.get(key) ?? 0
    for (let attempt = 1; ; attempt++) {
      this.kept.begun.set(key, interrupted + 1)
      try {
        return await work(attempt, this.cancel.signal, interrupted)
      } catch (error) {
        if (options.retryOn !== 'any_error' || attempt >= options.attempts) throw error
      }
    }
  }

  private async untilCanceled<T>(work: Promise<T>): Promise<T> {
    const { signal } = this.cancel
    return new Promise<T>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      work.then(resolve, reject)
    })
  }

  private alive(): void {
    if (this.stopped) throw new ProcessStopped()
    this.cancel.signal.throwIfAborted()
  }

  private die(): never {
    this.stopped = true
    throw new ProcessStopped()
  }
}

export type Played = ModelAnswer | ((request: ModelRequest, signal: AbortSignal) => ModelAnswer | Promise<ModelAnswer>)

/** What a step costs when so many answers of a `PlayedModel` were lost with the process: each one counts with the most. */
export function withLostCalls({ costUsd }: { costUsd: string }, lost: number): { costUsd: string } {
  return { costUsd: asMoney(moneyToBillionths(costUsd) + lost * moneyToBillionths(new PlayedModel([]).highest!)) }
}

/** Gives the answers of its script, chosen by how many answers the messages hold already: a restart changes nothing. */
export class PlayedModel implements ModelClient {
  readonly requests: ModelRequest[] = []
  highest: string | null = '0.001'

  constructor(private readonly script: readonly Played[]) {}

  async highestCost() {
    if (this.highest === null) {
      return { kind: 'price_unknown' as const, model: { connection: 'c', model: 'm', version: null } }
    }
    return { kind: 'cost' as const, usd: this.highest }
  }

  async call(request: ModelRequest, signal: AbortSignal = new AbortController().signal): Promise<ModelAnswer> {
    this.requests.push(structuredClone(request))
    mustBeTaken(request)
    const place = request.messages.filter((message) => message.role === 'assistant').length
    const played = this.script[Math.min(place, this.script.length - 1)]!
    return typeof played === 'function' ? played(request, signal) : structuredClone(played)
  }
}

export function says(text: string, toolCalls: ModelToolCall[] = [], more: { costUsd?: string | null; cut?: boolean } = {}): ModelAnswer {
  return {
    kind: 'answer',
    message: { role: 'assistant', text, toolCalls, vendor: { signature: 'signed' } },
    ended: more.cut ? 'length' : toolCalls.length > 0 ? 'tool_calls' : 'finished',
    model: { connection: 'made-up', model: 'm-1', version: 'm-1-2027' },
    usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, estimated: false },
    costUsd: more.costUsd === undefined ? '0.0001' : more.costUsd,
    tries: [],
  }
}

export function fails(code: Extract<ModelAnswer, { kind: 'failed' }>['code'], more: { costUsd?: string; retryAfterMs?: number } = {}): ModelAnswer {
  return {
    kind: 'failed',
    code,
    message: `made up: ${code}`,
    retryAfterMs: more.retryAfterMs ?? null,
    model: null,
    usage: null,
    costUsd: more.costUsd ?? '0',
    tries: [],
  }
}

export function calls(...list: Array<[name: string, input: JsonObject, callId?: string]>): ModelToolCall[] {
  return list.map(([name, input, callId], index) => ({ callId: callId ?? `id-${name}-${index}-${JSON.stringify(input)}`, name, input }))
}

/** Answers by the name of the tool, and knows a repeated action by its key, like the real gateway. */
export class PlayedGateway implements ActionGateway {
  readonly requests: ActionRequest[] = []
  /** What happened in the business system. */
  readonly happened: string[] = []
  atOnce = 0
  mostAtOnce = 0

  constructor(private readonly answers: Record<string, (request: ActionRequest) => ActionResult | Promise<ActionResult>>) {}

  async act(request: ActionRequest): Promise<ActionResult> {
    this.requests.push(structuredClone(request))
    this.mostAtOnce = Math.max(this.mostAtOnce, ++this.atOnce)
    try {
      await Promise.resolve()
      const answer = this.answers[request.tool.id]
      if (!answer) return { kind: 'refused', code: 'not_named', message: 'made up' }
      const result = await answer(request)
      if (result.kind === 'done') this.happened.push(`${request.tool.id} ${JSON.stringify(request.input)}`)
      return result
    } finally {
      this.atOnce--
    }
  }
}

export class KeptRecord implements RunRecord {
  readonly events = new Map<string, RunEvent>()

  async append(input: Parameters<RunRecord['append']>[0]) {
    if (!this.events.has(input.eventKey)) this.events.set(input.eventKey, structuredClone(input.event))
    return { ...input.scope, number: this.events.size, at: '', actor: input.actor, event: input.event, previousDigest: null, digest: '' }
  }

  async read() {
    return []
  }

  types(): string[] {
    return [...this.events.values()].map((event) => event.type)
  }
}

export class PlayedStops implements Stops {
  /** What was asked, with the place at which the run waits then. */
  readonly asked: Array<{ question: StopQuestion; step: string | undefined; again: boolean | undefined }> = []
  constructor(readonly list: Array<Stop | null> = []) {}
  async covering(question: StopQuestion, place?: StopPlace): Promise<Stop | null> {
    this.asked.push({ question, step: place?.step, again: place?.again })
    return this.list.shift() ?? null
  }
}

/** A person who is asked. The answer comes as a signal of the context, like the real one. */
export class PlayedQuestions implements Questions {
  readonly asked: QuestionRequest[] = []

  async ask(request: QuestionRequest) {
    if (!this.asked.some((old) => old.requestKey === request.requestKey)) this.asked.push(structuredClone(request))
    return { questionId: `question-${request.requestKey}`, request, state: 'open' as const, answer: null, answeredBy: null }
  }

  async answer(): Promise<never> {
    throw new Error('nobody answers here')
  }
}

export const readInvoice: StepTool = {
  ref: { kind: 'read', id: 'get-invoice' },
  name: 'get-invoice',
  description: 'Reads one invoice.',
  input: { type: 'object', properties: { number: { type: 'string' } }, required: ['number'], additionalProperties: false },
}

export const bookRefund: StepTool = {
  ref: { kind: 'action', id: 'book-refund' },
  name: 'book-refund',
  description: 'Books a refund.',
  input: {
    type: 'object',
    properties: { number: { type: 'string' }, amount: { type: 'string' }, copies: { type: 'integer' } },
    required: ['number', 'amount'],
    additionalProperties: false,
  },
}

export function stepRequest(change: Partial<AgentStepRequest['agent']> = {}): AgentStepRequest {
  return {
    key: 'check',
    scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256-made-up' },
    workflowId: 'refund',
    packageName: 'refunds',
    agent: {
      id: 'refund-agent',
      role: 'You check refunds.',
      instructions: 'Read the invoice and decide.',
      model: 'main',
      tools: [readInvoice, bookRefund],
      rules: [],
      skills: [],
      writtenNames: [],
      outputSchema: {
        type: 'object',
        properties: { decision: { enum: ['refund', 'reject'] } },
        required: ['decision'],
        additionalProperties: false,
      },
      maxOutputTokens: 1000,
      limits: { costUsd: '0.10', tokens: null, modelCalls: 10, toolCalls: 20, activeMs: 60_000 },
      ...change,
    },
    forPerson: null,
    knowledge: [],
    withheld: [],
    time: { startedAt: '2027-01-04T09:00:00Z', timeZone: 'Europe/Berlin' },
    input: { invoice: 'R-1' },
    documents: [],
    files: [],
    observationIds: ['seen-before'],
    hasDecisions: false,
  }
}

export const GOOD = '{"decision":"refund"}'

export function services(
  model: ModelClient,
  gateway: ActionGateway = new PlayedGateway({}),
  more: Partial<AgentStepServices> = {},
): AgentStepServices & { ctx: TestContext; record: KeptRecord } {
  const ctx = more.ctx ?? new TestContext(nothingKept())
  return {
    ctx,
    models: model,
    gateway,
    record: new KeptRecord(),
    stops: new PlayedStops(),
    // the real ones, with the values in memory
    content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY }),
    questions: new PlayedQuestions(),
    rules: new MemoryRules({ now: () => ctx.now() }),
    rights: new MemoryRights(),
    budgets: new MemoryBudgets({ now: () => new Date(0) }),
    sources: new MemorySourceAnswers(), memory: new MadeUpAgentMemory(),
    files: new MemoryCaseFiles(),
    ...more,
  } as AgentStepServices & { ctx: TestContext; record: KeptRecord }
}

/** The step with one process that never stops. */
export async function runOnce(
  model: ModelClient,
  gateway?: ActionGateway,
  request: AgentStepRequest = stepRequest(),
): Promise<{ result: AgentStepResult; parts: ReturnType<typeof services> }> {
  const parts = services(model, gateway)
  return { result: await runAgentStep(request, parts), parts }
}

export function failure(result: AgentStepResult): string {
  return result.kind === 'failed' ? result.code : `not failed: ${JSON.stringify(result.output)}`
}
