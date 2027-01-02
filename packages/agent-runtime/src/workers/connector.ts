/**
 * The reads and the actions of a package that a function of an action worker does (ADK-4): the way of the gateway to it. A read goes to any
 * worker, and to another one when that is lost. An action is one call for each attempt of the ledger, for ever: whoever asks again for the
 * same attempt gets what became of the first call.
 *
 * Between the two stands our own database. While it is away, the same question is asked again: nothing that is asked here counts twice.
 */
import { type DataSchema, fitAnswer, FunctionCallSchema, KeySentAsSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { type ConnectionTest, type FoundWrite, notTested, saidNo, saidYes, type TestAsked, TestSheet, type ToolCall, type ToolConnector, type ToolOutcome, type WorkerNeed } from '../contracts/index.ts'
import { roomFor } from '../engine/large.ts'
import { fileIdsIn } from '../files/index.ts'
import { type CallError, isAway, NO_WORKER } from '../store/index.ts'
import type { AskedCall, Ended, WorkerExchange } from './exchange.ts'
import { handedOverIn } from './given-files.ts'

/** So long a tool waits for a worker that begins, on top of its own time. Then nothing has happened, and the run waits for a free one. */
export const BEGIN_WITHIN_MS = 20_000

/** Between two tries while the database is away. */
const ASK_AGAIN_MS = 500

const OperationSchema = z.strictObject({ ...FunctionCallSchema.shape, key_sent_as: KeySentAsSchema.optional() })
const NOT_BEGUN: CallError = { code: NO_WORKER, message: 'No worker began with it in time.', again: true, nothingHappened: true }
const CANCELED = { code: 'canceled', message: 'Nobody waits for it any more.' }
const TOO_LATE = { code: 'timeout', message: 'The function took too long.' }

export class WorkerConnector implements ToolConnector {
  readonly kind = 'worker'

  constructor(
    private readonly exchange: Pick<WorkerExchange, 'ask' | 'wait' | 'withdraw' | 'cancelRead' | 'forget' | 'isThere' | 'want' | 'became' | 'here'>,
    private readonly beginWithinMs = BEGIN_WITHIN_MS,
    private readonly hasFiles: (areaId: string) => boolean = () => false,
  ) {}

  /** A function can ask for each file whose number it gets, so all of them count as opened. In an area without files there is none, and a text that looks like one is a text. */
  opens({ areaId, input }: Pick<ToolCall, 'areaId' | 'input'>): string[] {
    return this.hasFiles(areaId) ? fileIdsIn(input) : []
  }

  async read(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
    if (signal?.aborted) return { kind: 'not_known', ...CANCELED }
    const { exchange } = this
    const { areaId, timeoutMs, from } = call
    // each time a call of its own: what a system says now is asked for, and not what it said before
    const asked = askedBy(call, 'read', `read:${crypto.randomUUID()}`)
    const until = performance.now() + timeoutMs
    const id = await patient(until, signal, () => exchange.ask(asked, { repeatKey: `${from!.runId}/${from!.requestKey}`, ...this.timesOf(timeoutMs) }))
    try {
      const ended = await this.end(areaId, id, timeoutMs, until, signal)
      if (ended === null) await exchange.cancelRead(areaId, id)
      // what no worker took keeps the place of the run in the queue. The answer is worth more than a row that goes by itself after a while
      else if (ended.state === 'done' || ended.error.code !== NO_WORKER) await exchange.forget(areaId, id).catch(unlessAway)
      if (ended?.state === 'done') roomFor(ended.output)
      return ended === null ? { kind: 'not_known', ...TOO_LATE } : outcomeOf(asked, ended)
    } catch (error) {
      if (!signal?.aborted) throw error
      await exchange.cancelRead(areaId, id)
      return { kind: 'not_known', ...CANCELED }
    }
  }

  /** Whether a worker is there now. It comes to the Runtime by itself and with a key of the area, so there is no way to it and no secret to try. */
  async test({ areaId, connection }: Pick<TestAsked, 'areaId' | 'connection'>): Promise<ConnectionTest> {
    const here = await this.exchange.here(areaId, connection)
    const sheet = new TestSheet()
    sheet.set('certificate', notTested('A worker comes to the Runtime by itself, so there is no certificate to look at here.'))
    sheet.set('no_write', notTested('What an agent may change is said by its release: the actions it has, their limits, and who agrees. A test changes nothing.'))
    if (here.length === 0) {
      sheet.set('reached', saidNo({ code: NO_WORKER, message: 'No worker of this connection is there. Start one, or look into what it wrote.' }))
      return sheet.result()
    }
    const functions = new Set(here.flatMap(({ functions }) => functions.map(({ name, version }) => `${name} ${version}`)))
    sheet.set('reached', saidYes(here.length === 1 ? 'A worker is there.' : `${here.length} workers are there.`))
    sheet.set('sign_in', saidYes('It came with a key of this area.'))
    sheet.set('can_read', functions.size === 0 ? saidNo({ code: 'nothing_offered', message: 'No function is offered.' }) : saidYes(functions.size === 1 ? 'One function is offered.' : `${functions.size} functions are offered.`, { count: functions.size }))
    return sheet.result()
  }

  async write(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
    if (signal?.aborted) return { kind: 'not_sent', ...CANCELED }
    const { areaId, timeoutMs, attemptId, key } = call
    if (attemptId === null) throw new TypeError('An action needs the number of its attempt')
    const asked = askedBy(call, 'action', attemptId)
    const until = performance.now() + timeoutMs
    const id = await patient(until, signal, () => this.exchange.ask(asked, { repeatKey: key ?? attemptId, ...this.timesOf(timeoutMs) }))
    try {
      const ended = await this.end(areaId, id, timeoutMs, until, signal)
      return ended === null ? { kind: 'not_known', ...TOO_LATE } : outcomeOf(asked, ended)
    } catch (error) {
      if (!signal?.aborted) throw error
      const isBack = await this.exchange.withdraw(areaId, id, { ...CANCELED, again: true, nothingHappened: true })
      return isBack ? { kind: 'not_sent', ...CANCELED, ofAttempt: true } : { kind: 'not_known', ...CANCELED }
    }
  }

  /** A worker that was cut off says how it ended when it is back, also after nobody waits for it here. */
  async findWrite(call: ToolCall): Promise<FoundWrite | null> {
    const { areaId, attemptId } = call
    const ended = attemptId === null ? null : await this.exchange.became({ areaId, runId: call.from!.runId }, attemptId)
    const outcome = ended && outcomeOf(askedBy(call, 'action', attemptId!), ended)
    return outcome?.kind === 'done' ? { kind: 'answered', output: outcome.output, notes: [], ...(outcome.files && { files: outcome.files }) } : null
  }

  async workerFor({ way, isBusy, ...call }: WorkerNeed): Promise<string | null> {
    const need = askedBy(call, way === 'read' ? 'read' : 'action', '')
    // one request may need several functions: the data that it rests on is read again by another one
    const asked = { ...need, question: `worker:${call.from.requestKey}:${need.kind}:${need.name}@${need.version}`, endsWithRun: true }
    return !isBusy && (await this.exchange.isThere(asked)) ? null : this.exchange.want(asked)
  }

  /** How it ended, or null when the time is over. When no worker has begun after a while, none does any more. */
  private async end(area: string, id: string, timeoutMs: number, until: number, signal?: AbortSignal): Promise<Ended | null> {
    const wait = (to: number) => patient(until, signal, () => this.exchange.wait(area, id, to - performance.now(), { signal }))
    const ended = await wait(performance.now() + this.timesOf(timeoutMs).beginWithinMs)
    if (ended) return ended
    if (await patient(until, signal, () => this.exchange.withdraw(area, id, NOT_BEGUN))) return { state: 'canceled', error: NOT_BEGUN }
    return wait(until)
  }

  /** Of the whole time of a call: how long it may wait for a worker, and what is left for the function. */
  private timesOf(wholeMs: number): { beginWithinMs: number; timeoutMs: number } {
    const beginWithinMs = Math.min(this.beginWithinMs, wholeMs / 2)
    return { beginWithinMs, timeoutMs: Math.floor(wholeMs - beginWithinMs) }
  }
}

/** Asks again while the database is away, as long as there is time and somebody waits. */
async function patient<T>(until: number, signal: AbortSignal | undefined, ask: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await ask()
    } catch (error) {
      if (!isAway(error) || signal?.aborted || performance.now() + ASK_AGAIN_MS >= until) throw error
      await Bun.sleep(ASK_AGAIN_MS)
    }
  }
}

