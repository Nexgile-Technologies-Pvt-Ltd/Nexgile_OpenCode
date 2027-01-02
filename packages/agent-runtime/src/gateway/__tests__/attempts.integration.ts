/**
 * What becomes of a call: two requests at once, a process that stops on the way, an answer that is lost, a system that says
 * yes and does nothing. Two gateways on one database are two workers.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ActionRequest, ActionResult, FoundWrite, RunEvent, RunScope, StopQuestion, ToolCall, ToolConnector } from '../../contracts/index.ts'
import { sweepArea } from '../../ledger/index.ts'
import { SecretUnreadable } from '../../secrets/index.ts'
import { StoreError } from '../../store/index.ts'
import { rejection, until } from '../../testing/cases.ts'
import { Gateway } from '../index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, STOP, workflowOfRuns } from './world.ts'

let w: GatewayWorld
let scope: RunScope
beforeAll(async () => {
  w = await gatewayWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage(), whyBroken: (name: string) => new Error(`${name} does not answer`) })
  Object.assign(w.finance, { next: [], readsFail: null, words: {}, notes: [], notesOfWrites: null, hasMore: false, version: null, counts: true, findWrite: undefined, leavesNoTrace: undefined, onWrite: () => {} })
  w.broken.clear()
  w.people.clock.forward(24 * 3_600_000)
  w.restart()
  scope = await w.newRun()
  w.trace.length = 0
  w.finance.writes.length = 0
  w.finance.reads.length = 0
})

const act = (request: ActionRequest, signal?: AbortSignal): Promise<ActionResult> => w.gateway.act(request, signal)
const endsOf = async (request: ActionRequest): Promise<RunEvent[]> =>
  (await w.events(request.scope.runId)).filter((event) => event.type.startsWith('action.') && event.type !== 'action.asked' && 'requestKey' in event && event.requestKey === request.requestKey)
const askedOf = async (request: ActionRequest): Promise<number> => (await w.events(request.scope.runId)).filter((event) => event.type === 'action.asked' && event.requestKey === request.requestKey).length
/** What the counter of today holds. */
const used = async (): Promise<number> => Number(((await w.people.sql`select reserved + spent as used from limit_counters where area_id = 'finance' and limit_id like '%/book-refund/%' order by window_ends_at desc limit 1`) as Array<{ used: string }>)[0]!.used)

const MINUTE = 60_000
/** A timeout that nobody hears, and nobody can look. */
const silence = { kind: 'not_known', code: 'timeout', message: 'No answer.' } as const

describe('the same work at the same moment', () => {
  test('twenty times from two workers and ten runs: one call, one amount, one result for all', async () => {
    const second = new Gateway(w.parts)
    const scopes = await Promise.all(Array.from({ length: 10 }, () => w.newRun()))
    const requests = scopes.map((one) => book(one, { invoiceId: 'inv-twenty', amount: '60.00' }))
    const results = await Promise.all(requests.flatMap((request) => [w.gateway.act(request), second.act(request)]))
    expect(results[0]!.kind).toBe('done')
    for (const result of results) expect(result).toEqual(results[0]!)
    expect(w.finance.writes).toHaveLength(1)
    // each run tells what it asked and what it got, once
    for (const request of requests) {
      expect(await askedOf(request)).toBe(1)
      expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
    }
    // 940 are left: 940 pass, and a cent more does not
    expect(codeOf(await act(book(scope, { amount: '499.00' })))).toBe('done')
    expect(codeOf(await act(book(scope, { amount: '441.01' })))).toBe('refused over_limit')
    expect(codeOf(await act(book(scope, { amount: '441.00' })))).toBe('done')
  })

  test('ten times with an approval: one is asked, and after the yes it happens once', async () => {
    const request = book(scope, { amount: '600.00' })
    const second = new Gateway(w.parts)
    const waiting = await Promise.all(Array.from({ length: 10 }, (_, at) => (at % 2 ? w.gateway : second).act(request)))
    const ids = new Set(waiting.map((result) => (result.kind === 'waiting' ? result.approvalId : JSON.stringify(result))))
    expect(ids.size).toBe(1)
    const [approvalId] = [...ids] as [string]
    expect((await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'ben', answer: 'yes', reason: null })).kind).toBe('taken')
    const results = await Promise.all(Array.from({ length: 10 }, (_, at) => (at % 2 ? w.gateway : second).act({ ...request, approvalId })))
    for (const result of results) expect(result).toEqual(results[0]!)
    expect(results[0]!.kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
    expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
  })

  test('whoever waits for the call of another run can be canceled, and the call goes on', async () => {
    w.finance.next = ['held']
    const first = act(book(scope, { invoiceId: 'inv-wait' }))
    await until('the call is out', async () => w.finance.writes.length === 1)
    const stop = new AbortController()
    const reason = new Error('this run is over')
    const other = rejection(act(book(await w.newRun(), { invoiceId: 'inv-wait' }), stop.signal))
    await until('the other one waits', async () => w.trace.filter((name) => name === 'ledger.get').length > 1)
    stop.abort(reason)
    expect(await other).toBe(reason)
    w.finance.release()
    expect((await first).kind).toBe('done')
  })

  test('the first one fails: whoever waited does it, because it is still wanted', async () => {
    w.finance.next = ['refuses']
    w.finance.onWrite = () => new Promise((resolve) => setTimeout(resolve, 50))
    const first = book(scope, { invoiceId: 'inv-both' })
    const other = book(await w.newRun(), { invoiceId: 'inv-both' })
    const one = act(first)
    await until('the call is out', async () => w.finance.writes.length === 1)
    const results = await Promise.all([one, act(other)])
    expect(results.map(codeOf)).toEqual(['refused invoice_closed', 'done'])
    expect(w.finance.writes).toHaveLength(2)
  })
})

