import { expect } from 'bun:test'
import type { ActionGateway, ActionRequest, ActionResult, JsonObject } from '../contracts/index.ts'
import { type Case, rejection, runCases, until } from './cases.ts'

/** What the business system does with the next booking. `held`: it books it, and its answer waits for `release`. */
export type NextAnswer = 'refused' | 'not_sent' | 'not_known' | 'held'

/**
 * A gateway in front of a system that books refunds, and what a test needs beside it. The rules of the package: the key of a refund is its
 * `number`; from 500.00 on a person has to approve it; one day takes 1000.00 at most.
 */
export interface GatewayRig {
  /** After `restart` it is another one. */
  readonly gateway: ActionGateway
  /** A request to book a refund. The request key is `book/<number>`. */
  book(number: string, amount?: string): ActionRequest
  /** A request to read an invoice. */
  read(number: string): ActionRequest
  /** A tool that the agent's file does not name. */
  notNamed(): ActionRequest
  /** A booking that no policy allows. */
  notAllowed(): ActionRequest
  system: {
    next(answer: NextAnswer): void
    release(): void
    /** The numbers of the refunds that it has booked, in their order. */
    booked(): Promise<string[]>
    /** How many calls to book something have reached it, whatever became of them. */
    calls(): Promise<number>
  }
  /** A person answers an approval. */
  decide(approvalId: string, answer: 'yes' | 'no'): Promise<void>
  /** A person stops the area, or takes the stop away. */
  stop(isStopped: boolean): Promise<void>
  /** The database of the ledger does not answer, or does again. */
  breakLedger(isBroken: boolean): void
  /** Another gateway on what the first one has kept. */
  restart(): Promise<void>
  close(): Promise<void>
}
export type MakeGateway = () => Promise<GatewayRig>

const scene = async (make: MakeGateway, play: (rig: GatewayRig) => Promise<void>): Promise<void> => {
  const rig = await make()
  try {
    await play(rig)
  } finally {
    await rig.close()
  }
}

const codeOf = (result: ActionResult): string => ('code' in result ? `${result.kind} ${result.code}` : result.kind)

/** The approval that a request waits for. */
async function waiting(rig: GatewayRig, request: ActionRequest): Promise<string> {
  const result = await rig.gateway.act(request)
  if (result.kind !== 'waiting') throw new Error(`It should wait for an approval: ${JSON.stringify(result)}`)
  return result.approvalId
}

