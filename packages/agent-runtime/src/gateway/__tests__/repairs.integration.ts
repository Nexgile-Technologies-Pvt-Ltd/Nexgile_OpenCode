/** A system refuses the sign-in of a connection: whoever needs it waits, and goes on by itself when it is repaired (CNX-1, #2009). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { ConnectionRepairs, type RepairTimes } from '../../connectors/area/index.ts'
import { type ActionRequest, type ActionResult, type ConnectionTest, type RunScope, TestSheet, workerSignal } from '../../contracts/index.ts'
import { sweepArea } from '../../ledger/index.ts'
import { SecretUnreadable } from '../../secrets/index.ts'
import { addTrouble, deleteConnection, listTroubles, listWaitsFor, putConnection, putConnectionTest, putSecret, waitForConnection } from '../../store/index.ts'
import { openConnections } from '../../store/testing/index.ts'
import { rejection } from '../../testing/cases.ts'
import { type GatewayParts, StoredSignIns } from '../index.ts'
import { refundsPackage } from './package.ts'
import { book, codeOf, type GatewayWorld, gatewayWorld, work } from './world.ts'

let w: GatewayWorld
let scope: RunScope
let connectors: GatewayParts['connectors']
let repairs: ConnectionRepairs
/** What the test of the connection says now, and how often it was asked. */
let says: () => ConnectionTest
let tests: Array<{ byItself?: true }> = []
/** The runs that got a signal, with its name. */
let signals: Array<{ runId: string; name: string }> = []
let onSignal: () => void = () => {}
let kindIs: string | null = null
let isOn = true
let isStopped = false
/** The value of a secret that lies outside. */
let outside: string | Error = 'one'
let warnings: string[] = []

const sheet = (signIn: 'yes' | 'no', code = 'sign_in_needed'): ConnectionTest => {
  const lines = new TestSheet()
  lines.set('reached', { state: 'yes', message: 'The server answers in 3 ms.', ms: 3 })
  lines.set('certificate', { state: 'yes', message: 'The certificate is right.' })
  lines.set('sign_in', signIn === 'yes' ? { state: 'yes', message: 'The server takes the account.' } : { state: 'no', code, message: 'Ledgerly does not accept the sign-in (HTTP 401).' })
  return lines.result()
}
const silent = (): ConnectionTest => {
  const lines = new TestSheet()
  lines.set('reached', { state: 'no', code: 'not_reachable', message: 'The server does not answer.' })
  return lines.result()
}
const REFUSED = { kind: 'refused', code: 'sign_in_needed', message: 'Ledgerly does not accept the sign-in of the connection (HTTP 401).' } as const

function copy(times: Partial<RepairTimes> = {}): ConnectionRepairs {
  const { store } = w.people.t
  return new ConnectionRepairs(
    {
      store,
      clock: { ...w.parts.clock, now: () => w.people.clock.now() },
      engine: { signal: async ({ runId, name }) => (onSignal(), signals.push({ runId, name }), undefined as never) },
      connectors: {
        test: async (asked) => (tests.push(asked), says()),
        of: async (areaId, name) => {
          const connector = await connectors.of(areaId, name)
          return connector && kindIs ? (Object.assign(Object.create(connector), { kind: kindIs }) as typeof connector) : connector
        },
      },
      secrets: { look: async () => (typeof outside === 'string' ? { value: outside, wasCut: false } : Promise.reject(outside)) },
      accounts: { listIn: async () => [] },
      digest: (text) => createHash('sha256').update(text).digest('hex'),
      stopped: async () => isStopped,
      isOn: () => isOn,
      log: { info: () => {}, warn: (event, details) => void warnings.push(`${event} ${details.error ?? details.code ?? ''}`) },
    },
    times,
  )
}