describe('what a connector says about an answer', () => {
  const LOCKED = 'A rule of the system changed the field "status".'

  test('reaches whoever asked, the record, and each one who asks for the same work, also after a restart', async () => {
    w.finance.notesOfWrites = [LOCKED]
    const request = book(scope, { invoiceId: 'inv-notes' })
    const first = await act(request)
    expect(first).toMatchObject({ kind: 'done', notes: [LOCKED] })
    expect(await endsOf(request)).toMatchObject([{ type: 'action.done', v: 7, notes: [LOCKED], documents: [], before: false }])
    w.finance.notesOfWrites = null
    w.restart()
    expect(await act(request)).toEqual(first)
    const other = book(await w.newRun(), { invoiceId: 'inv-notes' })
    expect(await act(other)).toEqual(first)
    expect(await endsOf(other)).toMatchObject([{ type: 'action.done', notes: [LOCKED] }])
    expect(w.finance.writes).toHaveLength(1)
  })

  test('can name a field with a sign that no database takes, and the action is done all the same', async () => {
    w.finance.notesOfWrites = ['The field "a\0b\ud83d" is left out.']
    const request = book(scope, { invoiceId: 'inv-signs' })
    const first = await act(request)
    expect(first).toMatchObject({ kind: 'done', notes: ['The field "a\ufffdb\ufffd" is left out.'] })
    w.restart()
    expect(await act(request)).toEqual(first)
    expect(w.finance.writes).toHaveLength(1)
  })

  test('comes from the look when the answer was lost, and else only from the answer', async () => {
    w.finance.notes = ['The data is a copy.']
    w.finance.next = ['loses_answer']
    expect(await act(book(scope, { invoiceId: 'inv-lost' }))).toMatchObject({ kind: 'done', notes: ['The data is a copy.'] })
    w.finance.notesOfWrites = []
    expect(await act(book(scope, { invoiceId: 'inv-heard' }))).not.toHaveProperty('notes')
  })

  test('comes with a read too, and a limit that cut it is told first. Nothing to say is nothing', async () => {
    const ask = (requestKey: string) => act({ ...book(scope), requestKey, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-r1' } })
    w.finance.invoices.set('inv-r1', { invoiceId: 'inv-r1', amount: '10.00' })
    expect(await ask('read/plain')).toMatchObject({ kind: 'done' })
    expect(await ask('read/plain-2')).not.toHaveProperty('notes')
    w.finance.notes = ['The data is a copy.', 'x'.repeat(1_500), ...Array.from({ length: 60 }, (_, i) => `note ${i}`)]
    w.finance.hasMore = true
    const result = await ask('read/noted')
    const { notes } = result as { notes: string[] }
    expect(notes.slice(0, 2)).toEqual(['There is more than this: a limit cut it.', 'The data is a copy.'])
    expect(notes[2]).toBe(`${'x'.repeat(1_000)}…`)
    expect(notes).toHaveLength(50)
    expect((await w.events(scope.runId)).filter((event) => event.type === 'action.done' && event.requestKey === 'read/noted')).toMatchObject([{ v: 7, notes }])
  })

  test('says of a read that needs the whole list that there is more: it is refused, and the part is neither given nor kept', async () => {
    const pkg = refundsPackage()
    Object.assign(pkg.reads['get-invoice']!, { call: { query: 'select 1', limit: 50 }, needs_all: true })
    w.package = pkg
    w.restart()
    w.finance.invoices.set('inv-r2', { invoiceId: 'inv-r2', amount: '20.00' })
    const ask = (requestKey: string) => act({ ...book(scope), requestKey, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-r2' } })
    // all of it is there
    expect(await ask('read/all')).toMatchObject({ kind: 'done', output: { amount: '20.00' } })
    w.finance.hasMore = true
    const refused = await ask('read/part')
    expect(refused).toMatchObject({ kind: 'refused', code: 'not_all', message: 'There are more than the 50 that the read "get-invoice" lets through, and it needs all of them, so nothing goes on with a part. Ask for less at once, or raise its "limit".' })
    expect(JSON.stringify(refused)).not.toContain('20.00')
    expect(JSON.stringify((await w.events(scope.runId)).filter((event) => 'requestKey' in event && event.requestKey === 'read/part'))).not.toContain('20.00')
    // the next time everything is there again
    w.finance.hasMore = false
    expect(await ask('read/again')).toMatchObject({ kind: 'done' })
  })

  test('stays with an attempt that nobody can prove, for the person who looks', async () => {
    Object.assign(w.finance, { next: ['says_yes'], notesOfWrites: [LOCKED] })
    const request = book(scope, { invoiceId: 'inv-unproven' })
    const result = await act(request)
    if (result.kind !== 'unknown') throw new Error(codeOf(result))
    const { attempt } = await w.parts.ledger.answer('finance', result.attemptId, { person: 'otto', saw: 'happened', where: 'the list of refunds', words: 'It is there.' })
    expect(attempt).toMatchObject({ state: 'done', notes: [LOCKED] })
  })
})

describe('a stop', () => {
  test('between the limit and the call: nothing leaves, the amount is free again, and it goes on afterwards', async () => {
    const request = book(scope, { amount: '600.00' })
    const waiting = await act(request)
    if (waiting.kind !== 'waiting') throw new Error(codeOf(waiting))
    await w.people.approvals.decide({ areaId: 'finance', approvalId: waiting.approvalId, person: 'ben', answer: 'yes', reason: null })
    request.approvalId = waiting.approvalId
    w.trace.length = 0
    w.stop = () => (w.trace.includes('ledger.claim') ? STOP : null)
    expect(codeOf(await act(request))).toBe('refused stopped')
    expect(w.trace).toContain('ledger.claim')
    expect(w.finance.writes).toHaveLength(0)
    expect(await w.attempts(scope)).toEqual([{ requestKey: request.requestKey, action: 'book-refund', state: 'failed' }])
    // it is told once, as the refusal that it was
    expect(await endsOf(request)).toMatchObject([{ type: 'action.refused', problem: { code: 'stopped', details: { by: 'otto' } } }])
    w.stop = () => null
    // the whole sum of the day is there for others: 1000 less 600 in the end
    expect((await act(request)).kind).toBe('done')
    expect(codeOf(await act(book(scope, { amount: '400.01' })))).toBe('refused over_limit')
    expect(codeOf(await act(book(scope, { amount: '400.00' })))).toBe('done')
  })

  test('after the action was done: whoever asks again gets the result, not a refusal', async () => {
    const request = book(scope)
    const first = await act(request)
    w.stop = () => STOP
    w.restart()
    expect(await act(request)).toEqual(first)
    // new work is stopped
    expect(codeOf(await act({ ...request, requestKey: 'work/again' }))).toBe('refused stopped')
  })

  test('a pause with an end: the answer says until when, on the clock of the area, and the record has a refusal unless whoever asks waits for this end', async () => {
    const until = '2026-12-06T05:00:00.000Z'
    const stop = { ...STOP, covers: 'connection' as const, id: 'finance', until, plan: 'night' }
    w.stop = () => stop
    const told = { kind: 'refused', code: 'stopped', pause: { covers: 'connection', id: 'finance', until } }
    // nobody waits for it, and a run that is over before this end, or exactly then
    for (const more of [{}, { waitsForPause: '2026-12-06T04:59:59.999Z' }, { waitsForPause: until }]) {
      const request = { ...book(scope), ...more }
      expect(await act(request)).toMatchObject({ ...told, message: expect.stringMatching(/^This is paused, as it was planned, until Sunday,? 6 December 2026 at 06:00 \(Europe\/Berlin\)\./) })
      expect(await endsOf(request)).toMatchObject([{ type: 'action.refused', problem: { code: 'stopped', details: { until } } }])
    }
    for (const waitsForPause of [null, '2026-12-06T05:00:00.001Z']) {
      const request = { ...book(scope), waitsForPause }
      expect(await act(request)).toMatchObject(told)
      expect([await endsOf(request), await askedOf(request)]).toEqual([[], 1])
      w.stop = () => null
      expect(codeOf(await act(request))).toBe('done')
      expect([(await endsOf(request)).map(({ type }) => type), await askedOf(request)]).toEqual([['action.done'], 1])
      w.stop = () => stop
    }
    // a person set it, and somebody takes away a stop without an end: nobody can wait for that
    w.stop = () => ({ ...stop, plan: null })
    expect(await act({ ...book(scope), waitsForPause: null })).toMatchObject({ message: expect.stringMatching(/^A person paused this until Sunday,? 6 December 2026 at 06:00/) })
    w.stop = () => ({ ...STOP, covers: 'connection', id: 'finance' })
    const request = { ...book(scope), waitsForPause: null }
    expect(await act(request)).toEqual({ kind: 'refused', code: 'stopped', message: 'A person stopped this. Do not try it another way.' })
    expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.refused'])
  })

  describe('while the answer to a call is missing', () => {
    /** Of a system that takes our key, so that the ledger may send it again. */
    const withKey = () => book(scope, { amount: '10.00', tool: { kind: 'action', id: 'personal-refund' }, forPerson: 'sam' })
    const lostThenStopped = (next: 'loses_call' | 'loses_answer') => {
      w.finance.next = [next]
      w.finance.onWrite = () => void (w.stop = () => STOP)
    }

    test('nothing is sent again: a look shows that nothing happened, and it goes on afterwards', async () => {
      const request = withKey()
      lostThenStopped('loses_call')
      expect(codeOf(await act(request))).toBe('refused stopped')
      expect(w.finance.writes).toHaveLength(1)
      expect(w.finance.reads.length).toBeGreaterThan(1)
      expect(await w.attempts(scope)).toMatchObject([{ state: 'failed' }])
      expect(await endsOf(request)).toMatchObject([{ type: 'action.failed', problem: { code: 'stopped', details: { by: 'stop', stopId: STOP.stopId } } }])
      w.stop = () => null
      w.finance.onWrite = () => {}
      expect(codeOf(await act(request))).toBe('done')
      expect(w.finance.writes).toHaveLength(2)
      expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.failed', 'action.done'])
    })

    test('of a run that is over nothing is sent again, whoever ended it', async () => {
      const request = withKey()
      w.finance.next = ['loses_call']
      w.finance.onWrite = async () => void (await w.people.sql`update runs set state = 'canceled', ended_at = now() where id = ${scope.runId}`)
      expect(codeOf(await act(request))).toBe('refused canceled')
      expect(w.finance.writes).toHaveLength(1)
      expect(await endsOf(request)).toMatchObject([{ type: 'action.failed', problem: { code: 'canceled' } }])
    })

    test('what happened is found by the look, and is no refusal', async () => {
      const request = withKey()
      lostThenStopped('loses_answer')
      expect(codeOf(await act(request))).toBe('done')
      expect(w.finance.writes).toHaveLength(1)
      expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
    })

    test('the sweep of another process does not send it either; when the stop is over in time, it is sent again', async () => {
      for (const request of [withKey(), withKey()]) {
        const closing = new AbortController()
        w.finance.next = ['loses_call']
        w.finance.onWrite = () => closing.abort(new Error('the program ends'))
        await rejection(w.restart({ closing: closing.signal }).act(request))
      }
      // the program ended with both calls out, and the stop came afterwards
      const asked: StopQuestion[] = []
      w.stop = (question) => (asked.push(question), question.runId === scope.runId ? STOP : null)
      w.finance.onWrite = () => {}
      const gateway = w.restart()
      const sweep = () => sweepArea(w.ledger, 'finance', (attempt) => gateway.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal, answerWithinMs: 30_000 })
      const calls = w.finance.writes.length
      // a late answer may take four seconds here: this is after the first pause and before that end
      w.people.clock.forward(1_500)
      await sweep()
      expect(w.finance.writes).toHaveLength(calls)
      expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['sent', 'sent'])
      // with everything that a stop can name
      expect(asked[0]).toEqual({ areaId: 'finance', runId: scope.runId, workflowId: workflowOfRuns(), agentId: 'refund-agent', toolId: 'personal-refund', connection: 'own-access' })
      w.stop = () => null
      w.people.clock.forward(1_700)
      await sweep()
      expect(w.finance.writes).toHaveLength(calls + 2)
      expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['done', 'done'])
    })
  })
})

describe('a system that books twice for one call', () => {
  const contradictions = async (): Promise<unknown[]> => ((await w.people.sql`select contradiction::text as said from action_attempts where run_id = ${scope.runId}`) as Array<{ said: string | null }>).map(({ said }) => said && (JSON.parse(said) as unknown))
  const counted = () => {
    const changed = refundsPackage()
    changed.actions['book-refund']!.check.times = '${output.howOften}'
    w.package = changed
    w.restart()
  }

  test('the check counts: it is done, a loud entry says it, and the limit holds both', async () => {
    counted()
    w.finance.next = ['twice']
    expect(await act(book(scope, { amount: '400.00' }))).toMatchObject({ kind: 'done' })
    expect(await contradictions()).toMatchObject([{ kind: 'more_than_once', times: 2, from: 'check' }])
    expect(await used()).toBe(800)
  })

  test('once is no entry', async () => {
    counted()
    expect(await act(book(scope, { amount: '400.00' }))).toMatchObject({ kind: 'done' })
    expect(await contradictions()).toEqual([null])
    expect(await used()).toBe(400)
  })

  test('a check that cannot count proves nothing: a person has to look', async () => {
    counted()
    w.finance.counts = false
    const request = book(scope)
    expect(codeOf(await act(request))).toBe('unknown')
    expect(await endsOf(request)).toMatchObject([{ type: 'action.unknown', problem: { code: 'check_failed', message: expect.stringContaining('cannot count how often it happened') } }])
  })

  test('without "times" in the package nobody hears of it', async () => {
    w.finance.next = ['twice']
    expect(await act(book(scope, { amount: '400.00' }))).toMatchObject({ kind: 'done' })
    expect(await contradictions()).toEqual([null])
  })
})

describe('what stands around the calls, such as a recording', () => {
  afterEach(() => {
    delete w.parts.aroundCalls
  })

  test('sees each read and each write as the connector gets it, and hears its answer', async () => {
    const seen: unknown[] = []
    w.parts.aroundCalls = async (way, call, send) => {
      const outcome = await send()
      seen.push([way, call.operation.path, call.connection, outcome.kind])
      return outcome
    }
    expect(codeOf(await act(book(scope, { invoiceId: 'inv-seen' })))).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
    expect(seen).toEqual([['write', '/refunds', 'ledgerly', 'done'], ...w.finance.reads.map(({ operation }) => ['read', operation.path, 'ledgerly', 'done'])])
  })

  test('can answer in the place of the systems: they hear nothing, not even the question what became of a lost call', async () => {
    let looked = 0
    w.finance.findWrite = async () => {
      looked++
      return { kind: 'not_found' }
    }
    w.parts.aroundCalls = async (way) => (way === 'write' ? silence : { kind: 'done', output: { refundId: 'rf-tape', status: 'booked' }, at: '2027-01-04T09:00:00.000Z', version: null, more: false, notes: [] })
    expect(await act(book(scope, { invoiceId: 'inv-replayed' }))).toMatchObject({ kind: 'done' })
    expect([w.finance.writes.length, w.finance.reads.length, looked]).toEqual([0, 0, 0])
  })
})

describe('a connector that leaves the number of the attempt beside the record', () => {
  const LOOKING: ToolCall[] = []
  /** Finds what the call with the same number has booked. */
  const finds = async (call: ToolCall): Promise<FoundWrite> => {
    LOOKING.push(call)
    const made = w.finance.writes.find(({ attemptId }) => attemptId === call.attemptId)
    const refund = made && w.finance.refunds.get(String(made.input.invoiceId))
    return refund ? { kind: 'found', times: 1, output: { refundId: refund.refundId, internal: 'x' }, notes: ['It has another "status" than was sent.'] } : { kind: 'not_found' }
  }
  beforeEach(() => void (LOOKING.length = 0))

  test('a lost answer is found by the number, although the check of the package cannot see it', async () => {
    Object.assign(w.finance, { findWrite: finds, next: ['loses_answer'], readsFail: { kind: 'refused', code: 'not_allowed', message: 'No.' } })
    const request = book(scope, { invoiceId: 'inv-found' })
    const result = await act(request)
    expect(result).toEqual({ kind: 'done', output: { refundId: 'rf-inv-found' }, receipt: expect.any(String), notes: ['It has another "status" than was sent.'] })
    expect(w.finance.writes).toHaveLength(1)
    // it is asked with the very call that was sent, and not longer than a read may take
    expect(LOOKING).toEqual([{ ...w.finance.writes[0]!, timeoutMs: 30_000, lastMet: expect.any(Function) as never, memory: { known: null, write: expect.any(Function) as never, turn: expect.any(Function) as never, inRun: expect.any(Function) as never } }])
    expect(LOOKING[0]!.attemptId).toBe((result as { receipt: string }).receipt)
    expect(await endsOf(request)).toMatchObject([{ type: 'action.done', notes: ['It has another "status" than was sent.'] }])
  })

  test('a call that never arrived is not found, and the check of the package has the last word', async () => {
    Object.assign(w.finance, { findWrite: finds, next: ['loses_call'] })
    expect(codeOf(await act(book(scope, { invoiceId: 'inv-gone' })))).toBe('failed not_there')
    expect(LOOKING.length).toBeGreaterThan(1)
    // somebody took the number away: it is not found, and the check shows it
    Object.assign(w.finance, { findWrite: async () => ({ kind: 'not_found' }), next: ['loses_answer'] })
    expect(codeOf(await act(book(scope, { invoiceId: 'inv-number-gone' })))).toBe('done')
  })

  test('one that cannot tell, fails or leaves none for this action: the check of the package decides', async () => {
    const ways: Array<ToolConnector['findWrite']> = [async () => ({ kind: 'not_known', code: 'timeout', message: 'No answer.' }), async () => null, () => Promise.reject(new Error('broken'))]
    for (const [at, findWrite] of ways.entries()) {
      Object.assign(w.finance, { findWrite, next: ['loses_answer'] })
      expect([at, codeOf(await act(book(scope, { invoiceId: `inv-way-${at}`, amount: '1.00' })))]).toEqual([at, 'done'])
    }
  })

  test('one that says that nobody can tell yet: the check of the package can show it, and never that it did not happen', async () => {
    const notYet = async (): Promise<FoundWrite> => ({ kind: 'not_known', code: 'bad_input', message: 'The search needs some minutes.', cannotTell: true })
    Object.assign(w.finance, { findWrite: notYet, next: ['loses_answer'] })
    expect(codeOf(await act(book(scope, { invoiceId: 'inv-shown', amount: '1.00' })))).toBe('done')
    // nothing is there, and that proves nothing. "failed" would send it once more
    Object.assign(w.finance, { findWrite: notYet, next: ['loses_call'] })
    expect(codeOf(await act(book(scope, { invoiceId: 'inv-not-yet', amount: '1.00' })))).toBe('unknown')
    expect(w.finance.writes).toHaveLength(2)
    // as soon as it can tell, it is known
    let looks = 0
    Object.assign(w.finance, { findWrite: async () => (looks++ < 2 ? notYet() : { kind: 'not_found' }), next: ['loses_call'] })
    expect(codeOf(await act(book(scope, { invoiceId: 'inv-later', amount: '1.00' })))).toBe('failed not_there')
    expect(looks).toBeGreaterThan(2)
  })

  test('one that says that a part may stand there: no check of the package takes it for the whole, and the look is made again', async () => {
    let looks = 0
    const partly = async (code: string): Promise<FoundWrite> => ({ kind: 'not_known', code, message: 'It may still be at work.', cannotTell: true, mayBeAPart: true })
    // the check would show it at the first look
    for (const code of ['too_many_calls', 'timeout']) {
      looks = 0
      Object.assign(w.finance, { findWrite: (call: ToolCall) => (looks++ < 3 ? partly(code) : finds(call)), next: ['loses_answer'] })
      expect([code, codeOf(await act(book(scope, { invoiceId: `inv-part-${code}`, amount: '1.00' }))), looks]).toEqual([code, 'done', 4])
    }
    // the same call goes on where a part is done, and nobody has said "done" before
    looks = 0
    Object.assign(w.finance, { findWrite: (call: ToolCall) => (looks++ === 0 ? partly('timeout') : looks === 2 ? { kind: 'not_found', goesOn: true } : finds(call)), next: ['loses_answer'] })
    const before = w.finance.writes.length
    await act(book(scope, { invoiceId: 'inv-part-goes-on', amount: '1.00' }))
    expect(w.finance.writes.length - before).toBe(2)
  })

  test('a system that takes no more calls now says nothing about this one: the look is made again, also the last one', async () => {
    let looks = 0
    const busy = async (): Promise<FoundWrite> => ({ kind: 'not_known', code: 'too_many_calls', message: 'Too many calls.', cannotTell: true })
    Object.assign(w.finance, { findWrite: (call: ToolCall) => (looks++ < 4 ? busy() : finds(call)), next: ['loses_answer'], readsFail: { kind: 'refused', code: 'too_many_calls', message: 'Too many calls.' } })
    const request = book(scope, { invoiceId: 'inv-busy', amount: '1.00' })
    // the time for late answers is over long before somebody looks
    const from = w.people.clock.at
    expect(await act(request)).toMatchObject({ kind: 'done', output: { refundId: 'rf-inv-busy' } })
    expect([looks, w.finance.writes.length, w.people.clock.at - from < 60_000]).toEqual([5, 1, true])
  })

  test('one that takes none for hours: the run waits, nobody says "unknown", and then the look proves it', async () => {
    let isBusy = true
    const findWrite = async (call: ToolCall): Promise<FoundWrite> => (isBusy ? { kind: 'not_known', code: 'day_used_up', message: 'No more calls today.', cannotTell: true } : finds(call))
    Object.assign(w.finance, { findWrite, next: ['loses_answer'], readsFail: { kind: 'refused', code: 'day_used_up', message: 'No more calls today.' } })
    const request = book(scope, { invoiceId: 'inv-day', amount: '1.00' })
    expect(await act(request)).toMatchObject({ kind: 'refused', code: 'unavailable', isAway: true, message: expect.stringContaining('what became of the call') })
    expect(await w.attempts(scope)).toMatchObject([{ state: 'sent' }])
    // the sweep leaves it as it is too
    const sweep = () => sweepArea(w.ledger, 'finance', (attempt) => w.gateway.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal, answerWithinMs: 30_000 })
    expect(await sweep()).toMatchObject({ settled: 0, failed: 0 })
    isBusy = false
    expect(await act(request)).toMatchObject({ kind: 'done', output: { refundId: 'rf-inv-day' } })
    expect(w.finance.writes).toHaveLength(1)
  })

  test('two records with one number are a loud entry, and the limit holds both', async () => {
    Object.assign(w.finance, { findWrite: async (call: ToolCall) => ({ ...(await finds(call)), times: 2 }) })
    expect(codeOf(await act(book(scope, { invoiceId: 'inv-two', amount: '300.00' })))).toBe('done')
    expect(await used()).toBe(600)
  })
})