function unlessAway(error: unknown): void {
  if (!isAway(error)) throw error
}

function askedBy({ areaId, connection, operation, input, outputSchema, files, from }: Pick<ToolCall, 'areaId' | 'connection' | 'operation' | 'input' | 'outputSchema' | 'files' | 'from'>, kind: AskedCall['kind'], question: string): AskedCall {
  if (!from) throw new TypeError('A function of a worker is called for a run only')
  const { function: name, version } = OperationSchema.parse(operation)
  // whether an action happened has to be found out, also when its run is over by then
  return { scope: { areaId, runId: from.runId }, question, step: from.requestKey, connection, name, version, kind, input, outputSchema, endsWithRun: false, ...(files && files.size > 0 && { files: [...files.keys()] }) }
}

function outcomeOf({ kind, outputSchema }: AskedCall, ended: Ended): ToolOutcome {
  if (ended.state === 'done') {
    // without the fields that nobody asked for. That an action happened is not lost with an answer of another shape: whoever asks looks at it
    const fits = outputSchema && fitAnswer(outputSchema as unknown as DataSchema, ended.output)
    return { kind: 'done', ...handedOverIn(outputSchema as unknown as DataSchema | null, fits?.ok ? fits.value : ended.output), at: ended.at.toISOString(), version: null, more: false, notes: [] }
  }
  const { code, message, again, nothingHappened } = ended.error
  // with "not_sent" and "not_known", a read counts as one that may go better
  if (kind === 'read') return { kind: again ? (nothingHappened ? 'not_sent' : 'not_known') : 'refused', code, message }
  if (!nothingHappened) return { kind: 'not_known', code, message }
  // one attempt is one call of the function, so this is also what became of an earlier try to ask
  return { kind: again ? 'not_sent' : 'refused', code, message, ofAttempt: true }
}
