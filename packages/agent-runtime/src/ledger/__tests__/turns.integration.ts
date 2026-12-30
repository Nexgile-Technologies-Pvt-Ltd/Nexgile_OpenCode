/** One change after the other in a thing that takes no condition with a change (ACT-1), with the real database and two programs. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { inputDigest } from '../key.ts'
import { turnOf, type Waiting } from '../turns.ts'
import { type LedgerWorld, ledgerWorld, refund } from './db.ts'

let w: LedgerWorld
beforeAll(async () => (w = await ledgerWorld()), 60_000)
afterAll(() => w?.drop())
beforeEach(async () => { await w.sql`delete from turns` })

const BOOK = inputDigest('workbook budget.xlsx')
const take = (holder: string, waiting: Partial<Waiting> = {}, name = BOOK, area = 'finance') =>
  turnOf(w.t.store, area, { name, holder: inputDigest(holder) }, { signal: new AbortController().signal, withinMs: 20_000, ...waiting })
const left = async (): Promise<number> => (await w.sql`select count(*)::int as n from turns`)[0].n

test('forty at the same moment, of two programs: each one reads and writes alone, and nothing is lost', async () => {
  const other = w.newLedger()
  let [value, atWork, most] = [0, 0, 0]
  await Promise.all(Array.from({ length: 40 }, async (_, n) => {
    const turn = (await (n % 2 ? other : w.ledger).turn('finance', `attempt-${n}`, ['budget.xlsx'], { signal: new AbortController().signal, withinMs: 50_000 }))!
    most = Math.max(most, ++atWork)
    const read = value
    await Bun.sleep(5)
    expect(turn.isOurs()).toBe(true)
    value = read + 1
    atWork--
    await turn.end(true)
  }))
  expect([value, most, await left()]).toEqual([40, 1, 0])
}, 60_000)

test('another thing, and the same one in another area, waits for nobody', async () => {
  const [mine, ...others] = await Promise.all([take('a'), take('b', { withinMs: 0 }, inputDigest('workbook prices.xlsx')), take('c', { withinMs: 0 }, BOOK, 'sales')])
  expect([mine, ...others].map((turn) => turn?.isOurs())).toEqual([true, true, true])
  expect(await take('d', { withinMs: 0 })).toBeNull()
  for (const turn of [mine, ...others]) await turn!.end(true)
})

test('the same attempt goes on at once after its program was killed, and others wait until the time is over', async () => {
  const killed = (await take('a', { turnMs: 1_500 }))!
  expect((await take('a', { withinMs: 0, turnMs: 1_500 }))?.isOurs()).toBe(true)
  // nobody says any more that it goes on: neither the one before nor this one
  await killed.end(false)
  await w.sql`update turns set until = now() + interval '1 second', holder = ${inputDigest('a program that is gone')}`
  const begun = performance.now()
  const next = (await take('b'))!
  expect(performance.now() - begun).toBeGreaterThan(900)
  expect(next.isOurs()).toBe(true)
  await next.end(true)
})

test('a long piece of work keeps its turn, however often the time of a turn passes', async () => {
  const long = (await take('a', { turnMs: 800 }))!
  expect(await take('b', { withinMs: 2_600 })).toBeNull()
  expect(long.isOurs()).toBe(true)
  await long.end(true)
  expect(long.isOurs()).toBe(false)
  expect((await take('b', { withinMs: 0 }))?.isOurs()).toBe(true)
}, 20_000)

test('who could not say in time that it goes on has lost its turn for good, also when nobody else has it', async () => {
  const slow = (await take('a', { turnMs: 800 }))!
  // the program stands still: nothing of it runs, no timer either
  Bun.sleepSync(1_000)
  expect(slow.isOurs()).toBe(false)
  await Bun.sleep(500)
  expect(slow.isOurs()).toBe(false)
  await slow.end(true)

  const robbed = (await take('a', { turnMs: 800 }))!
  await w.sql`update turns set holder = ${inputDigest('b')}, until = now() + interval '1 minute'`
  await Bun.sleep(400)
  expect(robbed.isOurs()).toBe(false)
  // and its end takes nothing away from the one that has it now
  await robbed.end(true)
  expect(await left()).toBe(1)
})

test('when nobody knows whether something is still on its way, the others wait until the turn is over by itself', async () => {
  const open = (await take('a', { turnMs: 1_000 }))!
  await open.end(false)
  expect(await take('b', { withinMs: 0 })).toBeNull()
  expect((await take('b', { withinMs: 5_000 }))?.isOurs()).toBe(true)
})

test('an end of the call ends the waiting, and a database that does not answer is no turn', async () => {
  await take('a')
  const call = new AbortController()
  const waiting = take('b', { signal: call.signal })
  setTimeout(() => call.abort(new DOMException('over', 'TimeoutError')), 100)
  await expect(waiting).rejects.toThrow('over')
  await w.sql`alter table turns rename to turns_away`
  try {
    await expect(take('c')).rejects.toThrow()
  } finally {
    await w.sql`alter table turns_away rename to turns`
  }
})

test('what killed programs have left behind goes after an hour', async () => {
  await w.sql`insert into turns (area_id, name, holder, until) select 'finance', repeat(n::text, 64), repeat('f', 64), now() - n * interval '40 minutes' from generate_series(1, 5) n`
  await (await take('a'))!.end(true)
  expect((await w.sql`select left(name, 1) as name from turns`).map(({ name }: { name: string }) => name)).toEqual(['1'])
})

test('what the others of a run have written down for a connection: with their actions alone, of this run alone, and while nobody else of the run is at it', async () => {
  const begun = async (runId: string, actionId: string, memory: object | null) => {
    const claim = refund()
    const taken = await w.ledger.claim({ ...claim, scope: { ...claim.scope, runId }, actionId })
    if (taken.kind !== 'claimed') throw new Error(taken.kind)
    await w.ledger.send('finance', taken.attempt.attemptId, { answerWithinMs: 30_000 })
    if (memory) await w.ledger.writeDown('finance', taken.attempt.attemptId, memory as never)
    return taken.attempt.attemptId
  }
  const [run, other] = ['run-finance', 'run-finance-2']
  await begun(run, 'enrich-people', { paid: ['Kim'] })
  await begun(run, 'enrich-one', { paid: ['Otto'] })
  await begun(run, 'write-down-call', { begun: true })
  await begun(run, 'enrich-one', null)
  await begun(other, 'enrich-one', { paid: ['Una'] })
  const mine = await begun(run, 'enrich-one', { paid: ['Nele'] })
  const next = await begun(run, 'enrich-one', null)
  const of = { connection: 'apollo', actions: ['enrich-one', 'enrich-people'] }
  const waiting = { signal: new AbortController().signal, withinMs: 0 }
  const got = (await w.ledger.inRun('finance', { attemptId: mine, runId: run }, of, waiting))!
  expect([got.written, got.turn.isOurs()]).toEqual([[{ paid: ['Kim'] }, { paid: ['Otto'] }], true])
  // one after the other in a run, and another run waits for nobody
  expect(await w.newLedger().inRun('finance', { attemptId: next, runId: run }, of, waiting)).toBeNull()
  const others = (await w.ledger.inRun('finance', { attemptId: mine, runId: other }, of, waiting))!
  expect(others.written).toEqual([{ paid: ['Una'] }])
  await got.turn.end(true)
  const then = (await w.newLedger().inRun('finance', { attemptId: next, runId: run }, of, waiting))!
  expect(then.written).toEqual([{ paid: ['Kim'] }, { paid: ['Otto'] }, { paid: ['Nele'] }])
  await Promise.all([others.turn.end(true), then.turn.end(true)])
})
