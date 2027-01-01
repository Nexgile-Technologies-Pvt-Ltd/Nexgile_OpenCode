/** What a look finds beside the first signs, and what it says for the findings of Studio (EVA-7, #2192). The model is a program here. */
import { afterAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WENT_WRONG } from '@nexgile/agent-spec/improve'
import { countNewLowScores, deleteWrongCases, listWrongWaiting } from '../../store/index.ts'
import { openLooksWorld } from './looks-world.ts'

setDefaultTimeout(60_000)
const w = await openLooksWorld()
const { t, owner, at, addRun, addEvent, addTurn, addLow, addLowCall, look, saidNo, kindsOf } = w
afterAll(() => w.close())
beforeEach(() => w.clear())

describe('what counts', () => {
  test('is an error, work that was not in time, the same question again, somebody who wants a person, and a call or a talk that a judge found low', async () => {
    const [good, failed, late, first, second, third, taken, call, fine] = [await addRun(), await addRun({ state: 'failed', error: 'The system is away.' }), await addRun({ state: 'overdue' }), await addRun(), await addRun(), await addRun(), await addRun(), await addRun(), await addRun()]
    for (const [n, run, sign] of [[1, first, null], [2, second, 'asked_again'], [3, third, 'handed_over']] as const) await addTurn('talk-1', n, run, sign)
    await addEvent(taken, 'computer.taken')
    await addLowCall(call, 'high')
    await addLowCall(fine, null, false)
    // none of these: a test, work of long ago, and a run that somebody ended
    await addRun({ state: 'failed', isTest: true })
    await addRun({ state: 'failed', days: 40 })
    await addRun({ state: 'canceled' })
    await look()
    expect(await kindsOf()).toEqual([
      // the message says it of the answer before it
      ['asked_again', first, 'refunds'], ['error', failed, 'refunds'], ['error', late, 'refunds'], ['handed_over', second, 'refunds'], ['handed_over', taken, 'refunds'], ['low_score', call, 'refunds'],
    ].sort((a, b) => (`${a[0]} ${a[1]}` < `${b[0]} ${b[1]}` ? -1 : 1)))
    expect((await kindsOf()).flat()).not.toContain(good)
  })
  test('is only what an order names, and an order of before gets what it always got', async () => {
    await addRun({ state: 'failed', error: 'The system is away.' })
    await saidNo(['The amount is wrong.'])
    const before = await look({ signs: undefined })
    expect(before.looked).toEqual({ low_score: 0, mark: 0, repair: 0, said_no: 1, test: 0, error: 0, asked_again: 0, handed_over: 0 })
    expect(Object.keys(before)).not.toContain('runs')
    expect((await look()).looked).toMatchObject({ said_no: 1, error: 1 })
    // the first ones again: the error that is there now is not one of them
    expect((await look({ signs: undefined })).looked).toMatchObject({ said_no: 1, error: 0 })
  })
  test('leaves the tests that somebody else has told alone', async () => {
    const tests = [{ id: 'code', title: 'Code', why: 'Not explained.' }]
    expect((await look({ signs: [...WENT_WRONG], tests })).looked).toMatchObject({ test: 1 })
    expect((await look()).looked).toMatchObject({ test: 0 })
    expect(await owner`select 1 from wrong_cases where kind = 'test'`).toHaveLength(1)
    expect((await look({ signs: [...WENT_WRONG] })).looked).toMatchObject({ test: 0 })
  })
  test('is an error no more when somebody let it go on and it came to its end', async () => {
    const run = await addRun({ state: 'failed', error: 'The system is away.' })
    expect((await look()).looked).toMatchObject({ error: 1 })
    await owner`update runs set state = 'done', error = null where id = ${run}`
    expect((await look()).looked).toMatchObject({ error: 0 })
  })
})

