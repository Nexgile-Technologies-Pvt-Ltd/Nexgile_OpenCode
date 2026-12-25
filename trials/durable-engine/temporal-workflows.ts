/** Runs in Temporal's sandbox: the same programs, over Temporal's own calls. */
import { condition, defineSignal, patched, proxyActivities, setHandler, workflowInfo } from '@temporalio/workflow'
import type { Ctx, Json, Program, StepLimits } from './contract'
import { programs } from './program'

declare const TRIAL_CODE: string

class TemporalContext implements Ctx {
  readonly runId = workflowInfo().workflowId
  #signals = new Map<string, { id: string; value: Json }[]>()
  #seen = new Set<string>()
  constructor() {
    setHandler(defineSignal<[string, string, Json]>('signal'), (name, id, value) => {
      if (this.#seen.has(id)) return
      this.#seen.add(id)
      this.#signals.set(name, [...(this.#signals.get(name) ?? []), { id, value }])
    })
  }
  now = async () => Date.now()
  changed = async (name: string) => patched(name)
  async step(key: string, name: string, input: Json, limits: Partial<StepLimits> = {}): Promise<Json> {
    const { runStep } = proxyActivities<{ runStep(call: { runId: string; key: string; name: string; input: Json }): Promise<Json> }>({
      activityId: key, startToCloseTimeout: limits.timeoutMs ?? 120_000, heartbeatTimeout: '3s',
      retry: { maximumAttempts: limits.attempts ?? 0, initialInterval: '200ms' },
    })
    return await runStep({ runId: this.runId, key, name, input })
  }
  async waitFor(name: string, options: { until?: number }): Promise<{ kind: 'signal'; value: Json } | { kind: 'deadline' }> {
    const has = () => (this.#signals.get(name)?.length ?? 0) > 0
    if (options.until === undefined) await condition(has)
    else if (!has()) await condition(has, Math.max(1, options.until - Date.now()))
    return has() ? { kind: 'signal', value: this.#signals.get(name)!.shift()!.value } : { kind: 'deadline' }
  }
  async all(branches: ReadonlyArray<() => Promise<Json>>, options: { atOnce: number }): Promise<Json[]> {
    const results: Json[] = new Array(branches.length)
    let next = 0
    const lane = async () => { while (next < branches.length) { const i = next++; results[i] = await branches[i]!() } }
    await Promise.all(Array.from({ length: Math.min(options.atOnce, branches.length) }, lane))
    return results
  }
}

export default async function anyProgram(input: Json): Promise<Json> {
  const program: Program | undefined = programs(TRIAL_CODE)[workflowInfo().workflowType]
  if (!program) throw new Error(`no program ${workflowInfo().workflowType}`)
  return await program(new TemporalContext(), input)
}