beforeAll(async () => {
  w = await gatewayWorld()
  connectors = w.parts.connectors
})
afterAll(() => w.drop())
beforeEach(async () => {
  Object.assign(w, { stop: () => null, package: refundsPackage() })
  Object.assign(w.finance, { next: [], readsFail: null, onWrite: () => {} })
  w.finance.reads.length = w.finance.writes.length = 0
  ;[tests, signals, warnings, onSignal, kindIs, isOn, isStopped, outside] = [[], [], [], () => {}, null, true, false, 'one']
  says = () => sheet('no')
  // the limits of a day
  minutes(24 * 60)
  await w.people.sql`delete from troubles`
  await w.people.sql`delete from connection_waits`
  await w.people.sql`delete from connection_tests`
  await put()
  repairs = copy()
  w.parts.connectors = { of: async (areaId, name) => ((kindIs === null ? connectors : { of: async () => null }).of(areaId, name)) }
  w.parts.repairs = repairs
  w.parts.signIns = new StoredSignIns({ store: w.people.t.store, clock: w.people.clock, log: { warn: () => {} }, repairs })
  w.parts.personAccess = { look: () => Promise.resolve('ready'), ask: () => Promise.resolve({ kind: 'ready' }) }
  w.finance.invoices.set('inv-1', { invoiceId: 'inv-1', amount: '20.00' })
  w.restart()
  scope = await w.newRun()
})
afterEach(() => {
  work.isTalk = false
})

const row = { name: 'ledgerly', kind: 'http', settings: { url: 'https://ledgerly.example' }, by: 'ada' }
const put = (change: object = {}) => inFinance((tx) => putConnection(tx, { ...row, at: w.people.clock.now(), ...change }))
let reads = 0
const invoice = (of = scope, forPerson: string | null = null): ActionRequest => ({ scope: of, requestKey: `read/${++reads}`, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'inv-1' }, agentId: 'refund-agent', forPerson, observationIds: [] })
const inFinance = <T>(what: Parameters<typeof w.people.t.store.inArea<T>>[1]) => w.people.t.store.inArea('finance', what)
const troubles = async () => (await inFinance((tx) => listTroubles(tx, { withNoted: true }))).map(({ code, about, message, times }) => ({ code, about, message, times }))
const typesOf = async (key: string, of = scope) => (await w.events(of.runId)).filter((event) => 'requestKey' in event && event.requestKey === key).map(({ type }) => type)
const waits = async () => (await w.people.sql`select id, connection, kind, is_missing as "isMissing", run_id as "runId", told_at as "toldAt" from connection_waits order by since, id`).map((row: object) => ({ ...row }))
const state = async () => (await w.people.sql`select refused_since as "refusedSince", look_at as "lookAt", looks, is_ok as "isOk", tested_by as by from connection_tests where connection = 'ledgerly'`)[0]
const signalOf = (result: ActionResult): string => {
  if (result.kind !== 'needs_worker') throw new Error(`It does not wait: ${JSON.stringify(result)}`)
  return workerSignal(result.waitId)
}
const minutes = (many: number) => w.people.clock.forward(many * 60_000)
const breaks = () => void (w.finance.readsFail = REFUSED)
/** Somebody has changed the key over there, or here. */
const isRepaired = () => {
  w.finance.readsFail = null
  says = () => sheet('yes')
}