describe('a process that stops', () => {
  test('after the key is taken and before the call: the next one does it, with the amount taken once', async () => {
    const request = book(scope, { amount: '400.00' })
    w.broken.add('ledger.send')
    w.broken.add('ledger.giveBack')
    expect(codeOf(await act(request))).toBe('refused unavailable')
    expect(await w.attempts(scope)).toMatchObject([{ state: 'claimed' }])
    w.broken.clear()
    w.restart()
    expect((await act(request)).kind).toBe('done')
    expect(await w.attempts(scope)).toMatchObject([{ state: 'done' }])
    expect(w.finance.writes).toHaveLength(1)
    expect(codeOf(await act(book(scope, { amount: '499.00' })))).toBe('done')
    expect(codeOf(await act(book(scope, { amount: '101.01' })))).toBe('refused over_limit')
  })

  test('while the call is out: the answer is still taken, and the next process has the result', async () => {
    const closing = new AbortController()
    const gateway = w.restart({ closing: closing.signal })
    w.finance.next = ['held']
    const request = book(scope)
    const stopped = rejection(gateway.act(request))
    await until('the call is out', async () => w.finance.writes.length === 1)
    closing.abort(new Error('the program ends'))
    w.finance.release()
    expect((await stopped).message).toBe('the program ends')
    w.restart()
    const result = await act(request)
    // with all that the system said: the next step works with the number
    expect(result).toMatchObject({ kind: 'done', output: { refundId: `rf-${request.input.invoiceId}` } })
    expect(w.finance.writes).toHaveLength(1)
    expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
  })

  test('while the sweep has just found what became of a call: that is written down with what the system says about it', async () => {
    const request = book(scope)
    w.finance.next = ['held']
    void act(request).catch(() => {})
    await until('the call is out', async () => w.finance.writes.length === 1)
    const next = new Gateway(w.parts)
    w.people.clock.forward(3_600_000)
    const ends = new AbortController()
    // the program is told to stop in the moment in which the answer of this look arrives
    w.finance.findWrite = async (call) => {
      ends.abort(new Error('the program ends'))
      return { kind: 'found', times: 1, output: { refundId: `rf-${call.input.invoiceId}` }, notes: [] }
    }
    await sweepArea(w.ledger, 'finance', (attempt) => next.toolsOf(attempt), { clock: w.parts.clock, signal: ends.signal, answerWithinMs: 60_000 })
    expect(ends.signal.aborted).toBe(true)
    w.restart()
    expect(await act(request)).toMatchObject({ kind: 'done', output: { refundId: `rf-${request.input.invoiceId}` } })
    expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
    w.finance.release()
  })

  test('the machine lost its power while the call was out: the next process looks and finds it', async () => {
    const request = book(scope, { amount: '400.00' })
    // the first process never comes back
    w.finance.next = ['held']
    void act(request).catch(() => {})
    await until('the call is out', async () => w.finance.writes.length === 1)
    const next = new Gateway(w.parts)
    const result = await next.act(request)
    expect(result).toMatchObject({ kind: 'done', output: { refundId: `rf-${request.input.invoiceId}` } })
    expect(w.finance.writes).toHaveLength(1)
    // the late answer of the first one changes nothing
    w.finance.release()
    await until('the first one ends', async () => w.trace.filter((name) => name === 'ledger.saw').length >= 2)
    expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
  })

  test('and nobody asks again: the sweep of the area finds out what became of it', async () => {
    const request = book(scope, { amount: '400.00' })
    w.finance.next = ['held']
    void act(request).catch(() => {})
    await until('the call is out', async () => w.finance.writes.length === 1)
    // hours later, in a process that has never seen the run
    const next = new Gateway(w.parts)
    w.people.clock.forward(3_600_000)
    const swept = await sweepArea(w.ledger, 'finance', (attempt) => next.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal, answerWithinMs: 60_000 })
    expect(swept.settled).toBeGreaterThan(0)
    expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
    w.finance.release()
  })
})

