/** A database that sleeps gets time to wake up on top of the time of a read, and its caller waits that long. Every other system does not. */
import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import type { ToolCall, ToolOutcome } from '../../contracts/index.ts'
import type { PreparedRead } from '../release.ts'
import { READ_WITHIN_MS, Systems } from '../systems.ts'

beforeEach(() => void jest.useFakeTimers())
afterEach(() => void jest.useRealTimers())

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

/** A read of a system of this kind that answers after so long. */
async function asked(kind: string, afterMs: number, agentId: string | null) {
  const calls: ToolCall[] = []
  const read = (call: ToolCall) => {
    calls.push(call)
    return new Promise<ToolOutcome>((resolve) => setTimeout(() => resolve({ kind: 'done', output: 'awake', at: '2027-03-01T08:00:00.000Z', version: null, more: false, notes: [], used: { statedBytes: 10, readBytes: 5, ms: 7 } }), afterMs))
  }
  const parts = {
    clock: { now: () => new Date() },
    connectors: { of: async () => ({ kind, read, write: read }) },
    content: { check: async ({ value }: { value: unknown }) => ({ verdict: 'pass', value }) },
    facts: { isForTests: async () => true },
    log: { warn() {} },
  } as unknown as ConstructorParameters<typeof Systems>[0]
  const tool = { kind: 'read', id: 'orders', connection: { name: 'shop', kind, access: 'service' }, operation: {}, input: { type: 'object', properties: {} }, output: { type: 'string' }, own: null, inTries: null, use: null } as unknown as PreparedRead
  const asking = { scope: { areaId: 'sales', caseId: 'case-1', runId: 'run-1', releaseDigest: 'a'.repeat(64) }, requestKey: 'read/1', agentId, accounts: new Map([['shop', 'shop']]), onlyForTests: false, signal: new AbortController().signal, note: async () => {}, sends: async () => {}, tellsPlace: async () => {} }
  let outcome: unknown
  void new Systems(parts).read(asking, tool, {}, null).then((seen) => (outcome = seen))
  await settle()
  jest.advanceTimersByTime(afterMs)
  await settle()
  return { outcome, call: calls[0]! }
}

test('one that answers a minute after the time of a read is over', async () => {
  const late = READ_WITHIN_MS + 60_000
  const { outcome, call } = await asked('sql', late, 'clerk')
  expect(outcome).toMatchObject({ kind: 'done', output: 'awake', used: { statedBytes: 10, readBytes: 5, ms: 7 } })
  expect(call).toMatchObject({ timeoutMs: READ_WITHIN_MS, wakeMs: 60_000, from: { runId: 'run-1', requestKey: 'read/1', agentId: 'clerk' } })
  const other = await asked('http', late, null)
  expect(other.outcome).toMatchObject({ kind: 'not_known', code: 'timeout' })
  expect(other.call.wakeMs).toBeUndefined()
  expect(other.call.from).toEqual({ runId: 'run-1', requestKey: 'read/1', release: 'a'.repeat(64) })
})

test('nobody waits for ever for one that does not wake up', async () => {
  expect((await asked('sql', READ_WITHIN_MS + 66_000, 'clerk')).outcome).toMatchObject({ kind: 'not_known', code: 'timeout' })
})