describe('a read whose sign-in is refused', () => {
  test('waits, and is done after a good test; the operators read it once, and it goes from their list', async () => {
    breaks()
    const request = invoice()
    const result = await w.gateway.act(request)
    expect(result).toEqual({ kind: 'needs_worker', waitId: expect.any(String), broken: 'ledgerly' })
    expect([await typesOf(request.requestKey), tests]).toEqual([['action.asked'], [expect.objectContaining({ byItself: true, forPerson: null })]])
    expect(await troubles()).toEqual([
      { code: 'connection.refused', about: { connection: 'ledgerly' }, times: 1, message: 'The connection "ledgerly" does not work: Ledgerly does not accept the sign-in (HTTP 401). Runs that need it wait, and go on by themselves when it is repaired.' },
    ])
    // the same request has the same number, and nothing goes to the system meanwhile
    expect(await w.gateway.act(request)).toEqual(result)
    expect([w.finance.reads.length, tests.length]).toEqual([1, 1])
    isRepaired()
    const found = await repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says())
    expect(found?.ok).toBe(true)
    expect(signals).toEqual([{ runId: scope.runId, name: signalOf(result) }])
    expect([await waits(), await troubles()]).toEqual([[], []])
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect(await typesOf(request.requestKey)).toEqual(['action.asked', 'action.done'])
  })

  test('forty at once bring one test, and none of those after them asks the system', async () => {
    breaks()
    const results = await Promise.all(Array.from({ length: 40 }, () => w.gateway.act(invoice())))
    expect(new Set(results.map(codeOf))).toEqual(new Set(['needs_worker']))
    const before = w.finance.reads.length
    const other = await w.newRun()
    expect(codeOf(await w.gateway.act(invoice(other)))).toBe('needs_worker')
    expect([tests.length, w.finance.reads.length]).toEqual([1, before])
    expect((await inFinance((tx) => listWaitsFor(tx, [scope.runId, other.runId]))).filter(({ about }) => about === 'connection').map(({ runId, name, key, until }) => ({ runId, name, key, until })).sort((a, b) => a.runId.localeCompare(b.runId))).toEqual([
      { runId: scope.runId, name: 'ledgerly', key: null, until: null },
      { runId: other.runId, name: 'ledgerly', key: null, until: null },
    ])
    expect((await repairs.list('finance')).get('ledgerly')).toMatchObject({ waiting: 2, last: { by: null, goodAt: null, refusedSince: expect.any(Date) } })
  })

  test('asks once more when the test says that the system takes the connection: somebody has repaired it while the call was out', async () => {
    breaks()
    says = () => sheet('yes')
    const request = invoice()
    const result = await w.gateway.act(request)
    expect(result).toMatchObject({ kind: 'needs_worker', broken: 'ledgerly' })
    await repairs.round()
    expect(signals).toEqual([{ runId: scope.runId, name: signalOf(result) }])
    w.finance.readsFail = null
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    // nobody has to do anything about that
    expect([await troubles(), tests.length]).toEqual([[], 1])
  })

  test('has failed when it is refused again beside a good test, and the operators hear of it when that goes on', async () => {
    breaks()
    says = () => sheet('yes')
    const twice = async () => {
      const request = invoice()
      return [codeOf(await w.gateway.act(request)), codeOf(await w.gateway.act(request))]
    }
    for (let i = 0; i < 3; i++) expect(await twice()).toEqual(['needs_worker', 'refused sign_in_needed'])
    // no test for each call
    expect([await troubles(), tests.length]).toEqual([[], 1])
    minutes(1)
    expect(await twice()).toEqual(['needs_worker', 'refused sign_in_needed'])
    expect((await troubles()).map(({ message, times }) => [message.includes('so steps that need it fail'), times])).toEqual([[true, 1]])
    says = () => sheet('no')
    w.people.clock.forward(10_001)
    expect(codeOf(await w.gateway.act(invoice()))).toBe('needs_worker')
  })

  test('waits also when the program is just ending, so that the next one goes on', async () => {
    breaks()
    await repairs.stop()
    expect([codeOf(await w.gateway.act(invoice())), tests.length]).toEqual(['needs_worker', 1])
  })

  test('of an action: it is asked once more, too, and nothing is done twice', async () => {
    says = () => sheet('yes')
    w.finance.next = ['refuses_key']
    const request = book(scope, { amount: '10.00' })
    expect(codeOf(await w.gateway.act(request))).toBe('needs_worker')
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect((await w.attempts(scope)).map(({ state }) => state)).toEqual(['failed', 'done'])
  })

  test.each([
    ['nobody answers the test', silent],
    ['nobody can say whether the system takes the account', () => ({ ...sheet('yes'), steps: sheet('yes').steps.map((step) => (step.question === 'sign_in' ? { question: step.question, state: 'not_tested' as const, message: 'No test path.' } : step)) })],
    ['the key service is away', () => ({ ok: false, version: null, steps: [], warnings: [], code: 'settings_away', message: 'Away.' })],
  ])('has failed when %s', async (_what, answer) => {
    breaks()
    says = answer
    expect(codeOf(await w.gateway.act(invoice()))).toBe('refused sign_in_needed')
    expect(await waits()).toEqual([])
  })

  test('has failed when the test itself breaks, and says why in the log', async () => {
    breaks()
    says = () => {
      throw new TypeError('made up')
    }
    expect(codeOf(await w.gateway.act(invoice()))).toBe('refused sign_in_needed')
    expect(warnings).toContain('connection_not_looked_at TypeError')
  })

  test.each(['no_login', 'no_secret', 'bad_secret', 'not_trusted', 'no_settings'])('waits after "%s" too', async (code) => {
    w.finance.readsFail = { ...REFUSED, kind: 'not_sent', code }
    says = () => ({ ok: false, version: null, steps: [], warnings: [], code: code === 'not_trusted' ? 'no_settings' : code, message: 'It has no secret yet.' })
    expect(codeOf(await w.gateway.act(invoice()))).toBe('needs_worker')
  })

  test('does not wait for what is no matter of the connection', async () => {
    for (const code of ['not_there', 'not_allowed', 'too_many_calls', 'timeout', 'no_access']) {
      w.finance.readsFail = { ...REFUSED, code }
      expect(codeOf(await w.gateway.act(invoice()))).toEndWith(` ${code}`)
    }
    expect(tests).toEqual([])
  })
})