/** What every gateway has to do. */
export const gatewayCases: ReadonlyArray<Case<MakeGateway>> = [
  {
    name: 'an allowed action happens, and its result has a receipt',
    run: make =>
      scene(make, async rig => {
        const result = await rig.gateway.act(rig.book('R-1'))
        expect(result.kind).toBe('done')
        expect(result.kind === 'done' && result.receipt).toBeTruthy()
        expect(await rig.system.booked()).toEqual(['R-1'])
      }),
  },
  {
    name: 'the same request again gives the first result and does nothing, also after a restart and from another run',
    run: make =>
      scene(make, async rig => {
        const first = await rig.gateway.act(rig.book('R-1'))
        expect(await rig.gateway.act(rig.book('R-1'))).toEqual(first)
        await rig.restart()
        expect(await rig.gateway.act(rig.book('R-1'))).toEqual(first)
        expect(await rig.gateway.act({ ...rig.book('R-1'), requestKey: 'another/1' })).toEqual(first)
        expect(await rig.system.calls()).toBe(1)
      }),
  },
  {
    name: 'the same key with another input is refused',
    run: make =>
      scene(make, async rig => {
        await rig.gateway.act(rig.book('R-1', '100.00'))
        expect(codeOf(await rig.gateway.act(rig.book('R-1', '101.00')))).toBe('refused key_reused')
        expect(await rig.system.booked()).toEqual(['R-1'])
      }),
  },
  {
    name: 'the same request ten times at the same moment happens once, and nobody gets another result',
    run: make =>
      scene(make, async rig => {
        const results = await Promise.all(Array.from({ length: 10 }, () => rig.gateway.act(rig.book('R-1'))))
        expect(await rig.system.booked()).toEqual(['R-1'])
        for (const result of results) expect(result).toEqual(results[0]!)
        expect(results[0]!.kind).toBe('done')
      }),
  },
  {
    name: 'a tool that the file of the agent does not name is refused',
    run: make =>
      scene(make, async rig => {
        expect(codeOf(await rig.gateway.act(rig.notNamed()))).toBe('refused not_named')
        // An action is no read, and the other way round
        const { tool } = rig.book('R-1')
        expect(codeOf(await rig.gateway.act({ ...rig.book('R-1'), tool: { ...tool, kind: 'read' } }))).toBe('refused not_named')
        expect(await rig.system.calls()).toBe(0)
      }),
  },
  {
    name: 'an input that does not fit is refused: a field that is missing, one too many, another type',
    run: make =>
      scene(make, async rig => {
        const request = rig.book('R-1')
        const wrong: JsonObject[] = [{}, { number: 'R-1' }, { ...request.input, extra: true }, { ...request.input, number: 7 }, { ...request.input, number: '' }]
        for (const input of wrong) expect(codeOf(await rig.gateway.act({ ...request, input }))).toBe('refused bad_input')
        expect(await rig.system.calls()).toBe(0)
      }),
  },
  {
    name: 'what no policy allows is refused, and nothing happens',
    run: make =>
      scene(make, async rig => {
        expect(codeOf(await rig.gateway.act(rig.notAllowed()))).toBe('refused not_allowed')
        expect(await rig.system.calls()).toBe(0)
      }),
  },
  {
    name: 'while a stop covers it nothing begins, not even a read, and it goes on when the stop is taken away',
    run: make =>
      scene(make, async rig => {
        await rig.stop(true)
        expect(codeOf(await rig.gateway.act(rig.book('R-1')))).toBe('refused stopped')
        expect(codeOf(await rig.gateway.act(rig.read('R-1')))).toBe('refused stopped')
        expect(await rig.system.calls()).toBe(0)
        await rig.stop(false)
        expect((await rig.gateway.act(rig.book('R-1'))).kind).toBe('done')
      }),
  },
  {
    name: 'an action that needs a person waits; asked again it is the same approval; after the yes it happens once',
    run: make =>
      scene(make, async rig => {
        const request = rig.book('R-1', '500.00')
        const approvalId = await waiting(rig, request)
        expect(await waiting(rig, request)).toBe(approvalId)
        expect(await rig.gateway.act({ ...request, approvalId })).toEqual({ kind: 'waiting', approvalId })
        await rig.restart()
        expect(await waiting(rig, request)).toBe(approvalId)
        expect(await rig.system.calls()).toBe(0)
        await rig.decide(approvalId, 'yes')
        const first = await rig.gateway.act({ ...request, approvalId })
        expect(first.kind).toBe('done')
        expect(await rig.gateway.act({ ...request, approvalId })).toEqual(first)
        expect(await rig.system.booked()).toEqual(['R-1'])
      }),
  },
  {
    name: 'after a no it is refused, and nothing happens',
    run: make =>
      scene(make, async rig => {
        const request = rig.book('R-1', '500.00')
        const approvalId = await waiting(rig, request)
        await rig.decide(approvalId, 'no')
        expect(codeOf(await rig.gateway.act({ ...request, approvalId }))).toBe('refused approval_refused')
        expect(await rig.system.calls()).toBe(0)
      }),
  },
  {
    name: 'a no counts however often it is asked for; once a person let the step go again, people are asked anew, and once',
    run: make =>
      scene(make, async rig => {
        const request = rig.book('R-1', '500.00')
        const first = await waiting(rig, request)
        await rig.decide(first, 'no')
        expect(codeOf(await rig.gateway.act(request))).toBe('refused approval_refused')
        const again = { ...request, retries: 1 }
        const second = await waiting(rig, again)
        expect(second).not.toBe(first)
        await rig.restart()
        expect(await waiting(rig, again)).toBe(second)
        await rig.decide(second, 'no')
        expect(codeOf(await rig.gateway.act(again))).toBe('refused approval_refused')
        expect(codeOf(await rig.gateway.act({ ...again, approvalId: second }))).toBe('refused approval_refused')
        const third = await waiting(rig, { ...request, retries: 2 })
        await rig.decide(third, 'yes')
        // a yes counts, also when the step went again since
        expect(await waiting(rig, { ...request, retries: 3 })).toBe(third)
        expect((await rig.gateway.act({ ...request, retries: 3, approvalId: third })).kind).toBe('done')
        expect(await rig.system.booked()).toEqual(['R-1'])
      }),
  },
  {
    name: 'an approval is for one request: with another input, for another refund or made up it does not help',
    run: make =>
      scene(make, async rig => {
        const request = rig.book('R-1', '500.00')
        const approvalId = await waiting(rig, request)
        await rig.decide(approvalId, 'yes')
        for (const other of [
          { ...rig.book('R-1', '900.00'), approvalId },
          { ...rig.book('R-2', '500.00'), approvalId },
          { ...rig.book('R-3', '500.00'), approvalId: 'nobody-gave-it' },
        ])
          expect(codeOf(await rig.gateway.act(other))).toMatch(/^(refused approval_refused|waiting)$/)
        expect(await rig.system.calls()).toBe(0)
        expect((await rig.gateway.act({ ...request, approvalId })).kind).toBe('done')
      }),
  },
  {
    name: 'a limit that does not leave the amount refuses it; a refund that failed does not count',
    run: make =>
      scene(make, async rig => {
        rig.system.next('not_sent')
        expect((await rig.gateway.act(rig.book('R-0', '400.00'))).kind).toBe('failed')
        for (const number of ['R-1', 'R-2']) expect((await rig.gateway.act(rig.book(number, '400.00'))).kind).toBe('done')
        expect(codeOf(await rig.gateway.act(rig.book('R-3', '200.01')))).toBe('refused over_limit')
        expect((await rig.gateway.act(rig.book('R-4', '200.00'))).kind).toBe('done')
        expect(await rig.system.booked()).toEqual(['R-1', 'R-2', 'R-4'])
      }),
  },
  {
    name: 'when the system says no, or was not reached, nothing happened and it can be asked again',
    run: make =>
      scene(make, async rig => {
        rig.system.next('refused')
        expect((await rig.gateway.act(rig.book('R-1'))).kind).toBe('refused')
        rig.system.next('not_sent')
        expect((await rig.gateway.act(rig.book('R-1'))).kind).toBe('failed')
        expect(await rig.system.booked()).toEqual([])
        expect((await rig.gateway.act(rig.book('R-1'))).kind).toBe('done')
        expect(await rig.system.booked()).toEqual(['R-1'])
      }),
  },
  {
    name: 'without a clear answer it is unknown, stays so, and is never sent again',
    run: make =>
      scene(make, async rig => {
        rig.system.next('not_known')
        const first = await rig.gateway.act(rig.book('R-1'))
        expect(first).toEqual({ kind: 'unknown', attemptId: expect.any(String) as string })
        expect(await rig.gateway.act(rig.book('R-1'))).toEqual(first)
        await rig.restart()
        expect(await rig.gateway.act(rig.book('R-1'))).toEqual(first)
        expect(await rig.system.calls()).toBe(1)
      }),
  },
  {
    name: 'a read is read again each time, each with a receipt of its own, and books nothing',
    run: make =>
      scene(make, async rig => {
        const [first, second] = [await rig.gateway.act(rig.read('R-1')), await rig.gateway.act(rig.read('R-1'))]
        if (first.kind !== 'done' || second.kind !== 'done') throw new Error(`Both should be done: ${JSON.stringify([first, second])}`)
        expect(second.output).toEqual(first.output)
        expect(second.receipt).not.toBe(first.receipt)
        expect(await rig.system.calls()).toBe(0)
      }),
  },
  {
    name: 'when the ledger does not answer, no action happens',
    run: make =>
      scene(make, async rig => {
        rig.breakLedger(true)
        expect(codeOf(await rig.gateway.act(rig.book('R-1')))).toBe('refused unavailable')
        expect(await rig.system.calls()).toBe(0)
        rig.breakLedger(false)
        expect((await rig.gateway.act(rig.book('R-1'))).kind).toBe('done')
      }),
  },
  {
    name: 'a cancel before the call: it rejects with the reason, and nothing happens',
    run: make =>
      scene(make, async rig => {
        const reason = new Error('the run is over')
        expect(await rejection(rig.gateway.act(rig.book('R-1'), AbortSignal.abort(reason)))).toBe(reason)
        expect(await rig.system.calls()).toBe(0)
        expect((await rig.gateway.act(rig.book('R-1'))).kind).toBe('done')
      }),
  },
  {
    name: 'a cancel after the call: the call is not cut off, its result is kept, and then it rejects',
    run: make =>
      scene(make, async rig => {
        const controller = new AbortController()
        const reason = new Error('the run is over')
        rig.system.next('held')
        let isOver = false
        const act = rejection(rig.gateway.act(rig.book('R-1'), controller.signal)).finally(() => (isOver = true))
        await until('the call has reached the system', async () => (await rig.system.calls()) === 1)
        controller.abort(reason)
        // Whoever gives up at the cancel does it now
        for (let at = 0; at < 10; at++) await new Promise(resolve => setImmediate(resolve))
        expect(isOver).toBe(false)
        rig.system.release()
        expect(await act).toBe(reason)
        expect((await rig.gateway.act(rig.book('R-1'))).kind).toBe('done')
        expect(await rig.system.calls()).toBe(1)
      }),
  },
  {
    name: 'a request that is none is a mistake of the code and rejects',
    run: make =>
      scene(make, async rig => {
        await rejection(rig.gateway.act({ ...rig.book('R-1'), input: { number: 'R-1', amount: Number.NaN } }))
        expect(await rig.system.calls()).toBe(0)
      }),
  },
]

/** Registers the tests of every gateway. Call it in a `describe`. */
export const gatewayTests = (make: MakeGateway): void => runCases(gatewayCases, make)
