/** Conversations in an area with budgets (ORG-2): a message waits for its answer, or is refused with a sentence. With the real engine and tables. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Budget } from '../../budgets/index.ts'
import { listAreaEvents } from '../../store/index.ts'
import { DAY_MS, MIA, TalkWorld, textOf, TOM } from './world.ts'

setDefaultTimeout(60_000)

let t: TalkWorld
beforeAll(async () => {
  t = await TalkWorld.open()
})
afterAll(() => t?.drop())
beforeEach(async () => {
  t.budgets = null
  // each test has its own day
  t.w.clock.forward(DAY_MS)
  t.says(['I am here.'])
  await t.activate()
})
afterEach(() => expect(t.w.warnings).toEqual([]))

const aDay = (runs: number, more: Partial<Budget> = {}): Budget => ({ for: 'area', per: 'day', runs, atEnd: 'wait', ...more })
const countOf = async (table: string): Promise<number> => ((await t.w.sql.unsafe(`select count(*)::int as n from ${table}`)) as Array<{ n: number }>)[0]!.n
const midnight = (): string => {
  const now = t.w.clock.now()
  // Berlin, in winter
  return new Date(Math.floor((now.getTime() + 3_600_000) / DAY_MS + 1) * DAY_MS - 3_600_000).toISOString()
}

test('at the end of a budget the answer waits, the person reads why, and it comes by itself at the new day', async () => {
  t.budgets = { all: aDay(2) }
  const first = await t.begin('One')
  expect(textOf(await t.answer(first))).toBe('I am here.')
  const second = await t.send(first.conversation, 'Two')
  expect(await t.answer(second)).toMatchObject({ state: 'answered', waitsFor: null })

  const third = await t.send(first.conversation, 'Three', { key: 'k-1' })
  const until = midnight()
  const told = { for: 'area', per: 'day', until, isHeld: false, message: `The budget of this area for today is used up. This run waits. It begins by itself on ${until.slice(0, 8)}${String(Number(until.slice(8, 10)) + 1).padStart(2, '0')} at 00:00 (Europe/Berlin), or when an administrator gives more.` }
  expect(await t.answerNow(third)).toMatchObject({ state: 'in_line', waitsFor: told })
  // the same message again is the same one, and it does not begin because of that
  expect(await t.send(first.conversation, 'Three', { key: 'k-1' })).toMatchObject({ runId: third.runId, isNew: false })
  // the next one waits for the answer before it, and not for a budget
  const fourth = await t.send(first.conversation, 'Four')
  expect(await t.answerNow(fourth)).toMatchObject({ state: 'in_line', waitsFor: null })
  await Bun.sleep(500)
  expect((await t.w.row(third.runId)).state).toBe('queued')

  t.w.clock.forward(DAY_MS)
  expect(await t.answer(third)).toMatchObject({ state: 'answered', waitsFor: null })
  expect((await t.answer(fourth)).state).toBe('answered')
  expect((await t.program.budgets.list('finance'))!.budgets[0]!.all).toMatchObject({ used: '2', waiting: 0 })
})

test('it goes on at once when somebody gives more', async () => {
  t.budgets = { all: aDay(1) }
  await t.answer(await t.begin('One'))
  const second = await t.begin('Two')
  expect((await t.answerNow(second)).waitsFor).toMatchObject({ for: 'area' })
  await t.program.budgets.giveMore('finance', { id: Bun.randomUUIDv7(), budget: 'all', amount: '1', reason: 'A busy day', by: { id: 'tom' } })
  expect((await t.answer(second)).state).toBe('answered')
})

test('or the message is refused with a sentence, nothing of it stays, and the same message can be sent again', async () => {
  t.budgets = { all: aDay(1, { atEnd: 'refuse' }) }
  const first = await t.begin('One')
  await t.answer(first)
  const tables = ['runs', 'cases', 'starts', 'conversations', 'conversation_turns', 'budget_runs']
  const before = await Promise.all(tables.map(countOf))
  const refused = { kind: 'refused', reason: 'budget_over', message: expect.stringMatching(/^The budget of this area for today is used up\. New runs can begin on 2027-\d\d-\d\d at 00:00 \(Europe\/Berlin\), or when an administrator gives more\.$/), stop: { for: 'area', per: 'day', isHeld: false } }
  // the text is so long that it stands beside the database
  const long = 'Two '.repeat(20_000)
  expect(await t.talks.send({ areaId: 'finance', person: MIA, conversation: first.conversation, text: long, key: 'k-2' })).toMatchObject(refused)
  expect(await t.talks.begin({ areaId: 'finance', person: TOM, package: 'refunds', agent: 'refunds', text: long, key: 'k-3' })).toMatchObject(refused)
  expect(await Promise.all(tables.map(countOf))).toEqual(before)
  expect(await t.talks.get('finance', MIA.id, first.conversation)).toMatchObject({ turns: 1 })
  // once in the record, with the budget, the number and the time
  const stops = (await t.w.t.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['budget.stopped'], limit: 100 }))).filter(({ at }) => at > new Date(t.w.clock.now().getTime() - DAY_MS / 2))
  expect(stops).toMatchObject([{ details: { budget: 'all', what: 'runs', limit: '1', used: '1', at: expect.any(String) } }])

  t.w.clock.forward(DAY_MS)
  const again = await t.send(first.conversation, long, { key: 'k-2' })
  expect([again.turn, again.isNew, (await t.answer(again)).state]).toEqual([2, true, 'answered'])
})

test('a budget for each person holds back only whoever has used theirs, and calls it theirs', async () => {
  t.budgets = { each: aDay(1, { for: 'person' }) }
  await t.answer(await t.begin('One'))
  const second = await t.begin('Two')
  expect((await t.answerNow(second)).waitsFor).toMatchObject({ for: 'person', message: expect.stringMatching(/^Your budget for today is used up\./) })
  const other = await t.begin('One of mine', { person: TOM })
  expect((await t.answer(other, TOM)).state).toBe('answered')
  expect((await t.answerNow(second)).state).toBe('in_line')
})

test('what a chat may use at most is set aside while its answer is made', async () => {
  t.budgets = { all: { for: 'area', per: 'day', money: '0.30', atEnd: 'wait' } }
  let go = (): void => {}
  const gate = new Promise<void>((resolve) => (go = resolve))
  t.says([async () => (await gate, 'Said.')])
  const first = await t.begin('One')
  await t.w.until(async () => Number((await t.program.budgets.list('finance'))!.budgets[0]!.all!.held) > 0)
  // an answer of this agent may cost 0.20, and there are only 0.30
  expect((await t.program.budgets.list('finance'))!.budgets[0]!.all).toMatchObject({ held: '0.2', used: '0' })
  const second = await t.begin('Two', { person: TOM })
  expect((await t.answerNow(second, TOM)).waitsFor).toMatchObject({ isHeld: true, message: 'The budget of this area for today has nothing free at the moment: the rest is set aside for runs that are at work. This run waits and begins by itself.' })
  go()
  expect((await t.answer(first)).state).toBe('answered')
  expect((await t.answer(second, TOM)).state).toBe('answered')
})

test('a message that waits and is stopped or deleted leaves the line', async () => {
  t.budgets = { all: aDay(1) }
  await t.answer(await t.begin('One'))
  const second = await t.begin('Two')
  expect((await t.program.budgets.list('finance'))!.budgets[0]!.all!.waiting).toBe(1)
  expect(await t.talks.remove('finance', MIA.id, second.conversation)).toBe(true)
  await t.w.until(async () => (await t.program.budgets.list('finance'))!.budgets[0]!.all!.waiting === 0)
})