describe('an action', () => {
  test('that the system did not take is done once after the repair, with a new attempt', async () => {
    w.finance.next = ['refuses_key']
    const request = book(scope, { amount: '10.00' })
    const result = await w.gateway.act(request)
    expect(result).toMatchObject({ kind: 'needs_worker', broken: 'ledgerly' })
    isRepaired()
    await repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says())
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect(codeOf(await w.gateway.act(request))).toBe('done')
    expect([(await w.attempts(scope)).map(({ state }) => state), w.finance.writes.length, w.finance.refunds.size > 0]).toEqual([['failed', 'done'], 2, true])
  })

  test('asks nobody for an approval while the connection is refused, and asks after the repair', async () => {
    breaks()
    await w.gateway.act(invoice())
    const request = book(scope, { amount: '600.00' })
    expect(codeOf(await w.gateway.act(request))).toBe('needs_worker')
    const approvals = async () => Number((await w.people.sql`select count(*) as count from approvals where run_id = ${scope.runId}`)[0].count)
    expect([await approvals(), await w.attempts(scope), w.finance.writes.length]).toEqual([0, [], 0])
    isRepaired()
    await repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says())
    expect(codeOf(await w.gateway.act(request))).toBe('waiting')
    expect(await approvals()).toBe(1)
  })

  test('that a person has approved keeps the yes over the repair', async () => {
    const request = book(scope, { amount: '600.00' })
    const asked = await w.gateway.act(request)
    if (asked.kind !== 'waiting') throw new Error(codeOf(asked))
    const { approvalId } = asked
    await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'ben', answer: 'yes', reason: null })
    w.finance.next = ['refuses_key']
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('needs_worker')
    isRepaired()
    await repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says())
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
    expect((await w.people.sql`select count(*)::int as count from approvals where run_id = ${scope.runId}`)[0].count).toBe(1)
  })
})