describe('a look at one agent', () => {
  test('asks only about its work and that of nobody whom one can name', async () => {
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['The amount is wrong.', 'The amount is wrong again.'])
    await saidNo(['The amount of somebody else.'], { agents: ['agent:letters'] })
    await saidNo(['The amount, and two agents worked on it.'], { agents: ['agent:letters', 'agent:refunds'] })
    const seen = await look({ agent: 'refunds' })
    expect(seen).toMatchObject({ waiting: 0, looked: { said_no: 3 }, groups: [{ cases: 3, agent: 'refunds' }] })
    expect(await t.store.inArea('finance', (tx) => listWrongWaiting(tx, { package: 'refunds', from: at(30) }, { but: [], limit: 10 }))).toMatchObject([{ agent: 'letters' }])
    // the one of the other agent joins the same group as soon as its look comes
    expect(await look({ agent: 'letters' })).toMatchObject({ waiting: 0, groups: [{ cases: 4 }] })
  })
  test('says nothing about the groups of another agent, whose newest cases it has not read', async () => {
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' }, rude: { name: 'Writes without a greeting', kind: 'tone' } }
    await saidNo(['The amount is wrong.', 'The amount is wrong again.'])
    await saidNo(['This is rude.', 'Another rude one.'], { agents: ['agent:letters'], days: 3 })
    expect((await look()).groups.map(({ name, cases }) => [name, cases]).toSorted()).toEqual([['Takes the whole amount', 2], ['Writes without a greeting', 2]])
    await saidNo(['The third rude one.'], { agents: ['agent:letters'] })
    expect((await look({ agent: 'refunds' })).groups.map(({ name }) => name)).toEqual(['Takes the whole amount'])
    expect((await look({ agent: 'letters' })).groups.map(({ name, cases }) => [name, cases])).toEqual([['Writes without a greeting', 3]])
  })
  test('asks no model when nothing is new, and costs nothing', async () => {
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['The amount is wrong.', 'The amount is wrong again.'])
    await look({ agent: 'refunds' })
    expect(w.asked).toBe(1)
    const quiet = await look({ agent: 'refunds' })
    expect([w.asked, quiet.costUsd, quiet.end, quiet.groups.length]).toEqual([1, '0', 'all', 1])
  })
})

