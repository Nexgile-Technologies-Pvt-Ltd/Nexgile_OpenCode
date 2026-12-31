/** The steps of the kind `code` (ADK-4): functions of the customer that read or calculate, each one a call of an action worker. */
import type { RunConnections } from '../connection-choices/index.ts'
import { type JsonObject, NotNow, type Stops } from '../contracts/index.ts'
import { onlyReads, roomFor } from '../engine/large.ts'
import type { FunctionCall, FunctionResult, Functions } from '../interpreter/index.ts'
import { NO_WORKER } from '../store/index.ts'
import { type AskedCall, HELD_BACK, WorkerExchange, WorkerRefused } from './exchange.ts'
import { handedOverIn } from './given-files.ts'

/** So long a call is waited for here. After it the run waits in the engine, where it needs no place and outlives a restart. */
export const WAIT_HERE_MS = 30_000

export interface WorkerFunctionsDeps {
  exchange: Pick<WorkerExchange, 'ask' | 'isThere' | 'wait' | 'sleep'>
  /** Which connections of the area a workflow may use: `GatewayFacts.accounts`. */
  facts: {
    accounts(areaId: string, packageName: string, who: { kind: 'workflow'; id: string }, chosen: RunConnections | null): Promise<{ own: ReadonlyMap<string, string> }>
    /** With which of several connections under one name the run works. */
    connectionsOf(areaId: string, runId: string): Promise<RunConnections | null>
  }
  stops: Stops
  /** Every run is a test, and somebody waits for its result: a connection that the settings lack is a failure at once. */
  isTest?: boolean
}

export class WorkerFunctions implements Functions {
  constructor(
    private readonly deps: WorkerFunctionsDeps,
    private readonly waitHereMs = WAIT_HERE_MS,
  ) {}

  async call(call: FunctionCall, signal: AbortSignal): Promise<FunctionResult> {
    const { exchange, facts, stops } = this.deps
    const { scope, requestKey, retries, workflow, timeoutMs } = call
    const { areaId, runId } = scope
    const connection = (await facts.accounts(areaId, call.package, { kind: 'workflow', id: workflow }, await facts.connectionsOf(areaId, runId))).own.get(call.connection)
    if (connection === undefined) return { kind: 'failed', code: 'no_access', message: `This workflow may not use the connection "${call.connection}" in this area.`, again: false }
    const asked: AskedCall = {
      scope, question: retries === 0 ? requestKey : `${requestKey}@${retries}`, step: requestKey, connection,
      name: call.function, version: call.version, kind: 'read', input: call.input, outputSchema: call.output as unknown as JsonObject, endsWithRun: true,
    }
    for (let isBack = call.afterStop; ; isBack = false) {
      // whoever stopped the connection named it as the area does. By the name of the package, the workflow has asked itself
      const stop = await stops.covering({ areaId, runId, workflowId: workflow, connection }, { scope, step: requestKey, again: isBack })
      if (stop) return { kind: 'stopped', stopId: stop.stopId }
      signal.throwIfAborted()
      let id: string
      try {
        id = await exchange.ask(asked, { repeatKey: `${runId}/${requestKey}`, timeoutMs, beginWithinMs: null })
      } catch (error) {
        if (!(error instanceof WorkerRefused)) throw error
        // An administrator puts it back into the settings, and the run goes on then: as in the gateway for the other connections
        if (error.code === 'no_connection' && !this.deps.isTest) throw new NotNow(error.message)
        return { kind: 'failed', code: error.code, message: error.message, again: false }
      }
      // without a worker that can do it, there is nothing to wait for here
      const waitHereMs = (await exchange.isThere(asked)) ? this.waitHereMs : 0
      const ended = (await exchange.wait(areaId, id, waitHereMs, { signal, untilStop: true })) ?? ((await exchange.sleep(areaId, id)) ? null : await exchange.wait(areaId, id, 0))
      if (ended === null) return { kind: 'waiting', waitId: id }
      if (ended.state === 'done') {
        // whoever comes again for its room gets this answer again
        onlyReads()
        roomFor(ended.output)
        return { kind: 'done', ...handedOverIn(call.output, ended.output) }
      }
      const { code, message, again } = ended.error
      // the stop came between our question and the begin of the function, or no worker can hear the question any more
      if (code !== HELD_BACK && code !== NO_WORKER) return { kind: 'failed', code, message, again }
    }
  }
}