describe('a call that has left, while the key runs out before anybody has seen what became of it', () => {
  const attempts = async (of = scope) => (await w.attempts(of)).map(({ state }) => state)
  const sweep = (gateway = w.gateway) => sweepArea(w.ledger, 'finance', (attempt) => gateway.toolsOf(attempt), { clock: w.parts.clock, signal: new AbortController().signal })
  const repair = async () => (isRepaired(), repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says()))

  for (const [next, became, calls] of [['loses_answer', 'it was done', 1], ['loses_call', 'it did not arrive', 1]] as const)
    test(`the answer is lost and ${became}: the run waits, looks after the repair and does nothing twice`, async () => {
      w.finance.next = [next]
      w.finance.onWrite = breaks
      const request = book(scope, { amount: '10.00' })
      const result = await w.gateway.act(request)
      expect(result).toMatchObject({ kind: 'needs_worker', broken: 'ledgerly', attemptId: expect.any(String) })
      // hours later it is still open, and nobody has shown the wrong key again
      const looks = w.finance.reads.length
      minutes(300)
      expect(signalOf(await w.gateway.act(request))).toBe(signalOf(result))
      expect(await sweep()).toMatchObject({ settled: 0, failed: 0 })
      expect([await attempts(), w.finance.reads.length - looks, tests.length]).toEqual([['sent'], 0, 1])
      await repair()
      expect(codeOf(await w.gateway.act(request))).toBe(next === 'loses_answer' ? 'done' : 'failed not_there')
      expect([await attempts(), w.finance.writes.length]).toEqual([[next === 'loses_answer' ? 'done' : 'failed'], calls])
    })

  test('the program ends too, and the sweep of the next one comes before the run: it asks once, and leaves the end to the run', async () => {
    const closing = new AbortController()
    w.finance.next = ['loses_answer']
    w.finance.onWrite = () => (breaks(), closing.abort(new Error('the program ends')))
    const request = book(scope, { amount: '10.00' })
    await rejection(w.restart({ closing: closing.signal }).act(request))
    w.finance.onWrite = () => {}
    const next = w.restart()
    // long after the time for late answers
    minutes(60)
    // the looks at what other cases left behind do not count here
    const looks = () => w.finance.reads.filter((call) => JSON.stringify(call).includes(String(request.input.invoiceId))).length
    for (const round of [1, 2, 3]) expect([round, await sweep(next), looks() <= 1]).toMatchObject([round, { settled: 0, failed: 0 }, true])
    expect([await attempts(), tests.length]).toEqual([['sent'], 1])
    const waiting = await next.act(request)
    expect(waiting).toMatchObject({ kind: 'needs_worker', broken: 'ledgerly' })
    expect(await waits()).toHaveLength(1)
    await repair()
    expect([codeOf(await next.act(request)), await attempts(), w.finance.writes.length]).toEqual(['done', ['done'], 1])
  })

  test('has an end already, by a look: the next look by itself does not show the wrong key, and comes again after the repair', async () => {
    w.finance.next = ['loses_call']
    expect(codeOf(await w.gateway.act(book(scope, { amount: '10.00' })))).toBe('failed not_there')
    breaks()
    await w.gateway.act(invoice())
    const looks = w.finance.reads.length
    minutes(31)
    await sweep()
    expect(w.finance.reads.length).toBe(looks)
    await repair()
    minutes(60)
    await sweep()
    expect([w.finance.reads.length > looks, await attempts()]).toEqual([true, ['failed']])
  })

  test('the run has ended: nobody waits for it, and a person is told that nobody knows', async () => {
    w.finance.next = ['loses_answer']
    w.finance.onWrite = breaks
    await w.gateway.act(book(scope, { amount: '10.00' }))
    await w.people.sql`update runs set state = 'canceled', ended_at = now() where id = ${scope.runId}`
    minutes(60)
    expect(await sweep()).toMatchObject({ settled: 1, failed: 0 })
    expect(await attempts()).toEqual(['unknown'])
  })

  test('another run asks for the same work meanwhile: it waits with a signal of its own', async () => {
    w.finance.next = ['loses_answer']
    w.finance.onWrite = breaks
    const first = book(scope, { amount: '10.00' })
    const second = { ...first, scope: await w.newRun() }
    const both = [await w.gateway.act(first), await w.gateway.act(second)]
    expect(both.map(codeOf)).toEqual(['needs_worker', 'needs_worker'])
    expect((await waits()).map((wait: { runId: string }) => wait.runId).sort()).toEqual([first.scope.runId, second.scope.runId].sort())
    await repair()
    expect(signals.map(({ runId, name }) => `${runId} ${name}`).sort()).toEqual([`${first.scope.runId} ${signalOf(both[0]!)}`, `${second.scope.runId} ${signalOf(both[1]!)}`].sort())
    expect([codeOf(await w.gateway.act(second)), codeOf(await w.gateway.act(first)), w.finance.writes.length]).toEqual(['done', 'done', 1])
  })

  test('where nobody waits, the look says nothing as before, and it ends as unknown', async () => {
    isOn = false
    w.finance.next = ['loses_answer']
    w.finance.onWrite = breaks
    expect(codeOf(await w.gateway.act(book(scope, { amount: '10.00' })))).toStartWith('unknown')
    expect([await attempts(), tests]).toEqual([['unknown'], []])
  })
})

