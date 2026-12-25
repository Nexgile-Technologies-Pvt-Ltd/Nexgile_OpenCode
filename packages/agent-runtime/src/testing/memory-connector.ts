import type { Clock, FoundWrite, JsonObject, ToolCall, ToolConnector, ToolOutcome } from '../contracts/index.ts'
import type { ConnectorRig, MakeConnector, SystemFault } from './connector-tests.ts'
import { ManualClock } from './manual-clock.ts'

/** A made-up business system: records with an id. It lives in memory and can do everything wrong that a real one does. */
export class MemorySystem {
  readonly records = new Map<string, JsonObject>()
  /** How many calls have reached it. */
  calls = 0
  fault: SystemFault = 'none'
  private readonly answers = new Map<string, ToolOutcome>()
  /** The numbers of the attempts, by the id of the record that each one made. */
  readonly madeBy = new Map<string, string>()

  add(record: JsonObject & { id: string }): this {
    this.records.set(record.id, record)
    return this
  }

  /** What it does with a write. A key that it has seen gives the first answer. */
  create(record: JsonObject, key: string | null, answer: (record: JsonObject) => ToolOutcome): ToolOutcome {
    const before = key === null ? undefined : this.answers.get(key)
    if (before) return before
    const { id } = record
    if (typeof id !== 'string' || id === '') return { kind: 'refused', code: 'bad_id', message: 'A record needs an id.' }
    if (this.records.has(id)) return { kind: 'refused', code: 'exists', message: 'There is a record with this id.' }
    this.records.set(id, record)
    const outcome = answer(record)
    if (key !== null) this.answers.set(key, outcome)
    return outcome
  }
}

/** The way to a `MemorySystem`. Operations: `{ find: 'id' }` reads the record that `input.id` names, `{ create: true }` adds `input`. */
export class MemoryConnector implements ToolConnector {
  readonly kind = 'memory'
  /** Every call that it was asked to make, for a look at what the gateway handed on. */
  readonly asked: Array<{ way: 'read' | 'write'; call: ToolCall }> = []

  constructor(
    readonly system: MemorySystem = new MemorySystem(),
    private readonly clock: Clock = new ManualClock(),
  ) {}

  read(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
    if (call.operation.find !== 'id') return Promise.reject(new TypeError('memory: this is no operation to read'))
    return this.reach('read', call, signal, () => {
      const { id } = call.input
      const record = typeof id === 'string' ? this.system.records.get(id) : undefined
      return record ? this.done(record, call) : { kind: 'refused', code: 'not_there', message: 'There is no such record.' }
    })
  }

  write(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
    if (call.operation.create !== true) return Promise.reject(new TypeError('memory: this is no operation to write'))
    return this.reach('write', call, signal, () => this.system.create(structuredClone(call.input), call.key, record => {
      if (call.attemptId !== null) this.system.madeBy.set(String(record.id), call.attemptId)
      return this.done(record, call)
    }))
  }

  async findWrite(call: ToolCall, signal?: AbortSignal): Promise<FoundWrite | null> {
    const made = () => [...this.system.records.values()].filter(({ id }) => this.system.madeBy.get(String(id)) === call.attemptId)
    const outcome = await this.reach('read', call, signal, () => (made().length > 0 ? this.done(made()[0]!, call) : { kind: 'refused', code: 'not_there', message: 'There is no such record.' }))
    if (outcome.kind === 'done') return { kind: 'found', times: made().length, output: outcome.output, notes: outcome.notes }
    return outcome.kind === 'refused' ? { kind: 'not_found' } : { kind: 'not_known', code: outcome.code, message: outcome.message }
  }

  private done(record: JsonObject, { outputSchema }: ToolCall): ToolOutcome {
    const named = outputSchema?.properties
    const fields = named && typeof named === 'object' ? Object.keys(named) : Object.keys(record)
    return { kind: 'done', output: structuredClone(Object.fromEntries(fields.filter(field => Object.hasOwn(record, field)).map(field => [field, record[field]!]))), at: this.clock.now().toISOString(), version: null, more: false, notes: [] }
  }

  private async reach(way: 'read' | 'write', call: ToolCall, signal: AbortSignal | undefined, work: () => ToolOutcome): Promise<ToolOutcome> {
    this.asked.push({ way, call: structuredClone(call) })
    if (signal?.aborted) return { kind: way === 'read' ? 'not_known' : 'not_sent', code: 'canceled', message: 'It was canceled before the call.' }
    if (this.system.fault === 'not_reachable') return { kind: 'not_sent', code: 'no_connection', message: 'The system cannot be reached.' }
    this.system.calls++
    const outcome = work()
    if (this.system.fault === 'lost_answer') return { kind: 'not_known', code: 'connection_closed', message: 'The connection was closed before an answer came.' }
    if (this.system.fault === 'server_error') return { kind: 'not_known', code: 'server_error', message: 'The system answered with a failure of its own.' }
    if (this.system.fault === 'slow') {
      const end = await patience(call.timeoutMs, signal)
      if (end === 'canceled') return { kind: 'not_known', code: 'canceled', message: 'It was canceled after the call.' }
      return { kind: 'not_known', code: 'timeout', message: `No answer within ${call.timeoutMs} ms.` }
    }
    return outcome
  }
}

const patience = (ms: number, signal?: AbortSignal): Promise<'timeout' | 'canceled'> =>
  new Promise(resolve => {
    const timer = setTimeout(() => resolve('timeout'), ms)
    signal?.addEventListener('abort', () => (clearTimeout(timer), resolve('canceled')), { once: true })
  })

/** Puts a memory connector, or one that is broken on purpose, under the tests of the connectors. */
export const memoryConnectorRig =
  (MadeUp: typeof MemoryConnector = MemoryConnector): MakeConnector =>
  async () => {
    const system = new MemorySystem().add({ id: 'r-1', name: 'Ada ✓ 你好', internal: 'not for a model' })
    const connector = new MadeUp(system)
    const call = (operation: JsonObject, input: JsonObject, outputSchema: JsonObject): ToolCall => ({ areaId: 'finance', connection: 'made-up', operation, input, outputSchema, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000 })
    const rig: ConnectorRig = {
      connector,
      read: id => call({ find: 'id' }, { id }, { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } }),
      write: id => ({ ...call({ create: true }, { id, name: 'new' }, { type: 'object', properties: { id: { type: 'string' } } }), attemptId: `attempt-${id}` }),
      knowsKeys: true,
      foreignOperation: { select: 'everything' },
      records: async () => [...system.records.keys()],
      calls: async () => system.calls,
      async fault(kind) {
        system.fault = kind
      },
      secret: null,
      async close() {},
    }
    return rig
  }
