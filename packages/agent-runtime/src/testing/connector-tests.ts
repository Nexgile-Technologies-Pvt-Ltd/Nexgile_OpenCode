import { expect } from 'bun:test'
import type { Json, ToolCall, ToolConnector, ToolOutcome } from '../contracts/index.ts'
import { type Case, rejection, runCases, until } from './cases.ts'

/**
 * What goes wrong in the system, until it is set back to `none`.
 *
 * - `not_reachable`: no connection comes about
 * - `lost_answer`: it does what it was asked, and the connection breaks before the answer
 * - `server_error`: it does what it was asked, and answers with a failure of its own, such as a 500
 * - `slow`: it does what it was asked, and does not answer as long as this holds
 */
export type SystemFault = 'none' | 'not_reachable' | 'lost_answer' | 'server_error' | 'slow'

/**
 * A connector to a system that holds one record: the id `r-1`, the name `Ada ✓ 你好` and the field `internal`, which the output schema of the
 * read does not name.
 */
export interface ConnectorRig {
  readonly connector: ToolConnector
  /** Reads a record by its id. The schema of its output names `id` and `name`. */
  read(id: string): ToolCall
  /** Takes the record out of an output, for a connector that gives a list of rows or the like. Left out: the output is the record. */
  recordOf?(output: Json): Json
  /** Adds a record with this id, which its output names. The system refuses an id that is there. Null for a connector that only reads. */
  write: ((id: string) => ToolCall) | null
  /** The system takes `ToolCall.key`, and answers a second call with the same key as the first time. */
  readonly knowsKeys: boolean
  /** `findWrite` only gives an answer that came late: the system keeps no number of an attempt. Then a test of the connector itself is for it. */
  findsAnswersOnly?: boolean
  /** An operation that belongs to another kind of connector. */
  readonly foreignOperation: ToolCall['operation']
  /** The ids of the records that the system holds, without going through the connector. */
  records(): Promise<string[]>
  /** How many calls have reached the system. */
  calls(): Promise<number>
  fault(kind: SystemFault): Promise<void>
  /** The secret that the connector signs in with; null when it needs none. */
  readonly secret: string | null
  close(): Promise<void>
}
export type MakeConnector = () => Promise<ConnectorRig>

/** Short enough for a test, long enough for a call on a busy machine. */
const SHORT_MS = 300