describe('no clear answer', () => {
  test('the answer is lost and the look shows it: done, with what the look says', async () => {
    w.finance.next = ['loses_answer']
    const request = book(scope)
    expect(await act(request)).toMatchObject({ kind: 'done', output: { refundId: `rf-${request.input.invoiceId}` } })
    expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
    expect(w.finance.writes).toHaveLength(1)
  })

  test('the call is lost: when late answers are over and the look shows nothing, it failed, and the amount is free', async () => {
    w.finance.next = ['loses_call']
    const request = book(scope, { amount: '400.00' })
    expect(codeOf(await act(request))).toStartWith('failed')
    // the next try does it
    expect((await act({ ...request, requestKey: 'work/later' })).kind).toBe('done')
    expect(await used()).toBe(400)
  })

  test('done, and reading the result fails: unknown and not failed; the amount stays taken, and it is not sent again', async () => {
    w.finance.onWrite = () => void (w.finance.readsFail = silence)
    const request = book(scope, { amount: '499.00' })
    const result = await act(request)
    expect(result).toEqual({ kind: 'unknown', attemptId: expect.any(String) })
    expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.unknown'])
    expect(await act(request)).toEqual(result)
    expect(await act({ ...request, requestKey: 'work/again' })).toEqual(result)
    expect(w.finance.writes).toHaveLength(1)
    expect(await used()).toBe(499)
  })

  test('the system says yes and does nothing: unknown, because nobody can see it', async () => {
    w.finance.next = ['says_yes']
    const request = book(scope)
    expect((await act(request)).kind).toBe('unknown')
    expect(await endsOf(request)).toMatchObject([{ type: 'action.unknown', problem: { code: 'not_shown' } }])
  })

  describe('in a system that shows nobody what was done there', () => {
    beforeEach(() => void (w.finance.leavesNoTrace = () => true))
    /** The read of the check. */
    const looks = () => w.finance.reads.filter(({ operation }) => operation.path === '/refunds')

    test('its yes is the whole proof: done, and the check of the package is not asked', async () => {
      w.finance.next = ['says_yes']
      const request = book(scope, { amount: '400.00' })
      expect(await act(request)).toMatchObject({ kind: 'done', output: { refundId: `rf-${request.input.invoiceId}` } })
      expect([looks(), await used()]).toEqual([[], 400])
    })

    test('after a lost answer nobody knows, whatever the check would say, and only a person ends it', async () => {
      for (const [next, saw] of [['loses_answer', 'happened'], ['loses_call', 'not_happened']] as const) {
        w.finance.next = [next]
        const request = book(scope, { amount: '100.00' })
        const began = w.people.clock.now().getTime()
        const result = await act(request)
        if (result.kind !== 'unknown') throw new Error(JSON.stringify(result))
        expect(await endsOf(request)).toMatchObject([{ type: 'action.unknown', problem: { message: expect.stringContaining('A person has to look') } }])
        // and nobody waits for a late answer that no look could show
        expect(w.people.clock.now().getTime()).toBe(began)
        const writes = w.finance.writes.length
        expect(await act({ ...request, requestKey: 'work/again' })).toEqual(result)
        await w.ledger.answer('finance', result.attemptId, { person: 'p-ivan', where: 'the chat', words: 'I have looked.', saw })
        expect(w.finance.writes).toHaveLength(writes)
        // now the next try knows it, or does it
        expect((await act({ ...request, requestKey: 'work/later' })).kind).toBe('done')
        expect(w.finance.writes).toHaveLength(writes + (saw === 'happened' ? 0 : 1))
      }
      expect(looks()).toEqual([])
    })
  })

  test('a person looks and cannot tell, twice: both stand in the record with their words, and the attempt is still unknown', async () => {
    w.finance.next = ['says_yes']
    const request = book(scope)
    const result = await act(request)
    if (result.kind !== 'unknown') throw new Error('it is known')
    const looked = { person: 'p-ivan', where: 'the list of refunds', words: 'Two refunds of this size, without a number.' }
    await w.ledger.cannotTell('finance', result.attemptId, looked)
    await w.ledger.cannotTell('finance', result.attemptId, { ...looked, person: 'p-dora' })
    const { attemptId } = result
    expect(await endsOf(request)).toMatchObject([{ type: 'action.unknown' }, { type: 'action.looked_for', attemptId, ...looked }, { type: 'action.looked_for', attemptId, ...looked, person: 'p-dora' }])
    expect(await act(request)).toEqual(result)
  })

  test('the ledger is away when the answer comes: the action is done all the same, and written down later', async () => {
    w.finance.onWrite = () => void w.broken.add('ledger.saw')
    let tries = 0
    const watch = setInterval(() => {
      tries = w.trace.filter((name) => name === 'ledger.saw').length
      if (tries >= 3) w.broken.clear()
    }, 1)
    const request = book(scope)
    try {
      expect((await act(request)).kind).toBe('done')
    } finally {
      clearInterval(watch)
    }
    expect(tries).toBeGreaterThanOrEqual(3)
    expect(await w.attempts(scope)).toMatchObject([{ state: 'done' }])
    expect(w.finance.writes).toHaveLength(1)
  })

  test('the ledger does not come back: unknown, and never a refusal, because the call has left', async () => {
    w.finance.onWrite = () => void w.broken.add('ledger')
    const request = book(scope)
    expect(await act(request)).toEqual({ kind: 'unknown', attemptId: expect.any(String) })
    w.broken.clear()
    w.finance.onWrite = () => {}
    w.restart()
    expect((await act(request)).kind).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  describe('the database changes over to its other machine', () => {
    /** Away from now on, for so long. Whoever waits moves the clock. */
    const awayFor = (ms: number, ...parts: string[]) => {
      const until = w.people.clock.at + ms
      w.whyBroken = () => new StoreError('unreachable', 'The database does not answer (test).')
      for (const part of parts) w.broken.add(part)
      const watch = setInterval(() => {
        if (w.people.clock.at < until) return
        clearInterval(watch)
        w.broken.clear()
      }, 0)
    }
    const EVERYTHING = ['ledger', 'record', 'facts', 'content', 'packages', 'stops', 'approvals']

    test('two minutes while the call is out, and the answer comes: done, and never "nobody knows"', async () => {
      w.finance.onWrite = () => awayFor(2 * MINUTE, ...EVERYTHING)
      const request = book(scope)
      expect(await act(request)).toMatchObject({ kind: 'done', output: { refundId: expect.any(String) } })
      expect((await endsOf(request)).map(({ type }) => type)).toEqual(['action.done'])
      expect(w.finance.writes).toHaveLength(1)
    })

    test('two minutes while the call is out, and its answer is lost: the look finds it', async () => {
      w.finance.next = ['loses_answer']
      w.finance.onWrite = () => awayFor(2 * MINUTE, ...EVERYTHING)
      expect((await act(book(scope))).kind).toBe('done')
      expect(w.finance.writes).toHaveLength(1)
    })

    test('before the look, when the time for late answers is over already: a look that asked nobody is not the last one', async () => {
      const request = book(scope)
      const from = w.people.clock.at
      w.finance.next = ['loses_answer']
      w.finance.onWrite = () => {
        // the settings of the connection are read from the database for each call
        w.finance.readsFail = { kind: 'not_sent', code: 'settings_away', message: 'The settings cannot be read at the moment.' }
        const watch = setInterval(() => {
          if (w.people.clock.at - from < 9 * MINUTE) return
          clearInterval(watch)
          w.finance.readsFail = null
        }, 0)
      }
      expect((await act(request)).kind).toBe('done')
      expect(w.finance.writes).toHaveLength(1)
    })

    test('for longer than ten minutes: then nobody knows, and the sweep finds out later', async () => {
      w.finance.onWrite = () => awayFor(20 * MINUTE, 'ledger')
      const request = book(scope)
      expect((await act(request)).kind).toBe('unknown')
      w.people.clock.forward(20 * MINUTE)
      await until('the ledger is back', async () => w.broken.size === 0)
      const next = new Gateway(w.parts)
      await sweepArea(w.ledger, 'finance', (attempt) => next.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal, answerWithinMs: 60_000 })
      expect(await w.attempts(scope)).toMatchObject([{ state: 'done' }])
      expect(w.finance.writes).toHaveLength(1)
    })

    test('the program is told to end while it waits: it ends without a word about the action, and the next one finds it done', async () => {
      const program = new AbortController()
      w.restart({ closing: program.signal })
      w.whyBroken = () => new StoreError('unreachable', 'The database does not answer (test).')
      w.finance.onWrite = () => void w.broken.add('ledger')
      const request = book(scope)
      const asked = rejection(act(request))
      await until('it has tried a few times', async () => w.trace.filter((name) => name === 'ledger.saw').length >= 3)
      program.abort(new Error('the program ends'))
      expect(await asked).toMatchObject({ message: 'the program ends' })
      expect(await w.attempts(scope)).toMatchObject([{ state: 'sent' }])
      w.broken.clear()
      w.finance.onWrite = () => {}
      w.restart()
      expect((await act(request)).kind).toBe('done')
      expect(w.finance.writes).toHaveLength(1)
    })
  })

  describe('the settings of the connection cannot be read now', () => {
    const away = { kind: 'not_sent', code: 'settings_away', message: 'The settings or the secret of the connection "ledgerly" cannot be read at the moment.' } as const

    test('an action: whoever asked hears that nothing was done and to try again, and the same request does it then', async () => {
      const { write } = w.finance
      w.finance.write = async () => away
      const request = book(scope, { amount: '400.00' })
      try {
        expect(await act(request)).toEqual({ kind: 'refused', code: 'unavailable', message: `${away.message} Nothing was done now. Try it again later.`, isAway: true })
      } finally {
        w.finance.write = write
      }
      // nothing left, so the amount is free
      expect(await used()).toBe(0)
      expect((await act(request)).kind).toBe('done')
      // an operator sees all of it
      expect(await endsOf(request)).toMatchObject([{ type: 'action.failed', problem: { code: 'settings_away' } }, { type: 'action.refused', problem: { code: 'unavailable' } }, { type: 'action.done' }])
      expect(w.finance.writes).toHaveLength(1)
    })

    test('a read: the same, and it does not count as the answer of the system', async () => {
      const request: ActionRequest = { ...book(scope), tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-away' } }
      w.finance.invoices.set('inv-away', { invoiceId: 'inv-away', amount: '1.00' })
      w.finance.readsFail = away
      expect(await act(request)).toEqual({ kind: 'refused', code: 'unavailable', message: expect.stringContaining('Try it again later.'), isAway: true })
      expect(await endsOf(request)).toMatchObject([{ type: 'action.refused', problem: { code: 'unavailable', by: null } }])
      w.finance.readsFail = null
      expect((await act(request)).kind).toBe('done')
    })

    test('a secret that is not there is no matter of time: it fails at once', async () => {
      const { write } = w.finance
      w.finance.write = async () => ({ ...away, code: 'no_settings' })
      try {
        expect(codeOf(await act(book(scope)))).toBe('failed no_settings')
      } finally {
        w.finance.write = write
      }
    })
  })

  test('an answer that does not fit is left out, and the action stays done', async () => {
    w.finance.words = { refundId: 7 }
    expect(await act(book(scope))).toMatchObject({ kind: 'done', output: null })
  })

  test('a connector that throws, which it never should: unknown or found by the look, and its words are kept nowhere', async () => {
    const iban = 'DE89370400440532013000'
    w.finance.onWrite = () => Promise.reject(new Error(`cannot book for ${iban}`))
    const request = book(scope)
    expect(codeOf(await act(request))).toBe('failed not_there')
    w.finance.onWrite = () => {}
    const rows = await w.people.sql`select * from action_attempts where run_id = ${scope.runId}`
    expect(JSON.stringify([await w.events(scope.runId), rows, w.people.warnings])).not.toContain(iban)
    expect(w.people.warnings.at(-1)).toMatchObject({ event: 'connector_failed', details: { connection: 'ledgerly', tool: 'book-refund' } })
  })

  test('a read whose answer is encrypted with a key that this program lacks: nothing is known of the system, and the call can come again', async () => {
    const { read } = w.finance
    w.finance.invoices.set('inv-seen', { invoiceId: 'inv-seen', amount: '1.00' })
    const request: ActionRequest = { ...book(scope), tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-seen' } }
    w.finance.read = () => Promise.reject(new SecretUnreadable('away', 'The Runtime lacks the key "k1".', 'k1'))
    try {
      expect(await act(request)).toMatchObject({ kind: 'refused', code: 'unavailable', isAway: true })
    } finally {
      w.finance.read = read
    }
    expect((await act(request)).kind).toBe('done')
  })

  test('the system says no in words that a model must not get as they are', async () => {
    w.finance.write = async () => ({ kind: 'refused', code: 'invoice_closed', message: 'DE89370400440532013000 is closed.' })
    try {
      const result = await act(book(scope))
      expect(codeOf(result)).toBe('refused invoice_closed')
      expect(JSON.stringify(result)).not.toContain('DE89370400440532013000')
    } finally {
      delete (w.finance as { write?: unknown }).write
    }
  })
})