describe('nobody waits', () => {
  const refusedAlready = async () => {
    breaks()
    await w.gateway.act(invoice())
    tests = []
  }

  test('in a chat, because a person is there', async () => {
    await refusedAlready()
    work.isTalk = true
    w.restart()
    const chat = await w.newRun()
    expect(codeOf(await w.gateway.act({ ...invoice(chat), forPerson: 'sam' }))).toBe('refused sign_in_needed')
    expect(await waits()).toHaveLength(1)
  })

  test('in a run that works for a chat, also when that is of another package', async () => {
    await refusedAlready()
    const [talk, inner] = [await w.newRun(), await w.newRun()]
    await w.people.sql`update runs set workflow = 'chat:refund-agent' where id = ${talk.runId}`
    await w.people.sql`update runs set parent_run_id = ${talk.runId} where id = ${inner.runId}`
    expect(codeOf(await w.gateway.act(invoice(inner)))).toBe('refused sign_in_needed')
    expect(await waits()).toHaveLength(1)
  })

  test('for a person who looks again at what an approval rests on: nobody can say now whether it has changed', async () => {
    const seen = await w.gateway.act(invoice())
    if (seen.kind !== 'done') throw new Error(codeOf(seen))
    const request = { ...book(scope, { amount: '600.00' }), observationIds: [seen.receipt] }
    const asked = await w.gateway.act(request)
    if (asked.kind !== 'waiting') throw new Error(codeOf(asked))
    const { approvalId } = asked
    breaks()
    expect(await w.gateway.lookAgain({ areaId: 'finance', approvalId })).toMatchObject({ kind: 'refused', code: 'unavailable' })
    expect(await waits()).toEqual([])
    // the action itself waits after the yes, and is no decision anew about data that nobody has seen
    await w.people.approvals.decide({ areaId: 'finance', approvalId, person: 'ben', answer: 'yes', reason: null })
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('needs_worker')
    isRepaired()
    await repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says())
    expect(codeOf(await w.gateway.act({ ...request, approvalId }))).toBe('done')
    expect(w.finance.writes).toHaveLength(1)
  })

  test('for a person who takes an action back, who can ask again', async () => {
    await w.people.give('otto', 'operator')
    const done = await w.gateway.act(book(scope, { amount: '10.00' }))
    if (done.kind !== 'done') throw new Error(codeOf(done))
    w.finance.next = ['refuses_key']
    const undo = () => w.gateway.undo({ areaId: 'finance', attemptId: done.receipt, person: 'otto' })
    expect(await undo()).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
    expect([await waits(), (await state()).refusedSince]).toEqual([[], expect.any(Date)])
    expect((await undo()).kind).toBe('done')
  })

  test('for a try of a draft, and for an agent of another kit', async () => {
    await refusedAlready()
    await w.people.sql`delete from connection_waits`
    const tried = await w.newRun()
    await w.people.sql`update cases set is_try = true where id = ${tried.caseId}`
    await put({ forTests: true })
    expect(codeOf(await w.gateway.act(invoice(tried)))).toBe('refused sign_in_needed')
    expect(await w.gateway.act({ ...invoice(), accessKey: 'key-1' })).toMatchObject({ kind: 'refused' })
    expect([await waits(), tests]).toEqual([[], []])
  })

  test('for the account of one person: it says nothing about the others', async () => {
    w.package.connections!.connections.ledgerly!.access = 'person'
    w.restart()
    breaks()
    expect(codeOf(await w.gateway.act(invoice(scope, 'lea')))).toStartWith('refused')
    expect([await waits(), tests]).toEqual([[], []])
  })

  test('in an area without the part, and whoever waited there goes on when it is switched off', async () => {
    breaks()
    expect(codeOf(await w.gateway.act(invoice()))).toBe('needs_worker')
    isOn = false
    expect(codeOf(await w.gateway.act(invoice()))).toBe('refused sign_in_needed')
    await repairs.round()
    expect([signals.length, await waits()]).toEqual([1, []])
  })
})