async function scene(make: MakeConnector, play: (rig: ConnectorRig, ask: { read(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome>; write(call: ToolCall, signal?: AbortSignal): Promise<ToolOutcome> }) => Promise<void>): Promise<void> {
  const rig = await make()
  /** Every outcome of every case is looked at for the secret. */
  const clean = (outcome: ToolOutcome): ToolOutcome => {
    if (rig.secret !== null) expect(JSON.stringify(outcome)).not.toContain(rig.secret)
    return outcome
  }
  try {
    await play(rig, { read: async (call, signal) => clean(await rig.connector.read(call, signal)), write: async (call, signal) => clean(await rig.connector.write(call, signal)) })
  } finally {
    await rig.fault('none')
    await rig.close()
  }
}

const recordOf = (rig: ConnectorRig, outcome: ToolOutcome): Json => (outcome.kind === 'done' ? (rig.recordOf?.(outcome.output) ?? outcome.output) : null)

/** The system found nothing: it said so, or it gave an answer without the record. */
const foundNothing = (outcome: ToolOutcome): boolean => outcome.kind === 'refused' || (outcome.kind === 'done' && !JSON.stringify(outcome.output).includes('Ada'))

const codeOf = (outcome: ToolOutcome): string => ('code' in outcome ? `${outcome.kind} ${outcome.code}` : outcome.kind)

/** What every connector has to do. The cases about writing pass by themselves for one that only reads. */
export const connectorCases: ReadonlyArray<Case<MakeConnector>> = [
  {
    name: 'a read gives the record, when it was read, and only the fields that the schema names',
    run: make =>
      scene(make, async (rig, { read }) => {
        const outcome = await read(rig.read('r-1'))
        if (outcome.kind !== 'done') throw new Error(`It should be done: ${JSON.stringify(outcome)}`)
        expect(recordOf(rig, outcome)).toEqual({ id: 'r-1', name: 'Ada ✓ 你好' })
        expect(JSON.stringify(outcome)).not.toContain('internal')
        expect(new Date(outcome.at).toISOString()).toBe(outcome.at)
        expect(outcome.more).toBe(false)
        expect(Array.isArray(outcome.notes)).toBe(true)
      }),
  },
  {
    name: 'a read changes nothing, also a second time',
    run: make =>
      scene(make, async (rig, { read }) => {
        const [first, second] = [await read(rig.read('r-1')), await read(rig.read('r-1'))]
        expect(second).toMatchObject({ kind: 'done', output: first.kind === 'done' ? first.output : null })
        expect(await rig.records()).toEqual(['r-1'])
      }),
  },
  {
    name: 'an id is only ever an id: one with signs of a path, a query or a command finds nothing else',
    run: make =>
      scene(make, async (rig, { read }) => {
        for (const id of ['../r-1', 'x/../r-1', 'r-1?x=1', 'r-1#', 'r-1/', '%72-1', "x' or '1'='1", 'r-1;', 'r-*', 'r-1\0', 'r-1\r\nx: y', ' r-1', 'ｒ-1', 'x'.repeat(5000)]) expect({ id, foundNothing: foundNothing(await read(rig.read(id))) }).toEqual({ id, foundNothing: true })
        expect(await rig.records()).toEqual(['r-1'])
      }),
  },
  {
    name: 'an empty id is refused, and does not list everything',
    run: make =>
      scene(make, async (rig, { read }) => {
        expect((await read(rig.read(''))).kind).toBe('refused')
      }),
  },
  {
    name: 'a record that is not there is no failure of the way: the system said so',
    run: make =>
      scene(make, async (rig, { read }) => {
        expect(foundNothing(await read(rig.read('r-9')))).toBe(true)
      }),
  },
  {
    name: 'an operation of another kind of connector rejects',
    run: make =>
      scene(make, async rig => {
        await rejection(rig.connector.read({ ...rig.read('r-1'), operation: rig.foreignOperation }))
        if (rig.write) await rejection(rig.connector.write({ ...rig.write('r-2'), operation: rig.foreignOperation }))
        expect(await rig.calls()).toBe(0)
      }),
  },
  {
    name: 'when the system cannot be reached, nothing was sent',
    run: make =>
      scene(make, async (rig, { read, write }) => {
        await rig.fault('not_reachable')
        expect((await read(rig.read('r-1'))).kind).toBe('not_sent')
        if (rig.write) expect((await write(rig.write('r-2'))).kind).toBe('not_sent')
        await rig.fault('none')
        expect(await rig.records()).toEqual(['r-1'])
      }),
  },
  {
    name: 'a read without an answer is not known, and works again afterwards',
    run: make =>
      scene(make, async (rig, { read }) => {
        await rig.fault('lost_answer')
        expect((await read(rig.read('r-1'))).kind).toBe('not_known')
        await rig.fault('none')
        expect((await read(rig.read('r-1'))).kind).toBe('done')
      }),
  },
  {
    name: 'a read that takes too long ends in time as not known',
    run: make =>
      scene(make, async (rig, { read }) => {
        await rig.fault('slow')
        const begin = Date.now()
        expect((await read({ ...rig.read('r-1'), timeoutMs: SHORT_MS })).kind).toBe('not_known')
        // The rest is room for a busy machine
        expect(Date.now() - begin).toBeLessThan(SHORT_MS + 2000)
      }),
  },
  {
    name: 'a read that is canceled ends as not known with the code canceled, before the call and in the middle',
    run: make =>
      scene(make, async (rig, { read }) => {
        expect(codeOf(await read(rig.read('r-1'), AbortSignal.abort()))).toBe('not_known canceled')
        expect(await rig.calls()).toBe(0)
        await rig.fault('slow')
        const controller = new AbortController()
        const outcome = read(rig.read('r-1'), controller.signal)
        await until('the call has reached the system', async () => (await rig.calls()) === 1)
        controller.abort()
        expect(codeOf(await outcome)).toBe('not_known canceled')
      }),
  },
  {
    name: 'a write happens once and says what came of it',
    run: make =>
      scene(make, async (rig, { write }) => {
        if (!rig.write) return
        expect(recordOf(rig, await write(rig.write('r-2')))).toMatchObject({ id: 'r-2' })
        expect(await rig.records()).toEqual(['r-1', 'r-2'])
        expect(await rig.calls()).toBe(1)
      }),
  },
  {
    name: 'a write that the system refuses has changed nothing',
    run: make =>
      scene(make, async (rig, { write }) => {
        if (!rig.write) return
        expect((await write(rig.write('r-1'))).kind).toBe('refused')
        expect(await rig.records()).toEqual(['r-1'])
      }),
  },
  {
    name: 'a write whose answer is lost, late or a failure of the server is not known, and is never sent a second time',
    run: make =>
      scene(make, async (rig, { write }) => {
        if (!rig.write) return
        for (const [at, fault] of (['lost_answer', 'server_error', 'slow'] as const).entries()) {
          await rig.fault(fault)
          const outcome = await write({ ...rig.write(`r-${at + 2}`), timeoutMs: SHORT_MS })
          expect({ fault, kind: outcome.kind }).toEqual({ fault, kind: 'not_known' })
          expect({ fault, calls: await rig.calls() }).toEqual({ fault, calls: at + 1 })
        }
        await rig.fault('none')
        // It happened each time, and only the ledger can find that out. A late one can come after the next
        expect([...(await rig.records())].sort()).toEqual(['r-1', 'r-2', 'r-3', 'r-4'])
      }),
  },
  {
    name: 'a write that is canceled before the call was not sent; in the middle it is not known',
    run: make =>
      scene(make, async (rig, { write }) => {
        if (!rig.write) return
        expect(codeOf(await write(rig.write('r-2'), AbortSignal.abort()))).toBe('not_sent canceled')
        expect(await rig.calls()).toBe(0)
        await rig.fault('slow')
        const controller = new AbortController()
        const outcome = write(rig.write('r-3'), controller.signal)
        await until('the call has reached the system', async () => (await rig.calls()) === 1)
        controller.abort()
        expect(codeOf(await outcome)).toBe('not_known canceled')
      }),
  },
  {
    name: 'a second write with the same key answers as the first time, when the system knows keys',
    run: make =>
      scene(make, async (rig, { write }) => {
        if (!rig.write || !rig.knowsKeys) return
        const call = { ...rig.write('r-2'), key: 'key-1' }
        await rig.fault('lost_answer')
        expect((await write(call)).kind).toBe('not_known')
        await rig.fault('none')
        expect(recordOf(rig, await write(call))).toMatchObject({ id: 'r-2' })
        expect(await rig.records()).toEqual(['r-1', 'r-2'])
      }),
  },
  {
    name: 'what a write has done is found by the number of its attempt, also when its answer was lost, and nothing is found for another number',
    run: make =>
      scene(make, async (rig, { write }) => {
        const { connector } = rig
        if (!rig.write || !connector.findWrite || rig.findsAnswersOnly) return
        const find = async (call: ToolCall, signal?: AbortSignal) => {
          const found = await connector.findWrite!(call, signal)
          if (rig.secret !== null) expect(JSON.stringify(found)).not.toContain(rig.secret)
          return found
        }
        const call = { ...rig.write('r-2'), attemptId: 'attempt-1' }
        expect(await find(call)).toEqual({ kind: 'not_found' })
        await rig.fault('lost_answer')
        expect((await write(call)).kind).toBe('not_known')
        await rig.fault('none')
        for (let i = 0; i < 2; i++) {
          const found = await find(call)
          if (found?.kind !== 'found') throw new Error(`It should be found: ${JSON.stringify(found)}`)
          expect(found.times).toBe(1)
          expect(rig.recordOf?.(found.output) ?? found.output).toMatchObject({ id: 'r-2' })
        }
        expect(await find({ ...call, attemptId: 'attempt-2' })).toEqual({ kind: 'not_found' })
        expect(await rig.records()).toEqual(['r-1', 'r-2'])

        await rig.fault('not_reachable')
        expect((await find(call))?.kind).toBe('not_known')
        await rig.fault('slow')
        expect((await find({ ...call, timeoutMs: SHORT_MS }))?.kind).toBe('not_known')
        expect(await find(call, AbortSignal.abort())).toMatchObject({ kind: 'not_known', code: 'canceled' })
      }),
  },
]

/** Registers the tests of every connector. Call it in a `describe`. */
export const connectorTests = (make: MakeConnector): void => runCases(connectorCases, make)
