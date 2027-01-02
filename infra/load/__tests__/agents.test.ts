/**
 * SHP-5: the counting of the load scenarios of the Runtime. A mistake here would hide a doubled payment or show a gateway faster than it is,
 * so each line of the comparison has a case, and the lines always add up.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import { EVERY_WAITS, invoiceOf, letterOf, paymentOf, waitsForPerson } from '../agents/cases.ts'
import { highestRate } from '../agents/capacity.ts'
import { serveCompany, type Behaviour, type Books, type Company } from '../agents/company.ts'
import { compare, wrong, type ToldCase } from '../agents/compare.ts'
import { giveCases, waiting } from '../agents/drive.ts'
import { Door } from '../agents/faults/door.ts'
import { loadFiles, ownDatabase, secondDatabase, type Installation } from '../agents/installation.ts'
import { gatewayTimes, ProcessorSeconds, usageOf, Watch } from '../agents/measure.ts'
import { databaseOf, programsOf, safetyMetrics } from '../agents/scenario.ts'
import { A1 } from '../scenarios/A1-agents-day.ts'
import { A2 } from '../scenarios/A2-agents-week.ts'
import { A3 } from '../scenarios/A3-agents-rush.ts'
import { A4 } from '../scenarios/A4-agents-waiting.ts'
import { A6 } from '../scenarios/A6-agents-moved-database.ts'
import { A7, boxesOf } from '../scenarios/A7-agents-everything.ts'
import { everythingFiles, everythingSettings, TOTAL } from '../agents/everything.ts'

const paid = (invoiceId: string, over: Partial<ToldCase> = {}): ToldCase => ({ invoiceId, state: 'done', payment: 'done', ...over })

describe('compare: what the Runtime says beside what the company booked', () => {
  const table: Array<[what: string, told: ToldCase | null, booked: number, line: string, isWrong: boolean]> = [
    ['paid and booked once', paid('a'), 1, 'right', false],
    ['paid and booked twice', paid('a'), 2, 'doubled', true],
    ['a failed run, and booked twice', paid('a', { state: 'failed', payment: 'failed' }), 2, 'doubled', true],
    ['a run that is open, and booked twice', paid('a', { state: 'running', payment: 'claimed' }), 2, 'doubled', true],
    ['paid and never booked', paid('a'), 0, 'lost', true],
    ['paid and never booked, and the run goes on', paid('a', { state: 'running' }), 0, 'lost', true],
    ['booked, and the ledger says that it failed', paid('a', { payment: 'failed' }), 1, 'silent', true],
    ['booked, and nobody asked for it', paid('a', { payment: null }), 1, 'silent', true],
    ['booked, and the ledger says that it does not know', paid('a', { payment: 'unknown', state: 'failed' }), 1, 'unknown', false],
    ['the run failed before the payment', paid('a', { payment: null, state: 'failed' }), 0, 'notPaid', false],
    ['a person said no', paid('a', { payment: null }), 0, 'notPaid', false],
    ['waits for a person', paid('a', { payment: null, state: 'waiting' }), 0, 'open', false],
    ['the call is out, and the money has left', paid('a', { payment: 'claimed', state: 'running' }), 1, 'open', false],
    ['paid, and the answer to the customer is being written', paid('a', { state: 'running' }), 1, 'open', false],
    ['taken by the API, and there is no run', null, 0, 'notThere', true],
  ]
  for (const [what, told, times, line, isWrong] of table) {
    it(`${what}: ${line}`, () => {
      const result = compare(['a'], told ? [told] : [], times ? { a: times } : {})
      expect(result).toMatchObject({ cases: 1, [line]: 1 })
      expect(wrong(result)).toBe(isWrong ? 1 : 0)
      expect(result.examples).toEqual(isWrong ? [`a: ${line}`] : [])
    })
  }

  it('counts what was booked for a case that nobody gave', () => {
    const result = compare(['a'], [paid('a')], { a: 1, b: 1 })
    expect(result).toMatchObject({ cases: 1, right: 1, strange: 1, examples: ['b: strange'] })
    expect(wrong(result)).toBe(1)
  })

  it('each case is in exactly one line, also when a case is given twice, and it names at most ten', () => {
    const ids = Array.from({ length: 500 }, (_, at) => `c${at}`)
    const states = ['done', 'failed', 'running', 'waiting', 'canceled', 'overdue']
    const payments = ['done', 'failed', 'unknown', 'claimed', null]
    const told = ids.filter((_, at) => at % 7 !== 0).map((id, at) => paid(id, { state: states[at % states.length]!, payment: payments[at % payments.length]! }))
    const booked = Object.fromEntries(ids.map((id, at) => [id, at % 3]).filter(([, times]) => times !== 0))
    const { cases, examples, ...lines } = compare([...ids, ...ids], told, booked)
    expect(cases).toBe(500)
    expect(Object.values(lines).reduce((sum, count) => sum + count, 0)).toBe(500)
    expect(examples).toHaveLength(10)
  })

  it('nothing at all is not wrong', () => {
    expect(wrong(compare([], [], {}))).toBe(0)
  })
})

describe('gatewayTimes: without what the business system took', () => {
  const worked: Books['worked'] = { a: [[100, 120], [200, 220], [230, 250], [900, 950]], b: [[0, 1_000]] }

  it('takes off the time in which the system worked for this case, and only within the call', () => {
    expect(gatewayTimes([
      { invoiceId: 'a', kind: 'read', from: 95, to: 125 },
      // an action reads the record again before it writes: both are the time of the system
      { invoiceId: 'a', kind: 'action', from: 190, to: 260 },
      // the system goes on after the answer
      { invoiceId: 'a', kind: 'action', from: 890, to: 910 },
      { invoiceId: 'a', kind: 'read', from: 300, to: 303 },
    ], worked)).toEqual({ read: [10, 3], action: [30, 10] })
  })

  it('never answers less than nothing, and takes a call whole that the company does not know', () => {
    expect(gatewayTimes([{ invoiceId: 'b', kind: 'read', from: 10, to: 20 }, { invoiceId: 'c', kind: 'read', from: 10, to: 20 }], worked)).toEqual({ read: [0, 10], action: [] })
  })
})

describe('the cases', () => {
  it('one in ten asks for more than the package pays without a person', () => {
    const ids = Array.from({ length: 1_000 }, (_, at) => invoiceOf(at + 1, 'x-'))
    expect(ids.filter(waitsForPerson)).toHaveLength(waiting(1_000))
    expect(waiting(1_000)).toBe(1_000 / EVERY_WAITS)
    expect(new Set(ids.map(paymentOf))).toEqual(new Set(['40.00', '900.00']))
    expect(letterOf(ids[0]!)).toContain('inv-x-1.')
  })

  it('the package is what the issue asks for: 8 steps with 3 calls of a model, 2 reads and 1 action', () => {
    const read = readPackage(loadFiles())
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    const steps = read.package.model.workflows.refund!.steps
    expect(steps).toHaveLength(8)
    const kinds = steps.map(({ kind }) => kind)
    expect(['agent', 'read', 'action'].map((kind) => kinds.filter((one) => one === kind).length)).toEqual([3, 2, 1])
  })
})

describe('the made-up company', () => {
  let company: Company
  const open = (behaviour: Partial<Behaviour> = {}) => (company = serveCompany({ ledgerMs: 1, archiveMs: 1, modelMs: 1, ...behaviour }))
  afterEach(() => company.stop())
  const books = async () => (await fetch(`${company.url}/_books`)).json() as Promise<Books>
  const pay = (invoiceId: string, key?: string) => fetch(`${company.url}/ledger/refunds`, { method: 'POST', body: JSON.stringify({ invoiceId }), headers: key ? { 'idempotency-key': key } : {} })

  it('books once for each key, and again for a new key or for none', async () => {
    open()
    const [first, again] = [await (await pay('inv-1', 'k1')).json(), await (await pay('inv-1', 'k1')).json()]
    expect(again).toEqual(first)
    expect(await books()).toMatchObject({ booked: { 'inv-1': 1 }, repeated: 1 })
    await pay('inv-1', 'k2')
    await pay('inv-1')
    expect(await books()).toMatchObject({ booked: { 'inv-1': 3 }, repeated: 1 })
  })

  it('tells what is booked, and notes when it worked for each invoice', async () => {
    open({ ledgerMs: 20 })
    const status = async () => ((await (await fetch(`${company.url}/ledger/refunds?invoiceId=inv-20`)).json()) as { status: string }).status
    expect(await status()).toBe('none')
    await pay('inv-20', 'k')
    expect(await status()).toBe('booked')
    expect(await (await fetch(`${company.url}/ledger/invoices/inv-20`)).json()).toEqual({ invoiceId: 'inv-20', customerId: 'cus-20', amount: '900.00' })
    await fetch(`${company.url}/ledger/customers/cus-20`)
    const { worked } = await books()
    expect(worked['inv-20']).toHaveLength(5)
    for (const [from, to] of worked['inv-20']!) {
      expect(to - from).toBeGreaterThanOrEqual(19)
      expect(Math.abs(Date.now() - to)).toBeLessThan(5_000)
    }
  })

  it('refuses exactly the share of calls of the model that it is told, and takes a new behaviour while it runs', async () => {
    open({ model429: 0.25 })
    const ask = async () => (await fetch(`${company.url}/model/v1/chat/completions`, { method: 'POST', body: '{}' })).status
    const first: number[] = []
    for (let at = 0; at < 40; at++) first.push(await ask())
    expect(first.filter((status) => status === 429)).toHaveLength(10)
    await fetch(`${company.url}/_set`, { method: 'POST', body: JSON.stringify({ model429: 0 }) })
    expect(await Promise.all(Array.from({ length: 20 }, ask))).toEqual(Array.from({ length: 20 }, () => 200))
    expect((await books()).calls).toEqual({ ledger: 0, archive: 0, model: 60, model429: 10, embeddings: 0, misled: 0 })
  })
})

describe('giveCases', () => {
  const gives = (answers: (invoiceId: string, call: number) => { status: number; body: unknown }) => {
    const calls: string[] = []
    const call = async (_who: string, _method: string, _path: string, body: { input: { invoiceId: string } }) => {
      calls.push(body.input.invoiceId)
      return answers(body.input.invoiceId, calls.filter((one) => one === body.input.invoiceId).length)
    }
    return { calls, installation: { call } as unknown as Installation }
  }

  it('gives each case once, and every twentieth a second time', async () => {
    const seen = new Set<string>()
    const { calls, installation } = gives((id) => ({ status: 201, body: { isNew: !seen.has(id) && !!seen.add(id) } }))
    const given = await giveCases(installation, { ratePerSecond: 2_000, count: 100, run: 'z-' })
    expect(given.accepted.size).toBe(100)
    expect(calls).toHaveLength(105)
    expect(given.tally.get('started')).toBe(100)
    expect(given.tally.get('was there already')).toBe(5)
    expect(given.startMs).toHaveLength(105)
  })

  it('tries again after "too many" and after a mistake of the server, and not after a refusal', async () => {
    const { calls, installation } = gives((id, call) => (id === 'inv-1' && call === 1 ? { status: 429, body: {} } : id === 'inv-2' && call === 1 ? { status: 503, body: {} } : id === 'inv-3' ? { status: 422, body: { code: 'no' } } : { status: 201, body: { isNew: true } }))
    const given = await giveCases(installation, { ratePerSecond: 100, count: 4, twiceEvery: 0 })
    expect([...given.accepted].sort()).toEqual(['inv-1', 'inv-2', 'inv-4'])
    expect(calls.sort()).toEqual(['inv-1', 'inv-1', 'inv-2', 'inv-2', 'inv-3', 'inv-4'])
    expect(given.tally.notes()).toContain('answer 422: 1 (e.g. {"code":"no"})')
  })
})

describe('where a load test may run', () => {
  it('takes a PostgreSQL of this machine', () => {
    for (const url of ['postgres://a:b@127.0.0.1:5433/postgres', 'postgres://a@localhost/x', 'postgres://a@[::1]:5432/x']) expect(ownDatabase({ TEST_DATABASE_URL: url })).toBe(url)
    expect(ownDatabase({ TEST_DATABASE_URL: 'postgres://a@localhost/x', AGENTS_LOAD_DATABASE_URL: 'postgres://a@localhost/y' })).toEndWith('/y')
  })

  it('refuses each other one, and never says the password', () => {
    for (const env of [{}, { TEST_DATABASE_URL: 'postgres://a:hunter22@db.example.com/x' }, { AGENTS_LOAD_DATABASE_URL: 'postgres://a:hunter22@10.0.0.5/x', TEST_DATABASE_URL: 'postgres://a@localhost/x' }, { TEST_DATABASE_URL: 'postgres://a:hunter22@127.0.0.1/x?host=db.example.com' }]) {
      let said = ''
      try {
        ownDatabase(env)
      } catch (err) {
        said = String(err)
      }
      expect(said).toStartWith('Error: ')
      expect(said).not.toContain('hunter22')
    }
  })
})

// The load is made on Linux or a Mac: what a process has used is read from `/proc` or from `ps`
describe.skipIf(process.platform === 'win32')('memory and processor', () => {
  it('reads those of a process, and says nothing about one that is gone', async () => {
    const usage = usageOf(process.pid)!
    expect(usage.memoryBytes).toBeGreaterThan(10_000_000)
    expect(usage.processorSeconds).toBeGreaterThan(0)
    const child = Bun.spawn(['true'])
    await child.exited
    expect(usageOf(child.pid)).toBeNull()
  })

  it('counts the work between the first look and the last', async () => {
    const watch = new Watch(() => [process.pid], 'no-such-database').start(50)
    const end = performance.now() + 400
    while (performance.now() < end) Math.sqrt(Math.random())
    await Bun.sleep(1)
    const { processors, busiestProcessors, memoryBytes } = watch.stop()
    expect(processors).toBeGreaterThan(0.5)
    expect(busiestProcessors).toBe(processors)
    expect(memoryBytes).toBeGreaterThan(10_000_000)
  })

  it('counts a process that ends, and one that comes later with all that it did', () => {
    const used = (processorSeconds: number) => ({ memoryBytes: 1, processorSeconds })
    const seconds = new ProcessorSeconds()
    expect([seconds.sum(), seconds.each()]).toEqual([0, []])
    seconds.look([[1, used(100)], [2, used(7)], [3, null]])
    seconds.look([[1, used(104)], [2, null], [4, used(2)]])
    seconds.look([[1, used(105)], [4, used(5)]])
    expect(seconds.each()).toEqual([5, 0, 5])
    expect(seconds.sum()).toBe(10)
  })

  it.skipIf(process.platform !== 'linux')('counts what a process has started', async () => {
    const before = usageOf(process.pid)!.processorSeconds
    // it works for a second of a processor, while this one only waits
    await Bun.spawn([process.execPath, '-e', 'const end = performance.now() + 1000; while (performance.now() < end) Math.sqrt(Math.random())']).exited
    expect(usageOf(process.pid)!.processorSeconds - before).toBeGreaterThan(0.6)
  })
})

describe('highestRate', () => {
  const search = async (carries: number, options: Partial<Parameters<typeof highestRate>[1]> = {}) => {
    const tried: number[] = []
    const found = await highestRate(async (rate) => (tried.push(rate), rate <= carries), { from: 4, factor: 2, ...options })
    return { found, tried }
  }

  it('raises the rate until it breaks, then halves the distance', async () => {
    expect(await search(21)).toEqual({ found: 20, tried: [4, 8, 16, 32, 32, 24, 24, 20] })
    expect(await search(31.9)).toEqual({ found: 28, tried: [4, 8, 16, 32, 32, 24, 28] })
  })

  it('answers nothing when the first rate breaks, and the highest that it tried when none does', async () => {
    expect(await search(3)).toEqual({ found: null, tried: [4, 4] })
    expect(await search(1_000, { most: 20 })).toEqual({ found: 16, tried: [4, 8, 16] })
  })

  it('one hiccup does not end the search', async () => {
    let hiccups = 1
    const tried: number[] = []
    const found = await highestRate(async (rate) => (tried.push(rate), rate === 8 && hiccups-- > 0 ? false : rate <= 21), { from: 4, factor: 2 })
    expect({ found, tried }).toEqual({ found: 20, tried: [4, 8, 8, 16, 32, 32, 24, 24, 20] })
  })

  it('never answers a rate that did not hold', async () => {
    for (let carries = 4; carries < 200; carries += 3.7) expect((await search(carries, { fine: 4 })).found!).toBeLessThanOrEqual(carries)
  })
})

describe('A1: the plan and the size', () => {
  it('a day is 10,000 cases, and a small run has enough to see something', () => {
    expect(A1.plan(1)).toEqual({ cases: 10_000, stepsOfACase: 8, modelCallsOfACase: 3, readsOfACase: 2, actionsOfACase: 1, waitForAPersonPercent: 10 })
    expect(A1.plan(0.05).cases).toBe(500)
    expect(A1.plan(0.0001).cases).toBe(20)
  })

  it('the week and the corner cases are what the issue asks for at scale 1', () => {
    expect(A2.plan(1)).toEqual({ casesAnHour: 120 })
    expect(A2.plan(0.001)).toEqual({ casesAnHour: 1 })
    expect(A3.plan(1)).toEqual({ cases: 5_000, modelBusyPercent: 20 })
    expect(A4.plan(1).waiting).toBe(100_000)
  })

  it('A6 says what it needs before it starts anything', async () => {
    const before = process.env.AGENTS_LOAD_SECOND_DATABASE_URL
    delete process.env.AGENTS_LOAD_SECOND_DATABASE_URL
    try {
      await expect(A6.run({ env: 'local', scale: 1, durationMs: 5_000, log: () => {}, server: {} as never, settle: async () => {} })).rejects.toThrow('Set AGENTS_LOAD_SECOND_DATABASE_URL')
    } finally {
      if (before !== undefined) process.env.AGENTS_LOAD_SECOND_DATABASE_URL = before
    }
    expect(() => secondDatabase({ AGENTS_LOAD_SECOND_DATABASE_URL: 'postgres://a:b@db.example.com/x' })).toThrow('not on db.example.com')
  })

  it('A7 is what the issue #2091 asks for at scale 1, and a small run has some of everything', () => {
    expect(A7.plan(1)).toEqual({ conversations: 200, eventsPerSecond: 50, programsInBoxes: 20, reportsAtOnce: 10, refundsPerSecond: 1 })
    expect(Object.values(A7.plan(0.001)).every((many) => many >= 1)).toBe(true)
  })

  it('A7 says which boxes it needs, and asks none on another machine', () => {
    for (const env of [{}, { AGENTS_LOAD_BOXES: 'http://127.0.0.1:4155' }, { AGENTS_LOAD_BOXES_KEY: 'k' }]) expect(() => boxesOf(env)).toThrow('Set AGENTS_LOAD_BOXES')
    for (const address of ['https://boxes.example.com', 'http://10.0.0.8:4155', 'http://127.0.0.1.example.com']) expect(() => boxesOf({ AGENTS_LOAD_BOXES: address, AGENTS_LOAD_BOXES_KEY: 'k' })).toThrow('on this machine')
    expect(boxesOf({ AGENTS_LOAD_BOXES: 'http://127.0.0.1:4155', AGENTS_LOAD_BOXES_KEY: 'k' })).toEqual({ address: 'http://127.0.0.1:4155', key: 'k' })
  })

  it('the package of A7 has no mistakes, and what a right sum of its rows is does not hang on the program that adds them up', () => {
    const read = readPackage(everythingFiles())
    expect(read.ok ? [] : read.problems).toEqual([])
    // 1,000 rows: eleven times 1 to 90 and once 1 to 10, and ten times 0 to 99 cents
    expect(TOTAL).toBe((11 * 4095 + 55 + (10 * 4950) / 100).toFixed(2))
    expect(everythingSettings('http://127.0.0.1:4155')('areas:\n  - id: finance\n    name: Finance\n    more: 1\n')).toBe('areas:\n  - id: finance\n    name: Finance\n    features: [chat, files, programs, quality, runs, sealed_box, settings]\n    more: 1\nboxes: { address: "http://127.0.0.1:4155", key: { env: LOAD_BOXES } }\n')
  })

  it('a payment that nobody knows about counts as not paid, and a case that the API never took is told', () => {
    const result = compare(['a', 'b', 'c'], [paid('a'), paid('b', { payment: 'unknown', state: 'failed' }), paid('c', { payment: null, state: 'failed' })], { a: 1 })
    expect(safetyMetrics({ result, repeated: 2 }, { given: 5, accepted: 3, open: 1 })).toEqual({
      'agents.cases': 3, 'agents.right': 1, 'agents.wrong': 0, 'agents.repeated_calls': 2, 'agents.not_paid': 2, 'agents.open_at_the_end': 1, 'agents.not_taken': 2,
    })
  })

  it('reads how far away the database is, and how many connections a program may have', () => {
    expect(databaseOf({})).toEqual({ awayMs: 0, connections: 10 })
    expect(databaseOf({ AGENTS_LOAD_DATABASE_AWAY_MS: '5', AGENTS_LOAD_DATABASE_CONNECTIONS: '30' })).toEqual({ awayMs: 5, connections: 30 })
    for (const env of [{ AGENTS_LOAD_DATABASE_AWAY_MS: '-1' }, { AGENTS_LOAD_DATABASE_AWAY_MS: '0.5' }, { AGENTS_LOAD_DATABASE_AWAY_MS: 'far' }, { AGENTS_LOAD_DATABASE_CONNECTIONS: '1' }, { AGENTS_LOAD_DATABASE_CONNECTIONS: 'x' }]) expect(() => databaseOf(env)).toThrow('AGENTS_LOAD_DATABASE_')
  })

  it('a database that is away answers late, in its order and with every byte, and a connection that it ends is ended', async () => {
    const big = new Uint8Array(20_000).map((_, at) => at % 251)
    const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: (socket, asked) => void (asked.toString() === 'end' ? socket.end('last words') : socket.write(asked)) } })
    const door = await Door.before(`postgres://a@127.0.0.1:${server.port}/x`, { awayMs: 20 })
    try {
      const got: Uint8Array[] = []
      const ended = Promise.withResolvers<void>()
      const [hostname, port] = door.address.split(':') as [string, string]
      const client = await Bun.connect({ hostname, port: Number(port), socket: { data: (_, answer) => void got.push(new Uint8Array(answer)), close: () => ended.resolve() } })
      const bytes = () => Buffer.concat(got)
      const began = performance.now()
      client.write('a')
      while (bytes().length < 1) await Bun.sleep(1)
      expect(performance.now() - began).toBeGreaterThanOrEqual(19)
      for (let at = 0; at < 200; at++) client.write(big.subarray(at * 100, (at + 1) * 100))
      while (bytes().length < 20_001) await Bun.sleep(1)
      expect(bytes().subarray(1).equals(big.subarray(0, 20_000))).toBe(true)
      client.write('end')
      await ended.promise
      expect(bytes().toString().endsWith('last words')).toBe(true)
    } finally {
      await door.close()
      server.stop(true)
    }
  })

  it('reads how many programs run, and on which processors', () => {
    expect(programsOf({})).toEqual({ programs: 1, processors: [] })
    expect(programsOf({ AGENTS_LOAD_PROGRAMS: '2', AGENTS_LOAD_PROCESSORS: '0,1;2-3' })).toEqual({ programs: 2, processors: ['0,1', '2-3'] })
    for (const env of [{ AGENTS_LOAD_PROGRAMS: '0' }, { AGENTS_LOAD_PROGRAMS: 'two' }, { AGENTS_LOAD_PROGRAMS: '2', AGENTS_LOAD_PROCESSORS: '0' }, { AGENTS_LOAD_PROCESSORS: '0; rm -rf x' }, { AGENTS_LOAD_PROCESSORS: 'x' }]) expect(() => programsOf(env)).toThrow()
  })
})