describe('it is seen by itself', () => {
  test('when somebody changes the secret, within one round; and it goes on when the system takes it', async () => {
    await put({ secret: 'ledgerly' })
    const store = (n: number) => inFinance((tx) => putSecret(tx, { name: 'ledgerly', source: 'stored', ciphertext: new Uint8Array([n]), keyId: 'test', by: 'ada', at: w.people.clock.now() }))
    await store(1)
    breaks()
    const result = await w.gateway.act(invoice())
    await repairs.round()
    expect([tests.length, signals]).toEqual([1, []])
    // another wrong one: the operators read that it was not enough
    await store(2)
    await repairs.round()
    await repairs.round()
    expect([tests.length, signals, (await troubles()).map(({ times }) => times)]).toEqual([2, [], [2]])
    await store(3)
    isRepaired()
    await repairs.round()
    expect([tests.length, signals.map(({ name }) => name), await troubles()]).toEqual([3, [signalOf(result)], []])
  })

  test('when the system takes a new secret at last: the news that it does not is over with the first good test, and with no other one', async () => {
    await put({ secret: 'keys-of-ledgerly' })
    const [news, another] = ['keys-of-ledgerly', 'keys-of-somebody-else'].map((secret) => ({ code: 'secret.new_refused', about: { secret }, message: 'Not yet.', at: w.people.clock.now() }))
    await inFinance(async (tx) => void (await addTrouble(tx, news!), await addTrouble(tx, another!)))
    const left = async () => (await troubles()).filter(({ code }) => code === 'secret.new_refused').map(({ about }) => about.secret).toSorted()
    const person = () => repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'olivia', async () => says())
    await person()
    expect(await left()).toEqual(['keys-of-ledgerly', 'keys-of-somebody-else'])
    isRepaired()
    await person()
    expect(await left()).toEqual(['keys-of-somebody-else'])
  })

  test('when the value changes in the place where it lies, or is there at last', async () => {
    await inFinance((tx) => putSecret(tx, { name: 'outside', source: 'vault', reference: 'a/b', by: 'ada', at: w.people.clock.now() }))
    await put({ secret: 'outside' })
    outside = new SecretUnreadable('not_there', 'Nothing is there.')
    breaks()
    expect(codeOf(await w.gateway.act(invoice()))).toBe('needs_worker')
    await repairs.round()
    expect(tests.length).toBe(1)
    outside = 'two'
    isRepaired()
    await repairs.round()
    expect([tests.length, signals.length]).toEqual([2, 1])
    // the value itself is not in the database
    expect(JSON.stringify(await w.people.sql`select * from connection_tests`)).not.toContain('two')
  })

  test('when nothing was changed here: after 5, 30 and 60 minutes, and then once an hour', async () => {
    breaks()
    await w.gateway.act(invoice())
    const seen: number[] = []
    for (let minute = 1; minute <= 220; minute++) {
      minutes(1)
      const before = tests.length
      await repairs.round()
      if (tests.length > before) seen.push(minute)
    }
    expect(seen).toEqual([5, 35, 95, 155, 215])
    expect((await troubles()).map(({ times }) => times)).toEqual([1])
    isRepaired()
    minutes(60)
    await repairs.round()
    expect(signals).toHaveLength(1)
  })

  test('each minute while nobody answers there, and it stays refused', async () => {
    breaks()
    await w.gateway.act(invoice())
    says = silent
    minutes(5)
    for (let i = 0; i < 3; i++) {
      await repairs.round()
      minutes(1)
    }
    expect([tests.length, signals, (await state()).refusedSince]).toEqual([4, [], expect.any(Date)])
  })

  test('not while a person holds the connection back', async () => {
    breaks()
    await w.gateway.act(invoice())
    isRepaired()
    isStopped = true
    minutes(6)
    await repairs.round()
    expect([tests.length, signals]).toEqual([1, []])
    isStopped = false
    minutes(2)
    await repairs.round()
    expect([tests.length, signals.length]).toEqual([2, 1])
  })

  test('by one of several programs: ten of them make one test', async () => {
    breaks()
    await w.gateway.act(invoice())
    minutes(5)
    await Promise.all(Array.from({ length: 10 }, () => copy().round()))
    expect(tests).toHaveLength(2)
    await put({ settings: { url: 'https://other.example' } })
    await Promise.all(Array.from({ length: 10 }, () => copy().round()))
    expect(tests).toHaveLength(3)
  })
})