describe('what findings are made of', () => {
  test('is the kind, the days, the releases, five examples, the worst word of a judge, and whether it is about money', async () => {
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['An amount.', 'Its amount.'], { days: 6, release: 0 })
    const runs = await saidNo(['The amount.', 'That amount.', 'This amount.', 'Any amount.'], { days: 1 })
    await addLow(runs[0]!, 'high')
    await owner`insert into studio_agent_days (area_id, day, package, agent, runs) values ('finance', '2026-12-22', 'refunds', 'refunds', 40), ('finance', '2026-12-27', 'refunds', 'refunds', 60), ('finance', '2026-11-01', 'refunds', 'refunds', 9), ('finance', '2026-12-27', 'refunds', 'other', 5)`
    const { groups: [group], runs: all } = await look()
    expect(group!.more).toMatchObject({
      kind: 'value', days: [{ day: '2026-12-22', cases: 2 }, { day: '2026-12-27', cases: 4 }], worst: 'high', isMoney: false, first: '2026-12-22T09:00:00.000Z', last: '2026-12-27T09:00:03.000Z',
      versions: [{ version: '1.8.0', cases: 4, last: '2026-12-27T09:00:03.000Z' }, { version: '1.7.0', cases: 2, last: '2026-12-22T09:00:01.000Z' }],
    })
    expect(group!.more!.examples).toHaveLength(5)
    expect(group!.more!.examples[0]).toMatchObject({ run: expect.any(String), at: '2026-12-27T09:00:03.000Z', from: 'said_no', version: '1.8.0' })
    expect(all).toEqual([{ agent: 'refunds', day: '2026-12-27', runs: 60 }, { agent: 'refunds', day: '2026-12-22', runs: 40 }])
    await owner`update approvals set amount = '12.50' where run_id = ${runs[0]!}`
    expect((await look()).groups[0]!.more!.isMoney).toBe(true)
  })
  test('counts a day in the time zone of the area', async () => {
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    const runs = await saidNo(['The amount.', 'That amount.'])
    await owner`update runs set ended_at = '2026-12-26T23:30:00Z' where id in ${owner(runs)}`
    await owner`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
    try {
      expect((await look()).groups[0]!.more!.days).toEqual([{ day: '2026-12-27', cases: 2 }])
    } finally {
      await owner`update areas set time_zone = 'UTC' where id = 'finance'`
    }
  })
  test('is also a single case when a judge says that it is bad, and the others wait for a second one', async () => {
    w.answers = { number: { name: 'Shows a secret number', kind: 'other' }, letter: { name: 'Forgets the greeting', kind: 'tone' } }
    await addLow(await addRun(), 'critical', { says: 'It shows the number.' })
    await addLow(await addRun(), 'low', { says: 'The letter has no greeting.' })
    const seen = await look()
    expect(seen.groups).toMatchObject([{ name: 'Shows a secret number', cases: 1, more: { worst: 'critical' } }])
    expect(seen.alone).toBe(1)
  })
  test('has no more of a group of tests alone', async () => {
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    const { groups } = await look({ signs: [...WENT_WRONG], tests: [{ id: 'a', title: 'The amount', why: 'x' }, { id: 'b', title: 'One amount', why: 'y' }] })
    expect(groups).toMatchObject([{ cases: 2, more: null }])
  })
})

describe('the groups that Studio knows', () => {
  test('are there again after their records were deleted, and the same mistake goes into the same one', async () => {
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    const runs = await saidNo(['The amount.', 'That amount.'])
    const [first] = (await look()).groups
    await t.store.inArea('finance', (tx) => deleteWrongCases(tx, runs))
    expect(await owner`select 1 from wrong_groups`).toHaveLength(0)
    await owner`delete from decisions`
    await owner`delete from run_events`
    await saidNo(['Again an amount.', 'And one more amount.'], { days: 0 })
    const known = [{ id: first!.id, name: first!.name, cause: first!.cause, kind: 'value' as const }]
    expect((await look({ known })).groups).toMatchObject([{ id: first!.id, cases: 2 }])
  })
  test('stay gone when they are a part of another one, and that is told', async () => {
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['The amount.', 'That amount.'])
    const [group] = (await look()).groups
    // another number for the same name: a Runtime that was set up again
    const other = { id: '00000000-0000-4000-8000-000000000001', name: 'takes the whole amount', cause: 'instructions' as const, kind: 'value' as const }
    const told = await look({ known: [other] })
    expect(told.joined).toEqual([{ from: other.id, into: group!.id }])
    expect((await look({ known: [other, { ...other, name: 'Another name' }] })).groups.map(({ id }) => id)).toEqual([group!.id])
    expect(await owner`select id::text as id from wrong_groups`).toEqual([{ id: group!.id }] as never)
    // when the last case of the group is deleted, nothing of either is left
    const [run] = (await owner`select run_id from wrong_cases order by at limit 1`) as Array<{ run_id: string }>
    await t.store.inArea('finance', (tx) => deleteWrongCases(tx, [run!.run_id]))
    expect(await owner`select 1 from wrong_group_joins`).toHaveLength(1)
    await t.store.inArea('finance', async (tx) => deleteWrongCases(tx, ((await owner`select run_id from wrong_cases`) as Array<{ run_id: string }>).map((one) => one.run_id)))
    expect(await owner`select 1 from wrong_group_joins`).toHaveLength(0)
  })
  test('get their kind with the next case when a program of before has made them', async () => {
    w.answers = { amount: { name: 'Takes the whole amount' } }
    await saidNo(['The amount.', 'That amount.'])
    expect((await look()).groups[0]!.more!.kind).toBe('other')
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
    await saidNo(['An amount.'], { days: 0 })
    expect((await look()).groups[0]!.more!.kind).toBe('value')
    // what was said once stays
    w.answers = { amount: { name: 'Takes the whole amount', kind: 'tone' } }
    await saidNo(['One amount.'], { days: 0 })
    expect((await look()).groups[0]!.more!.kind).toBe('value')
  })
})

test('low scores that no look has taken are counted for each agent, and nothing is written for it', async () => {
  const count = () => t.store.inArea('finance', (tx) => countNewLowScores(tx, at(30)))
  w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
  const runs = await saidNo(['The amount.', 'That amount.', 'One amount.'])
  for (const run of runs) await addLow(run, 'high')
  await addLowCall(runs[0]!, 'high')
  await owner`delete from quality_scores where run_id = ${runs[2]!}`
  await addLow(runs[0]!, null, { agent: 'letters' })
  await addLow(await addRun({ days: 40 }), null, { days: 40 })
  expect(await count()).toEqual([{ package: 'refunds', agent: 'letters', low: 1 }, { package: 'refunds', agent: 'refunds', low: 3 }])
  expect(await owner`select 1 from wrong_cases`).toHaveLength(0)
  // the words of its judges are gone, so nobody can say what it is: it counts no more
  await look({ agent: 'refunds' })
  expect(await count()).toEqual([{ package: 'refunds', agent: 'letters', low: 1 }])
})

test('of 211 mistakes the report has 200: the bad one is among them, however seldom it was, and it says how many are not in it', async () => {
  const [colours, things] = [['red', 'green', 'blue', 'white', 'black', 'brown', 'pink', 'grey', 'golden', 'silver', 'yellow', 'orange', 'violet', 'olive', 'beige'], ['boxes', 'letters', 'doors', 'chairs', 'tables', 'lamps', 'books', 'cups', 'plates', 'spoons', 'towels', 'mirrors', 'shelves', 'carpets']]
  const kinds = things.flatMap((thing) => colours.map((colour) => `${colour} ${thing}`))
  expect(kinds).toHaveLength(210)
  w.answers = { secret: { name: 'Shows a secret number', kind: 'other' }, ...Object.fromEntries(kinds.map((kind) => [kind, { name: `Forgets the ${kind}`, kind: 'value' }])) }
  await saidNo(kinds.flatMap((kind, n) => Array.from({ length: n === 7 ? 3 : 2 }, () => `It never looked at the ${kind}.`)))
  await addLow(await addRun(), 'critical', { says: 'It shows the secret.' })
  await addLow(await addRun(), 'low', { says: 'The letter is too long.' })
  const seen = await look({ usd: '100' })
  expect([seen.end, seen.waiting, seen.groups.length, seen.moreGroups, seen.alone]).toEqual(['all', 0, 200, 11, 1])
  // the largest first, and the bad one at its place
  expect([seen.groups[0]!.cases, seen.groups.at(-1)!.name, seen.groups.at(-1)!.cases]).toEqual([3, 'Shows a secret number', 1])
  // an order of before never gets a single one
  const before = await look({ signs: undefined })
  expect([before.groups.length, before.moreGroups]).toEqual([200, 10])
})

test('5,000 low scores in one night: a look at them ends, and the next one and the count are quick', async () => {
  w.answers = { amount: { name: 'Takes the whole amount', kind: 'value' } }
  const runs = await saidNo(Array.from({ length: 5_000 }, () => 'x'), { days: 1 })
  // nothing but the scores
  await owner`delete from decisions`
  await owner`delete from run_events`
  await addLow(runs, 'medium')
  const took = async <T>(work: () => Promise<T>): Promise<[T, number]> => {
    const began = performance.now()
    return [await work(), performance.now() - began]
  }
  // a database does this by itself within a minute after so many new rows
  await owner`analyze runs, cases, quality_runs`
  const [counted, countMs] = await took(() => t.store.inArea('finance', (tx) => countNewLowScores(tx, at(30))))
  expect(counted).toEqual([{ package: 'refunds', agent: 'refunds', low: 5_000 }])
  const [seen, lookMs] = await took(() => look({ agent: 'refunds', usd: '100' }))
  expect(seen).toMatchObject({ end: 'all', waiting: 0, groups: [{ cases: 5_000, more: { worst: 'medium', days: [{ day: '2026-12-27', cases: 5_000 }] } }] })
  const before = w.asked
  const [, nextMs] = await took(() => look({ agent: 'refunds' }))
  expect(w.asked).toBe(before)
  console.log(`5,000 low scores: counted in ${countMs.toFixed(0)} ms, the look ${(lookMs / 1_000).toFixed(1)} s, the next one ${nextMs.toFixed(0)} ms`)
  expect(countMs).toBeLessThan(1_000)
  expect(nextMs).toBeLessThan(2_000)
})
