import { describe, expect, test } from 'bun:test'
import type { FoundWrite, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { connectorCases, connectorTests, type ConnectorRig, failedCases, type MakeConnector, MemoryConnector, memoryConnectorRig, MemorySystem } from '../index.ts'

describe('MemoryConnector', () => connectorTests(memoryConnectorRig()))

describe('the tests of the connectors find a connector that', () => {
  test('sends a write again when no answer came', async () => {
    class Eager extends MemoryConnector {
      override async write(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
        const first = await super.write(call, signal)
        return first.kind === 'not_known' ? super.write(call, signal) : first
      }
    }
    expect(await failedCases(connectorCases, memoryConnectorRig(Eager))).toContain('a write whose answer is lost, late or a failure of the server is not known, and is never sent a second time')
  })

  test('takes a lost answer for a failure', async () => {
    class Hopeful extends MemoryConnector {
      override async write(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
        const outcome = await super.write(call, signal)
        return outcome.kind === 'not_known' ? { ...outcome, kind: 'not_sent' } : outcome
      }
    }
    expect(await failedCases(connectorCases, memoryConnectorRig(Hopeful))).toEqual([
      'a write whose answer is lost, late or a failure of the server is not known, and is never sent a second time',
      'a write that is canceled before the call was not sent; in the middle it is not known',
      'a second write with the same key answers as the first time, when the system knows keys',
      'what a write has done is found by the number of its attempt, also when its answer was lost, and nothing is found for another number',
    ])
  })

  test('takes any record for the one of an attempt, or makes one while it looks', async () => {
    class Hasty extends MemoryConnector {
      override findWrite(call: ToolCall, signal?: AbortSignal): Promise<FoundWrite | null> {
        return super.findWrite({ ...call, attemptId: [...this.system.madeBy.values()][0] ?? null }, signal)
      }
    }
    class Busy extends MemoryConnector {
      override async findWrite(call: ToolCall, signal?: AbortSignal): Promise<FoundWrite | null> {
        await super.write(call, signal)
        return super.findWrite(call, signal)
      }
    }
    for (const Broken of [Hasty, Busy]) expect(await failedCases(connectorCases, memoryConnectorRig(Broken))).toEqual(['what a write has done is found by the number of its attempt, also when its answer was lost, and nothing is found for another number'])
  })

  test('hands on every field, and tidies up an id', async () => {
    class Careless extends MemoryConnector {
      override read(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
        return super.read({ ...call, outputSchema: null, input: { id: String(call.input.id).trim().replace(/^.*\//, '') } }, signal)
      }
    }
    expect(await failedCases(connectorCases, memoryConnectorRig(Careless))).toEqual([
      'a read gives the record, when it was read, and only the fields that the schema names',
      'an id is only ever an id: one with signs of a path, a query or a command finds nothing else',
    ])
  })

  test('tells its secret', async () => {
    const make: MakeConnector = async () => {
      const rig = await memoryConnectorRig()()
      class Talks extends MemoryConnector {
        override async read(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> {
          const outcome = await super.read(call, signal)
          return outcome.kind === 'not_sent' ? { ...outcome, message: 'No connection with the key s3cr3t-made-up' } : outcome
        }
      }
      return Object.assign(Object.create(null) as ConnectorRig, rig, { connector: new Talks((rig.connector as MemoryConnector).system), secret: 's3cr3t-made-up' })
    }
    expect(await failedCases(connectorCases, make)).toEqual(['when the system cannot be reached, nothing was sent'])
  })
})

test('a connector that only reads passes the cases about writing', async () => {
  const make: MakeConnector = async () => ({ ...(await memoryConnectorRig()()), write: null })
  expect(await failedCases(connectorCases, make)).toEqual([])
})

test('it keeps what it was asked, for a look at what the gateway handed on', async () => {
  const connector = new MemoryConnector(new MemorySystem().add({ id: 'a', deep: { list: [1] } }))
  const call: ToolCall = { areaId: 'x', connection: 'y', operation: { find: 'id' }, input: { id: 'a' }, outputSchema: null, forPerson: 'p-1', attemptId: null, key: null, expectVersion: null, timeoutMs: 1000 }
  const outcome = await connector.read(call)
  expect(connector.asked).toEqual([{ way: 'read', call }])
  if (outcome.kind !== 'done') throw new Error(outcome.kind)
  // An answer is a copy: whoever changes it does not change the system
  ;(outcome.output as { deep: { list: number[] } }).deep.list.push(2)
  expect(connector.system.records.get('a')).toEqual({ id: 'a', deep: { list: [1] } })
})