describe('the settings do not have the connection', () => {
  test('or have another kind: the run waits, and goes on when it is there', async () => {
    kindIs = 'sql'
    const request = invoice()
    const result = await w.gateway.act(request)
    expect(result).toMatchObject({ kind: 'needs_worker', broken: 'ledgerly' })
    expect(await waits()).toMatchObject([{ connection: 'ledgerly', kind: 'http', isMissing: true }])
    expect((await inFinance((tx) => listWaitsFor(tx, [scope.runId]))).find(({ about }) => about === 'connection')).toMatchObject({ name: 'ledgerly', key: 'http' })
    await repairs.round()
    expect([signals, tests]).toEqual([[], []])
    kindIs = null
    await repairs.round()
    expect(signals).toEqual([{ runId: scope.runId, name: signalOf(result) }])
    expect(codeOf(await w.gateway.act(request))).toBe('done')
  })

  test('a refused one is taken away: whoever waited for it waits until there is one again', async () => {
    breaks()
    await w.gateway.act(invoice())
    await inFinance((tx) => deleteConnection(tx, 'ledgerly'))
    kindIs = 'gone'
    await repairs.round()
    expect([signals, (await waits()).length]).toEqual([[], 1])
    kindIs = null
    await put()
    await openConnections(w.people.t.store, 'finance', refundsPackage())
    await repairs.round()
    expect(signals).toHaveLength(1)
  })
})

describe('nothing is lost', () => {
  test('a repair in the same moment as many begin to wait: each of them goes on', async () => {
    breaks()
    await w.gateway.act(invoice())
    const others = await Promise.all(Array.from({ length: 6 }, () => w.newRun()))
    const asked = others.flatMap((of) => Array.from({ length: 5 }, () => invoice(of)))
    const [results] = await Promise.all([Promise.all(asked.map((one) => w.gateway.act(one))), Bun.sleep(3).then(isRepaired).then(() => repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says()))])
    await repairs.round()
    const told = new Set(signals.map(({ name }) => name))
    for (const result of results) expect(result.kind === 'done' || told.has(signalOf(result)) || codeOf(result)).toBe(true)
    expect(await waits()).toEqual([])
  })

  test('a program that ends before the engine has the signal: another one sends it a minute later', async () => {
    breaks()
    const result = await w.gateway.act(invoice())
    isRepaired()
    onSignal = () => {
      throw new Error('the program ends')
    }
    await repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says())
    expect([signals, warnings.filter((one) => one.startsWith('runs_not_told')).length, (await waits()).length]).toEqual([[], 1, 1])
    onSignal = () => {}
    await copy().round()
    expect(signals).toEqual([])
    minutes(2)
    await copy().round()
    expect([signals, await waits()]).toEqual([[{ runId: scope.runId, name: signalOf(result) }], []])
  })

  test('more runs than one step of telling takes', async () => {
    breaks()
    await w.gateway.act(invoice())
    await inFinance(async (tx) => {
      for (let i = 0; i < 450; i++) await waitForConnection(tx, { connection: 'ledgerly', kind: 'http', isMissing: false }, { runId: scope.runId, requestKey: `made-up/${i}` }, `wait-${i}`, w.people.clock.now())
    })
    isRepaired()
    await repairs.tested({ areaId: 'finance', connection: 'ledgerly' }, 'ada', async () => says())
    expect([new Set(signals.map(({ name }) => name)).size, await waits()]).toEqual([451, []])
  })

  test('a run that has ended leaves nothing behind', async () => {
    breaks()
    await w.gateway.act(invoice())
    await w.people.sql`update runs set state = 'canceled', ended_at = now() where id = ${scope.runId}`
    await repairs.round()
    expect([await waits(), signals]).toEqual([[], []])
  })

  test('a test that began earlier and ends later says nothing any more', async () => {
    const at = w.people.clock.now()
    const keep = (test: ConnectionTest, ms: number, isRefused: boolean) => inFinance((tx) => putConnectionTest(tx, { connection: 'ledgerly', of: 'x', test, by: 'ada', at: new Date(at.getTime() + ms), isRefused, lookAt: at, looks: 0 }))
    expect(await keep(sheet('yes'), 100, false)).toEqual({ was: null, refusedSince: null })
    expect(await keep(sheet('no'), 0, true)).toBeNull()
    expect((await state()).refusedSince).toBeNull()
    expect(await keep(sheet('no'), 200, true)).toEqual({ was: null, refusedSince: new Date(at.getTime() + 200) })
    // since when it is refused does not move
    expect(await keep(sheet('no'), 300, true)).toEqual({ was: new Date(at.getTime() + 200), refusedSince: new Date(at.getTime() + 200) })
    expect((await repairs.list('finance')).get('ledgerly')?.last).toMatchObject({ goodAt: new Date(at.getTime() + 100), test: { ok: false, code: 'sign_in_needed' } })
  })
})
